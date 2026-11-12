import { sql } from 'drizzle-orm';
import {
  assertPasswordPolicy,
  generateTempPassword,
  hashPassword,
} from './modules/identity/application/password.js';
import { createDb } from './platform/db/db.js';

/**
 * The only way to create an internal-portal account (spec 2026-11-09 Q6). Run on the server:
 *   PORTAL_STAFF_PASSWORD='…' corepack pnpm portal:add-staff you@example.com "Your Name"
 * Without PORTAL_STAFF_PASSWORD a strong password is generated and printed once.
 * The authenticator is set up on the first sign-in (password → emailed code → authenticator).
 * Running it again for the same email resets the password and the authenticator, and signs out
 * every session.
 */
const [email, ...nameParts] = process.argv.slice(2);
const name = nameParts.join(' ').trim();
if (!email || !/^\S+@\S+\.\S+$/.test(email) || !name)
  throw new Error('usage: portal:add-staff <email> "<name>"');
const need = (k: string) => {
  const v = process.env[k];
  if (!v) throw new Error(`${k} is required`);
  return v;
};

const e = email.trim().toLowerCase();
const given = process.env.PORTAL_STAFF_PASSWORD;
const password = given ?? `${generateTempPassword()}-${generateTempPassword()}`;
assertPasswordPolicy(password, e);
const hash = await hashPassword(password);
const db = createDb(need('DATABASE_URL'), need('PLATFORM_DATABASE_URL'));
await db.withPlatform(
  { actor: 'portal-add-staff', action: 'portal.staff_set', reason: `create or reset ${e}` },
  async (tx) => {
    const [row] = (
      await tx.execute<{ id: string }>(sql`
        insert into platform_staff (email, display_name, password_hash)
        values (${e}, ${name}, ${hash})
        on conflict (email) do update set display_name = excluded.display_name,
          password_hash = excluded.password_hash, totp_secret_enc = null, failed_attempts = 0,
          locked_until = null, last_used_step = -1, status = 'active'
        returning id`)
    ).rows;
    if (!row) throw new Error('insert failed');
    await tx.execute(sql`
      update platform_sessions set revoked_at = now() where staff_id = ${row.id} and revoked_at is null`);
    await tx.execute(sql`delete from platform_login_challenges where staff_id = ${row.id}`);
  },
);
console.log(`
Internal portal account ready for ${e}.
${given ? '  Password: the one you set.' : `  Password (shown once, save it): ${password}`}
  First sign-in: password, then the code emailed to ${e}, then set up your authenticator app.
  After that every sign-in asks for the password, the emailed code and the authenticator code.`);
process.exit(0);
