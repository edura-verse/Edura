import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { recordAudit } from '../../../platform/audit/audit.js';
import { changes, customChanges } from '../../../platform/audit/describe.js';
import { auditLog } from '../../../platform/audit/schema.js';
import { ROLE_TEMPLATES } from '../../../platform/authz/permissions.js';
import { membershipRoles, rolePermissions, roles } from '../../../platform/authz/schema.js';
import { SecretBox } from '../../../platform/crypto/secretbox.js';
import { Db, type Tx } from '../../../platform/db/db.js';
import { memberInScope, roleApplies } from '../../../platform/db/tenant-service.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { FILE_STORE, type FileStore } from '../../../platform/storage/storage.js';
import { currentSessionId } from '../../academics/application/academics.service.js';
import {
  assertHeadroom,
  assertRoomToRestore,
  trialPlacesLeft,
} from '../../billing/application/billing.service.js';
import { toInternational } from '../../communications/domain/phone.js';
import {
  generateTempPassword,
  hashPassword,
  hashPasswordBulk,
  hashTempPassword,
} from '../../identity/application/password.js';
import { credentials, sessions, users } from '../../identity/infrastructure/schema.js';
import { emitEvent, emitEvents } from '../../integrations/application/webhooks.js';
import { activateTrialStudents, deletePendingStudent } from '../../quotes/application/accounts.js';
import { ensureTemplateRole } from '../../tenancy/application/tenancy.service.js';
import { campuses, memberships } from '../../tenancy/infrastructure/schema.js';
import { cleanCustom, loadFields } from '../domain/custom-fields.js';
import {
  guardianLinks,
  guardians,
  loginIdentifiers,
  staffProfiles,
  staffSubjects,
  students,
} from '../infrastructure/schema.js';

export type { Actor } from '../../../platform/authz/actor.js';

export interface NewStudent {
  name: string;
  /** The student's own, if the school knows them: confirmed by the student at first sign-in. */
  email?: string;
  phone?: string;
  username: string;
  guardian: { name?: string; email?: string; phone?: string };
  /** Class and roll no. for the class's academic year; applied when the student is activated. */
  placement?: { classId: string; rollNo: string };
  /** Values of the school's custom fields (checked against its definitions). */
  custom?: Record<string, unknown>;
}

/** One checked row of a bulk student import (spec 2026-12-15 §4.4). */
export interface BatchRow {
  row: number;
  name: string;
  username: string;
  campusId: string;
  placement: { classId: string; sessionId: string; rollNo: string } | null;
  profile: Partial<Omit<typeof students.$inferInsert, 'institutionId' | 'userId' | 'createdAt'>>;
  /** Siblings share a key (their guardian's email); a username parent's key is unique to the row. */
  parent:
    | { kind: 'existing'; userId: string }
    | {
        kind: 'new';
        key: string;
        name: string;
        email: string | null;
        username: string | null;
        phone: string | null;
      };
}
export interface BatchMade {
  row: number;
  userId: string;
  tempPassword: string;
  parentTempPassword: string | null;
  /** Enrolled free under the trial: active already, no quote needed. */
  free: boolean;
}

const CHUNK = 500; // rows per INSERT: well under Postgres's 65,535 parameters
const chunks = <T>(xs: T[]) =>
  Array.from({ length: Math.ceil(xs.length / CHUNK) }, (_, i) =>
    xs.slice(i * CHUNK, (i + 1) * CHUNK),
  );

/** Employment details, asked when a staff member is added and editable afterwards. */
export type StaffDetails = Partial<
  Omit<typeof staffProfiles.$inferInsert, 'institutionId' | 'userId' | 'archivedAt'>
> & { subjectIds?: string[] };

import { type Actor, tenantCtx } from '../../../platform/authz/actor.js';

/** Student contact fields stored sealed: shown as "changed" in the audit log, never with their value. */
const SEALED_STUDENT: ('phone' | 'address' | 'emergencyName' | 'emergencyPhone')[] = [
  'phone',
  'address',
  'emergencyName',
  'emergencyPhone',
];

/** "Tariq Ahmed" -> "tariq.ahmed": short enough to take a number after it. */
export function staffBase(name: string): string {
  const base = name
    .normalize('NFKD')
    .toLowerCase()
    .replace(/\p{M}/gu, '')
    .replace(/[^a-z0-9]+/g, '.')
    .replace(/^\.+/, '')
    .slice(0, 24)
    .replace(/\.+$/, '');
  return base.length < 3 ? 'staff' : base;
}

/** A staff member added without an email signs in with their organization code and a username. */
export async function giveStaffUsername(
  tx: Tx,
  institutionId: string,
  userId: string,
  name: string,
): Promise<string> {
  const base = staffBase(name);
  const taken = await tx
    .select({ username: loginIdentifiers.username })
    .from(loginIdentifiers)
    .where(sql`${loginIdentifiers.username} like ${`${base}%`}`);
  const used = new Set(taken.map((t) => t.username));
  let username = base;
  for (let n = 2; used.has(username); n++) username = `${base}${n}`;
  await tx.insert(loginIdentifiers).values({ institutionId, userId, username });
  return username;
}

