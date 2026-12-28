import { Inject, Injectable } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { recordAudit } from '../../platform/audit/audit.js';
import type { Actor } from '../../platform/authz/actor.js';
import {
  INSTITUTE_ADMIN,
  PERMISSIONS,
  TEACHER_PERMISSIONS,
} from '../../platform/authz/permissions.js';
import { ALL_CAMPUSES, Db, type Tx } from '../../platform/db/db.js';
import { AppError } from '../../platform/errors/app-error.js';
import { currentPlan, instituteCounts } from '../billing/application/billing.service.js';
import { generateTempPassword, hashPassword } from '../identity/application/password.js';
import { AccessCache } from '../identity/application/sessions.service.js';
import { giveStaffUsername } from '../people/application/people.service.js';
import { ensureTemplateRole, TenancyService } from '../tenancy/application/tenancy.service.js';
import { orgPaymentDetails } from '../tenancy/infrastructure/schema.js';

type InstituteType = 'school' | 'college' | 'academy' | 'tuition_center' | 'institute' | 'other';

/** Where families pay: a bank account, or a note such as "pay in cash at the office". */
export type PaymentInput =
  | {
      kind: 'bank';
      label: string;
      bankName: string;
      branchName?: string | null;
      branchCode?: string | null;
      accountTitle: string;
      accountNo?: string | null;
      iban?: string | null;
    }
  | { kind: 'note'; label: string; note: string };

/** Column values for an entry; the other kind's columns are cleared. */
const paymentRow = (d: PaymentInput) => ({
  kind: d.kind,
  label: d.label,
  bankName: d.kind === 'bank' ? d.bankName : null,
  branchName: d.kind === 'bank' ? (d.branchName ?? null) : null,
  branchCode: d.kind === 'bank' ? (d.branchCode ?? null) : null,
  accountTitle: d.kind === 'bank' ? d.accountTitle : null,
  accountNo: d.kind === 'bank' ? (d.accountNo ?? null) : null,
  iban: d.kind === 'bank' ? (d.iban ?? null) : null,
  note: d.kind === 'note' ? d.note : null,
});

const textArray = (xs: readonly string[]) =>
  sql`array[${sql.join(
    xs.map((p) => sql`${p}`),
    sql`, `,
  )}]::text[]`;

/**
 * Organization level (migration 0041): a Super Admin manages the institutes of their organization.
 * Everything runs in ONE transaction opened in the caller's own institute; work inside another
 * institute of the same organization switches the transaction's tenant (switchTo), so row-level
 * security still holds per institute and a change across institutes is all or nothing.
 */
