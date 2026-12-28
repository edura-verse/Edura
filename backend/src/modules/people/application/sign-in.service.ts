import { Inject, Injectable } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { recordAudit } from '../../../platform/audit/audit.js';
import { type Actor, tenantCtx } from '../../../platform/authz/actor.js';
import { EMAIL } from '../../../platform/config/tokens.js';
import { Db, type Tx } from '../../../platform/db/db.js';
import type { EmailPort } from '../../../platform/email/email.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { generateTempPassword, hashTempPassword } from '../../identity/application/password.js';
import { credentials, sessions, users } from '../../identity/infrastructure/schema.js';
import { memberships } from '../../tenancy/infrastructure/schema.js';
import { ContactChangesService } from './contact-changes.service.js';
import { assertNotAbove, PeopleService } from './people.service.js';

/** One line of the sheet a school prints and hands out. */
export interface SignInRow {
  userId: string;
  name: string;
  className: string | null;
  username: string;
  tempPassword: string;
  /** Null when the parent already chose their own password: theirs is left alone. */
  parent: { name: string; login: string; tempPassword: string } | null;
}

interface Found {
  user_id: string;
  membership_id: string;
  name: string;
  username: string;
  class_name: string | null;
  fresh: boolean;
  parent_id: string | null;
  parent_membership_id: string | null;
  parent_name: string | null;
  parent_login: string | null;
  parent_email: string | null;
  parent_fresh: boolean | null;
}

/**
 * Handing sign-in details out again, and correcting a person's name or email. Passwords are stored
 * only as hashes, so "again" always means a new temporary password.
 */
