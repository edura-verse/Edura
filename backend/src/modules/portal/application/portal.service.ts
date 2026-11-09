import { createHash, randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { SecretBox } from '../../../platform/crypto/secretbox.js';
import type { Db, Tx } from '../../../platform/db/db.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { dummyHash, verifyPassword } from '../../identity/application/password.js';
import { verifyTotp } from '../../identity/application/totp.js';
import { activateQuote, deletePendingStudent } from '../../quotes/application/accounts.js';
import { quoteLinesOf, shapeQuote } from '../../quotes/application/quotes.service.js';

export interface Staff {
  id: string;
  email: string;
  name: string;
}

const SESSION_HOURS = 8;
const MAX_FAILURES = 5;
const LOCK_MINUTES = 15;
export const sha256 = (t: string) => createHash('sha256').update(t).digest('hex');

// Quotes that have reached Edura: sent on by the super admin, approved, or returned by Edura.
const AT_EDURA = sql`(q.status in ('submitted', 'approved') or (q.status = 'returned' and q.returned_by = 'edura'))`;
const PORTAL_SELECT = sql`
  select q.id, q.number, q.status, q.campus_id, c.name as campus, q.enrollment_minor, q.monthly_minor,
    q.priced_on::text, q.created_at::text, u.display_name as created_by_name, q.returned_reason,
    q.returned_by, q.payment_reference, q.decided_at::text, q.institution_id,
    i.legal_name as institution, i.slug as school_code,
    (select count(*)::int from quote_lines l where l.quote_id = q.id) as students
  from quotes q
  join institutions i on i.id = q.institution_id
  join campuses c on c.institution_id = q.institution_id and c.id = q.campus_id
  join users u on u.id = q.created_by`;

type PortalRow = Parameters<typeof shapeQuote>[0] & {
  institution_id: string;
  institution: string;
  school_code: string;
};
const shape = (x: PortalRow) => ({
  ...shapeQuote(x),
  institutionId: x.institution_id,
  institution: x.institution,
  schoolCode: x.school_code,
});

/**
 * Edura's internal portal (spec 2026-11-09). Runs only in the portal process, the one holding the
 * platform database role; every call goes through Db.withPlatform, which writes platform_audit_log.
 */
export class PortalService {
  constructor(
    private readonly db: Db,
    private readonly box: SecretBox,
  ) {}

  private as<T>(
    staff: Staff | string,
    action: string,
    fn: (tx: Tx) => Promise<T>,
    target?: string,
  ) {
    const actor = typeof staff === 'string' ? staff : staff.email;
    return this.db.withPlatform(
      { actor, action, reason: 'internal portal', targetInstitutionId: target },
      fn,
    );
  }

  /** Password + authenticator code. Five failures lock the account for 15 minutes. */
  async login(email: string, password: string, code: string, meta: { ip: string; ua?: string }) {
    const e = email.trim().toLowerCase();
    const [s] = await this.as(
      e,
      'portal.login_attempt',
      async (tx) =>
        (
          await tx.execute<{
            id: string;
            password_hash: string;
            totp_secret_enc: string;
            last_used_step: number;
            locked: boolean;
            status: string;
          }>(sql`
          select id, password_hash, totp_secret_enc, last_used_step, status,
            coalesce(locked_until > now(), false) as locked
          from platform_staff where email = ${e}`)
        ).rows,
    );
    if (!s) {
      await verifyPassword(await dummyHash(), password); // same timing as a real account
      throw new AppError('AUTH_INVALID_CREDENTIALS');
    }
    if (s.locked) throw new AppError('RATE_LIMITED', undefined, LOCK_MINUTES * 60);
    const passwordOk = await verifyPassword(s.password_hash, password);
    const step = passwordOk
      ? verifyTotp(this.box.decrypt(s.totp_secret_enc, s.id), code, Date.now(), s.last_used_step)
      : null;
    if (!passwordOk || step === null || s.status !== 'active') {
      // Counted in its own transaction, so the failure is kept although the request fails.
      await this.as(e, 'portal.login_failed', (tx) =>
        tx.execute(sql`
          update platform_staff set
            failed_attempts = case when failed_attempts + 1 >= ${MAX_FAILURES} then 0 else failed_attempts + 1 end,
            locked_until = case when failed_attempts + 1 >= ${MAX_FAILURES}
              then now() + make_interval(mins => ${LOCK_MINUTES}) else locked_until end
          where id = ${s.id}`),
      );
      throw new AppError('AUTH_INVALID_CREDENTIALS');
    }
    const token = randomBytes(32).toString('base64url');
    await this.as(e, 'portal.login', async (tx) => {
      await tx.execute(sql`
        update platform_staff set failed_attempts = 0, locked_until = null, last_used_step = ${step}
        where id = ${s.id}`);
      await tx.execute(sql`
        insert into platform_sessions (staff_id, token_hash, expires_at, ip, user_agent)
        values (${s.id}, ${sha256(token)}, now() + make_interval(hours => ${SESSION_HOURS}), ${meta.ip}, ${meta.ua ?? null})`);
    });
    return { token, maxAgeS: SESSION_HOURS * 3600 };
  }

  /** The signed-in staff member for a session cookie, or null. */
  async session(token: string | undefined): Promise<Staff | null> {
    if (!token) return null;
    const [r] = await this.as(
      'session',
      'portal.session_check',
      async (tx) =>
        (
          await tx.execute<{ id: string; email: string; display_name: string }>(sql`
          select st.id, st.email, st.display_name from platform_sessions se
          join platform_staff st on st.id = se.staff_id
          where se.token_hash = ${sha256(token)} and se.revoked_at is null and se.expires_at > now()
            and st.status = 'active'`)
        ).rows,
    );
    return r ? { id: r.id, email: r.email, name: r.display_name } : null;
  }

  logout(token: string) {
    return this.as('session', 'portal.logout', (tx) =>
      tx.execute(
        sql`update platform_sessions set revoked_at = now() where token_hash = ${sha256(token)}`,
      ),
    );
  }

  listQuotes(staff: Staff, status?: string) {
    return this.as(staff, 'portal.quotes_listed', async (tx) =>
      (
        await tx.execute<PortalRow>(sql`${PORTAL_SELECT}
          where ${AT_EDURA} ${status ? sql`and q.status = ${status}` : sql``}
          order by (q.status = 'submitted') desc, q.updated_at desc`)
      ).rows.map(shape),
    );
  }

  getQuote(staff: Staff, id: string) {
    return this.as(staff, 'portal.quote_viewed', async (tx) => {
      const [q] = (
        await tx.execute<PortalRow>(sql`${PORTAL_SELECT} where q.id = ${id} and ${AT_EDURA}`)
      ).rows;
      if (!q) throw new AppError('RESOURCE_NOT_FOUND');
      return { ...shape(q), lines: await quoteLinesOf(tx, id) };
    });
  }

  /** Payment received: the students and their guardians become active. Approving twice is a no-op. */
  async approve(staff: Staff, id: string, input: { paymentReference: string; note?: string }) {
    const q = await this.locked(staff, id);
    return this.as(
      staff,
      'portal.quote_approved',
      async (tx) => {
        const [row] = (
          await tx.execute<{ status: string }>(
            sql`select status from quotes where id = ${id} for update`,
          )
        ).rows;
        if (row?.status === 'approved') return { activated: 0 };
        if (row?.status !== 'submitted') throw new AppError('RESOURCE_NOT_FOUND');
        const activated = await activateQuote(tx, q.institutionId, id);
        await tx.execute(sql`
          update quotes set status = 'approved', decided_at = now(), decided_by = ${staff.email},
            payment_reference = ${input.paymentReference}, payment_note = ${input.note ?? null}, updated_at = now()
          where id = ${id}`);
        return { activated };
      },
      q.institutionId,
    );
  }

  async sendBack(staff: Staff, id: string, reason: string) {
    const q = await this.locked(staff, id);
    await this.as(
      staff,
      'portal.quote_returned',
      async (tx) => {
        const r = await tx.execute(sql`
          update quotes set status = 'returned', returned_by = 'edura', returned_reason = ${reason}, updated_at = now()
          where id = ${id} and status = 'submitted' returning id`);
        if (!r.rows.length) throw new AppError('QUOTE_LOCKED');
      },
      q.institutionId,
    );
  }

  /** Deletes a quote that is not approved, with its pending students. */
  async remove(staff: Staff, id: string) {
    const q = await this.locked(staff, id);
    await this.as(
      staff,
      'portal.quote_deleted',
      async (tx) => {
        const [row] = (
          await tx.execute<{ status: string }>(
            sql`select status from quotes where id = ${id} for update`,
          )
        ).rows;
        if (!row) throw new AppError('RESOURCE_NOT_FOUND');
        if (row.status === 'approved') throw new AppError('QUOTE_LOCKED');
        for (const l of await quoteLinesOf(tx, id))
          await deletePendingStudent(tx, q.institutionId, l.userId);
        await tx.execute(sql`delete from quotes where id = ${id}`);
      },
      q.institutionId,
    );
  }

  /** The quote's organization; approved quotes are locked for every change. */
  private async locked(staff: Staff, id: string) {
    const q = await this.getQuote(staff, id);
    if (q.status === 'approved') throw new AppError('QUOTE_LOCKED');
    return q;
  }

  settings(staff: Staff) {
    return this.as(staff, 'portal.settings_viewed', async (tx) => {
      const [s] = (
        await tx.execute<{
          payment_contact: string | null;
          payment_instructions: string | null;
          payment_qr: string | null;
          updated_at: string;
          updated_by: string | null;
        }>(sql`select payment_contact, payment_instructions, payment_qr, updated_at::text, updated_by
               from platform_settings where id = 1`)
      ).rows;
      return {
        paymentContact: s?.payment_contact ?? null,
        paymentInstructions: s?.payment_instructions ?? null,
        paymentQr: s?.payment_qr ?? null,
        updatedAt: s?.updated_at ?? null,
        updatedBy: s?.updated_by ?? null,
      };
    });
  }

  saveSettings(
    staff: Staff,
    input: {
      paymentContact?: string | null;
      paymentInstructions?: string | null;
      paymentQr?: string | null;
    },
  ) {
    return this.as(staff, 'portal.settings_saved', (tx) =>
      tx.execute(sql`
        insert into platform_settings (id, payment_contact, payment_instructions, payment_qr, updated_at, updated_by)
        values (1, ${input.paymentContact ?? null}, ${input.paymentInstructions ?? null}, ${input.paymentQr ?? null}, now(), ${staff.email})
        on conflict (id) do update set
          payment_contact = excluded.payment_contact,
          payment_instructions = excluded.payment_instructions,
          payment_qr = ${input.paymentQr === undefined ? sql`platform_settings.payment_qr` : sql`excluded.payment_qr`},
          updated_at = now(), updated_by = excluded.updated_by`),
    );
  }
}
