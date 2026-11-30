import { randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Db, Tx } from '../../platform/db/db.js';
import { AppError } from '../../platform/errors/app-error.js';
import { type Staff, sha256 } from '../portal/application/portal.service.js';

export const PORTAL_KEY_PREFIX = 'edura_pmcp_';
const MAX_KEYS = 5;

/**
 * Staff AI app keys for the internal portal (spec 2026-11-30 §8): rows of kind 'mcp' in
 * platform_sessions, 90 days, accepted only by /v1/portal/mcp (PortalService.session refuses them).
 * Every call is recorded like the portal's own work (Db.withPlatform).
 */
export class PortalKeys {
  constructor(private readonly db: Db) {}

  private as<T>(actor: string, action: string, fn: (tx: Tx) => Promise<T>) {
    return this.db.withPlatform({ actor, action, reason: 'internal portal' }, fn);
  }

  async create(staff: Staff, label: string, meta: { ip: string; ua?: string }) {
    const token = PORTAL_KEY_PREFIX + randomBytes(32).toString('base64url');
    const id = await this.as(staff.email, 'portal.ai_key_created', async (tx) => {
      const n =
        (
          await tx.execute<{ n: number }>(sql`
          select count(*)::int as n from platform_sessions
          where staff_id = ${staff.id} and kind = 'mcp' and revoked_at is null and expires_at > now()`)
        ).rows[0]?.n ?? 0;
      if (n >= MAX_KEYS) throw new AppError('MCP_CONNECTION_LIMIT');
      const r = await tx.execute<{ id: string }>(sql`
        insert into platform_sessions (staff_id, token_hash, expires_at, ip, user_agent, kind, label)
        values (${staff.id}, ${sha256(token)}, now() + interval '90 days', ${meta.ip},
                ${meta.ua?.slice(0, 300) ?? null}, 'mcp', ${label})
        returning id`);
      return r.rows[0]?.id as string;
    });
    return { id, token };
  }

  list(staff: Staff) {
    return this.as(
      staff.email,
      'portal.ai_keys_listed',
      async (tx) =>
        (
          await tx.execute<{ id: string; label: string; createdAt: string; expiresAt: string }>(sql`
          select id, label, created_at as "createdAt", expires_at as "expiresAt"
          from platform_sessions
          where staff_id = ${staff.id} and kind = 'mcp' and revoked_at is null and expires_at > now()
          order by created_at`)
        ).rows,
    );
  }

  /** False when the staff member has no such live key. */
  revoke(staff: Staff, id: string) {
    return this.as(staff.email, 'portal.ai_key_removed', async (tx) => {
      const r = await tx.execute(sql`
        update platform_sessions set revoked_at = now()
        where id = ${id} and staff_id = ${staff.id} and kind = 'mcp' and revoked_at is null`);
      return (r.rowCount ?? 0) > 0;
    });
  }

  /** The active staff member behind a key, or null. */
  async resolve(token: string): Promise<Staff | null> {
    if (!token.startsWith(PORTAL_KEY_PREFIX)) return null;
    const [r] = await this.as(
      'session',
      'portal.ai_key_check',
      async (tx) =>
        (
          await tx.execute<{ id: string; email: string; display_name: string }>(sql`
          select st.id, st.email, st.display_name from platform_sessions se
          join platform_staff st on st.id = se.staff_id
          where se.token_hash = ${sha256(token)} and se.kind = 'mcp' and se.revoked_at is null
            and se.expires_at > now() and st.status = 'active'`)
        ).rows,
    );
    return r ? { id: r.id, email: r.email, name: r.display_name } : null;
  }
}
