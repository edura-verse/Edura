import {
  createHash,
  createHmac,
  randomBytes,
  randomInt,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
import { sql } from 'drizzle-orm';
import { SecretBox } from '../../../platform/crypto/secretbox.js';
import type { Db, Tx } from '../../../platform/db/db.js';
import type { EmailPort } from '../../../platform/email/email.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { dummyHash, verifyPassword } from '../../identity/application/password.js';
import { base32, newSecret, otpauthUri, verifyTotp } from '../../identity/application/totp.js';
import { activateQuote, releaseStudent } from '../../quotes/application/accounts.js';
import { quoteLinesOf, shapeQuote } from '../../quotes/application/quotes.service.js';

export interface Staff {
  id: string;
  email: string;
  name: string;
}

const SESSION_HOURS = 8;
const MAX_FAILURES = 5;
const LOCK_MINUTES = 15;
const CODE_MINUTES = 10;
const CODES_PER_HOUR = 5;
/** h•••6@gmail.com: enough to recognise, not enough to harvest. */
const maskEmail = (e: string) =>
  e.replace(
    /^(.)(.*)(.@)/,
    (_m, a: string, mid: string, b: string) => `${a}${'•'.repeat(Math.min(mid.length, 6))}${b}`,
  );
export const sha256 = (t: string) => createHash('sha256').update(t).digest('hex');

// Quotes that have reached Edura: sent on by the super admin, approved, or returned by Edura.
// Plan upgrades are decided on the Plans page (they have no students to activate), not here.
const AT_EDURA = sql`(q.kind = 'students' and (q.status in ('submitted', 'approved') or (q.status = 'returned' and q.returned_by = 'edura')))`;
const PORTAL_SELECT = sql`
  select q.id, q.number, q.status, q.campus_id, c.name as campus, q.enrollment_minor, q.monthly_minor,
    q.priced_on::text, q.created_at::text, u.display_name as created_by_name, q.returned_reason,
    q.returned_by, q.payment_reference, q.decided_at::text, q.institution_id,
    q.kind, q.estimate_minor, q.headcount, q.payment_proof_at::text as proof_at, null::text as plan_name, null::text as from_plan_name,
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
  private readonly otpKey: Buffer;

  constructor(
    private readonly db: Db,
    private readonly box: SecretBox,
    private readonly email: EmailPort,
  ) {
    this.otpKey = box.derive('portal-otp:v1');
  }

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

  /**
   * Step 1 of 3: the password. If it is right, a 6-digit code is emailed and a challenge started.
   * Every failure (password, email code, authenticator code) counts; five lock the account for
   * 15 minutes.
   */
  async login(email: string, password: string) {
    const e = email.trim().toLowerCase();
    const [s] = await this.as(
      e,
      'portal.login_attempt',
      async (tx) =>
        (
          await tx.execute<{
            id: string;
            password_hash: string;
            enrolled: boolean;
            locked: boolean;
            status: string;
            recent: number;
          }>(sql`
          select id, password_hash, status, totp_secret_enc is not null as enrolled,
            coalesce(locked_until > now(), false) as locked,
            (select count(*)::int from platform_login_challenges c
               where c.staff_id = platform_staff.id and c.created_at > now() - interval '1 hour') as recent
          from platform_staff where email = ${e}`)
        ).rows,
    );
    if (!s) {
      await verifyPassword(await dummyHash(), password); // same timing as a real account
      throw new AppError('AUTH_INVALID_CREDENTIALS');
    }
    if (s.locked) throw new AppError('RATE_LIMITED', undefined, LOCK_MINUTES * 60);
    if (!(await verifyPassword(s.password_hash, password)) || s.status !== 'active') {
      await this.fail(s.id);
      throw new AppError('AUTH_INVALID_CREDENTIALS');
    }
    if (s.recent >= CODES_PER_HOUR) throw new AppError('RATE_LIMITED', undefined, 3600);
    const code = randomInt(0, 1_000_000).toString().padStart(6, '0');
    const challengeId = randomUUID();
    await this.as(e, 'portal.code_sent', (tx) =>
      tx.execute(sql`
        insert into platform_login_challenges (id, staff_id, code_hash, expires_at)
        values (${challengeId}, ${s.id}, ${this.codeHash(challengeId, code)},
          now() + make_interval(mins => ${CODE_MINUTES}))`),
    );
    await this.email.send({
      to: e,
      subject: `Your Edura internal sign-in code: ${code}`,
      text: `Your Edura internal portal sign-in code is ${code}.\n\nIt works once, for ${CODE_MINUTES} minutes. If you did not just try to sign in, change your portal password: someone knows it.`,
    });
    return { challengeId, authenticator: s.enrolled, sentTo: maskEmail(e) };
  }

  /**
   * Step 2: the emailed code, plus the authenticator code once one is set up. Without an
   * authenticator yet (first sign-in), a new secret is returned for step 3 instead of a session.
   */
  async verify(
    challengeId: string,
    emailCode: string,
    totpCode: string | undefined,
    meta: { ip: string; ua?: string },
  ) {
    const c = await this.challenge(challengeId);
    if (!c.email_verified) {
      if (!this.codeOk(challengeId, emailCode, c.code_hash)) {
        await this.failChallenge(challengeId, c.staff_id);
        throw new AppError('AUTH_INVALID_CREDENTIALS');
      }
    }
    if (c.totp_secret_enc) {
      const step = totpCode
        ? verifyTotp(
            this.box.decrypt(c.totp_secret_enc, c.staff_id),
            totpCode,
            Date.now(),
            c.last_used_step,
          )
        : null;
      if (step === null) {
        await this.failChallenge(challengeId, c.staff_id);
        throw new AppError('AUTH_INVALID_CREDENTIALS');
      }
      return { session: await this.startSession(c.staff_id, c.email, step, null, meta) };
    }
    // First sign-in: the email code was right; now set up the authenticator.
    const secret = newSecret();
    await this.as(c.email, 'portal.authenticator_offered', (tx) =>
      tx.execute(sql`
        update platform_login_challenges set email_verified_at = coalesce(email_verified_at, now()),
          pending_totp_enc = ${this.box.encrypt(secret, `challenge:${challengeId}`)}
        where id = ${challengeId}`),
    );
    return {
      setup: {
        secret: base32(secret),
        otpauthUri: otpauthUri(secret, `Edura internal (${c.email})`),
      },
    };
  }

  /** Step 3 (first sign-in only): a code from the newly added authenticator confirms it. */
  async confirmAuthenticator(
    challengeId: string,
    totpCode: string,
    meta: { ip: string; ua?: string },
  ) {
    const c = await this.challenge(challengeId);
    if (!c.email_verified || !c.pending_totp_enc || c.totp_secret_enc)
      throw new AppError('AUTH_INVALID_CREDENTIALS');
    const secret = this.box.decrypt(c.pending_totp_enc, `challenge:${challengeId}`);
    const step = verifyTotp(secret, totpCode, Date.now(), -1);
    if (step === null) {
      await this.failChallenge(challengeId, c.staff_id);
      throw new AppError('AUTH_INVALID_CREDENTIALS');
    }
    return {
      session: await this.startSession(
        c.staff_id,
        c.email,
        step,
        this.box.encrypt(secret, c.staff_id),
        meta,
      ),
    };
  }

  private codeHash(challengeId: string, code: string) {
    return createHmac('sha256', this.otpKey).update(`${challengeId}:${code}`).digest('hex');
  }

  private codeOk(challengeId: string, code: string, hash: string) {
    const a = Buffer.from(this.codeHash(challengeId, code));
    const b = Buffer.from(hash);
    return /^\d{6}$/.test(code) && a.length === b.length && timingSafeEqual(a, b);
  }

  /** A live challenge (not expired, under five tries, account active and not locked). */
  private async challenge(challengeId: string) {
    const [c] = await this.as(
      'challenge',
      'portal.challenge_read',
      async (tx) =>
        (
          await tx.execute<{
            staff_id: string;
            email: string;
            code_hash: string;
            email_verified: boolean;
            pending_totp_enc: string | null;
            totp_secret_enc: string | null;
            last_used_step: number;
          }>(sql`
          select c.staff_id, s.email, c.code_hash, c.email_verified_at is not null as email_verified,
            c.pending_totp_enc, s.totp_secret_enc, s.last_used_step
          from platform_login_challenges c join platform_staff s on s.id = c.staff_id
          where c.id = ${challengeId} and c.expires_at > now() and c.attempts < ${MAX_FAILURES}
            and s.status = 'active' and coalesce(s.locked_until <= now(), true)`)
        ).rows,
    );
    if (!c) throw new AppError('AUTH_INVALID_CREDENTIALS');
    return c;
  }

  /** Counted in its own transaction, so a failure is kept although the request fails. */
  private fail(staffId: string) {
    return this.as('login', 'portal.login_failed', (tx) =>
      tx.execute(sql`
        update platform_staff set
          failed_attempts = case when failed_attempts + 1 >= ${MAX_FAILURES} then 0 else failed_attempts + 1 end,
          locked_until = case when failed_attempts + 1 >= ${MAX_FAILURES}
            then now() + make_interval(mins => ${LOCK_MINUTES}) else locked_until end
        where id = ${staffId}`),
    );
  }

  private async failChallenge(challengeId: string, staffId: string) {
    await this.as('login', 'portal.code_failed', (tx) =>
      tx.execute(
        sql`update platform_login_challenges set attempts = attempts + 1 where id = ${challengeId}`,
      ),
    );
    await this.fail(staffId);
  }

  private async startSession(
    staffId: string,
    email: string,
    step: number,
    newSecretEnc: string | null,
    meta: { ip: string; ua?: string },
  ) {
    const token = randomBytes(32).toString('base64url');
    await this.as(email, 'portal.login', async (tx) => {
      await tx.execute(sql`
        update platform_staff set failed_attempts = 0, locked_until = null, last_used_step = ${step}
          ${newSecretEnc ? sql`, totp_secret_enc = ${newSecretEnc}` : sql``}
        where id = ${staffId}`);
      await tx.execute(sql`delete from platform_login_challenges where staff_id = ${staffId}`);
      await tx.execute(sql`
        insert into platform_sessions (staff_id, token_hash, expires_at, ip, user_agent)
        values (${staffId}, ${sha256(token)}, now() + make_interval(hours => ${SESSION_HOURS}), ${meta.ip}, ${meta.ua ?? null})`);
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
            and se.kind = 'web' and st.status = 'active'`)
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

  /** The school's uploaded proof of payment (student quotes and plan upgrades). */
  quoteProof(staff: Staff, id: string) {
    return this.as(staff, 'portal.quote_proof_viewed', async (tx) => {
      const [p] = (
        await tx.execute<{ file: Buffer; type: string }>(sql`
          select payment_proof as file, payment_proof_type as type from quotes
          where id = ${id} and payment_proof is not null`)
      ).rows;
      if (!p) throw new AppError('RESOURCE_NOT_FOUND');
      return p;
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
          await releaseStudent(tx, q.institutionId, l.userId);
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

  /**
   * Every registered organization, newest first: what was given at registration (owner request
   * 2026-12-09) plus its current plan. The owner is whoever registered it (the signed_up event).
   * Organizations from before 2026-12-09 have no city, and may have no address, phone or email.
   */
  registrations(staff: Staff) {
    return this.as(
      staff,
      'portal.registrations_listed',
      async (tx) =>
        (
          await tx.execute<{
            institutionId: string;
            name: string;
            type: string;
            schoolCode: string;
            status: string;
            registeredAt: string;
            plan: string | null;
            planPicked: string | null;
            city: string | null;
            address: string | null;
            phone: string | null;
            email: string | null;
            students: number | null;
            teachers: number | null;
            ownerName: string | null;
            ownerEmail: string | null;
          }>(sql`
          select i.id as "institutionId", i.legal_name as name, i.type, i.slug as "schoolCode",
            i.status, i.created_at::text as "registeredAt", p.name as plan,
            e.detail->>'plan' as "planPicked",
            st.city, st.address, st.phone, st.email,
            (e.detail->'headcount'->>'students')::int as students,
            (e.detail->'headcount'->>'teachers')::int as teachers,
            u.display_name as "ownerName", u.email as "ownerEmail"
          from institutions i
          left join institution_settings st on st.institution_id = i.id
          left join subscriptions s on s.institution_id = i.id
          left join plans p on p.id = s.plan_id
          left join lateral (
            select se.detail, se.actor from subscription_events se
            where se.institution_id = i.id and se.event = 'signed_up' order by se.at limit 1
          ) e on true
          left join users u on u.id::text = e.actor
          order by i.created_at desc
          limit 1000`)
        ).rows,
    );
  }

  /** Schools waiting for a bigger plan (owner rule 2026-11-26: upgrades need Edura's approval). */
  planRequests(staff: Staff) {
    return this.as(
      staff,
      'portal.plan_requests_listed',
      async (tx) =>
        (
          await tx.execute<{
            institutionId: string;
            institution: string;
            schoolCode: string;
            from: string;
            to: string;
            toKey: string;
            headcount: { students: number; teachers: number } | null;
            requestedAt: string | null;
            quote: string | null;
            estimateMinor: number | null;
          }>(sql`
          select s.institution_id as "institutionId", i.legal_name as institution, i.slug as "schoolCode",
            f.name as from, t.name as to, t.key as "toKey", s.requested_headcount as headcount,
            (select max(e.at)::text from subscription_events e
              where e.institution_id = s.institution_id and e.event = 'plan_requested') as "requestedAt",
            (select 'Q-' || q.number from quotes q where q.institution_id = s.institution_id
              and q.kind = 'plan_upgrade' and q.status = 'submitted') as quote,
            (select q.estimate_minor from quotes q where q.institution_id = s.institution_id
              and q.kind = 'plan_upgrade' and q.status = 'submitted') as "estimateMinor"
          from subscriptions s
          join institutions i on i.id = s.institution_id
          join plans f on f.id = s.plan_id
          join plans t on t.id = s.requested_plan_id
          order by "requestedAt"`)
        ).rows,
    );
  }

  /**
   * Payment for the bigger plan is verified: the school moves to it now. The payment reference is
   * recorded, as for quotes. `planKey` is the plan the staff member reviewed: if the school has
   * changed or withdrawn its request since, nothing is approved and the page must be reloaded.
   */
  approvePlan(
    staff: Staff,
    institutionId: string,
    input: { planKey: string; paymentReference: string; note?: string },
  ) {
    return this.as(
      staff,
      'portal.plan_approved',
      async (tx) => {
        const [r] = (
          await tx.execute<{ from: string; to: string }>(sql`
            with old as (select plan_id from subscriptions where institution_id = ${institutionId} for update)
            update subscriptions s set plan_id = s.requested_plan_id, requested_plan_id = null, requested_headcount = null
            from old
            where s.institution_id = ${institutionId}
              and s.requested_plan_id = (select id from plans where key = ${input.planKey})
            returning (select key from plans where id = old.plan_id) as from,
                      (select key from plans where id = s.plan_id) as to`)
        ).rows;
        if (!r) throw new AppError('RESOURCE_NOT_FOUND');
        // The request's code is paid: approved, with the payment reference, like a student quote.
        await tx.execute(sql`
          update quotes set status = 'approved', decided_at = now(), decided_by = ${staff.email},
            payment_reference = ${input.paymentReference}, payment_note = ${input.note ?? null}, updated_at = now()
          where institution_id = ${institutionId} and kind = 'plan_upgrade' and status = 'submitted'`);
        await planEvent(tx, institutionId, staff.email, 'plan_changed', { ...r, ...input });
        return r;
      },
      institutionId,
    );
  }

  /** Turns a request down with a reason the school sees in its plan history. */
  declinePlan(staff: Staff, institutionId: string, reason: string) {
    return this.as(
      staff,
      'portal.plan_declined',
      async (tx) => {
        const [r] = (
          await tx.execute<{ to: string }>(sql`
            update subscriptions s set requested_plan_id = null, requested_headcount = null
            from plans p
            where s.institution_id = ${institutionId} and p.id = s.requested_plan_id
            returning p.key as to`)
        ).rows;
        if (!r) throw new AppError('RESOURCE_NOT_FOUND');
        // The code stays in the school's Quotes as Returned, with Edura's reason.
        await tx.execute(sql`
          update quotes set status = 'returned', returned_by = 'edura', returned_reason = ${reason}, updated_at = now()
          where institution_id = ${institutionId} and kind = 'plan_upgrade' and status = 'submitted'`);
        await planEvent(tx, institutionId, staff.email, 'plan_request_declined', { ...r, reason });
      },
      institutionId,
    );
  }

  /**
   * What the language model was asked and its estimated cost (platform/ai): the counter rows of
   * this month and last, newest first. Counters only; no question or answer is ever stored.
   */
  aiUsage(staff: Staff) {
    return this.as(staff, 'portal.ai_usage_viewed', async (tx) => {
      const { rows } = await tx.execute<{
        day: string;
        feature: string;
        model: string;
        requests: number;
        cache_hits: number;
        errors: number;
        blocked: number;
        input_tokens: number;
        output_tokens: number;
        cost_usd: number;
      }>(sql`
        select day::text, feature, model, requests, cache_hits, errors, blocked,
          input_tokens::float8 as input_tokens, output_tokens::float8 as output_tokens,
          cost_micro_usd::float8 / 1e6 as cost_usd
        from ai_usage
        where day >= date_trunc('month', (now() at time zone 'utc')::date) - interval '1 month'
        order by day desc, feature, model`);
      return rows.map((r) => ({
        day: r.day,
        feature: r.feature,
        model: r.model,
        requests: r.requests,
        cacheHits: r.cache_hits,
        errors: r.errors,
        blocked: r.blocked,
        inputTokens: r.input_tokens,
        outputTokens: r.output_tokens,
        costUsd: r.cost_usd,
      }));
    });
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

const planEvent = (tx: Tx, institutionId: string, actor: string, event: string, detail: unknown) =>
  tx.execute(
    sql`insert into subscription_events (institution_id, event, detail, actor) values (${institutionId}, ${event}, ${JSON.stringify(detail)}::jsonb, ${actor})`,
  );