@Injectable()
export class OrganizationsService {
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(TenancyService) private readonly tenancy: TenancyService,
    @Inject(AccessCache) private readonly accessCache: AccessCache,
  ) {}

  /** Trusted server path: the caller's institute at institute level, Super Admin checked first. */
  private run<T>(a: Actor, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.db.withTenant(
      { tenantId: a.institutionId, actorUserId: a.userId, campus: ALL_CAMPUSES },
      async (tx) => {
        const r = await tx.execute(sql`
          select 1 from organization_admins
          where organization_id = current_org_id() and user_id = ${a.userId}`);
        if (!r.rows.length) throw new AppError('ORG_SUPER_ADMIN_ONLY');
        return fn(tx);
      },
    );
  }

  /** Moves the transaction into another institute of the SAME organization (else not found). */
  private async switchTo(tx: Tx, institutionId: string) {
    const r = await tx.execute(sql`
      select 1 from institutions where id = ${institutionId} and organization_id = current_org_id()`);
    if (!r.rows.length) throw new AppError('RESOURCE_NOT_FOUND');
    await tx.execute(sql`select set_config('app.tenant_id', ${institutionId}, true)`);
  }

  private institutes(tx: Tx) {
    return tx.execute<{ id: string; name: string; slug: string; type: string; status: string }>(sql`
      select id, legal_name as name, slug, type, status from institutions
      where organization_id = current_org_id() order by created_at`);
  }

  /** For /auth/me: the organization's name, whether the caller is a Super Admin, and its size. */
  summary(institutionId: string, userId: string) {
    return this.db.withTenant(
      { tenantId: institutionId, actorUserId: userId, campus: ALL_CAMPUSES },
      async (tx) => {
        const [o] = (
          await tx.execute<{ id: string; name: string; superAdmin: boolean; institutes: number }>(
            sql`
            select o.id, o.name,
              exists (select 1 from organization_admins oa where oa.organization_id = o.id and oa.user_id = ${userId}) as "superAdmin",
              (select count(*)::int from institutions i where i.organization_id = o.id and i.status = 'active') as institutes
            from organizations o where o.id = current_org_id()`,
          )
        ).rows;
        return o ?? null;
      },
    );
  }

  /** The organization console: institutes with their size and administrators, and Super Admins. */
  overview(a: Actor) {
    return this.run(a, async (tx) => {
      const [org] = (
        await tx.execute<{ id: string; name: string }>(
          sql`select id, name from organizations where id = current_org_id()`,
        )
      ).rows;
      const plan = await currentPlan(tx, a.institutionId);
      const counts = new Map((await instituteCounts(tx)).map((c) => [c.institutionId, c]));
      const superAdmins = (
        await tx.execute<{ userId: string; name: string; email: string | null }>(sql`
          select oa.user_id as "userId", u.display_name as name, u.email
          from organization_admins oa join users u on u.id = oa.user_id
          where oa.organization_id = current_org_id() order by u.display_name`)
      ).rows;
      const paymentDetails = (
        await tx.execute<Record<string, unknown>>(sql`
          select id, kind, label, bank_name as "bankName", branch_name as "branchName",
            branch_code as "branchCode", account_title as "accountTitle", account_no as "accountNo",
            iban, note, is_default as "isDefault"
          from org_payment_details order by is_default desc, created_at`)
      ).rows;
      const list = (await this.institutes(tx)).rows;
      const institutes = [];
      for (const i of list) {
        await tx.execute(sql`select set_config('app.tenant_id', ${i.id}, true)`);
        const admins = (
          await tx.execute<{ userId: string; name: string; email: string | null }>(sql`
            select m.user_id as "userId", u.display_name as name, u.email
            from memberships m join users u on u.id = m.user_id
            where exists (select 1 from membership_roles mr
                          join roles r on r.id = mr.role_id and r.institution_id = mr.institution_id
                          where mr.membership_id = m.id and r.key = ${INSTITUTE_ADMIN.key})
            order by u.display_name`)
        ).rows;
        const [c] = (
          await tx.execute<{ n: number }>(
            sql`select count(*)::int as n from campuses where status = 'active'`,
          )
        ).rows;
        const [st] = (
          await tx.execute<{ id: string | null }>(
            sql`select payment_detail_id as id from institution_settings`,
          )
        ).rows;
        const campusPayments = (
          await tx.execute<{ id: string; name: string; paymentDetailId: string | null }>(sql`
            select id, name, payment_detail_id as "paymentDetailId" from campuses
            where status = 'active' order by created_at`)
        ).rows;
        const n = counts.get(i.id);
        institutes.push({
          ...i,
          paymentDetailId: st?.id ?? null,
          campusPayments,
          current: i.id === a.institutionId,
          campuses: c?.n ?? 0,
          students: n?.activeStudents ?? 0,
          teachers: n?.teachers ?? 0,
          admins,
        });
      }
      return {
        id: org?.id,
        name: org?.name,
        // Adding a second institute is an Enterprise feature.
        canAddInstitutes: plan.features.includes('organizations'),
        institutes,
        superAdmins,
        paymentDetails,
      };
    });
  }

  rename(a: Actor, name: string) {
    return this.run(a, async (tx) => {
      await tx.execute(sql`update organizations set name = ${name} where id = current_org_id()`);
      await recordAudit(tx, {
        institutionId: a.institutionId,
        actorUserId: a.userId,
        action: 'organization.renamed',
        entityType: 'organization',
        meta: { name },
      });
    });
  }

  /** Adds an institute (Enterprise). Every Super Admin becomes its Owner (database function). */
  async createInstitute(a: Actor, input: { name: string; code: string; type: InstituteType }) {
    const id = await this.run(a, async (tx) => {
      const plan = await currentPlan(tx, a.institutionId);
      if (!plan.features.includes('organizations'))
        throw new AppError('PLAN_FEATURE_NOT_INCLUDED', { feature: 'organizations' });
      try {
        const [r] = (
          await tx.execute<{ id: string }>(sql`
            select create_institute(${input.code}, ${input.name}, ${input.type},
              ${textArray(PERMISSIONS)}, ${textArray(TEACHER_PERMISSIONS)}) as id`)
        ).rows;
        if (!r) throw new Error('create_institute returned no row');
        await recordAudit(tx, {
          institutionId: a.institutionId,
          actorUserId: a.userId,
          action: 'organization.institute_added',
          entityType: 'institution',
          entityId: r.id,
          meta: { code: input.code },
        });
        return r.id;
      } catch (e) {
        const cause = (e as { cause?: { code?: string; constraint?: string } }).cause ?? {};
        if (
          cause.code === 'EDU02' ||
          (cause.code === '23505' && cause.constraint?.includes('slug'))
        )
          throw new AppError('SIGNUP_CODE_UNAVAILABLE');
        if (cause.code === 'EDU03') throw new AppError('ORG_SUPER_ADMIN_ONLY');
        throw e;
      }
    });
    // The organization summary shows how many institutes there are: refresh it for the actor's own.
    await this.accessCache.forgetInstitution(a.institutionId);
    return { institutionId: id };
  }

  /**
   * Appoints an Institute Administrator (org-wide inside that institute, MFA required). A new
   * email gets a new account with a temporary password; an email that already belongs to a member
   * of that institute gains the role. Any other existing account is refused, as when adding staff.
   */
  async appointInstituteAdmin(
    a: Actor,
    institutionId: string,
    input: { name: string; email?: string },
  ) {
    await this.run(a, (tx) => this.switchTo(tx, institutionId));
    const roleId = await ensureTemplateRole(this.db, institutionId, a.userId, INSTITUTE_ADMIN);
    const email = input.email?.trim().toLowerCase() || null;
    const tempPassword = generateTempPassword();
    const passwordHash = await hashPassword(tempPassword);
    const result = await this.run(a, async (tx) => {
      await this.switchTo(tx, institutionId);
      const [u] = email
        ? (await tx.execute<{ id: string }>(sql`select id from users where email = ${email}`)).rows
        : [];
      let username: string | null = null;
      let userId: string;
      let membershipId: string;
      let created = false;
      if (u) {
        const [m] = (
          await tx.execute<{ id: string; status: string }>(
            sql`select id, status from memberships where user_id = ${u.id}`,
          )
        ).rows;
        if (!m) throw new AppError('PEOPLE_EMAIL_IN_USE');
        if (m.status !== 'active')
          throw new AppError('VALIDATION_FAILED', [
            { path: 'email', message: 'that member is not active' },
          ]);
        userId = u.id;
        membershipId = m.id;
      } else {
        const [nu] = (
          await tx.execute<{ id: string }>(
            sql`insert into users (email, display_name) values (${email}, ${input.name}) returning id`,
          )
        ).rows;
        if (!nu) throw new Error('user insert failed');
        await tx.execute(sql`
          insert into credentials (user_id, password_hash, must_change_password)
          values (${nu.id}, ${passwordHash}, true)`);
        const [nm] = (
          await tx.execute<{ id: string }>(sql`
            insert into memberships (institution_id, user_id, status)
            values (${institutionId}, ${nu.id}, 'active') returning id`)
        ).rows;
        if (!nm) throw new Error('membership insert failed');
        userId = nu.id;
        membershipId = nm.id;
        created = true;
        if (!email) username = await giveStaffUsername(tx, institutionId, nu.id, input.name);
      }
      await tx.execute(sql`
        insert into membership_roles (institution_id, membership_id, role_id, campus_id)
        values (${institutionId}, ${membershipId}, ${roleId}, null) on conflict do nothing`);
      await recordAudit(tx, {
        institutionId,
        actorUserId: a.userId,
        action: 'organization.institute_admin_appointed',
        entityType: 'user',
        entityId: userId,
      });
      return { userId, email, username, tempPassword: created ? tempPassword : null };
    });
    await this.accessCache.forgetInstitution(institutionId);
    return result;
  }

  async removeInstituteAdmin(a: Actor, institutionId: string, userId: string) {
    await this.run(a, async (tx) => {
      await this.switchTo(tx, institutionId);
      const r = await tx.execute(sql`
        delete from membership_roles mr using roles r, memberships m
        where r.id = mr.role_id and r.institution_id = mr.institution_id and r.key = ${INSTITUTE_ADMIN.key}
          and m.id = mr.membership_id and m.user_id = ${userId}
        returning 1`);
      if (!r.rows.length) throw new AppError('RESOURCE_NOT_FOUND');
      await recordAudit(tx, {
        institutionId,
        actorUserId: a.userId,
        action: 'organization.institute_admin_removed',
        entityType: 'user',
        entityId: userId,
      });
    });
    await this.accessCache.forgetInstitution(institutionId);
  }

  /**
   * Makes an active staff member of the caller's institute a Super Admin: a row in
   * organization_admins and the Owner role in every institute (a membership is added where they
   * have none). All or nothing.
   */
  async addSuperAdmin(a: Actor, userId: string) {
    const touched = await this.run(a, async (tx) => {
      const staff = await tx.execute(sql`
        select 1 from memberships m
        join membership_roles mr on mr.membership_id = m.id and mr.institution_id = m.institution_id
        join roles r on r.id = mr.role_id and r.institution_id = mr.institution_id
        where m.user_id = ${userId} and m.status = 'active' and r.key not in ('student', 'guardian')`);
      if (!staff.rows.length)
        throw new AppError('VALIDATION_FAILED', [
          { path: 'userId', message: 'choose an active staff member of this institute' },
        ]);
      await tx.execute(sql`
        insert into organization_admins (organization_id, user_id)
        values (current_org_id(), ${userId}) on conflict do nothing`);
      await recordAudit(tx, {
        institutionId: a.institutionId,
        actorUserId: a.userId,
        action: 'organization.super_admin_added',
        entityType: 'user',
        entityId: userId,
      });
      const ids = (await this.institutes(tx)).rows.map((i) => i.id);
      for (const id of ids) {
        await this.switchTo(tx, id);
        await tx.execute(sql`
          insert into memberships (institution_id, user_id, status) values (${id}, ${userId}, 'active')
          on conflict (institution_id, user_id) do nothing`);
        await tx.execute(sql`
          insert into membership_roles (institution_id, membership_id, role_id, campus_id)
          select ${id}, m.id, r.id, null from memberships m, roles r
          where m.user_id = ${userId} and r.key = 'owner'
          on conflict do nothing`);
      }
      return ids;
    });
    for (const id of touched) await this.accessCache.forgetInstitution(id);
  }

  /** Takes away Super Admin and the Owner role in every institute; their other roles stay. */
  async removeSuperAdmin(a: Actor, userId: string) {
    const touched = await this.run(a, async (tx) => {
      const left = await tx.execute<{ userId: string }>(sql`
        select user_id as "userId" from organization_admins
        where organization_id = current_org_id() for update`);
      if (!left.rows.some((r) => r.userId === userId)) throw new AppError('RESOURCE_NOT_FOUND');
      if (left.rows.length < 2) throw new AppError('ORG_LAST_SUPER_ADMIN');
      await tx.execute(sql`
        delete from organization_admins where organization_id = current_org_id() and user_id = ${userId}`);
      await recordAudit(tx, {
        institutionId: a.institutionId,
        actorUserId: a.userId,
        action: 'organization.super_admin_removed',
        entityType: 'user',
        entityId: userId,
      });
      const ids = (await this.institutes(tx)).rows.map((i) => i.id);
      for (const id of ids) {
        await this.switchTo(tx, id);
        await tx.execute(sql`
          delete from membership_roles mr using roles r, memberships m
          where r.id = mr.role_id and r.institution_id = mr.institution_id and r.key = 'owner'
            and m.id = mr.membership_id and m.user_id = ${userId}`);
      }
      return ids;
    });
    for (const id of touched) await this.accessCache.forgetInstitution(id);
  }

  /** Adds a payment entry; the organization's first entry becomes its default. */
  addPaymentDetail(a: Actor, d: PaymentInput) {
    return this.run(a, async (tx) => {
      const [r] = await tx
        .insert(orgPaymentDetails)
        .values({
          ...paymentRow(d),
          isDefault: sql`not exists (select 1 from org_payment_details where is_default)`,
        })
        .returning({ id: orgPaymentDetails.id });
      if (!r) throw new Error('payment detail insert failed');
      await this.auditPayment(tx, a, 'organization.payment_detail_added', r.id, d.kind);
      return { id: r.id };
    });
  }

  updatePaymentDetail(a: Actor, id: string, d: PaymentInput) {
    return this.run(a, async (tx) => {
      const r = await tx
        .update(orgPaymentDetails)
        .set({ ...paymentRow(d), updatedAt: new Date() })
        .where(eq(orgPaymentDetails.id, id))
        .returning({ id: orgPaymentDetails.id });
      if (!r.length) throw new AppError('RESOURCE_NOT_FOUND');
      await this.auditPayment(tx, a, 'organization.payment_detail_updated', id, d.kind);
    });
  }

  /** Places that used it fall back to the default; the default goes last (or after another). */
  deletePaymentDetail(a: Actor, id: string) {
    return this.run(a, async (tx) => {
      const rows = (
        await tx.execute<{ id: string; isDefault: boolean }>(sql`
          select id, is_default as "isDefault" from org_payment_details for update`)
      ).rows;
      const it = rows.find((r) => r.id === id);
      if (!it) throw new AppError('RESOURCE_NOT_FOUND');
      if (it.isDefault && rows.length > 1) throw new AppError('ORG_DEFAULT_PAYMENT_IN_USE');
      await tx.execute(sql`delete from org_payment_details where id = ${id}`);
      await this.auditPayment(tx, a, 'organization.payment_detail_deleted', id);
    });
  }

  makeDefaultPayment(a: Actor, id: string) {
    return this.run(a, async (tx) => {
      await this.paymentExists(tx, id);
      await tx.execute(
        sql`update org_payment_details set is_default = false where is_default and id <> ${id}`,
      );
      await tx.execute(sql`update org_payment_details set is_default = true where id = ${id}`);
      await this.auditPayment(tx, a, 'organization.payment_detail_default', id);
    });
  }

  /**
   * Points an institute (or one of its campuses) at a payment entry. null = the organization default
   * for an institute, the institute's entry for a campus.
   */
  assignPayment(a: Actor, institutionId: string, campusId: string | null, detailId: string | null) {
    return this.run(a, async (tx) => {
      if (detailId) await this.paymentExists(tx, detailId);
      await this.switchTo(tx, institutionId);
      if (campusId) {
        const r = await tx.execute(sql`
          update campuses set payment_detail_id = ${detailId} where id = ${campusId} returning 1`);
        if (!r.rows.length) throw new AppError('RESOURCE_NOT_FOUND');
      } else
        await tx.execute(sql`
          insert into institution_settings (institution_id, payment_detail_id)
          values (${institutionId}, ${detailId})
          on conflict (institution_id) do update set payment_detail_id = excluded.payment_detail_id,
            updated_at = now()`);
      await recordAudit(tx, {
        institutionId,
        actorUserId: a.userId,
        action: 'organization.payment_detail_assigned',
        entityType: campusId ? 'campus' : 'institution',
        entityId: campusId ?? institutionId,
        meta: { detailId },
      });
    });
  }

  /** Row-level security limits the lookup to the caller's organization. */
  private async paymentExists(tx: Tx, id: string) {
    const r = await tx.execute(sql`select 1 from org_payment_details where id = ${id}`);
    if (!r.rows.length) throw new AppError('RESOURCE_NOT_FOUND');
  }

  private auditPayment(tx: Tx, a: Actor, action: string, id: string, kind?: string) {
    return recordAudit(tx, {
      institutionId: a.institutionId,
      actorUserId: a.userId,
      action,
      entityType: 'org_payment_detail',
      entityId: id,
      meta: kind ? { kind } : undefined,
    });
  }

  /** Institutes the user can switch to: their own active memberships (any organization). */
  memberships(userId: string) {
    return this.tenancy.listActiveMemberships(userId);
  }
}
