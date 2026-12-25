import { randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import type { Actor } from '../../../platform/authz/actor.js';
import type { Env } from '../../../platform/config/env.js';
import { ENV } from '../../../platform/config/tokens.js';
import { Db } from '../../../platform/db/db.js';
import { pgConstraint, TenantService } from '../../../platform/db/tenant-service.js';
import { DnsResolver } from '../../../platform/dns/dns-resolver.js';
import { AppError, invalid } from '../../../platform/errors/app-error.js';
import { institutionSettings } from '../infrastructure/schema.js';

/** Same shape as the institution_settings_custom_domain_format database check. */
export const DOMAIN_RE = /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/** The TXT record that proves the owner controls the domain: <this>.<domain> holds the token. */
const CHALLENGE_LABEL = '_edura-challenge';
const CHALLENGE_PREFIX = 'edura-domain-verification=';

const HIT_TTL_MS = 60_000;
const MISS_TTL_MS = 15_000;
const CACHE_MAX = 500;

/**
 * The first word of the product domain ("edura" in edura.com): an own domain is reached at
 * `<label>.<domain>`, for example edura.zenithofficial.com. A one-word site domain (localhost, in
 * development) has no word of its own, so the label is "edura".
 */
export function siteLabel(siteDomain: string | undefined): string {
  const parts = siteDomain?.toLowerCase().split('.') ?? [];
  return parts.length > 1 && parts[0] ? parts[0] : 'edura';
}

/**
 * What the owner typed -> the bare domain. Accepts "https://Zenithofficial.com/", "zenithofficial.com"
 * and the full address "edura.zenithofficial.com". Refuses anything that is not a domain name, and
 * Edura's own domain (an organization cannot connect that).
 */
export function normaliseDomain(input: string, siteDomain: string | undefined): string {
  let d = input
    .trim()
    .toLowerCase()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//, '')
    .replace(/[/?#].*$/, '')
    .replace(/:\d+$/, '')
    .replace(/\.$/, '');
  const label = siteLabel(siteDomain);
  if (d.startsWith(`${label}.`) && d.slice(label.length + 1).includes('.'))
    d = d.slice(label.length + 1);
  if (!DOMAIN_RE.test(d)) throw invalid('domain', 'Enter a domain such as zenithofficial.com');
  const site = siteDomain?.toLowerCase();
  if (site && (d === site || d.endsWith(`.${site}`)))
    throw invalid('domain', 'That is Edura’s own domain. Enter a domain your organization owns');
  return d;
}

export type DomainState = 'none' | 'pending' | 'connected';

export interface DomainView {
  /** False until CUSTOM_DOMAIN_TARGET is set: nothing to point a CNAME at, so nothing is promised. */
  enabled: boolean;
  label: string;
  domain: string | null;
  state: DomainState;
  /** https://edura.<domain> once the domain is connected. */
  address: string | null;
  verifiedAt: string | null;
  /** The two DNS records the owner adds at the domain (shown while pending). */
  records: { type: 'TXT' | 'CNAME'; name: string; value: string }[];
}

export interface DomainCheck {
  verified: boolean;
  /** `txt_missing`: the record is not there (yet). `dns_error`: the lookup itself failed. */
  reason: 'ok' | 'txt_missing' | 'dns_error';
  /** Does edura.<domain> already point at Edura? Null when it could not be looked up. */
  routing: boolean | null;
}

/**
 * An organization's own domain (owner request 2026-12-24): the owner types a domain, Edura gives a
 * token to publish in a TXT record, and only once the record is found does `edura.<domain>` become
 * a sign-in address for that organization. Nothing about a domain is trusted before that.
 */
@Injectable()
export class CustomDomainService extends TenantService {
  private readonly hits = new Map<string, { slug: string | null; at: number }>();

  constructor(
    @Inject(Db) db: Db,
    @Inject(ENV) private readonly env: Env,
    @Inject(DnsResolver) private readonly dns: DnsResolver,
  ) {
    super(db);
  }

  get label(): string {
    return siteLabel(this.env.SITE_DOMAIN);
  }

  /**
   * The name an owner points the CNAME at; null = own domains are off. Only an explicit
   * CUSTOM_DOMAIN_TARGET switches them on (never SITE_DOMAIN alone, see env.ts).
   */
  get target(): string | null {
    return this.env.CUSTOM_DOMAIN_TARGET ?? null;
  }

  private view(
    row: { domain: string | null; token: string | null; verifiedAt: Date | null } | undefined,
  ): DomainView {
    const domain = row?.domain ?? null;
    const connected = Boolean(domain && row?.verifiedAt);
    const target = this.target;
    return {
      enabled: target !== null,
      label: this.label,
      domain,
      state: !domain ? 'none' : connected ? 'connected' : 'pending',
      address: domain && connected ? `https://${this.label}.${domain}` : null,
      verifiedAt: row?.verifiedAt?.toISOString() ?? null,
      records:
        domain && row?.token && target
          ? [
              {
                type: 'TXT',
                name: `${CHALLENGE_LABEL}.${domain}`,
                value: `${CHALLENGE_PREFIX}${row.token}`,
              },
              { type: 'CNAME', name: `${this.label}.${domain}`, value: target },
            ]
          : [],
    };
  }

  private async row(a: Actor) {
    return this.tenant(a, async (tx) => {
      const [r] = await tx
        .select({
          domain: institutionSettings.customDomain,
          token: institutionSettings.customDomainToken,
          verifiedAt: institutionSettings.customDomainVerifiedAt,
        })
        .from(institutionSettings)
        .where(eq(institutionSettings.institutionId, a.institutionId));
      return r;
    });
  }

  async status(a: Actor): Promise<DomainView> {
    return this.view(await this.row(a));
  }

  /** Saves the domain the owner typed and hands back the records to add. Safe to repeat. */
  async connect(a: Actor, input: string): Promise<DomainView> {
    if (!this.target) throw new AppError('CUSTOM_DOMAIN_UNAVAILABLE');
    const domain = normaliseDomain(input, this.env.SITE_DOMAIN);
    const current = await this.row(a);
    if (current?.domain === domain) return this.view(current); // same domain: keep its token and state
    if (await this.slugForDomain(domain, true)) throw new AppError('DOMAIN_TAKEN');
    const token = randomBytes(16).toString('hex');
    await this.tenant(a, async (tx) => {
      const values = {
        institutionId: a.institutionId,
        customDomain: domain,
        customDomainToken: token,
        customDomainVerifiedAt: null,
        updatedAt: new Date(),
      };
      await tx
        .insert(institutionSettings)
        .values(values)
        .onConflictDoUpdate({ target: institutionSettings.institutionId, set: values });
      await this.audit(tx, a, 'settings.domain_added', 'institution_settings', a.institutionId, {
        domain,
      });
    });
    this.hits.clear();
    return this.view({ domain, token, verifiedAt: null });
  }

  /** Looks for the TXT record; connects the domain when it is there. */
  async verify(a: Actor): Promise<{ status: DomainView; check: DomainCheck }> {
    const row = await this.row(a);
    if (!row?.domain || !row.token) throw new AppError('RESOURCE_NOT_FOUND');
    const routing = await this.routing(row.domain);
    if (row.verifiedAt)
      return {
        status: this.view(row),
        check: { verified: true, reason: 'ok', routing },
      };
    let found: string[];
    try {
      found = await this.dns.txt(`${CHALLENGE_LABEL}.${row.domain}`);
    } catch {
      return {
        status: this.view(row),
        check: { verified: false, reason: 'dns_error', routing },
      };
    }
    if (!found.some((v) => v.trim() === `${CHALLENGE_PREFIX}${row.token}`))
      return {
        status: this.view(row),
        check: { verified: false, reason: 'txt_missing', routing },
      };
    const verifiedAt = new Date();
    try {
      await this.tenant(a, async (tx) => {
        await tx
          .update(institutionSettings)
          .set({ customDomainVerifiedAt: verifiedAt, updatedAt: verifiedAt })
          .where(eq(institutionSettings.institutionId, a.institutionId));
        await this.audit(
          tx,
          a,
          'settings.domain_verified',
          'institution_settings',
          a.institutionId,
          {
            domain: row.domain,
          },
        );
      });
    } catch (e) {
      // Another organization verified the same domain first.
      if (pgConstraint(e) === 'institution_settings_custom_domain_verified')
        throw new AppError('DOMAIN_TAKEN');
      throw e;
    }
    this.hits.clear();
    return {
      status: this.view({ domain: row.domain, token: row.token, verifiedAt }),
      check: { verified: true, reason: 'ok', routing },
    };
  }

  async remove(a: Actor): Promise<DomainView> {
    const row = await this.row(a);
    if (row?.domain) {
      await this.tenant(a, async (tx) => {
        await tx
          .update(institutionSettings)
          .set({
            customDomain: null,
            customDomainToken: null,
            customDomainVerifiedAt: null,
            updatedAt: new Date(),
          })
          .where(eq(institutionSettings.institutionId, a.institutionId));
        await this.audit(
          tx,
          a,
          'settings.domain_removed',
          'institution_settings',
          a.institutionId,
          {
            domain: row.domain,
          },
        );
      });
      this.hits.clear();
    }
    return this.view(undefined);
  }

  /** Does edura.<domain> already point at Edura? Null when the lookup failed. */
  private async routing(domain: string): Promise<boolean | null> {
    const target = this.target;
    if (!target) return null;
    try {
      return (await this.dns.cname(`${this.label}.${domain}`)).includes(target.toLowerCase());
    } catch {
      return null;
    }
  }

  /**
   * The organization (its code) that has verified `domain`, or null. Used by the public host lookup
   * and the origin check, so answers are kept for a short time; `fresh` skips the kept answer.
   */
  async slugForDomain(domain: string, fresh = false): Promise<string | null> {
    const d = domain.toLowerCase();
    if (!DOMAIN_RE.test(d)) return null;
    const kept = this.hits.get(d);
    if (!fresh && kept && Date.now() - kept.at < (kept.slug ? HIT_TTL_MS : MISS_TTL_MS))
      return kept.slug;
    const [r] = (
      await this.db.global((tx) =>
        tx.execute<{ slug: string | null }>(sql`select institution_slug_for_domain(${d}) as slug`),
      )
    ).rows;
    const slug = r?.slug ?? null;
    if (this.hits.size >= CACHE_MAX) this.hits.delete(this.hits.keys().next().value as string);
    this.hits.set(d, { slug, at: Date.now() });
    return slug;
  }

  /**
   * Is this request Origin one of the organizations' own, verified addresses? Exactly
   * https://<label>.<verified domain>: never a pattern, so a domain nobody verified is refused.
   */
  async originVerified(origin: string): Promise<boolean> {
    const m = /^https:\/\/([a-z0-9.-]+)$/.exec(origin);
    const prefix = `${this.label}.`;
    if (!m?.[1]?.startsWith(prefix)) return false;
    return (await this.slugForDomain(m[1].slice(prefix.length))) !== null;
  }
}