@Injectable()
export class SignInService {
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(PeopleService) private readonly people: PeopleService,
    @Inject(ContactChangesService) private readonly contacts: ContactChangesService,
    @Inject(EMAIL) private readonly email: EmailPort | null,
  ) {}

  /**
   * New temporary passwords, to print, for students who have not yet chosen their own: nobody's
   * working password is ever replaced by a bulk action.
   */
  async sheet(a: Actor, held: ReadonlySet<string>, userIds: string[]): Promise<SignInRow[]> {
    const found = await this.db.withTenant(tenantCtx(a), async (tx) => {
      const rows = await this.students(tx, userIds);
      for (const r of rows) await assertNotAbove(tx, a, r.membership_id, held);
      return rows.filter((r) => r.fresh);
    });
    const out: SignInRow[] = [];
    // Siblings share a parent: one new password, repeated on each child's line.
    const parents = new Map<string, SignInRow['parent']>();
    for (const r of found) {
      if (!(await this.onlyHere(r.user_id))) continue;
      const tempPassword = await this.reissue(r.user_id);
      let parent: SignInRow['parent'] = null;
      if (r.parent_id && r.parent_login && r.parent_fresh) {
        if (!parents.has(r.parent_id))
          parents.set(
            r.parent_id,
            (await this.onlyHere(r.parent_id))
              ? {
                  name: r.parent_name ?? '',
                  login: r.parent_login,
                  tempPassword: await this.reissue(r.parent_id),
                }
              : null,
          );
        parent = parents.get(r.parent_id) ?? null;
      }
      out.push({
        userId: r.user_id,
        name: r.name,
        className: r.class_name,
        username: r.username,
        tempPassword,
        parent,
      });
    }
    await this.audit(a, 'people.sign_in_sheet_made', undefined, { students: out.length });
    return out;
  }

  /** Emails the student's sign-in details to the parent, with a new temporary password. */
  async sendToParent(a: Actor, held: ReadonlySet<string>, userId: string) {
    if (!this.email) throw new AppError('EMAIL_NOT_CONFIGURED');
    const { row, school } = await this.db.withTenant(tenantCtx(a), async (tx) => {
      const [row] = await this.students(tx, [userId]);
      if (!row) throw new AppError('RESOURCE_NOT_FOUND');
      await assertNotAbove(tx, a, row.membership_id, held);
      const [school] = (
        await tx.execute<{ name: string; slug: string }>(sql`
          select coalesce(s.display_name, i.legal_name) as name, i.slug from institutions i
          left join institution_settings s on s.institution_id = i.id
          where i.id = ${a.institutionId}`)
      ).rows;
      return { row, school };
    });
    if (!row.parent_email) throw new AppError('PEOPLE_NO_GUARDIAN_EMAIL');
    if (!(await this.onlyHere(row.user_id))) throw new AppError('AUTHZ_PERMISSION_DENIED');
    // Sent before it is stored: if the email fails, the password they have still works.
    const tempPassword = generateTempPassword();
    try {
      await this.email.send({
        to: row.parent_email,
        subject: `${school?.name ?? 'School'}: sign-in details for ${row.name}`,
        text: [
          `Sign-in details for ${row.name} at ${school?.name ?? 'your school'} (Edura).`,
          '',
          `Organization code: ${school?.slug ?? ''}`,
          `Username: ${row.username}`,
          `Temporary password: ${tempPassword}`,
          '',
          'They choose their own password the first time they sign in.',
          'An earlier password no longer works.',
        ].join('\n'),
      });
    } catch {
      throw new AppError('EMAIL_NOT_SENT');
    }
    await this.setTempPassword(row.user_id, tempPassword);
    await this.audit(a, 'people.sign_in_emailed', userId);
    return { to: row.parent_email };
  }

  /**
   * Corrects a name or email typed wrongly. The email is for the Super Admin only, as approving a
   * person's own change request is; the person then confirms it with a code like any other.
   */
  async correct(
    a: Actor,
    held: ReadonlySet<string>,
    isOwner: boolean,
    userId: string,
    input: { name?: string; email?: string },
  ) {
    if (input.email && (!isOwner || userId === a.userId))
      throw new AppError('AUTHZ_PERMISSION_DENIED');
    await this.db.withTenant(tenantCtx(a), async (tx) => {
      const [m] = await tx
        .select({ id: memberships.id })
        .from(memberships)
        .where(eq(memberships.userId, userId));
      if (!m) throw new AppError('RESOURCE_NOT_FOUND');
      if (userId !== a.userId) await assertNotAbove(tx, a, m.id, held);
    });
    // The name and sign-in email are the account's, shared by every institute it belongs to.
    if (!(await this.onlyHere(userId))) throw new AppError('PEOPLE_ACCOUNT_SHARED');
    const next = input.email?.trim().toLowerCase();
    if (next) {
      const [u] = await this.db.global((tx) =>
        tx
          .select({ email: users.email, contact: users.contactEmail })
          .from(users)
          .where(eq(users.id, userId)),
      );
      // Saving the form with the email untouched must not make the person confirm it again.
      if (next !== (u?.email ?? u?.contact)?.toLowerCase())
        await this.contacts.changeEmail(userId, next);
    }
    if (input.name)
      await this.db.global((tx) =>
        tx
          .update(users)
          .set({ displayName: input.name as string })
          .where(eq(users.id, userId)),
      );
    await this.audit(a, 'people.account_corrected', userId, {
      fields: Object.entries(input)
        .filter(([, v]) => v)
        .map(([k]) => k)
        .join(', '),
    });
  }

  /** The students asked for that are in scope, with the first parent linked to each. */
  private async students(tx: Tx, userIds: string[]): Promise<Found[]> {
    if (!userIds.length) return [];
    const ids = sql.join(
      userIds.map((id) => sql`${id}::uuid`),
      sql`, `,
    );
    return (
      await tx.execute<Found & Record<string, unknown>>(sql`
        select s.user_id, m.id as membership_id, u.display_name as name, li.username,
          coalesce(
            (select c.name || ' · ' || sec.name from class_enrolments e
               join classes c on c.id = e.class_id join sections sec on sec.id = c.section_id
               where e.student_user_id = s.user_id and e.status = 'enrolled'
               order by e.created_at desc limit 1),
            (select c.name || ' · ' || sec.name from classes c
               join sections sec on sec.id = c.section_id
               where c.id = s.placement_class_id)) as class_name,
          cr.must_change_password as fresh,
          p.user_id as parent_id, p.membership_id as parent_membership_id, p.name as parent_name,
          p.login as parent_login, p.email as parent_email, p.fresh as parent_fresh
        from students s
        join memberships m on m.institution_id = s.institution_id and m.user_id = s.user_id
          and m.status in ('active', 'pending_payment')
        join users u on u.id = s.user_id
        join credentials cr on cr.user_id = s.user_id
        join login_identifiers li on li.institution_id = s.institution_id and li.user_id = s.user_id
        left join lateral (
          select gu.id as user_id, gm.id as membership_id, gu.display_name as name,
            coalesce(gu.email, gli.username) as login,
            coalesce(gu.email, gu.contact_email) as email, gcr.must_change_password as fresh
          from guardian_links gl
          join users gu on gu.id = gl.guardian_user_id
          join memberships gm on gm.institution_id = gl.institution_id and gm.user_id = gu.id
          join credentials gcr on gcr.user_id = gu.id
          left join login_identifiers gli on gli.institution_id = gl.institution_id and gli.user_id = gu.id
          where gl.institution_id = s.institution_id and gl.student_user_id = s.user_id
          order by gu.id limit 1) p on true
        where s.user_id in (${ids}) and s.archived_at is null
        order by class_name nulls last, u.display_name`)
    ).rows;
  }

  private async onlyHere(userId: string): Promise<boolean> {
    const mine = await this.db.withUser(userId, (tx) =>
      tx.select({ id: memberships.id }).from(memberships).where(eq(memberships.userId, userId)),
    );
    return mine.length === 1;
  }

  private async reissue(userId: string): Promise<string> {
    const password = generateTempPassword();
    await this.setTempPassword(userId, password);
    return password;
  }

  /** A temporary password, hashed as a new account's is; open sessions end. */
  private async setTempPassword(userId: string, password: string): Promise<void> {
    await this.db.global(async (tx) => {
      await tx
        .update(credentials)
        .set({
          passwordHash: hashTempPassword(this.people.tempKey, password),
          mustChangePassword: true,
          passwordChangedAt: new Date(),
        })
        .where(eq(credentials.userId, userId));
      await tx
        .update(sessions)
        .set({ revokedAt: new Date(), revokedReason: 'password_reset' })
        .where(and(eq(sessions.userId, userId), sql`${sessions.revokedAt} is null`));
    });
  }

  private audit(a: Actor, action: string, entityId?: string, meta?: Record<string, unknown>) {
    return this.db.withTenant(tenantCtx(a), (tx) =>
      recordAudit(tx, {
        institutionId: a.institutionId,
        actorUserId: a.userId,
        action,
        entityType: 'user',
        entityId,
        meta,
      }),
    );
  }
}
