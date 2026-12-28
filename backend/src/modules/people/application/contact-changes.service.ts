import { Inject, Injectable } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { recordAudit } from '../../../platform/audit/audit.js';
import { type Actor, tenantCtx } from '../../../platform/authz/actor.js';
import { SecretBox } from '../../../platform/crypto/secretbox.js';
import { ALL_CAMPUSES, Db } from '../../../platform/db/db.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { notifyUsers } from '../../communications/application/notify.js';
import { toInternational } from '../../communications/domain/phone.js';
import { ContactStateService } from '../../identity/application/contact-state.service.js';
import { users } from '../../identity/infrastructure/schema.js';
import { memberships } from '../../tenancy/infrastructure/schema.js';
import { contactChangeRequests } from '../infrastructure/schema.js';
import { ContactRecordsService } from './contact-records.service.js';

export type ContactField = 'email' | 'phone';

/** The value in the one form it is stored and compared in, or a refusal. */
function clean(field: ContactField, raw: string): string {
  if (field === 'email') return raw.trim().toLowerCase();
  const digits = toInternational(raw);
  if (!digits) throw new AppError('VALIDATION_FAILED');
  return `+${digits}`;
}

/**
 * A wrong email or number that the school typed: the person asks, the Super Admin of the institute
 * approves (correcting it if need be) or declines. An approved value is unconfirmed: the person
 * confirms it with a code like any other.
 */