@Injectable()
export class PeopleService {
  private key?: Buffer;
  /** Key of the temporary-password hash (spec 2026-12-15 §3). */
  get tempKey(): Buffer {
    this.key ??= this.box.derive('temp-password:v1');
    return this.key;
  }

  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(SecretBox) private readonly box: SecretBox,
    @Inject(FILE_STORE) private readonly store: FileStore | null,
  ) {}

  /** Contact fields are encrypted at rest, per institution and person (SecretBox.sealPii). */
  private seal<T extends Record<string, unknown>>(
    a: Actor,
    userId: string,
    input: T,
    keys: (keyof T)[],
  ): T {
    const out = { ...input };
    for (const k of keys)
      if (k in out)
        out[k] = this.box.sealPii(out[k] as string | null, a.institutionId, userId) as T[keyof T];
    return out;
  }

  /** `input` merged over what is stored, checked against the school's field definitions. */
  private async mergeCustom(
    tx: Tx,
    audience: 'student' | 'staff',
    before: unknown,
    input: unknown,
  ) {
    return cleanCustom(
      await loadFields(tx, audience, true),
      (before ?? {}) as Record<string, unknown>,
      input as Record<string, unknown>,
      // Required is enforced by the web forms, so imports and the API never break on it.
      { enforceRequired: false },
    );
  }

  /** A stored row with its sealed fields opened, so the audit log can tell what really changed. */
  private opened(a: Actor, userId: string, row: object | undefined, keys: string[]) {
    const out: Record<string, unknown> = { ...row };
    for (const k of keys)
      out[k] = this.box.openPii(out[k] as string | null | undefined, a.institutionId, userId);
    return out;
  }

  private async nameOf(tx: Tx, userId: string) {
    const [u] = await tx
      .select({ name: users.displayName })
      .from(users)
      .where(eq(users.id, userId));
    return u?.name ?? '';
  }

  listStaff(a: Actor, opts: { archived?: boolean } = {}) {
    return this.db.withTenant(tenantCtx(a), async (tx) => {
      const r = await tx.execute<{
        membership_id: string;
        user_id: string;
        name: string;
        email: string | null;
        username: string | null;
        status: string;
        role: string;
        employee_id: string | null;
        designation: string | null;
        department: string | null;
        phone: string | null;
        qualifications: string | null;
        joined_on: string | null;
        archived_at: string | null;
        salary_minor: number | null;
        specialization: string | null;
        custom: Record<string, unknown>;
        subjects: { id: string; name: string }[];
        campus_ids: (string | null)[];
        is_teacher: boolean;
      }>(sql`
        select * from (
          -- One row per person (their most senior role here), even when they hold roles in
          -- several campuses or several roles in one.
          select distinct on (m.id) m.id as membership_id, m.user_id, u.display_name as name,
            coalesce(u.email, u.contact_email) as email, li.username, m.status, r.key as role,
            p.employee_id, p.designation, p.department, p.phone, p.qualifications, p.joined_on::text, p.archived_at::text,
            p.salary_minor, p.specialization, coalesce(p.custom, '{}'::jsonb) as custom,
            (select coalesce(json_agg(json_build_object('id', s.id, 'name', s.name) order by s.name), '[]')
               from staff_subjects ss join subjects s on s.id = ss.subject_id
               where ss.institution_id = m.institution_id and ss.user_id = m.user_id) as subjects,
            -- Where their staff roles apply; NULL = every campus (an org-wide role).
            (select array_agg(distinct mr2.campus_id) from membership_roles mr2
               join roles r2 on r2.id = mr2.role_id and r2.institution_id = mr2.institution_id
               where mr2.membership_id = m.id and r2.key not in ('student', 'guardian')) as campus_ids,
            -- Holds the teacher role, even when a more senior role is the one shown (campus admin + teacher).
            exists (select 1 from membership_roles mr3
               join roles r3 on r3.id = mr3.role_id and r3.institution_id = mr3.institution_id
               where mr3.membership_id = m.id and r3.key = 'teacher' and ${roleApplies('mr3')}) as is_teacher
          from memberships m
          join users u on u.id = m.user_id
          join membership_roles mr on mr.membership_id = m.id and ${roleApplies('mr')}
          join roles r on r.id = mr.role_id and r.institution_id = m.institution_id
          left join staff_profiles p on p.institution_id = m.institution_id and p.user_id = m.user_id
          left join login_identifiers li on li.institution_id = m.institution_id and li.user_id = m.user_id
          where r.key not in ('student', 'guardian') and ((p.archived_at is not null) = ${Boolean(opts.archived)})
            and ${memberInScope('m')}
          order by m.id, r.key = 'owner' desc, r.key = 'campus_admin' desc, r.key = 'administrator' desc, r.key
        ) x
        order by role = 'owner' desc, name`);
      return r.rows.map((x) => ({
        membershipId: x.membership_id,
        userId: x.user_id,
        name: x.name,
        email: x.email,
        username: x.username,
        status: x.status,
        role: x.role,
        employeeId: x.employee_id,
        designation: x.designation,
        department: x.department,
        phone: this.box.openPii(x.phone, a.institutionId, x.user_id),
        qualifications: x.qualifications,
        joinedOn: x.joined_on,
        archivedAt: x.archived_at,
        salaryMinor: x.salary_minor,
        specialization: x.specialization,
        custom: x.custom,
        subjects: x.subjects,
        campusIds: x.campus_ids,
        isTeacher: x.is_teacher,
      }));
    });
  }

  /** Employment details (admin-edited; the account itself is created by addTeacher/addStaff). */
  updateStaffProfile(a: Actor, userId: string, input: StaffDetails) {
    return this.db.withTenant(tenantCtx(a), async (tx) => {
      const [m] = await tx
        .select({ id: memberships.id })
        .from(memberships)
        .where(and(eq(memberships.userId, userId), memberInScope('memberships')));
      if (!m) throw new AppError('RESOURCE_NOT_FOUND');
      const { subjectIds, custom, ...fields } = input;
      const subjectNames = async () =>
        (
          await tx.execute<{ name: string }>(
            sql`select s.name from staff_subjects ss join subjects s on s.id = ss.subject_id where ss.user_id = ${userId} order by s.name`,
          )
        ).rows
          .map((x) => x.name)
          .join(', ');
      const [was] = await tx.select().from(staffProfiles).where(eq(staffProfiles.userId, userId));
      const subjectsWas = subjectIds ? await subjectNames() : '';
      await this.saveStaffDetails(tx, a, userId, input);
      const [now] =
        custom !== undefined
          ? await tx
              .select({ custom: staffProfiles.custom })
              .from(staffProfiles)
              .where(eq(staffProfiles.userId, userId))
          : [];
      const diff = {
        ...(now ? customChanges(was?.custom, now.custom) : {}),
        ...changes(this.opened(a, userId, was, ['phone']), fields, {
          secret: ['phone', 'salaryMinor'],
        }),
        ...(subjectIds
          ? changes({ subjects: subjectsWas }, { subjects: await subjectNames() })
          : {}),
      };
      if (Object.keys(diff).length)
        await recordAudit(tx, {
          institutionId: a.institutionId,
          actorUserId: a.userId,
          action: 'people.staff_profile_updated',
          entityType: 'user',
          entityId: userId,
          meta: { name: await this.nameOf(tx, userId), changes: diff },
        });
    });
  }

  /** Student details beyond the account: admission number, birth date, contacts. */
  updateStudentProfile(
    a: Actor,
    userId: string,
    input: Partial<Omit<typeof students.$inferInsert, 'institutionId' | 'userId' | 'createdAt'>>,
  ) {
    return this.db.withTenant(tenantCtx(a), async (tx) => {
      if (!Object.keys(input).length) return;
      const [was] = await tx.select().from(students).where(eq(students.userId, userId));
      const patch = { ...input };
      if (input.custom !== undefined)
        patch.custom = await this.mergeCustom(tx, 'student', was?.custom, input.custom);
      const r = await tx
        .update(students)
        .set(this.seal(a, userId, patch, SEALED_STUDENT))
        .where(eq(students.userId, userId))
        .returning({ userId: students.userId });
      if (!r.length) throw new AppError('RESOURCE_NOT_FOUND');
      await this.unconfirmIfChanged(tx, userId, input.phone);
      const { custom, ...plain } = patch;
      const diff = {
        ...changes(this.opened(a, userId, was, SEALED_STUDENT), plain, { secret: SEALED_STUDENT }),
        ...(custom !== undefined ? customChanges(was?.custom, custom) : {}),
      };
      if (Object.keys(diff).length) {
        await emitEvent(tx, a.institutionId, 'student.updated', { id: userId });
        await recordAudit(tx, {
          institutionId: a.institutionId,
          actorUserId: a.userId,
          action: 'people.student_profile_updated',
          entityType: 'user',
          entityId: userId,
          meta: { name: await this.nameOf(tx, userId), changes: diff },
        });
      }
    });
  }

  /**
   * Archive keeps every academic and financial record; the person simply cannot sign in until restored.
   * Owners, and anyone above the actor (assertNotAbove), cannot be archived. Sessions are revoked immediately.
   */
  setArchived(
    a: Actor,
    held: ReadonlySet<string>,
    kind: 'student' | 'staff',
    userId: string,
    archived: boolean,
  ) {
    return this.db
      .withTenant(tenantCtx(a), async (tx) => {
        const [m] = await tx
          .select({ id: memberships.id, status: memberships.status })
          .from(memberships)
          .where(and(eq(memberships.userId, userId), memberInScope('memberships')));
        if (!m) throw new AppError('RESOURCE_NOT_FOUND');
        if (userId === a.userId || (await assertNotAbove(tx, a, m.id, held)))
          throw new AppError('AUTHZ_PERMISSION_DENIED');
        // Only an active member is suspended. Someone still waiting for payment approval stays
        // pending, so restoring them cannot skip the approval.
        if (archived) {
          if (m.status === 'active')
            await tx.execute(sql`update memberships set status = 'suspended' where id = ${m.id}`);
        } else if (m.status === 'suspended') {
          // os-s3: someone who left through HR's exit workflow comes back only through Rehire.
          const left = await tx.execute(
            sql`select 1 from hr_employment where user_id = ${userId} and status = 'exited'`,
          );
          if (left.rows.length) throw new AppError('HR_EXITED_USE_REHIRE');
          await assertRoomToRestore(tx, a.institutionId, m.id);
          await tx.execute(sql`update memberships set status = 'active' where id = ${m.id}`);
        }
        const at = archived ? new Date() : null;
        // Spec 2026-12-05: face data goes when the person leaves; they are then recorded by hand.
        const facePhoto = archived
          ? (
              await tx.execute<{ k: string | null }>(
                sql`delete from staff_faces where user_id = ${userId} returning photo_key as k`,
              )
            ).rows[0]?.k
          : undefined;
        if (kind === 'student') {
          await tx.update(students).set({ archivedAt: at }).where(eq(students.userId, userId));
        } else {
          await tx
            .insert(staffProfiles)
            .values({ institutionId: a.institutionId, userId, archivedAt: at })
            .onConflictDoUpdate({
              target: [staffProfiles.institutionId, staffProfiles.userId],
              set: { archivedAt: at },
            });
        }
        await recordAudit(tx, {
          institutionId: a.institutionId,
          actorUserId: a.userId,
          action: archived ? 'people.archived' : 'people.restored',
          entityType: 'user',
          entityId: userId,
          meta: { kind },
        });
        if (kind === 'student')
          await emitEvent(tx, a.institutionId, archived ? 'student.archived' : 'student.updated', {
            id: userId,
          });
        return { id: m.id, archived, facePhoto };
      })
      .then(async ({ facePhoto, ...r }) => {
        if (facePhoto && this.store) await this.store.delete(facePhoto).catch(() => undefined);
        if (archived) {
          await this.db.global((tx) =>
            tx
              .update(sessions)
              .set({ revokedAt: new Date(), revokedReason: 'archived' })
              // Only sessions in THIS institution: archiving here must not sign them out elsewhere.
              .where(
                and(
                  eq(sessions.userId, userId),
                  eq(sessions.activeInstitutionId, a.institutionId),
                  sql`${sessions.revokedAt} is null`,
                ),
              ),
          );
        }
        return r;
      });
  }

  /** Staff of any role (teacher, accountant, librarian, principal, administrator). Template roles are created on first use. */
  /** Upserts the profile (phone sealed) and, when given, replaces the subjects they teach. */
  private async saveStaffDetails(tx: Tx, a: Actor, userId: string, input: StaffDetails) {
    const { subjectIds, ...rest } = input;
    if (rest.custom !== undefined) {
      const [cur] = await tx
        .select({ custom: staffProfiles.custom })
        .from(staffProfiles)
        .where(eq(staffProfiles.userId, userId));
      rest.custom = await this.mergeCustom(tx, 'staff', cur?.custom, rest.custom);
    }
    await this.unconfirmIfChanged(tx, userId, rest.phone);
    const profile = this.seal(a, userId, rest, ['phone']);
    if (Object.keys(profile).length)
      await tx
        .insert(staffProfiles)
        .values({ institutionId: a.institutionId, userId, ...profile })
        .onConflictDoUpdate({
          target: [staffProfiles.institutionId, staffProfiles.userId],
          set: profile,
        });
    if (subjectIds) {
      await tx.delete(staffSubjects).where(eq(staffSubjects.userId, userId));
      if (subjectIds.length)
        await tx.insert(staffSubjects).values(
          [...new Set(subjectIds)].map((subjectId) => ({
            institutionId: a.institutionId,
            userId,
            subjectId,
          })),
        );
    }
  }

  /** A number the school changes has to be confirmed by its owner again, like a new one. */
  private async unconfirmIfChanged(tx: Tx, userId: string, phone: string | null | undefined) {
    const next = toInternational(phone);
    if (!next) return;
    const [u] = await tx
      .select({ phone: users.contactPhone, confirmed: users.contactPhoneVerifiedAt })
      .from(users)
      .where(eq(users.id, userId));
    if (!u?.confirmed || this.box.openPii(u.phone, 'account', userId) === next) return;
    await tx.update(users).set({ contactPhoneVerifiedAt: null }).where(eq(users.id, userId));
  }

  /**
   * The next automatic employee ID: the organization name's first three letters and a running
   * number (demoschool -> DEM-0001). The lock serialises two additions made at the same moment.
   */
  private async nextEmployeeId(tx: Tx, institutionId: string): Promise<string> {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`employee-id:${institutionId}`}))`,
    );
    // The number pattern uses [0-9], not a backslash-d: inside a JS template string a lone
    // backslash-d becomes a plain "d", so the old pattern never matched and every ID came out 0001.
    const [r] = (
      await tx.execute<{ prefix: string; n: number }>(sql`
        with p as (
          select coalesce(nullif(upper(left(regexp_replace(legal_name, '[^A-Za-z0-9]', '', 'g'), 3)), ''), 'EMP') as prefix
          from institutions where id = ${institutionId})
        select p.prefix, coalesce(max(substring(sp.employee_id from '^' || p.prefix || '-([0-9]+)$')::int), 0) + 1 as n
        from p left join staff_profiles sp on sp.institution_id = ${institutionId}
        group by p.prefix`)
    ).rows;
    if (!r) throw new Error('institution missing');
    return `${r.prefix}-${String(r.n).padStart(4, '0')}`;
  }

  /** A new staff member's profile: an automatic employee ID unless one was given. */
  private async createStaffProfile(tx: Tx, a: Actor, userId: string, details: StaffDetails) {
    const employeeId = details.employeeId || (await this.nextEmployeeId(tx, a.institutionId));
    await this.saveStaffDetails(tx, a, userId, { ...details, employeeId });
    return employeeId;
  }

  async addStaff(
    a: Actor,
    input: { name: string; email?: string; roleKey: string; details?: StaffDetails },
    held: ReadonlySet<string>,
  ) {
    if (input.roleKey === 'teacher') return this.addTeacher(a, input);
    const tpl = ROLE_TEMPLATES.find((t) => t.key === input.roleKey);
    // Not a template: must be one of the institution's own custom roles (checked inside the transaction).
    if (tpl && !tpl.permissions.every((p) => held.has(p)))
      throw new AppError('ROLE_GRANT_EXCEEDS_HELD');
    const email = input.email?.trim().toLowerCase() || null;
    const tempPassword = generateTempPassword();
    const passwordHash = await hashPasswordBulk(tempPassword);
    if (tpl) await ensureTemplateRole(this.db, a.institutionId, a.userId, tpl);
    return this.db.withTenant(tenantCtx(a), async (tx) => {
      if (!tpl) {
        const [role] = await tx
          .select({ id: roles.id, key: roles.key })
          .from(roles)
          .where(eq(roles.key, input.roleKey));
        if (!role || role.key === 'owner')
          throw new AppError('VALIDATION_FAILED', [
            { path: 'roleKey', message: 'unknown staff role' },
          ]);
        const perms = await tx
          .select({ k: rolePermissions.permissionKey })
          .from(rolePermissions)
          .where(eq(rolePermissions.roleId, role.id));
        if (!perms.every((p) => held.has(p.k))) throw new AppError('ROLE_GRANT_EXCEEDS_HELD');
      }
      if (email) await this.assertEmailFree(tx, email);
      const userId = await this.createUser(tx, { name: input.name, email, passwordHash });
      const membershipId = await this.createMembership(tx, a, userId, input.roleKey, 'active');
      const username = email
        ? null
        : await giveStaffUsername(tx, a.institutionId, userId, input.name);
      const employeeId = await this.createStaffProfile(tx, a, userId, input.details ?? {});
      await recordAudit(tx, {
        institutionId: a.institutionId,
        actorUserId: a.userId,
        action: 'people.staff_added',
        entityType: 'membership',
        entityId: membershipId,
        meta: { role: input.roleKey },
      });
      return { membershipId, email, username, tempPassword, employeeId };
    });
  }

  listStudents(a: Actor, opts: { archived?: boolean } = {}) {
    return this.db.withTenant(tenantCtx(a), async (tx) => {
      const r = await tx.execute<{
        membership_id: string;
        user_id: string;
        name: string;
        username: string | null;
        status: string;
        contact_email: string | null;
        admission_no: string | null;
        gender: string | null;
        date_of_birth: string | null;
        phone: string | null;
        address: string | null;
        emergency_name: string | null;
        emergency_phone: string | null;
        archived_at: string | null;
        custom: Record<string, unknown>;
        class_name: string | null;
        section_name: string | null;
        roll_no: string | null;
        campus_id: string;
        quote: { id: string; number: number } | null;
        guardians: {
          userId: string;
          name: string;
          email: string | null;
          phone: string | null;
          username: string | null;
        }[];
      }>(sql`
        select m.id as membership_id, s.user_id, s.campus_id, u.display_name as name, li.username, m.status, u.contact_email,
          (select json_build_object('id', q.id, 'number', q.number) from quote_lines ql
             join quotes q on q.id = ql.quote_id
             where ql.institution_id = s.institution_id and ql.student_user_id = s.user_id) as quote,
          s.admission_no, s.gender, s.date_of_birth::text, s.phone, s.address, s.emergency_name, s.emergency_phone, s.archived_at::text, s.custom,
          coalesce(
            (select c.name from class_enrolments e join academic_sessions x on x.id = e.session_id and x.is_current join classes c on c.id = e.class_id
               where e.student_user_id = s.user_id and e.status = 'enrolled' limit 1),
            (select c.name from classes c where c.id = s.placement_class_id)) as class_name,
          coalesce(
            (select sec.name from class_enrolments e join academic_sessions x on x.id = e.session_id and x.is_current
               join classes c on c.id = e.class_id join sections sec on sec.id = c.section_id
               where e.student_user_id = s.user_id and e.status = 'enrolled' limit 1),
            (select sec.name from classes c join sections sec on sec.id = c.section_id where c.id = s.placement_class_id)) as section_name,
          coalesce(
            (select e.roll_no from class_enrolments e join academic_sessions x on x.id = e.session_id and x.is_current
               where e.student_user_id = s.user_id and e.status = 'enrolled' limit 1),
            s.placement_roll_no) as roll_no,
          coalesce(json_agg(json_build_object('userId', g.user_id, 'name', gu.display_name, 'email', coalesce(gu.email, gu.contact_email), 'phone', g.phone,
              'username', (select gli.username from login_identifiers gli
                 where gli.institution_id = g.institution_id and gli.user_id = g.user_id limit 1)))
            filter (where g.user_id is not null), '[]') as guardians
        from students s
        join memberships m on m.institution_id = s.institution_id and m.user_id = s.user_id
        join users u on u.id = s.user_id
        left join login_identifiers li on li.institution_id = s.institution_id and li.user_id = s.user_id
        left join guardian_links gl on gl.institution_id = s.institution_id and gl.student_user_id = s.user_id
        left join guardians g on g.institution_id = gl.institution_id and g.user_id = gl.guardian_user_id
        left join users gu on gu.id = g.user_id
        where ((s.archived_at is not null) = ${Boolean(opts.archived)})
        group by m.id, s.institution_id, s.user_id, s.campus_id, u.display_name, u.contact_email, li.username, m.status
        order by u.display_name`);
      return r.rows.map((x) => ({
        membershipId: x.membership_id,
        userId: x.user_id,
        name: x.name,
        username: x.username,
        status: x.status,
        contactEmail: x.contact_email,
        admissionNo: x.admission_no,
        gender: x.gender,
        dateOfBirth: x.date_of_birth,
        phone: this.box.openPii(x.phone, a.institutionId, x.user_id),
        address: this.box.openPii(x.address, a.institutionId, x.user_id),
        emergencyName: this.box.openPii(x.emergency_name, a.institutionId, x.user_id),
        emergencyPhone: this.box.openPii(x.emergency_phone, a.institutionId, x.user_id),
        archivedAt: x.archived_at,
        custom: x.custom,
        className: x.class_name,
        sectionName: x.section_name,
        rollNo: x.roll_no,
        campusId: x.campus_id,
        quote: x.quote ? { id: x.quote.id, label: `Q-${x.quote.number}` } : null,
        guardians: x.guardians.map(({ userId, ...g }) => ({
          ...g,
          phone: this.box.openPii(g.phone, a.institutionId, userId),
        })),
      }));
    });
  }

  /** The active students this person may see: themselves (student) or their linked children (guardian). */
  ownedStudents(a: Actor) {
    return this.db.withTenant(tenantCtx(a), async (tx) => {
      const r = await tx.execute<{ user_id: string; name: string }>(sql`
        select s.user_id, u.display_name as name
        from students s
        join users u on u.id = s.user_id
        join memberships m on m.institution_id = s.institution_id and m.user_id = s.user_id and m.status = 'active'
        where s.user_id = ${a.userId}
           or s.user_id in (select gl.student_user_id from guardian_links gl where gl.guardian_user_id = ${a.userId})
        order by u.display_name`);
      return r.rows.map((x) => ({ userId: x.user_id, name: x.name }));
    });
  }

  async addTeacher(a: Actor, input: { name: string; email?: string; details?: StaffDetails }) {
    const email = input.email?.trim().toLowerCase() || null;
    const tempPassword = generateTempPassword();
    const passwordHash = await hashPasswordBulk(tempPassword);
    return this.db.withTenant(tenantCtx(a), async (tx) => {
      // The plan caps teachers (plans.limits.max_teachers).
      await assertHeadroom(tx, a.institutionId, 'teachers');
      if (email) await this.assertEmailFree(tx, email);
      const userId = await this.createUser(tx, { name: input.name, email, passwordHash });
      const membershipId = await this.createMembership(tx, a, userId, 'teacher', 'active');
      const username = email
        ? null
        : await giveStaffUsername(tx, a.institutionId, userId, input.name);
      const employeeId = await this.createStaffProfile(tx, a, userId, input.details ?? {});
      await recordAudit(tx, {
        institutionId: a.institutionId,
        actorUserId: a.userId,
        action: 'people.teacher_added',
        entityType: 'membership',
        entityId: membershipId,
      });
      return { membershipId, email, username, tempPassword, employeeId };
    });
  }

  /**
   * A student needs a guardian. The guardian is looked up by email inside this institution and
   * reused if present (siblings), otherwise created. Both start as pending_payment: they cannot
   * sign in until the quote covering the student is approved.
   */
  async addStudent(a: Actor, input: NewStudent) {
    // A student belongs to exactly one campus (D1): at organization level one must be chosen.
    if (!('campusId' in a.campus)) throw new AppError('CAMPUS_NOT_SELECTED');
    const secrets = await this.studentSecrets();
    return this.db.withTenant(tenantCtx(a), (tx) => this.insertStudent(tx, a, input, secrets));
  }

  /** Temporary passwords for a new student and guardian, with their keyed hashes (fast: spec 2026-12-15 §3). */
  async studentSecrets() {
    const studentPassword = generateTempPassword();
    const guardianPassword = generateTempPassword();
    return {
      studentPassword,
      studentHash: hashTempPassword(this.tempKey, studentPassword),
      guardianPassword,
      guardianHash: hashTempPassword(this.tempKey, guardianPassword),
    };
  }

  /**
   * Creates one pending student (and their guardian, reused by email for siblings) inside the
   * caller's transaction. The actor must be inside the student's campus.
   */
  async insertStudent(
    tx: Tx,
    a: Actor,
    input: NewStudent,
    secrets: Awaited<ReturnType<PeopleService['studentSecrets']>>,
    /** True: stays pending whatever the trial says (the caller decides for its whole order). */
    hold = false,
  ) {
    const username = input.username.trim().toLowerCase();
    const guardianEmail = input.guardian.email?.trim().toLowerCase() || null;
    const { studentPassword, studentHash, guardianPassword, guardianHash } = secrets;
    // The plan caps students (plans.limits.max_students), pending ones included.
    await assertHeadroom(tx, a.institutionId, 'students');
    const free = !hold && (await trialPlacesLeft(tx, a.institutionId)) >= 1;
    {
      const [taken] = await tx
        .select({ id: loginIdentifiers.id })
        .from(loginIdentifiers)
        .where(eq(loginIdentifiers.username, username));
      if (taken) throw new AppError('PEOPLE_USERNAME_TAKEN');
      const placement = input.placement
        ? await this.checkPlacement(tx, a, input.placement)
        : undefined;

      // Siblings share a parent found by email; a parent without an email gets a username.
      const [existing] = guardianEmail
        ? await tx
            .select({ userId: guardians.userId })
            .from(guardians)
            .innerJoin(users, eq(users.id, guardians.userId))
            .where(eq(users.email, guardianEmail))
        : [];
      let guardianUserId = existing?.userId;
      let guardianUsername: string | null = null;
      if (!guardianUserId) {
        if (guardianEmail) await this.assertEmailFree(tx, guardianEmail);
        else {
          const taken = await tx
            .select({ username: loginIdentifiers.username })
            .from(loginIdentifiers)
            .where(sql`${loginIdentifiers.username} like ${`${parentBase(username)}%`}`);
          guardianUsername = parentUsername(username, new Set(taken.map((t) => t.username)));
        }
        guardianUserId = await this.createUser(tx, {
          name: input.guardian.name?.trim() || `Parent of ${input.name.trim()}`,
          email: guardianEmail,
          passwordHash: guardianHash,
        });
        await this.createMembership(tx, a, guardianUserId, 'guardian', 'pending_payment');
        await tx.insert(guardians).values({
          institutionId: a.institutionId,
          userId: guardianUserId,
          phone: input.guardian.phone
            ? this.box.sealPii(input.guardian.phone, a.institutionId, guardianUserId)
            : null,
        });
        if (guardianUsername)
          await tx.insert(loginIdentifiers).values({
            institutionId: a.institutionId,
            userId: guardianUserId,
            username: guardianUsername,
          });
      }

      const studentUserId = await this.createUser(tx, {
        name: input.name,
        email: null,
        passwordHash: studentHash,
      });
      const membershipId = await this.createMembership(
        tx,
        a,
        studentUserId,
        'student',
        'pending_payment',
      );
      await tx
        .insert(loginIdentifiers)
        .values({ institutionId: a.institutionId, userId: studentUserId, username });
      if (input.email)
        await tx
          .update(users)
          .set({ contactEmail: input.email.trim().toLowerCase() })
          .where(eq(users.id, studentUserId));
      await tx.insert(students).values({
        institutionId: a.institutionId,
        userId: studentUserId,
        phone: input.phone ? this.box.sealPii(input.phone, a.institutionId, studentUserId) : null,
        placementSessionId: placement?.sessionId ?? null,
        placementClassId: placement?.classId ?? null,
        placementRollNo: placement?.rollNo ?? null,
        custom: input.custom ? await this.mergeCustom(tx, 'student', {}, input.custom) : {},
      });
      await tx.insert(guardianLinks).values({
        institutionId: a.institutionId,
        guardianUserId,
        studentUserId,
      });
      await recordAudit(tx, {
        institutionId: a.institutionId,
        actorUserId: a.userId,
        action: 'people.student_added',
        entityType: 'membership',
        entityId: membershipId,
      });
      await emitEvent(tx, a.institutionId, 'student.created', {
        id: studentUserId,
        name: input.name,
      });
      if (free) await activateTrialStudents(tx, a.institutionId, [studentUserId]);
      return {
        free,
        membershipId,
        username,
        tempPassword: studentPassword,
        guardian: {
          email: guardianEmail,
          username: guardianUsername,
          existing: Boolean(existing),
          tempPassword: existing ? null : guardianPassword,
        },
        userId: studentUserId,
      };
    }
  }

  /**
   * Adds many pending students (and their new parents) in the caller's transaction with a few
   * multi-row inserts (spec 2026-12-15 §4.4): what insertStudent does per row, for a whole file.
   * The caller has checked every row (usernames, class, seats, roll numbers, emails).
   */
  async insertStudentBatch(tx: Tx, a: Actor, rows: BatchRow[]): Promise<BatchMade[]> {
    if (!rows.length) return [];
    const inst = a.institutionId;
    await assertHeadroom(tx, inst, 'students', rows.length);
    // All or none free: a file that does not fit the places left goes the quote route whole.
    const free = (await trialPlacesLeft(tx, inst)) >= rows.length;
    const roleId = new Map(
      (
        await tx
          .select({ key: roles.key, id: roles.id })
          .from(roles)
          .where(inArray(roles.key, ['student', 'guardian']))
      ).map((r) => [r.key, r.id]),
    );
    const newIds = async (n: number) =>
      (
        await tx.execute<{ id: string }>(
          sql`select uuidv7()::text as id from generate_series(1, ${n})`,
        )
      ).rows.map((r) => r.id);
    type NewParent = Extract<BatchRow['parent'], { kind: 'new' }>;
    const parents = new Map<
      string,
      { userId: string; membershipId: string; password: string; p: NewParent }
    >();
    for (const r of rows)
      if (r.parent.kind === 'new' && !parents.has(r.parent.key))
        parents.set(r.parent.key, {
          userId: '',
          membershipId: '',
          password: generateTempPassword(),
          p: r.parent,
        });
    const total = rows.length + parents.size;
    const [userIds, memberIds] = [await newIds(total), await newIds(total)];
    let k = 0;
    for (const p of parents.values()) {
      p.userId = userIds[k] as string;
      p.membershipId = memberIds[k++] as string;
    }
    const kids = rows.map((r) => ({
      r,
      userId: userIds[k] as string,
      membershipId: memberIds[k++] as string,
      password: generateTempPassword(),
    }));
    const people = [
      ...[...parents.values()].map((p) => ({
        ...p,
        name: p.p.name,
        email: p.p.email,
        role: 'guardian',
      })),
      ...kids.map((s) => ({ ...s, name: s.r.name, email: null, role: 'student' })),
    ];
    for (const c of chunks(people)) {
      await tx
        .insert(users)
        .values(c.map((p) => ({ id: p.userId, email: p.email, displayName: p.name })));
      await tx.insert(credentials).values(
        c.map((p) => ({
          userId: p.userId,
          passwordHash: hashTempPassword(this.tempKey, p.password),
          mustChangePassword: true,
        })),
      );
      await tx.insert(memberships).values(
        c.map((p) => ({
          id: p.membershipId,
          institutionId: inst,
          userId: p.userId,
          status: 'pending_payment' as const,
        })),
      );
      // Students and guardians hold their role with no campus (assignmentCampus).
      await tx.insert(membershipRoles).values(
        c.map((p) => ({
          institutionId: inst,
          membershipId: p.membershipId,
          roleId: roleId.get(p.role) as string,
          campusId: null,
        })),
      );
    }
    const logins = [
      ...[...parents.values()].flatMap((p) =>
        p.p.username ? [{ institutionId: inst, userId: p.userId, username: p.p.username }] : [],
      ),
      ...kids.map((s) => ({ institutionId: inst, userId: s.userId, username: s.r.username })),
    ];
    for (const c of chunks(logins)) await tx.insert(loginIdentifiers).values(c);
    for (const c of chunks([...parents.values()]))
      await tx.insert(guardians).values(
        c.map((p) => ({
          institutionId: inst,
          userId: p.userId,
          phone: p.p.phone ? this.box.sealPii(p.p.phone, inst, p.userId) : null,
        })),
      );
    for (const c of chunks(kids)) {
      const values = [];
      for (const s of c) {
        const { custom, ...profile } = s.r.profile;
        values.push({
          ...this.seal(a, s.userId, profile, SEALED_STUDENT),
          institutionId: inst,
          campusId: s.r.campusId,
          userId: s.userId,
          placementSessionId: s.r.placement?.sessionId ?? null,
          placementClassId: s.r.placement?.classId ?? null,
          placementRollNo: s.r.placement?.rollNo ?? null,
          custom: custom ? await this.mergeCustom(tx, 'student', {}, custom) : {},
        });
      }
      await tx.insert(students).values(values);
      await tx.insert(guardianLinks).values(
        c.map((s) => ({
          institutionId: inst,
          guardianUserId:
            s.r.parent.kind === 'existing'
              ? s.r.parent.userId
              : (parents.get(s.r.parent.key)?.userId as string),
          studentUserId: s.userId,
        })),
      );
      await tx.insert(auditLog).values(
        c.map((s) => ({
          institutionId: inst,
          actorUserId: a.userId,
          action: 'people.student_added',
          entityType: 'membership',
          entityId: s.membershipId,
        })),
      );
    }
    await emitEvents(
      tx,
      inst,
      'student.created',
      kids.map((s) => ({ id: s.userId, name: s.r.name })),
    );
    if (free)
      await activateTrialStudents(
        tx,
        inst,
        kids.map((s) => s.userId),
      );
    return kids.map((s) => ({
      free,
      row: s.r.row,
      userId: s.userId,
      tempPassword: s.password,
      parentTempPassword:
        s.r.parent.kind === 'new' ? (parents.get(s.r.parent.key)?.password ?? null) : null,
    }));
  }

  /**
   * Deletes a student who was never paid for and is on no quote (added before the Student Store).
   * One on a quote is removed from the quote instead, so the quote is re-priced.
   */
  deletePending(a: Actor, userId: string) {
    return this.db.withTenant(tenantCtx(a), async (tx) => {
      const [onQuote] = (
        await tx.execute(sql`select 1 from quote_lines where student_user_id = ${userId}`)
      ).rows;
      if (onQuote) throw new AppError('RESOURCE_CONFLICT');
      const name = await this.nameOf(tx, userId);
      await deletePendingStudent(tx, a.institutionId, userId);
      await recordAudit(tx, {
        institutionId: a.institutionId,
        actorUserId: a.userId,
        action: 'people.pending_student_deleted',
        entityType: 'user',
        entityId: userId,
        meta: { name },
      });
    });
  }

  /**
   * Administrators can reset teachers, students and guardians, never owners or anyone above them
   * (assertNotAbove). An account still pending payment may be reset too: the school can hand out its
   * details early, and it still cannot sign in until approval.
   */
  async resetPassword(a: Actor, held: ReadonlySet<string>, membershipId: string) {
    const userId = await this.db.withTenant(tenantCtx(a), async (tx) => {
      const [m] = await tx
        .select({ userId: memberships.userId })
        .from(memberships)
        .where(and(eq(memberships.id, membershipId), memberInScope('memberships')));
      if (!m) throw new AppError('RESOURCE_NOT_FOUND');
      if (await assertNotAbove(tx, a, membershipId, held))
        throw new AppError('AUTHZ_PERMISSION_DENIED');
      return m.userId;
    });
    // The account must belong to this institution only: a reset must never lock someone out of,
    // or take over, access in another institution.
    const mine = await this.db.withUser(userId, (tx) =>
      tx.select({ id: memberships.id }).from(memberships).where(eq(memberships.userId, userId)),
    );
    if (mine.length !== 1) throw new AppError('AUTHZ_PERMISSION_DENIED');
    const tempPassword = generateTempPassword();
    const passwordHash = await hashPassword(tempPassword);

    await this.db.global(async (tx) => {
      await tx
        .update(credentials)
        .set({ passwordHash, mustChangePassword: true, passwordChangedAt: new Date() })
        .where(eq(credentials.userId, userId));
      await tx
        .update(sessions)
        .set({ revokedAt: new Date(), revokedReason: 'password_reset' })
        .where(and(eq(sessions.userId, userId), sql`${sessions.revokedAt} is null`));
    });
    await this.db.withTenant(tenantCtx(a), (tx) =>
      recordAudit(tx, {
        institutionId: a.institutionId,
        actorUserId: a.userId,
        action: 'people.password_reset',
        entityType: 'membership',
        entityId: membershipId,
      }),
    );
    return { tempPassword, userId };
  }

  /**
   * The class must be in this campus, have room, and the roll no. must be free among the students
   * in it and those already waiting to join it.
   */
  private async checkPlacement(
    tx: Tx,
    a: Actor,
    p: { classId: string; rollNo: string },
  ): Promise<{ classId: string; sessionId: string; rollNo: string }> {
    const rollNo = p.rollNo.trim();
    const [c] = (
      await tx.execute<{ session_id: string | null; capacity: number | null; campus_id: string }>(
        sql`select session_id, capacity, campus_id from classes where id = ${p.classId} for update`,
      )
    ).rows;
    if (!c) throw new AppError('RESOURCE_NOT_FOUND');
    if ('campusId' in a.campus && c.campus_id !== a.campus.campusId)
      throw new AppError('RESOURCE_NOT_FOUND');
    const sessionId = c.session_id ?? (await currentSessionId(tx));
    const [u] = (
      await tx.execute<{ seats: number; clash: boolean }>(sql`
        select
          (select count(*)::int from class_enrolments where class_id = ${p.classId} and session_id = ${sessionId} and status = 'enrolled')
          + (select count(*)::int from students where placement_class_id = ${p.classId} and archived_at is null) as seats,
          exists (select 1 from class_enrolments where class_id = ${p.classId} and session_id = ${sessionId}
                    and status = 'enrolled' and roll_no = ${rollNo})
          or exists (select 1 from students where placement_class_id = ${p.classId} and placement_roll_no = ${rollNo} and archived_at is null) as clash`)
    ).rows;
    if (u?.clash) throw new AppError('ACADEMICS_ROLL_NO_TAKEN');
    if (c.capacity !== null && (u?.seats ?? 0) >= c.capacity)
      throw new AppError('ACADEMICS_CLASS_FULL');
    return { classId: p.classId, sessionId, rollNo };
  }

  private async assertEmailFree(tx: Tx, email: string) {
    const [u] = await tx.select({ id: users.id }).from(users).where(eq(users.email, email));
    if (u) throw new AppError('PEOPLE_EMAIL_IN_USE');
  }

  private async createUser(
    tx: Tx,
    u: { name: string; email: string | null; passwordHash: string },
  ): Promise<string> {
    const [row] = await tx
      .insert(users)
      .values({ email: u.email, displayName: u.name })
      .returning({ id: users.id });
    if (!row) throw new Error('user insert failed');
    await tx
      .insert(credentials)
      .values({ userId: row.id, passwordHash: u.passwordHash, mustChangePassword: true });
    return row.id;
  }

  private async createMembership(
    tx: Tx,
    a: Actor,
    userId: string,
    roleKey: string,
    status: 'active' | 'pending_payment',
  ): Promise<string> {
    const [role] = await tx.select({ id: roles.id }).from(roles).where(eq(roles.key, roleKey));
    if (!role) throw new Error(`system role ${roleKey} missing`);
    const [m] = await tx
      .insert(memberships)
      .values({ institutionId: a.institutionId, userId, status })
      .returning({ id: memberships.id });
    if (!m) throw new Error('membership insert failed');
    // Staff added at organization level with "All campuses" get the role in every active campus,
    // never org-wide (an org-wide role would open organization level to them).
    const everyCampus =
      roleKey !== 'student' && roleKey !== 'guardian' && !('campusId' in a.campus);
    const scopes = everyCampus
      ? (
          await tx.select({ id: campuses.id }).from(campuses).where(eq(campuses.status, 'active'))
        ).map((c) => c.id)
      : [assignmentCampus(a, roleKey)];
    if (!scopes.length) throw new AppError('CAMPUS_NOT_SELECTED');
    await tx.insert(membershipRoles).values(
      scopes.map((campusId) => ({
        institutionId: a.institutionId,
        membershipId: m.id,
        roleId: role.id,
        campusId,
      })),
    );
    return m.id;
  }
}

/** "amna.khan" -> "amna.khan.parent": the stem every parent username of that student starts with. */
export const parentBase = (student: string) =>
  `${student.slice(0, 20).replace(/[._-]+$/, '')}.parent`;

/** "amna.khan" -> "amna.khan.parent", then "amna.khan.parent2", ...; always a valid username (<= 30). */
export function parentUsername(student: string, taken: ReadonlySet<string>): string {
  const base = parentBase(student);
  let u = base;
  for (let n = 2; taken.has(u); n++) u = `${base}${n}`;
  return u;
}

/**
 * Students and guardians are org-level members (their campus comes from the student record);
 * staff roles are given in the campus the administrator is working in (at organization level the
 * add forms pick one: the controller narrows the actor to that campus, see actorIn).
 */
export function assignmentCampus(a: Actor, roleKey: string): string | null {
  if (roleKey === 'student' || roleKey === 'guardian') return null;
  if ('campusId' in a.campus) return a.campus.campusId;
  throw new AppError('CAMPUS_NOT_SELECTED');
}

/**
 * Before resetting, archiving, suspending, re-roling or watching a member: they must not be above
 * the actor. Refused when they hold any permission the actor lacks (`held`), in any campus, or are
 * an Owner and the actor is not. Decided from all their roles, never one joined row. Returns
 * whether the member is an Owner, for actions no one may take on an Owner.
 */
export async function assertNotAbove(
  tx: Tx,
  a: Actor,
  membershipId: string,
  held: ReadonlySet<string>,
): Promise<boolean> {
  const rows = (
    await tx.execute<{ key: string; k: string | null }>(sql`
      select r.key, rp.permission_key as k from membership_roles mr
      join roles r on r.id = mr.role_id and r.institution_id = mr.institution_id
      left join role_permissions rp on rp.role_id = r.id and rp.institution_id = r.institution_id
      where mr.membership_id = ${membershipId}`)
  ).rows;
  if (rows.some((x) => x.k !== null && !held.has(x.k)))
    throw new AppError('AUTHZ_PERMISSION_DENIED');
  const isOwner = rows.some((x) => x.key === 'owner');
  if (isOwner) {
    const me = await tx.execute(sql`
      select 1 from memberships m join membership_roles mr on mr.membership_id = m.id
      join roles r on r.id = mr.role_id and r.institution_id = mr.institution_id
      where m.user_id = ${a.userId} and m.institution_id = ${a.institutionId} and r.key = 'owner'`);
    if (!me.rows.length) throw new AppError('AUTHZ_PERMISSION_DENIED');
  }
  return isOwner;
}
