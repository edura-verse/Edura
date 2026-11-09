import { sql } from 'drizzle-orm';
import { generateTempPassword, hashPassword } from './modules/identity/application/password.js';
import { base32, newSecret, otpauthUri } from './modules/identity/application/totp.js';
import { SecretBox } from './platform/crypto/secretbox.js';
import { createDb } from './platform/db/db.js';

/**
 * The only way to create an internal-portal account (spec 2026-11-09 Q6). Run on the server:
 *   corepack pnpm portal:add-staff you@example.com "Your Name"
 * Prints a password and an authenticator secret ONCE. Run again for the same email to reset both.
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

const db = createDb(need('DATABASE_URL'), need('PLATFORM_DATABASE_URL'));
const box = new SecretBox(need('APP_ENCRYPTION_KEY'));
const password = `${generateTempPassword()}-${generateTempPassword()}`;
const secret = newSecret();
const hash = await hashPassword(password);
const e = email.trim().toLowerCase();
await db.withPlatform(
  { actor: 'portal-add-staff', action: 'portal.staff_set', reason: `create or reset ${e}` },
  async (tx) => {
    // The secret is bound to the staff id, so the row is created first and then sealed.
    const [row] = (
      await tx.execute<{ id: string }>(sql`
        insert into platform_staff (email, display_name, password_hash, totp_secret_enc)
        values (${e}, ${name}, ${hash}, 'pending')
        on conflict (email) do update set display_name = excluded.display_name,
          password_hash = excluded.password_hash, failed_attempts = 0, locked_until = null,
          last_used_step = -1, status = 'active'
        returning id`)
    ).rows;
    if (!row) throw new Error('insert failed');
    await tx.execute(sql`
      update platform_staff set totp_secret_enc = ${box.encrypt(secret, row.id)} where id = ${row.id}`);
    await tx.execute(sql`
      update platform_sessions set revoked_at = now() where staff_id = ${row.id} and revoked_at is null`);
  },
);
console.log(`
Internal portal account for ${e}
  Password:             ${password}
  Authenticator secret: ${base32(secret)}
  Or scan this in your authenticator app: ${otpauthUri(secret, `Edura portal (${e})`)}
Shown once. Store the password in a password manager.`);
process.exit(0);