@Injectable()
export class ContactChangesService {
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(SecretBox) private readonly box: SecretBox,
    @Inject(ContactStateService) private readonly state: ContactStateService,
    @Inject(ContactRecordsService) private readonly records: ContactRecordsService,
  ) {}

  /** Asking again replaces what was asked before. Only a value the school typed needs asking. */
  async request(
    auth: { userId: string; institutionId?: string; campusId: string | null },
    field: ContactField,
    raw: string,
  ): Promise<void> {
    const institutionId = auth.institutionId;
    if (!institutionId) throw new AppError('TENANT_NOT_SELECTED');
    const value = clean(field, raw);
    const current = (await this.state.get(auth))[field];
    if (!current.locked || current.value?.toLowerCase() === value)
      throw new AppError('VALIDATION_FAILED');
    const sealed = this.box.sealPii(value, institutionId, auth.userId);
    await this.db.withTenant(
      { tenantId: institutionId, actorUserId: auth.userId, campus: ALL_CAMPUSES },
      async (tx) => {
        await tx.execute(sql`
          insert into contact_change_requests (institution_id, user_id, field, value)
          values (${institutionId}, ${auth.userId}, ${field}, ${sealed})
          on conflict (institution_id, user_id, field) where status = 'pending'
          do update set value = excluded.value, created_at = now()`);
        await recordAudit(tx, {
          institutionId,
          actorUserId: auth.userId,
          action: 'identity.contact_change_requested',
          entityType: 'user',
          entityId: auth.userId,
          meta: { field },
        });
        const found = await tx.execute<{
          name: string;
          campus: string | null;
          owners: string[];
        }>(sql`
          select (select display_name from users where id = ${auth.userId}) as name,
            coalesce(${auth.campusId}::uuid,
              (select id from campuses order by created_at limit 1)) as campus,
            array(select distinct m.user_id::text from memberships m
              join membership_roles mr on mr.membership_id = m.id
              join roles r on r.id = mr.role_id
              where r.key = 'owner' and r.is_system and m.status = 'active') as owners`);
        const x = found.rows[0];
        if (!x?.campus) return;
        await notifyUsers(tx, institutionId, x.owners, {
          kind: 'contact_change',
          title: 'Contact change requested',
          body: `${x.name} asks to change their ${field === 'email' ? 'email' : 'phone number'}.`,
          link: '/contact-changes',
          campusId: x.campus,
        });
      },
    );
  }

  /** What the person is still waiting for. */
  async pendingOf(auth: {
    userId: string;
    institutionId?: string;
  }): Promise<Record<ContactField, string | null>> {
    const out: Record<ContactField, string | null> = { email: null, phone: null };
    const institutionId = auth.institutionId;
    if (!institutionId) return out;
    const rows = await this.db.withTenant(
      { tenantId: institutionId, actorUserId: auth.userId, campus: ALL_CAMPUSES },
      (tx) =>
        tx
          .select({ field: contactChangeRequests.field, value: contactChangeRequests.value })
          .from(contactChangeRequests)
          .where(
            and(
              eq(contactChangeRequests.userId, auth.userId),
              eq(contactChangeRequests.status, 'pending'),
            ),
          ),
    );
    for (const r of rows)
      out[r.field as ContactField] = this.box.openPii(r.value, institutionId, auth.userId);
    return out;
  }

  /** The Super Admin's list: who asks, what is there now and what they want. */
  async list(actor: Actor) {
    const rows = await this.db.withTenant(tenantCtx(actor), async (tx) => {
      const found = await tx.execute<{
        id: string;
        user_id: string;
        field: ContactField;
        value: string;
        name: string;
        roles: string | null;
        email: string | null;
        requested_at: string;
      }>(sql`
        select q.id, q.user_id, q.field, q.value, u.display_name as name,
          coalesce(u.email, u.contact_email) as email, q.created_at::text as requested_at,
          (select string_agg(distinct r.name, ', ') from memberships m
            join membership_roles mr on mr.membership_id = m.id
            join roles r on r.id = mr.role_id
            where m.user_id = q.user_id) as roles
        from contact_change_requests q join users u on u.id = q.user_id
        where q.status = 'pending' order by q.created_at`);
      return found.rows;
    });
    return Promise.all(
      rows.map(async (r) => ({
        id: r.id,
        userId: r.user_id,
        name: r.name,
        roles: r.roles,
        field: r.field,
        current:
          r.field === 'email'
            ? r.email
            : await this.records.recordPhone(r.user_id, actor.institutionId),
        requested: this.box.openPii(r.value, actor.institutionId, r.user_id),
        requestedAt: r.requested_at,
      })),
    );
  }

  /** `raw` is what the Super Admin approves: what was asked, or their correction of it. */
  async approve(actor: Actor, id: string, raw: string): Promise<void> {
    const request = await this.pending(actor, id);
    const value = clean(request.field, raw);
    if (request.field === 'email') await this.changeEmail(request.userId, value);
    else {
      await this.records.setRecordPhone(request.userId, actor.institutionId, value.slice(1));
      await this.db.global((tx) =>
        tx.update(users).set({ contactPhoneVerifiedAt: null }).where(eq(users.id, request.userId)),
      );
    }
    await this.decide(actor, id, request, 'approved', value);
  }

  async reject(actor: Actor, id: string): Promise<void> {
    await this.decide(actor, id, await this.pending(actor, id), 'rejected');
  }

  private async pending(actor: Actor, id: string) {
    const [row] = await this.db.withTenant(tenantCtx(actor), (tx) =>
      tx
        .select({ userId: contactChangeRequests.userId, field: contactChangeRequests.field })
        .from(contactChangeRequests)
        .where(and(eq(contactChangeRequests.id, id), eq(contactChangeRequests.status, 'pending'))),
    );
    if (!row) throw new AppError('RESOURCE_NOT_FOUND');
    return { userId: row.userId, field: row.field as ContactField };
  }

  /** Also used when the Super Admin corrects a staff member's email (SignInService). */
  async changeEmail(userId: string, value: string): Promise<void> {
    const [u] = await this.db.global((tx) =>
      tx.select({ email: users.email }).from(users).where(eq(users.id, userId)),
    );
    if (!u) throw new AppError('RESOURCE_NOT_FOUND');
    if (u.email === null) {
      await this.db.global((tx) =>
        tx
          .update(users)
          .set({ contactEmail: value, contactEmailVerifiedAt: null })
          .where(eq(users.id, userId)),
      );
      return;
    }
    // A sign-in email is shared by every institute the person belongs to, so (as with a password
    // reset) one institute may change it only when the account is theirs alone.
    const mine = await this.db.withUser(userId, (tx) =>
      tx.select({ id: memberships.id }).from(memberships).where(eq(memberships.userId, userId)),
    );
    if (mine.length !== 1) throw new AppError('PEOPLE_ACCOUNT_SHARED');
    const [taken] = await this.db.global((tx) =>
      tx
        .select({ id: users.id })
        .from(users)
        .where(sql`lower(${users.email}) = ${value} and ${users.id} <> ${userId}`),
    );
    if (taken) throw new AppError('PEOPLE_EMAIL_IN_USE');
    await this.db.global((tx) =>
      tx
        .update(users)
        .set({ email: value, contactEmail: null, contactEmailVerifiedAt: null })
        .where(eq(users.id, userId)),
    );
  }

  private async decide(
    actor: Actor,
    id: string,
    request: { userId: string; field: ContactField },
    status: 'approved' | 'rejected',
    value?: string,
  ): Promise<void> {
    await this.db.withTenant(tenantCtx(actor), async (tx) => {
      await tx
        .update(contactChangeRequests)
        .set({
          status,
          decidedBy: actor.userId,
          decidedAt: new Date(),
          ...(value ? { value: this.box.sealPii(value, actor.institutionId, request.userId) } : {}),
        })
        .where(eq(contactChangeRequests.id, id));
      await recordAudit(tx, {
        institutionId: actor.institutionId,
        actorUserId: actor.userId,
        action: `identity.contact_change_${status}`,
        entityType: 'user',
        entityId: request.userId,
        meta: { field: request.field },
      });
    });
  }
}
