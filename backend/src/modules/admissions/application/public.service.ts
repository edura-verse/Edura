import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { recordAudit } from '../../../platform/audit/audit.js';
import type { Env } from '../../../platform/config/env.js';
import { ENV } from '../../../platform/config/tokens.js';
import { SecretBox } from '../../../platform/crypto/secretbox.js';
import { ALL_CAMPUSES, Db } from '../../../platform/db/db.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { RateLimiter } from '../../../platform/http/rate-limit.js';
import { currentPlan } from '../../billing/application/billing.service.js';
import { PUBLIC_SOURCE } from '../domain/rules.js';
import { ensureDesk, firstOfKind } from './desk.js';
import { EnquiryCrypto, insertEnquiry, ref } from './enquiry-core.js';

const MINUTE = 60_000;
const CODE = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;

export interface PublicEnquiry {
  childName: string;
  dateOfBirth?: string | null;
  gender?: 'male' | 'female' | 'other' | null;
  desiredClass?: string | null;
  guardianName: string;
  guardianPhone: string;
  guardianEmail?: string | null;
  message?: string | null;
  campusId?: string | null;
  idempotencyKey: string;
  /** The honeypot: a real visitor never sees this field, so any value means a script. */
  website?: string;
  turnstileToken?: string;
}

/** Cloudflare's siteverify. Fails closed: any error or a "no" is a failed check. */
export async function verifyTurnstile(secret: string, token: string | undefined, ip: string) {
  if (!token) return false;
  try {
    const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ secret, response: token, remoteip: ip }),
      signal: AbortSignal.timeout(5000),
    });
    return r.ok && ((await r.json()) as { success?: boolean }).success === true;
  } catch {
    return false;
  }
}

/**
 * The public enquiry form (`/{code}/enquire`). It writes one enquiry and nothing else: no user,
 * no membership, no session. It is only reachable for an active organization whose plan includes
 * admissions and which has opened the form in Admission Settings; every other case looks exactly
 * like a code that does not exist.
 */
@Injectable()
export class PublicEnquiryService {
  /** Per visitor IP: a family sends one or two enquiries, a script sends hundreds. */
  readonly perIp = new RateLimiter(5, 15 * MINUTE);
  /** Per organization: one spammer rotating addresses still cannot flood a desk. */
  readonly perOrg = new RateLimiter(120, 60 * MINUTE);
  private readonly crypto: EnquiryCrypto;

  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(SecretBox) box: SecretBox,
    @Inject(ENV) private readonly env: Env,
  ) {
    this.crypto = new EnquiryCrypto(box);
  }

  private async open(code: string) {
    if (!CODE.test(code)) throw new AppError('RESOURCE_NOT_FOUND');
    const [inst] = (
      await this.db.global((tx) =>
        tx.execute<{ id: string; legal_name: string }>(
          sql`select id, legal_name from institutions where slug = ${code} and status = 'active'`,
        ),
      )
    ).rows;
    if (!inst) throw new AppError('RESOURCE_NOT_FOUND');
    const info = await this.db.withTenant(
      { tenantId: inst.id, campus: ALL_CAMPUSES },
      async (tx) => {
        const plan = await currentPlan(tx, inst.id);
        if (!plan.features.includes('admissions')) return null;
        await ensureDesk(tx, inst.id);
        const [s] = (
          await tx.execute<{ public_form_enabled: boolean }>(
            sql`select public_form_enabled from admission_settings`,
          )
        ).rows;
        if (!s?.public_form_enabled) return null;
        const [b] = (
          await tx.execute<{ name: string | null; brand_color: string | null }>(
            sql`select display_name as name, brand_color from institution_settings`,
          )
        ).rows;
        const campuses = (
          await tx.execute<{ id: string; name: string }>(
            sql`select id, name from campuses where status = 'active' order by name`,
          )
        ).rows;
        return {
          name: b?.name || inst.legal_name,
          brandColor:
            b?.brand_color && /^#[0-9a-f]{6}$/i.test(b.brand_color) ? b.brand_color : null,
          campuses,
        };
      },
    );
    if (!info) throw new AppError('RESOURCE_NOT_FOUND');
    return { id: inst.id, ...info };
  }

  async form(code: string) {
    const o = await this.open(code);
    return {
      code,
      name: o.name,
      brandColor: o.brandColor,
      campuses: o.campuses,
      turnstileSiteKey: this.env.TURNSTILE_SITE_KEY ?? null,
    };
  }

  async submit(code: string, ip: string, ipBucket: string, input: PublicEnquiry) {
    const limit = this.perIp.check(ipBucket);
    if (!limit.allowed) throw new AppError('RATE_LIMITED', undefined, limit.retryAfterS);
    const o = await this.open(code);
    const org = this.perOrg.check(o.id);
    if (!org.allowed) throw new AppError('RATE_LIMITED', undefined, org.retryAfterS);

    // A script filled the hidden field: answer like success and write nothing.
    if (input.website?.trim()) return { ok: true, ref: 'ENQ-000000' };
    if (
      this.env.TURNSTILE_SECRET_KEY &&
      !(await verifyTurnstile(this.env.TURNSTILE_SECRET_KEY, input.turnstileToken, ip))
    )
      throw new AppError('ADMISSIONS_BOT_CHECK_FAILED');

    const campus = input.campusId
      ? o.campuses.find((c) => c.id === input.campusId)
      : o.campuses.length === 1
        ? o.campuses[0]
        : undefined;
    if (!campus)
      throw new AppError('VALIDATION_FAILED', [{ path: 'campusId', message: 'choose a campus' }]);

    const made = await this.db.withTenant(
      { tenantId: o.id, campus: { campusId: campus.id } },
      async (tx) => {
        const landing = await firstOfKind(tx, 'open');
        const r = await insertEnquiry(
          tx,
          this.crypto,
          { institutionId: o.id, campusId: campus.id, stageId: landing.id },
          { userId: null, via: 'public' },
          {
            childName: input.childName,
            dateOfBirth: input.dateOfBirth,
            gender: input.gender,
            desiredClass: input.desiredClass,
            source: PUBLIC_SOURCE,
            guardianName: input.guardianName,
            guardianPhone: input.guardianPhone,
            guardianEmail: input.guardianEmail,
            note: input.message ? `Message from the family: ${input.message}` : null,
            idempotencyKey: input.idempotencyKey,
          },
        );
        if (!r.replay)
          await recordAudit(tx, {
            institutionId: o.id,
            action: 'admissions.enquiry_submitted_public',
            entityType: 'enquiry',
            entityId: r.id,
          });
        return r;
      },
    );
    return { ok: true, ref: ref(made.id) };
  }
}
