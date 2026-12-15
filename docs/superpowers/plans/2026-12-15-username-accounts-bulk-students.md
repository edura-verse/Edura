# Username Accounts, Email Confirmed at First Sign-in, and Bulk Students Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Students and parents get username logins without an email, confirm an email by Resend code at first sign-in, and admins add up to 2,000 students at once from a 4-column CSV whose class, section and campus names are matched by rules and, for odd spellings only, by Rahbar's pick-a-number AI.

**Architecture:** Backend (NestJS + Drizzle + Postgres with RLS) gets two `users` columns, a fast keyed hash for Edura-made temporary passwords, a server-side "confirm your email" gate beside the existing "change your password" gate, a pure placement matcher, and a batch insert that adds a whole file in one transaction. The web app (Next.js) gets a `/verify-email` page, a username option on the Guardians door, and a rebuilt student importer. The Flutter app gets the email step and the guardian username option. The user guide and Rahbar's knowledge are regenerated.

**Tech Stack:** TypeScript, NestJS 11 on Fastify, Drizzle ORM 0.x + drizzle-kit, Postgres 18 (`uuidv7()`), zod, vitest; Next.js (App Router); Flutter + Riverpod + Dio; Python guide builder; Terraform (AWS SSM).

**Spec:** `docs/superpowers/specs/2026-12-15-username-accounts-bulk-students-design.md`

## Global Constraints

- Work only in the worktree `/home/hassan-ali/Eduverse-bulk-students` on branch `feat/bulk-students`. Never touch `/home/hassan-ali/Eduverse` (the owner's uncommitted files live there). Never merge to `main`; the owner merges.
- Product text says organization / institute / campus, never "school" for the customer.
- Migration is expand-only (CI job `migrations-expand-only` rejects `drop table|column`, `rename`, `alter column ... type|set not null`). `DROP NOT NULL` is allowed.
- New migration's `when` in `database/migrations/meta/_journal.json` must be greater than `1798200000000` (the last entry), or drizzle skips it (known trap).
- Temporary passwords made for new students and parents: `tmp$` + HMAC-SHA256 with key `SecretBox.derive('temp-password:v1')`; accepted only while `credentials.must_change_password` is true. Every chosen password stays argon2id.
- The email gate applies to accounts with `users.email IS NULL` and `users.contact_email_verified_at IS NULL`, and only when `CONTACT_EMAIL_GATE=on` and email can be sent (`NODE_ENV !== 'production'` or `RESEND_API_KEY` set). Tests run with the gate off unless a test turns it on.
- OTP rules come from `OtpService` unchanged: 10 minutes, 5 tries, 3 per hour and 7 per day per address and per account. Purpose string: `verify_contact_email`.
- The AI sees only class / section / campus text and the organization's class or campus names, never student names. `maxTokens: 8`, feature `import`, at most 4 calls at a time, at most 200 options per call.
- Import: up to 2,000 rows per file, 5 MB; one transaction for all ready rows (all or none).
- Parent username: student username + `.parent` (base cut to 20 characters), number appended when taken; valid against `^[a-z0-9][a-z0-9._-]{2,29}$`.
- Bulk parent with no name: "Parent of *student name*".
- Code style: biome. Run `corepack pnpm exec biome check --write <changed files>` only on files you changed (whole-folder runs reformat unrelated files: known trap). Flutter: `dart format` only changed files.
- Backend tests need the local test databases: export `TEST_DATABASE_URL`, `TEST_PLATFORM_DATABASE_URL` and `TEST_ADMIN_DATABASE_URL` exactly as `.github/workflows/ci.yml` sets them (local Postgres on 5432). Run a file with `cd backend && corepack pnpm exec vitest run test/<file>.test.ts`.
- Commits end with the line `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- `store-form.tsx`, `globals.css` and a few other files have uncommitted owner edits in the main checkout; this branch edits `store-form.tsx` (Task 5). Mention the expected conflict in the PR description.

## Review Focus

1. **Two students with the same name in one class** ("Muhammad Ali" twice is common): the reviewer should see both rows flagged "Already added?", and ticking both adds two students with different usernames (`muhammad.ali`, `muhammad.ali2`). Test in Task 9.
2. **The same file uploaded twice:** the second upload flags every row as already in its class and adds nothing unless ticked. Test in Task 9.
3. **A CSV saved by Excel** (byte-order mark, CRLF line ends, no header row): it is read in the fixed name/class/section/campus order. Test in Task 6.
4. **Resend fails or is not set up** (domain unverified, network down): "Send code" answers `EMAIL_NOT_SENT` (503) with a clear message, the person can sign out, and no code is wasted silently. Test in Task 4.
5. **A family address that is also someone's staff sign-in email:** confirming it as a contact email works (it is not a sign-in email and is not unique). Test in Task 4.

---

### Task 1: Data — contact email columns, optional guardian phone, migration 0069

**Files:**
- Modify: `backend/src/modules/identity/infrastructure/schema.ts:14-29` (users)
- Modify: `backend/src/modules/people/infrastructure/schema.ts:170` (guardians.phone)
- Create: `database/migrations/0069_username_accounts.sql` (generated)
- Modify: `database/migrations/meta/_journal.json` (generated, then `when` fixed)
- Create: `database/migrations/meta/0069_snapshot.json` (generated)

**Interfaces:**
- Produces: `users.contactEmail: string | null`, `users.contactEmailVerifiedAt: Date | null`; `guardians.phone: string | null`.

- [ ] **Step 1: Add the columns to the Drizzle schema**

In `backend/src/modules/identity/infrastructure/schema.ts`, inside `users`:

```ts
    // Nullable: young students may have no email (username login arrives with the students module).
    email: text('email').unique(),
    // Students and parents who sign in with a username confirm an address here at first sign-in
    // (spec 2026-12-15 §2). NOT unique: one family address may serve a parent and every child.
    contactEmail: text('contact_email'),
    contactEmailVerifiedAt: timestamp('contact_email_verified_at', { withTimezone: true }),
```

and in the checks array:

```ts
    check('users_email_lowercase', sql`${t.email} = lower(${t.email})`),
    check('users_contact_email_lowercase', sql`${t.contactEmail} = lower(${t.contactEmail})`),
```

In `backend/src/modules/people/infrastructure/schema.ts`, guardians:

```ts
    // Optional: a parent made by a bulk upload has no phone yet (spec 2026-12-15 §2.1).
    phone: text('phone'),
```

- [ ] **Step 2: Generate the migration**

Run: `cd /home/hassan-ali/Eduverse-bulk-students && corepack pnpm --filter @edura/backend exec drizzle-kit generate --name=username_accounts`
Expected: creates `database/migrations/0069_username_accounts.sql` containing `ADD COLUMN "contact_email"`, `ADD COLUMN "contact_email_verified_at"`, `ALTER COLUMN "phone" DROP NOT NULL`, and the new check constraint.

- [ ] **Step 3: Fix the journal timestamp**

In `database/migrations/meta/_journal.json`, set the new entry's `"when"` to `1798300000000` (greater than 0068's `1798200000000`).

- [ ] **Step 4: Check expand-only and drift**

Run:
```bash
grep -inE 'drop (table|column|function|view)|rename (to|column)|alter column [^;]*(type|set not null)' database/migrations/0069_username_accounts.sql || echo EXPAND-ONLY-OK
corepack pnpm --filter @edura/backend exec drizzle-kit generate --name=drift_check
git status --porcelain database
```
Expected: `EXPAND-ONLY-OK`; drizzle-kit says no schema changes; `git status` lists only the 0069 files and the journal.

- [ ] **Step 5: Typecheck and fix readers of a now-nullable phone**

Run: `corepack pnpm --filter @edura/backend typecheck`
Expected: either PASS, or errors where code assumed `guardians.phone` is a `string`. Fix each by passing the value through as `string | null` (the `openPii`/`sealPii` helpers already accept null). Re-run until PASS.

- [ ] **Step 6: Commit**

```bash
git add backend/src/modules/identity/infrastructure/schema.ts backend/src/modules/people/infrastructure/schema.ts database/migrations
git commit -m "feat(identity): contact email columns and optional guardian phone (migration 0069)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: Fast keyed hash for Edura-made temporary passwords

**Files:**
- Modify: `backend/src/modules/identity/application/password.ts`
- Modify: `backend/src/modules/identity/application/auth.service.ts:34-45,72-90,145-170`
- Modify: `backend/src/modules/people/application/people.service.ts:603-612` (`studentSecrets`)
- Test: `backend/test/temp-password.test.ts` (create)

**Interfaces:**
- Produces: `TEMP_HASH_PREFIX = 'tmp$'`; `hashTempPassword(key: Buffer, password: string): string`; `verifyPassword(passwordHash: string, password: string, temp?: { key: Buffer; mustChange: boolean }): Promise<boolean>`; `PeopleService.tempKey: Buffer` (getter, used by Task 9).

- [ ] **Step 1: Write the failing test**

Create `backend/test/temp-password.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import {
  generateTempPassword,
  hashPassword,
  hashTempPassword,
  TEMP_HASH_PREFIX,
  verifyPassword,
} from '../src/modules/identity/application/password.js';

const key = Buffer.alloc(32, 7);

describe('temporary passwords with a keyed hash', () => {
  it('verify only while the password must still be changed, and only with the server key', async () => {
    const pw = generateTempPassword();
    const h = hashTempPassword(key, pw);
    expect(h.startsWith(TEMP_HASH_PREFIX)).toBe(true);
    expect(await verifyPassword(h, pw, { key, mustChange: true })).toBe(true);
    expect(await verifyPassword(h, pw, { key, mustChange: false })).toBe(false);
    expect(await verifyPassword(h, pw)).toBe(false);
    expect(await verifyPassword(h, 'wrong-password', { key, mustChange: true })).toBe(false);
    expect(await verifyPassword(h, pw, { key: Buffer.alloc(32, 8), mustChange: true })).toBe(false);
  });

  it('take as long as an argon2 check, so speed never shows an account still has its temporary password', async () => {
    const h = hashTempPassword(key, 'abcd-efgh-jkmn');
    const t = performance.now();
    await verifyPassword(h, 'abcd-efgh-jkmn', { key, mustChange: true });
    expect(performance.now() - t).toBeGreaterThan(30);
  });

  it('leave argon2 passwords working as before', async () => {
    const h = await hashPassword('a long enough password');
    expect(await verifyPassword(h, 'a long enough password', { key, mustChange: false })).toBe(true);
    expect(await verifyPassword(h, 'not it at all')).toBe(false);
  });

  it('hash 4,000 temporary passwords in well under a second', () => {
    const t = performance.now();
    for (let i = 0; i < 4000; i++) hashTempPassword(key, generateTempPassword());
    expect(performance.now() - t).toBeLessThan(1000);
  });
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `cd backend && corepack pnpm exec vitest run test/temp-password.test.ts`
Expected: FAIL — `hashTempPassword` / `TEMP_HASH_PREFIX` not exported.

- [ ] **Step 3: Implement in `password.ts`**

Change the import line and replace `verifyPassword`:

```ts
import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { hash, verify } from '@node-rs/argon2';
```

```ts
/**
 * Temporary passwords Edura makes (generateTempPassword: 12 random characters, about 60 bits) for new
 * students and parents are stored as a keyed hash: argon2 for 4,000 of them took minutes (spec
 * 2026-12-15 §3). Safe because the value is random, the key never leaves the server, and the hash is
 * accepted only until the person chooses their own password, which is always argon2.
 */
export const TEMP_HASH_PREFIX = 'tmp$';
export const hashTempPassword = (key: Buffer, password: string): string =>
  TEMP_HASH_PREFIX + createHmac('sha256', key).update(password).digest('hex');

export async function verifyPassword(
  passwordHash: string,
  password: string,
  temp?: { key: Buffer; mustChange: boolean },
): Promise<boolean> {
  if (!passwordHash.startsWith(TEMP_HASH_PREFIX))
    return verify(passwordHash, password).catch(() => false);
  // Same time as an argon2 check, so a quick answer never reveals a still-temporary password.
  await verify(await dummyHash(), password).catch(() => false);
  if (!temp?.mustChange) return false;
  const given = Buffer.from(hashTempPassword(temp.key, password));
  const stored = Buffer.from(passwordHash);
  return given.length === stored.length && timingSafeEqual(given, stored);
}
```

(`dummyHash` is declared below `verifyPassword`; it is only called at run time, so the order is fine.)

- [ ] **Step 4: Run the test**

Run: `cd backend && corepack pnpm exec vitest run test/temp-password.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 5: Use the keyed hash when making students and parents**

In `people.service.ts`, import `hashTempPassword` (and drop `hashPasswordBulk` from the import if nothing else in the file uses it — the staff adders at lines ~438 and ~572 still do, so keep it), add next to the other private fields:

```ts
  private key?: Buffer;
  /** Key of the temporary-password hash (spec 2026-12-15 §3). */
  get tempKey(): Buffer {
    this.key ??= this.box.derive('temp-password:v1');
    return this.key;
  }
```

and replace `studentSecrets`:

```ts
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
```

- [ ] **Step 6: Accept the keyed hash at sign-in and at the password change**

In `auth.service.ts`: inject `SecretBox` in the constructor (`@Inject(SecretBox) box: SecretBox`, import from `../../../platform/crypto/secretbox.js`) and keep `private readonly tempKey: Buffer` set to `box.derive('temp-password:v1')`.

In `findAccount`, select the flag:

```ts
          .select({ user: users, hash: credentials.passwordHash, mustChange: credentials.mustChangePassword })
```

In `login`:

```ts
    const ok = await verifyPassword(row?.hash ?? (await dummyHash()), input.password, {
      key: this.tempKey,
      mustChange: row?.mustChange ?? false,
    });
```

In `changePassword`, select `mustChange: credentials.mustChangePassword` beside `hash` and call:

```ts
    if (
      !cred ||
      !(await verifyPassword(cred.hash, current, { key: this.tempKey, mustChange: cred.mustChange }))
    ) {
```

- [ ] **Step 7: Add an end-to-end check to the people tools suite**

Append to `backend/test/people-tools.test.ts` (imports `sql` from `drizzle-orm` at the top):

```ts
describe('temporary passwords of new students', () => {
  it('are stored as the fast keyed hash, sign in once, and become argon2 when changed', async () => {
    const s = await h.student(h.adminA);
    const hashOf = async () =>
      (
        await h.db.withPlatform({ actor: 't', action: 't', reason: 't' }, (tx) =>
          tx.execute<{ password_hash: string }>(
            sql`select password_hash from credentials where user_id = ${s.userId}`,
          ),
        )
      ).rows[0]?.password_hash ?? '';
    expect(await hashOf()).toMatch(/^tmp\$/);
    await h.signIn({ school: h.A.slug, username: s.username }, s.tempPassword);
    expect(await hashOf()).toMatch(/^\$argon2id\$/);
    // The temporary password no longer works once a real one is chosen.
    const again = await h.login({ school: h.A.slug, username: s.username, password: s.tempPassword });
    expect(again.res.statusCode).toBe(401);
  });
});
```

- [ ] **Step 8: Run the suites that sign people in**

Run: `cd backend && corepack pnpm exec vitest run test/temp-password.test.ts test/people-tools.test.ts test/audit-people.test.ts`
Expected: PASS.

- [ ] **Step 9: Commit**

```bash
git add backend/src/modules/identity/application/password.ts backend/src/modules/identity/application/auth.service.ts backend/src/modules/people/application/people.service.ts backend/test/temp-password.test.ts backend/test/people-tools.test.ts
git commit -m "feat(identity): keyed hash for Edura-made temporary passwords

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Email on the main API and on the servers

**Files:**
- Modify: `backend/src/platform/config/env.ts` (schema)
- Modify: `backend/src/platform/config/tokens.ts`
- Modify: `backend/src/platform/email/email.ts`
- Modify: `backend/src/app.module.ts` (providers)
- Modify: `backend/test/fixtures.ts:17-30` (`testEnv`)
- Create: `infra/aws/email.tf`
- Modify: `infra/aws/host/up.sh` (after the Gemini block, ~line 140)
- Modify: `infra/aws/dev/main.tf` (variables + SSM params beside `dev_gemini_api_key`)
- Modify: `.github/workflows/aws.yml:137-138`
- Test: `backend/test/contact-email-config.test.ts` (create)

**Interfaces:**
- Produces: `EMAIL` (DI token, value `EmailPort | null`); `contactEmailGateOn(env: Pick<Env, 'NODE_ENV' | 'RESEND_API_KEY' | 'CONTACT_EMAIL_GATE'>): boolean`; env keys `RESEND_API_KEY`, `MAIL_FROM`, `CONTACT_EMAIL_GATE`.

- [ ] **Step 1: Write the failing test**

Create `backend/test/contact-email-config.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { contactEmailGateOn } from '../src/platform/email/email.js';

describe('when students and parents are asked to confirm an email', () => {
  it('is on in development and tests unless turned off', () => {
    expect(contactEmailGateOn({ NODE_ENV: 'development', CONTACT_EMAIL_GATE: 'on' })).toBe(true);
    expect(contactEmailGateOn({ NODE_ENV: 'test', CONTACT_EMAIL_GATE: 'off' })).toBe(false);
  });
  it('is on in production only once a Resend key is set, so nobody is locked out before email works', () => {
    expect(contactEmailGateOn({ NODE_ENV: 'production', CONTACT_EMAIL_GATE: 'on' })).toBe(false);
    expect(
      contactEmailGateOn({
        NODE_ENV: 'production',
        CONTACT_EMAIL_GATE: 'on',
        RESEND_API_KEY: 're_0123456789abcdef',
      }),
    ).toBe(true);
  });
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `cd backend && corepack pnpm exec vitest run test/contact-email-config.test.ts`
Expected: FAIL — `contactEmailGateOn` not exported.

- [ ] **Step 3: Env keys**

In `env.ts`, after `GEMINI_API_KEY`:

```ts
  // Resend (platform/email): sends the codes students and parents use to confirm their email.
  // Backend only. MAIL_FROM must be on a domain verified in Resend to reach anyone but the account owner.
  RESEND_API_KEY: z.preprocess(blank, z.string().min(10).optional()),
  MAIL_FROM: z.preprocess(blank, z.string().optional()),
  // Students and parents (username sign-in) confirm an email before using Edura (spec 2026-12-15 §2.3).
  // Tests turn it off and the suites that test it turn it on.
  CONTACT_EMAIL_GATE: z.enum(['on', 'off']).default('on'),
```

- [ ] **Step 4: Gate helper and DI token**

Append to `backend/src/platform/email/email.ts`:

```ts
/** Whether username accounts must confirm an email: never in production before email can be sent. */
export function contactEmailGateOn(env: {
  NODE_ENV: string;
  RESEND_API_KEY?: string;
  CONTACT_EMAIL_GATE: 'on' | 'off';
}): boolean {
  return env.CONTACT_EMAIL_GATE === 'on' && (env.NODE_ENV !== 'production' || Boolean(env.RESEND_API_KEY));
}
```

Append to `backend/src/platform/config/tokens.ts`:

```ts
/** The email sender (platform/email), or null when email is not set up and the gate is off. */
export const EMAIL = Symbol('EMAIL');
```

In `app.module.ts` providers (near `OtpService`):

```ts
        {
          provide: EMAIL,
          useFactory: (env: Env) => (contactEmailGateOn(env) ? createEmail(env) : null),
          inject: [ENV],
        },
```

(import `EMAIL` from `./platform/config/tokens.js`, `contactEmailGateOn, createEmail` from `./platform/email/email.js`, and `Env` type if not already imported.)

In `backend/test/fixtures.ts` `testEnv`, beside `JOBS_WORKER: 'off'`:

```ts
    CONTACT_EMAIL_GATE: 'off', // spec 2026-12-15: the contact-email suite turns it on
```

- [ ] **Step 5: Run the test and typecheck**

Run: `cd backend && corepack pnpm exec vitest run test/contact-email-config.test.ts && corepack pnpm typecheck`
Expected: PASS, typecheck clean.

- [ ] **Step 6: Servers — Terraform, start script, workflow**

Create `infra/aws/email.tf`:

```hcl
# ---------------------------------------------------------------- Resend (email codes)
# Students and parents confirm an email at first sign-in with a code sent through Resend
# (backend/src/platform/email). The key is made in the Resend dashboard and stored as the GitHub
# secret RESEND_API_KEY; the sender (repository variable MAIL_FROM, e.g. "Edura <no-reply@...>")
# must be on a domain verified in Resend. Empty key = no parameter = the API does not ask anyone to
# confirm an email (contactEmailGateOn), so nobody is locked out before email works.
variable "resend_api_key" {
  type        = string
  default     = ""
  sensitive   = true
  description = "Resend API key (GitHub secret RESEND_API_KEY). Empty = no email step."
}

variable "mail_from" {
  type        = string
  default     = ""
  description = "Sender for Edura email, on a domain verified in Resend (repository variable MAIL_FROM)."
}

resource "aws_ssm_parameter" "resend_api_key" {
  count       = nonsensitive(var.resend_api_key != "") ? 1 : 0
  name        = "/edura/resend-api-key"
  description = "Resend API key, read by up.sh. Made by Terraform from a GitHub secret."
  type        = "SecureString"
  value       = var.resend_api_key
}

resource "aws_ssm_parameter" "mail_from" {
  count       = var.mail_from != "" ? 1 : 0
  name        = "/edura/mail-from"
  description = "Sender address for Edura email, read by up.sh."
  type        = "String"
  value       = var.mail_from
}
```

In `infra/aws/host/up.sh`, right after the Gemini `fi`:

```sh
# Optional: email codes (Resend), from $P/resend-api-key and $P/mail-from (infra/aws/email.tf).
# Without the key the API never asks students and parents to confirm an email.
RESEND=$(param resend-api-key || true)
if [ -n "$RESEND" ]; then
  MAIL_FROM_VALUE=$(param mail-from || true)
  {
    echo "RESEND_API_KEY=$RESEND"
    if [ -n "$MAIL_FROM_VALUE" ]; then echo "MAIL_FROM=$MAIL_FROM_VALUE"; fi
  } >>"$R/api.env"
fi
```

In `infra/aws/dev/main.tf`, beside `variable "dev_gemini_api_key"` and its `aws_ssm_parameter`, add `dev_resend_api_key` (sensitive) and `dev_mail_from` variables and SSM parameters named `/edura-dev/resend-api-key` (SecureString) and `/edura-dev/mail-from` (String), with the same `count` pattern as `dev_gemini_api_key`.

In `.github/workflows/aws.yml`, beside the two Gemini lines:

```yaml
          TF_VAR_resend_api_key: ${{ secrets.RESEND_API_KEY }}
          TF_VAR_mail_from: ${{ vars.MAIL_FROM }}
          TF_VAR_dev_resend_api_key: ${{ secrets.RESEND_API_KEY_DEV }}
          TF_VAR_dev_mail_from: ${{ vars.MAIL_FROM_DEV }}
```

Run: `cd infra/aws && terraform fmt -check email.tf dev/main.tf || terraform fmt email.tf dev/main.tf`
Expected: formatted (no `terraform apply` from here).

- [ ] **Step 7: Commit**

```bash
git add backend/src/platform/config/env.ts backend/src/platform/config/tokens.ts backend/src/platform/email/email.ts backend/src/app.module.ts backend/test/fixtures.ts backend/test/contact-email-config.test.ts infra/aws/email.tf infra/aws/host/up.sh infra/aws/dev/main.tf .github/workflows/aws.yml
git commit -m "feat(email): Resend on the main API and servers, off until a key is set

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: Confirm-your-email gate and its two endpoints

**Files:**
- Modify: `backend/src/platform/errors/error-codes.ts` (codes + `CANONICAL_OVERRIDES`)
- Modify: `backend/src/platform/authz/access.ts` (AuthContext, key, decorator, guard)
- Modify: `backend/src/modules/identity/application/sessions.service.ts:105-125,180-195`
- Create: `backend/src/modules/identity/application/contact-email.service.ts`
- Modify: `backend/src/modules/identity/http/auth.controller.ts` (decorators on me/logout/change-password; `/auth/me` field; two endpoints)
- Modify: `backend/src/app.module.ts` (register `ContactEmailService`)
- Test: `backend/test/contact-email.test.ts` (create)

**Interfaces:**
- Consumes: `EMAIL`, `contactEmailGateOn` (Task 3); `users.contactEmail*` (Task 1).
- Produces: `AuthContext.mustVerifyEmail: boolean`; `AllowWhileEmailUnverified()`; error codes `AUTH_EMAIL_VERIFICATION_REQUIRED` (403), `AUTH_EMAIL_CODE_INCORRECT` (400), `EMAIL_NOT_CONFIGURED` (503), `EMAIL_NOT_SENT` (503); `POST /v1/auth/contact-email/send {email}` → `{ expiresInS }`; `POST /v1/auth/contact-email/confirm {email, code}` → 204; `GET /v1/auth/me` adds `mustVerifyEmail`.

- [ ] **Step 1: Write the failing test**

Create `backend/test/contact-email.test.ts`:

```ts
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EMAIL } from '../src/platform/config/tokens.js';
import type { EmailPort } from '../src/platform/email/email.js';
import { harness } from './harness.js';

type H = Awaited<ReturnType<typeof harness>>;
let h: H;
const sent: { to: string; text: string }[] = [];
let failNext = false;
const codeFor = (to: string) =>
  /\d{6}/.exec(sent.filter((m) => m.to === to).at(-1)?.text ?? '')?.[0] ?? '';
const uniq = () => Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36);

beforeAll(async () => {
  h = await harness({
    CONTACT_EMAIL_GATE: 'on',
    RATE_LIMIT_IP_PER_MINUTE: '1000000',
    RATE_LIMIT_USER_PER_MINUTE: '1000000',
    RATE_LIMIT_TENANT_PER_MINUTE: '1000000',
  });
  const port = h.app.get<EmailPort>(EMAIL);
  port.send = async (m) => {
    if (failNext) {
      failNext = false;
      throw new Error('Resend answered 500');
    }
    sent.push(m);
  };
}, 240_000);
afterAll(async () => {
  await h.close();
});

/** A student who has changed the temporary password: the email step is next. */
async function student() {
  const s = await h.student(h.adminA);
  return { ...s, cookie: await h.signIn({ school: h.A.slug, username: s.username }, s.tempPassword) };
}

describe('students and parents confirm an email at first sign-in', () => {
  it('refuses everything else until a code sent to the address is confirmed', async () => {
    const s = await student();
    const me = (await h.call('GET', '/auth/me', s.cookie)).json();
    expect(me.mustVerifyEmail).toBe(true);
    const blocked = await h.call('GET', '/communications/notifications', s.cookie);
    expect([blocked.statusCode, blocked.json().code]).toEqual([403, 'AUTH_EMAIL_VERIFICATION_REQUIRED']);

    const to = `family-${uniq()}@example.test`;
    const send = await h.call('POST', '/auth/contact-email/send', s.cookie, { email: to });
    expect(send.statusCode).toBe(200);
    expect(send.json().expiresInS).toBe(600);
    const code = codeFor(to);
    const wrong = code === '000000' ? '111111' : '000000';
    const bad = await h.call('POST', '/auth/contact-email/confirm', s.cookie, { email: to, code: wrong });
    expect([bad.statusCode, bad.json().code]).toEqual([400, 'AUTH_EMAIL_CODE_INCORRECT']);
    const good = await h.call('POST', '/auth/contact-email/confirm', s.cookie, { email: to, code });
    expect(good.statusCode).toBe(204);

    expect((await h.call('GET', '/communications/notifications', s.cookie)).statusCode).toBe(200);
    expect((await h.call('GET', '/auth/me', s.cookie)).json().mustVerifyEmail).toBe(false);
  });

  it('lets a family share one address, even one that is a staff sign-in email', async () => {
    const shared = h.A.ownerEmail; // a staff sign-in email: contact emails are not unique
    for (const s of [await student(), await student()]) {
      await h.call('POST', '/auth/contact-email/send', s.cookie, { email: shared });
      const ok = await h.call('POST', '/auth/contact-email/confirm', s.cookie, {
        email: shared,
        code: codeFor(shared),
      });
      expect(ok.statusCode).toBe(204);
    }
  });

  it('comes after the temporary password, and never applies to staff', async () => {
    const s = await h.student(h.adminA);
    const first = await h.login({ school: h.A.slug, username: s.username, password: s.tempPassword });
    const early = await h.call('POST', '/auth/contact-email/send', first.cookie, { email: 'x@example.test' });
    expect(early.json().code).toBe('AUTH_PASSWORD_CHANGE_REQUIRED');
    expect((await h.call('GET', '/communications/notifications', h.adminA)).statusCode).toBe(200);
  });

  it('allows 3 codes an hour per address, and says so when email cannot be sent', async () => {
    const s = await student();
    const to = `limit-${uniq()}@example.test`;
    for (let i = 0; i < 3; i++)
      expect((await h.call('POST', '/auth/contact-email/send', s.cookie, { email: to })).statusCode).toBe(200);
    const fourth = await h.call('POST', '/auth/contact-email/send', s.cookie, { email: to });
    expect([fourth.statusCode, fourth.json().code]).toEqual([429, 'RATE_LIMITED']);

    const t = await student();
    failNext = true;
    const down = await h.call('POST', '/auth/contact-email/send', t.cookie, { email: `down-${uniq()}@example.test` });
    expect([down.statusCode, down.json().code]).toEqual([503, 'EMAIL_NOT_SENT']);
    expect((await h.call('POST', '/auth/logout', t.cookie)).statusCode).toBeLessThan(300);
  });
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `cd backend && corepack pnpm exec vitest run test/contact-email.test.ts`
Expected: FAIL — `mustVerifyEmail` undefined / 404 on `/auth/contact-email/send`.

- [ ] **Step 3: Error codes**

In `error-codes.ts`, beside `AUTH_PASSWORD_CHANGE_REQUIRED`:

```ts
  AUTH_EMAIL_VERIFICATION_REQUIRED: {
    status: 403,
    title: 'Confirm your email address before using the application',
  },
  AUTH_EMAIL_CODE_INCORRECT: { status: 400, title: 'The code is wrong or has expired' },
  EMAIL_NOT_CONFIGURED: { status: 503, title: 'Email is not set up on this server' },
  EMAIL_NOT_SENT: { status: 503, title: 'The email could not be sent. Try again in a few minutes' },
```

and in `CANONICAL_OVERRIDES`:

```ts
  AUTH_EMAIL_VERIFICATION_REQUIRED: 'FAILED_PRECONDITION',
  EMAIL_NOT_CONFIGURED: 'FAILED_PRECONDITION',
  EMAIL_NOT_SENT: 'UNAVAILABLE',
```

- [ ] **Step 4: AuthContext, decorator and guard**

In `access.ts` `AuthContext`, after `mustChangePassword`:

```ts
  /** Username account without a confirmed email (spec 2026-12-15 §2.3): only me/logout/the email step. */
  mustVerifyEmail: boolean;
```

Beside `ALLOW_PASSWORD_CHANGE_KEY` / `AllowWhilePasswordChangeRequired`:

```ts
export const ALLOW_EMAIL_UNVERIFIED_KEY = 'edura:allow-email-unverified';
/** Reachable before a username account has confirmed its email (the email step itself, me, logout). */
export const AllowWhileEmailUnverified = () => SetMetadata(ALLOW_EMAIL_UNVERIFIED_KEY, true);
```

In the guard, right after the `AUTH_PASSWORD_CHANGE_REQUIRED` block:

```ts
    if (
      auth.mustVerifyEmail &&
      !auth.mustChangePassword &&
      !this.reflector.getAllAndOverride<boolean | undefined>(ALLOW_EMAIL_UNVERIFIED_KEY, [
        ctx.getHandler(),
        ctx.getClass(),
      ])
    ) {
      throw new AppError('AUTH_EMAIL_VERIFICATION_REQUIRED');
    }
```

- [ ] **Step 5: Sessions carry the flag**

In `sessions.service.ts`: inject `@Inject(ENV) env: Env` if the constructor does not have it yet, and keep `private readonly emailGate = contactEmailGateOn(env)` (set in the constructor). In `resolve`'s select, add:

```ts
          noEmail: sql<boolean>`${users.email} is null and ${users.contactEmailVerifiedAt} is null`,
```

carry it out of the `found` block beside `mustChange` (`mustVerify: s.noEmail`), and in the context:

```ts
      mustChangePassword: found.mustChange ?? false,
      mustVerifyEmail: this.emailGate && (found.mustVerify ?? false),
```

Every other place that builds an `AuthContext` (typecheck lists them) sets `mustVerifyEmail: false`.

- [ ] **Step 6: The service**

Create `backend/src/modules/identity/application/contact-email.service.ts`:

```ts
import { Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { recordAudit } from '../../../platform/audit/audit.js';
import { EMAIL } from '../../../platform/config/tokens.js';
import { ALL_CAMPUSES, Db } from '../../../platform/db/db.js';
import type { EmailPort } from '../../../platform/email/email.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { users } from '../infrastructure/schema.js';
import { OtpService } from './otp.service.js';

const PURPOSE = 'verify_contact_email';

/**
 * The email a student or parent confirms at first sign-in (spec 2026-12-15 §2.3). A contact address,
 * not a sign-in email: not unique, so a family can share one.
 */
@Injectable()
export class ContactEmailService {
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(OtpService) private readonly otp: OtpService,
    @Inject(EMAIL) private readonly email: EmailPort | null,
  ) {}

  async send(userId: string, address: string): Promise<{ expiresInS: number }> {
    if (!this.email) throw new AppError('EMAIL_NOT_CONFIGURED');
    const { code, expiresInS } = await this.otp.issue({ purpose: PURPOSE, destination: address, userId });
    try {
      await this.email.send({
        to: address,
        subject: 'Your Edura code',
        text: `Your Edura code is ${code}. It works for ${expiresInS / 60} minutes.\n\nIf you did not ask for it, you can ignore this email.`,
      });
    } catch {
      throw new AppError('EMAIL_NOT_SENT');
    }
    return { expiresInS };
  }

  async confirm(auth: { userId: string; institutionId?: string }, address: string, code: string) {
    if (!(await this.otp.verify({ purpose: PURPOSE, destination: address }, code)))
      throw new AppError('AUTH_EMAIL_CODE_INCORRECT');
    await this.db.global((tx) =>
      tx
        .update(users)
        .set({ contactEmail: address, contactEmailVerifiedAt: new Date() })
        .where(eq(users.id, auth.userId)),
    );
    if (auth.institutionId)
      await this.db.withTenant(
        { tenantId: auth.institutionId, actorUserId: auth.userId, campus: ALL_CAMPUSES },
        (tx) =>
          recordAudit(tx, {
            institutionId: auth.institutionId as string,
            actorUserId: auth.userId,
            action: 'identity.contact_email_confirmed',
            entityType: 'user',
            entityId: auth.userId,
          }),
      );
  }
}
```

Register `ContactEmailService` in `app.module.ts` providers next to `OtpService`.

- [ ] **Step 7: Endpoints and `/auth/me`**

In `auth.controller.ts`: import `AllowWhileEmailUnverified` and `ContactEmailService`, inject `@Inject(ContactEmailService) private readonly contactEmail: ContactEmailService`. Add `@AllowWhileEmailUnverified()` under `@AllowWhilePasswordChangeRequired()` on `logout`, `me` and `change-password`. In `me`'s return, after `mustChangePassword`:

```ts
      mustVerifyEmail: auth.mustVerifyEmail,
```

Add, after `changePassword`:

```ts
  @SessionOnly()
  @AllowWhileEmailUnverified()
  @Post('contact-email/send')
  @HttpCode(200)
  sendContactCode(@Auth() auth: AuthContext, @Body() raw: unknown) {
    const { email } = z.object({ email: contactEmail }).parse(raw);
    return this.contactEmail.send(auth.userId, email);
  }

  @SessionOnly()
  @AllowWhileEmailUnverified()
  @Post('contact-email/confirm')
  @HttpCode(204)
  async confirmContactEmail(@Auth() auth: AuthContext, @Body() raw: unknown) {
    const b = z
      .object({ email: contactEmail, code: z.string().trim().regex(/^\d{6}$/) })
      .parse(raw);
    const limit = this.limits.mfaConfirm.check(`ce:${auth.userId}`);
    if (!limit.allowed) throw new AppError('RATE_LIMITED', undefined, limit.retryAfterS);
    await this.contactEmail.confirm(auth, b.email, b.code);
    this.limits.mfaConfirm.reset(`ce:${auth.userId}`);
  }
```

with, near the top of the file:

```ts
const contactEmail = z.string().trim().toLowerCase().email().max(254);
```

- [ ] **Step 8: Run the tests**

Run: `cd backend && corepack pnpm exec vitest run test/contact-email.test.ts test/contact-email-config.test.ts`
Expected: PASS. Then run the whole backend suite once, since every request now passes the new guard line: `cd backend && corepack pnpm exec vitest run` — Expected: PASS (the gate is off in `testEnv`).

- [ ] **Step 9: Commit**

```bash
git add backend/src/platform/errors/error-codes.ts backend/src/platform/authz/access.ts backend/src/modules/identity backend/src/app.module.ts backend/test/contact-email.test.ts
git commit -m "feat(identity): students and parents confirm an email by code at first sign-in

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: Parents without an email get a username (backend + Student Store form)

**Files:**
- Modify: `backend/src/modules/people/http/people.controller.ts:61-91` (`studentForm`, `studentBody`)
- Modify: `backend/src/modules/people/application/people.service.ts` (`NewStudent` type ~line 39, `insertStudent` ~615-720, new `parentUsername`)
- Modify: callers found by typecheck that read `guardian.email` from `insertStudent`'s result (e.g. `quotes.service.ts`)
- Modify: `frontend/web/app/(app)/store/store-form.tsx:39,100,361,197`
- Test: `backend/test/parent-accounts.test.ts` (create)

**Interfaces:**
- Produces: `parentUsername(student: string, taken: ReadonlySet<string>): string`; `insertStudent(...)` returns `guardian: { email: string | null; username: string | null; existing: boolean; tempPassword: string | null }`; `NewStudent.guardian: { name?: string; email?: string; phone?: string }`.

- [ ] **Step 1: Write the failing test**

Create `backend/test/parent-accounts.test.ts`:

```ts
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parentUsername } from '../src/modules/people/application/people.service.js';
import { memberships } from '../src/modules/tenancy/infrastructure/schema.js';
import { harness } from './harness.js';

type H = Awaited<ReturnType<typeof harness>>;
let h: H;
const uniq = () => Date.now().toString(36) + Math.floor(Math.random() * 1e5).toString(36);
const platform = { actor: 't', action: 't', reason: 't' };
const activate = (userId: string) =>
  h.db.withPlatform(platform, (tx) =>
    tx.update(memberships).set({ status: 'active' }).where(eq(memberships.userId, userId)),
  );
const userOf = async (username: string) =>
  (
    await h.db.withPlatform(platform, (tx) =>
      tx.execute<{ user_id: string }>(sql`select user_id from login_identifiers where username = ${username}`),
    )
  ).rows[0]?.user_id as string;

beforeAll(async () => {
  h = await harness({ RATE_LIMIT_USER_PER_MINUTE: '1000000' });
}, 240_000);
afterAll(async () => {
  await h.close();
});

describe('parent usernames', () => {
  it('are the student username + .parent, numbered when taken, and always valid', () => {
    expect(parentUsername('amna.khan', new Set())).toBe('amna.khan.parent');
    expect(parentUsername('amna.khan', new Set(['amna.khan.parent']))).toBe('amna.khan.parent2');
    const long = parentUsername('a-very-long-student-username-x', new Set());
    expect(long).toMatch(/^[a-z0-9][a-z0-9._-]{2,29}$/);
    expect(parentUsername('abc_', new Set())).toBe('abc.parent');
  });
});

describe('adding a student without the parent’s email', () => {
  it('makes a parent who signs in through the Guardians door with a username', async () => {
    const username = `kid.${uniq()}`;
    const res = await h.call('POST', '/people/students', h.adminA, {
      name: 'Amna Khan',
      username,
      guardian: { name: 'Imran Khan', phone: '0300 1234567' },
    });
    expect(res.statusCode).toBe(201);
    const g = res.json().guardian;
    expect(g).toMatchObject({ email: null, username: `${username}.parent`, existing: false });
    await activate(await userOf(username));
    await activate(await userOf(g.username));
    const signIn = await h.login({
      school: h.A.slug,
      username: g.username,
      password: g.tempPassword,
      door: 'guardian',
    });
    expect(signIn.res.statusCode).toBe(200);
  });

  it('names a parent with no name after the child, and still reuses a parent by email for siblings', async () => {
    const lone = await h.call('POST', '/people/students', h.adminA, {
      name: 'Bilal Ahmed',
      username: `kid.${uniq()}`,
    });
    expect(lone.statusCode).toBe(201);
    const id = await userOf(lone.json().guardian.username);
    const [{ name } = { name: '' }] = (
      await h.db.withPlatform(platform, (tx) =>
        tx.execute<{ name: string }>(sql`select display_name as name from users where id = ${id}`),
      )
    ).rows;
    expect(name).toBe('Parent of Bilal Ahmed');

    const email = `p-${uniq()}@example.test`;
    const one = { name: 'Parent', email, phone: '0300 1234567' };
    await h.call('POST', '/people/students', h.adminA, { name: 'Sib One', username: `kid.${uniq()}`, guardian: one });
    const two = await h.call('POST', '/people/students', h.adminA, { name: 'Sib Two', username: `kid.${uniq()}`, guardian: one });
    expect(two.json().guardian).toMatchObject({ email, username: null, existing: true, tempPassword: null });
  });
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `cd backend && corepack pnpm exec vitest run test/parent-accounts.test.ts`
Expected: FAIL — `parentUsername` not exported; 400 for the guardian without email.

- [ ] **Step 3: Optional guardian details in the forms**

In `people.controller.ts`, above `studentForm`:

```ts
/** A parent's details: all optional (spec 2026-12-15 §2.2); without an email the parent gets a username. */
const guardianForm = z
  .object({ name: name.optional(), email: email.optional(), phone: phone.optional() })
  .default({});
```

and in both `studentForm` and `studentBody` replace `guardian: z.object({ name, email, phone }),` with `guardian: guardianForm,`.

In `people.service.ts`, change the `NewStudent` guardian type to `guardian: { name?: string; email?: string; phone?: string };`.

- [ ] **Step 4: `parentUsername` and the new parent branch**

Add near `assignmentCampus` in `people.service.ts`:

```ts
/** "amna.khan" -> "amna.khan.parent", then "amna.khan.parent2", ...; always a valid username (<= 30). */
export function parentUsername(student: string, taken: ReadonlySet<string>): string {
  const base = `${student.slice(0, 20).replace(/[._-]+$/, '')}.parent`;
  let u = base;
  for (let n = 2; taken.has(u); n++) u = `${base}${n}`;
  return u;
}
```

In `insertStudent`, replace `const guardianEmail = input.guardian.email.trim().toLowerCase();` with

```ts
    const guardianEmail = input.guardian.email?.trim().toLowerCase() || null;
```

replace the existing-guardian lookup and the creation block with:

```ts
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
          const prefix = `${username.slice(0, 20).replace(/[._-]+$/, '')}.parent`;
          const taken = await tx
            .select({ username: loginIdentifiers.username })
            .from(loginIdentifiers)
            .where(sql`${loginIdentifiers.username} like ${`${prefix}%`}`);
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
```

and the returned `guardian`:

```ts
        guardian: {
          email: guardianEmail,
          username: guardianUsername,
          existing: Boolean(existing),
          tempPassword: existing ? null : guardianPassword,
        },
```

(`sql` is already imported from `drizzle-orm` in this file; add it if not.)

- [ ] **Step 5: Typecheck and fix readers of `guardian.email`**

Run: `corepack pnpm --filter @edura/backend typecheck`
Expected: errors where `guardian.email` was assumed `string`; pass `string | null` through. Re-run until PASS.

- [ ] **Step 6: Run the tests**

Run: `cd backend && corepack pnpm exec vitest run test/parent-accounts.test.ts test/people-tools.test.ts`
Expected: PASS.

- [ ] **Step 7: Student Store form — email optional, parent username shown**

In `frontend/web/app/(app)/store/store-form.tsx`:
- line 39 type: `guardian: { email: string | null; username: string | null; tempPassword: string | null };`
- line 100: `guardian: { name: v(k, 'gname'), email: v(k, 'gemail') || undefined, phone: v(k, 'gphone') },`
- line 361: remove `required` from the `gemail` input and change its label text to `Guardian email (optional)`; add under it `<span className="hint">Without an email, Edura makes the guardian a username. They add and confirm an email when they first sign in.</span>`
- line 197: `{ label: 'Guardian sign-in', value: s.guardian.email ?? s.guardian.username ?? '' },`

Run: `corepack pnpm --filter @edura/web typecheck && corepack pnpm exec biome check --write "frontend/web/app/(app)/store/store-form.tsx"`
Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add backend/src/modules/people backend/src/modules/quotes backend/src/modules/admissions backend/test/parent-accounts.test.ts "frontend/web/app/(app)/store/store-form.tsx"
git commit -m "feat(people): parents without an email get a username login

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: The reader understands Class, Section, Campus and the 4-column CSV

**Files:**
- Modify: `backend/src/modules/people/application/import-file.ts` (FIELDS.students, `tableFromGrid`, `readImportFile`)
- Test: `backend/test/import-file.test.ts`

**Interfaces:**
- Produces: student rows may carry `place: { className?: string; section?: string; campus?: string }`; guardian fields no longer required; `readImportFile` of a header-less students CSV returns rows in the fixed order with `columns` headers `(column 1)`..`(column 4)`.

- [ ] **Step 1: Write the failing tests**

Append to `backend/test/import-file.test.ts`:

```ts
describe('the 4-column student file (name, class, section, campus)', () => {
  it('reads it with a header row, in any case', async () => {
    const r = await readImportFile(
      csv('STUDENT NAME,class,Section,CAMPUS\nAmna Khan,Grade 5,A,Main Campus\n'),
      'students',
    );
    expect(r.rows).toEqual([
      { name: 'Amna Khan', place: { className: 'Grade 5', section: 'A', campus: 'Main Campus' } },
    ]);
    expect(r.missing).toEqual([]);
  });

  it('reads it with no header row, as Excel saves it (BOM, CRLF, blank section)', async () => {
    const r = await readImportFile(
      csv('﻿Amna Khan,Grade 5,Primary,Main Campus\r\nBilal Ahmed,grade 6,,city campus\r\n'),
      'students',
    );
    expect(r.rows).toEqual([
      { name: 'Amna Khan', place: { className: 'Grade 5', section: 'Primary', campus: 'Main Campus' } },
      { name: 'Bilal Ahmed', place: { className: 'grade 6', campus: 'city campus' } },
    ]);
    expect(r.columns.map((c) => c.field)).toEqual(['Student name', 'Class', 'Section', 'Campus']);
  });

  it('no longer needs guardian columns', async () => {
    const r = await readImportFile(csv('Name,Class\nAmna Khan,5-A\n'), 'students');
    expect(r.missing).toEqual([]);
    expect(r.rows).toEqual([{ name: 'Amna Khan', place: { className: '5-A' } }]);
  });
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `cd backend && corepack pnpm exec vitest run test/import-file.test.ts`
Expected: the three new tests FAIL.

- [ ] **Step 3: New fields; guardian fields optional**

In `FIELDS.students`: remove `required: true` from `guardian.email`, `guardian.phone` and `guardian.name`. Insert, before the `name` entry:

```ts
    { key: 'place.campus', label: 'Campus', match: [/^(campus|branch)( name)?$/, /campus|branch/] },
    { key: 'place.section', label: 'Section', match: [/^(section|sec|wing)( name)?$/, /section|\bsec\b/] },
    {
      key: 'place.className',
      label: 'Class',
      match: [/^(class|grade|standard|std)( name)?$/, /^(?!.*(teacher|roll|section)).*\b(class|grade)\b/],
    },
```

- [ ] **Step 4: A header must name the student; otherwise the fixed order**

In `tableFromGrid`, score a row only when, for students, it has a name column:

```ts
  grid.slice(0, 50).forEach((r, i) => {
    const m = matchColumns(r, kind);
    const score = kind === 'students' && !m.has('name') ? 0 : m.size;
    if (score > best) [at, best] = [i, score];
  });
```

In `readImportFile`, after `const table = ...`, add the header-less fallback and use it:

```ts
  // A students CSV with no header row (the owner's 4-column file): name, class, section, campus.
  const FIXED = ['name', 'place.className', 'place.section', 'place.campus'];
  const positional =
    !isPdf && kind === 'students' && !table
      ? grid
          .filter((r) => r.some((c) => c.trim()))
          .map((r) => new Map(FIXED.map((key, i) => [key, (r[i] ?? '').trim()])))
      : null;
```

then, where `records` and `found` are decided:

```ts
  const records = positional ?? (asTable ? tabled : labelled.records);
  const found = positional
    ? new Map(FIXED.map((key, i) => [key, `(column ${i + 1})`]))
    : asTable
      ? new Map([...map].map(([key, col]) => [key, asTable.headers[col] ?? '']))
      : labelled.labels;
```

`parseCsv` already splits CRLF. Strip Excel's byte-order mark where the CSV is decoded: `parseCsv(new TextDecoder().decode(bytes).replace(/^﻿/, ''))`.

- [ ] **Step 5: Update the existing expectations that the change moves**

Run: `cd backend && corepack pnpm exec vitest run test/import-file.test.ts` and update only these, which now differ by design:
- `'Class Name', 'Admission Date', ...` → expected becomes `{ 'place.className': 0, 'guardian.name': 3, name: 4 }`.
- The "finds the table under a title" test: each expected row whose file gives a class gains `place: { className: '<cell>' }` (`'5-A'` for Amna Khan, `'6-B'` for Muhammad Abdullah, and the class cell for any later row); `ignored` becomes `['Sr#']`.
- The "says which required column is absent" test: `missing` becomes `[]`, and the expected row loses the empty `email` key: `{ name: 'Amna Khan', guardian: { name: 'Imran Khan', phone: '03001234567' } }`.
- The "one person per block" test: each row gains `place: { className: '5' }`.
Any other difference is a bug in Steps 3-4: fix the code, not the test.

- [ ] **Step 6: Run the reader tests and the PDF import suite**

Run: `cd backend && corepack pnpm exec vitest run test/import-file.test.ts test/people-tools.test.ts`
Expected: `import-file` PASS. `people-tools` "reads a student list" may now fail on the class field; it is rewritten in Task 9 — note it and go on.

- [ ] **Step 7: Commit**

```bash
git add backend/src/modules/people/application/import-file.ts backend/test/import-file.test.ts
git commit -m "feat(import): read Class, Section, Campus and the header-less 4-column file

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 7: Placement matcher (rules first, AI picks by number)

**Files:**
- Create: `backend/src/modules/people/application/placement-match.ts`
- Test: `backend/test/placement-match.test.ts` (create)

**Interfaces:**
- Produces:
  - `interface Places { campuses: { id: string; name: string }[]; classes: { id: string; campusId: string; name: string; section: string }[] }`
  - `interface Wanted { className: string; section: string; campus: string }`
  - `type How = 'exact' | 'letter' | 'ai' | 'none'`
  - `interface PlaceMatch extends Wanted { key: string; campusId: string | null; classId: string | null; how: How }`
  - `type Pick = (entry: string, options: string[]) => Promise<number | null>` (1-based)
  - `norm(s: string): string`, `placeKey(w: Wanted): string`
  - `matchPlaces(wanted: Wanted[], places: Places, defaultCampusId: string | null, pick: Pick | null): Promise<PlaceMatch[]>` — one entry per distinct key, in first-seen order.

- [ ] **Step 1: Write the failing test**

Create `backend/test/placement-match.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import {
  matchPlaces,
  norm,
  type Pick,
  type Places,
} from '../src/modules/people/application/placement-match.js';

const places: Places = {
  campuses: [
    { id: 'main', name: 'Main Campus' },
    { id: 'city', name: 'City Campus' },
  ],
  classes: [
    { id: 'g5a', campusId: 'main', name: 'Grade 5 A', section: 'Primary' },
    { id: 'g5b', campusId: 'main', name: 'Grade 5 B', section: 'Primary' },
    { id: 'g9', campusId: 'main', name: 'Grade 9', section: 'Secondary' },
    { id: 'c6a', campusId: 'city', name: 'Grade 6 A', section: 'Primary' },
  ],
};
const w = (className: string, section: string, campus: string) => ({ className, section, campus });

describe('matching class, section and campus', () => {
  it('ignores case, spaces, dashes and "Class" vs "Grade"', () => {
    expect(norm('  CLASS-5   a ')).toBe('grade 5 a');
    expect(norm('Grade5')).toBe('grade 5');
  });

  it('reads the section as an Edura section, or as a letter', async () => {
    const m = await matchPlaces(
      [w('grade 9', 'secondary', 'main campus'), w('Class 5', 'b', 'MAIN CAMPUS'), w('Grade 6', 'A', 'City Campus')],
      places,
      null,
      null,
    );
    expect(m.map((x) => [x.classId, x.how])).toEqual([
      ['g9', 'exact'],
      ['g5b', 'letter'],
      ['c6a', 'letter'],
    ]);
  });

  it('uses the selected campus when the cell is blank, and resolves each distinct value once', async () => {
    const asked: string[] = [];
    const pick: Pick = async (entry) => {
      asked.push(entry);
      return null;
    };
    const m = await matchPlaces(
      Array.from({ length: 500 }, () => w('Grade 5 A', '', '')).concat([w('Grde 5 A', '', '')]),
      places,
      'main',
      pick,
    );
    expect(m).toHaveLength(2);
    expect(m[0]).toMatchObject({ campusId: 'main', classId: 'g5a', how: 'exact' });
    expect(asked).toEqual(['Grde 5 A']); // only the odd spelling reaches the AI, once
  });

  it('lets the AI pick by number, and treats anything else as not matched', async () => {
    const byNumber: Pick = async (_entry, options) => options.indexOf('Grade 5 B (Primary)') + 1;
    const [ai] = await matchPlaces([w('panchvi B', '', 'Main Campus')], places, null, byNumber);
    expect(ai).toMatchObject({ classId: 'g5b', how: 'ai' });

    const nothing: Pick = async () => null;
    const [none] = await matchPlaces([w('Grade 12', '', 'Main Campus')], places, null, nothing);
    expect(none).toMatchObject({ classId: null, how: 'none' });

    const [noCampus] = await matchPlaces([w('Grade 5 A', '', 'Lahore')], places, null, null);
    expect(noCampus).toMatchObject({ campusId: null, classId: null, how: 'none' });
  });

  it('asks about a misspelt campus against the campus list', async () => {
    const pick: Pick = async (entry, options) => (entry === 'Mian Campus' ? options.indexOf('Main Campus') + 1 : null);
    const [m] = await matchPlaces([w('Grade 5 A', '', 'Mian Campus')], places, null, pick);
    expect(m).toMatchObject({ campusId: 'main', classId: 'g5a', how: 'ai' });
  });
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `cd backend && corepack pnpm exec vitest run test/placement-match.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement**

Create `backend/src/modules/people/application/placement-match.ts`:

```ts
/**
 * What a student file says about class, section and campus -> Edura's own class and campus
 * (spec 2026-12-15 §4.2). Rules first; what is left goes to the language model, which only names an
 * option by number (the Rahbar technique, assistant/router.ts): a few tokens per distinct value, and
 * it never sees a student's name.
 */
export interface Places {
  campuses: { id: string; name: string }[];
  /** Classes of the current year, with their section's name. */
  classes: { id: string; campusId: string; name: string; section: string }[];
}
export interface Wanted {
  className: string;
  section: string;
  campus: string;
}
export type How = 'exact' | 'letter' | 'ai' | 'none';
export interface PlaceMatch extends Wanted {
  key: string;
  campusId: string | null;
  classId: string | null;
  how: How;
}
/** Asks which numbered option `entry` means: 1-based, or null for none. */
export type Pick = (entry: string, options: string[]) => Promise<number | null>;

/** "CLASS-5  a" and "grade5 A" are both "grade 5 a". */
export const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[-_.,/]+/g, ' ')
    .replace(/([a-z])(\d)/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^class\b/, 'grade');
export const placeKey = (w: Wanted) => [w.className, w.section, w.campus].map(norm).join('|');

const AT_ONCE = 4;

export async function matchPlaces(
  wanted: Wanted[],
  places: Places,
  defaultCampusId: string | null,
  pick: Pick | null,
): Promise<PlaceMatch[]> {
  const distinct = new Map<string, Wanted>();
  for (const w of wanted) if (!distinct.has(placeKey(w))) distinct.set(placeKey(w), w);
  const list = [...distinct];
  const out: PlaceMatch[] = new Array(list.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(AT_ONCE, list.length) }, async () => {
      while (next < list.length) {
        const i = next++;
        const [key, w] = list[i] as [string, Wanted];
        out[i] = await matchOne(key, w, places, defaultCampusId, pick);
      }
    }),
  );
  return out;
}

async function matchOne(
  key: string,
  w: Wanted,
  places: Places,
  defaultCampusId: string | null,
  pick: Pick | null,
): Promise<PlaceMatch> {
  let how: How = 'exact';
  const none = { ...w, key, campusId: null, classId: null, how: 'none' as const };
  let campusId = w.campus.trim()
    ? (places.campuses.find((c) => norm(c.name) === norm(w.campus))?.id ?? null)
    : defaultCampusId;
  if (!campusId && w.campus.trim() && pick) {
    const n = await pick(w.campus.trim(), places.campuses.map((c) => c.name));
    campusId = n ? (places.campuses[n - 1]?.id ?? null) : null;
    if (campusId) how = 'ai';
  }
  if (!campusId) return none;

  const here = places.classes.filter((c) => c.campusId === campusId);
  const cls = norm(w.className);
  const sec = norm(w.section);
  const only = <T>(xs: T[]) => (xs.length === 1 ? xs[0] : undefined);
  // 1. An Edura section of that name, and the class inside it.
  let found = sec ? only(here.filter((c) => norm(c.section) === sec && norm(c.name) === cls)) : undefined;
  // 2. The section as a letter: "Grade 5" + "A" = "Grade 5 A".
  if (!found && sec) {
    found = only(here.filter((c) => norm(c.name) === `${cls} ${sec}`));
    if (found && how === 'exact') how = 'letter';
  }
  // 3. The class name alone, when only one class in the campus has it.
  if (!found) found = only(here.filter((c) => norm(c.name) === cls));
  // 4. The language model picks by number.
  if (!found && pick && here.length) {
    const shown = here.slice(0, 200);
    const n = await pick(
      [w.className, w.section].map((s) => s.trim()).filter(Boolean).join(' '),
      shown.map((c) => `${c.name} (${c.section})`),
    );
    found = n ? shown[n - 1] : undefined;
    if (found) how = 'ai';
  }
  return found ? { ...w, key, campusId, classId: found.id, how } : { ...none, campusId };
}
```

- [ ] **Step 4: Run the test**

Run: `cd backend && corepack pnpm exec vitest run test/placement-match.test.ts`
Expected: PASS (5 tests).

- [ ] **Step 5: Commit**

```bash
git add backend/src/modules/people/application/placement-match.ts backend/test/placement-match.test.ts
git commit -m "feat(import): match class, section and campus by rules, then AI by number

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 8: The read step returns matches (with Rahbar's AI)

**Files:**
- Modify: `backend/src/modules/people/application/people-tools.service.ts:24-27` (constructor), `:225-258` (`readImport`)
- Test: `backend/test/bulk-students.test.ts` (create; Task 9 adds to it)

**Interfaces:**
- Consumes: `matchPlaces`, `Places`, `Pick`, `placeKey` (Task 7); reader rows with `place` (Task 6).
- Produces: `POST /v1/student-tools/import/read?kind=students` answer adds `places: Places` (classes carry `section`) and `matches: PlaceMatch[]`; each student row with a class gains `matchKey: string`.

- [ ] **Step 1: Write the failing test**

Create `backend/test/bulk-students.test.ts`:

```ts
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { harness } from './harness.js';
import { made } from './quiz-world.js';

type H = Awaited<ReturnType<typeof harness>>;
let h: H;
let g5a: string;
let g5b: string;
const read = (text: string) =>
  h.app.inject({
    method: 'POST',
    url: '/v1/student-tools/import/read?kind=students',
    headers: { cookie: h.adminA, origin: 'http://localhost:3000', 'content-type': 'application/octet-stream' },
    payload: Buffer.from(text),
  });

beforeAll(async () => {
  h = await harness({
    RATE_LIMIT_IP_PER_MINUTE: '1000000',
    RATE_LIMIT_USER_PER_MINUTE: '1000000',
    RATE_LIMIT_TENANT_PER_MINUTE: '1000000',
  });
  await made(
    h.call('POST', '/academics/sessions', h.adminA, {
      name: 'This year',
      startsOn: '2026-01-01',
      endsOn: '2027-03-31',
      isCurrent: true,
    }),
  );
  const primary = await made<{ id: string }>(h.call('POST', '/academics/sections', h.adminA, { name: 'Primary' }));
  g5a = (await made<{ id: string }>(h.call('POST', '/academics/classes', h.adminA, { sectionId: primary.id, name: 'Grade 5 A' }))).id;
  g5b = (await made<{ id: string }>(h.call('POST', '/academics/classes', h.adminA, { sectionId: primary.id, name: 'Grade 5 B', capacity: 3 }))).id;
}, 240_000);
afterAll(async () => {
  await h.close();
});

describe('reading a 4-column student file', () => {
  it('matches each distinct class once, ignoring case, and says how', async () => {
    const res = await read(
      ['Student name,Class,Section,Campus', 'Amna Khan,grade 5,a,', 'Bilal Ahmed,GRADE 5,A,', 'Sara Ali,Grade 5 B,Primary,', 'Zara,Grade 12,,'].join('\n'),
    );
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.matches.map((m: { classId: string | null; how: string }) => [m.classId, m.how])).toEqual([
      [g5a, 'letter'],
      [g5b, 'exact'],
      [null, 'none'],
    ]);
    expect(body.rows[0].matchKey).toBe(body.rows[1].matchKey);
    expect(body.places.classes.map((c: { name: string }) => c.name).sort()).toEqual(['Grade 5 A', 'Grade 5 B']);
  });
});
```

(If `POST /academics/classes` does not accept `capacity`, drop it here and set it in Task 9's capacity test with `PATCH /academics/classes/:id`, as the academics controller allows.)

- [ ] **Step 2: Run it to see it fail**

Run: `cd backend && corepack pnpm exec vitest run test/bulk-students.test.ts`
Expected: FAIL — `body.matches` undefined.

- [ ] **Step 3: Inject the AI service and build `Pick`**

In `people-tools.service.ts`, import `AiService` from `../../../platform/ai/ai.service.js` and the matcher, and extend the constructor:

```ts
    @Inject(AiService) private readonly ai: AiService,
```

Add:

```ts
const PICK_SYSTEM =
  "You match an entry from an organization's student spreadsheet to one of the organization's own " +
  'classes or campuses. Entries may have typos, other spellings, or Urdu or Roman Urdu words. Reply ' +
  'with the number of the option the entry means, the number only. Reply 0 if no option fits.';

  /** Rahbar's technique: the model only names a numbered option (spec 2026-12-15 §4.2). */
  private pick(institutionId: string): Pick | null {
    if (!this.ai.enabled) return null;
    return async (entry, options) => {
      const reply = await this.ai
        .complete({
          feature: 'import',
          tenant: institutionId,
          system: PICK_SYSTEM,
          user: `Entry: "${entry.slice(0, 80)}"\n\n${options.map((o, i) => `${i + 1}. ${o.slice(0, 80)}`).join('\n')}`,
          maxTokens: 8,
        })
        .catch(() => null);
      const n = Number(/\d+/.exec(reply ?? '')?.[0] ?? 0);
      return n >= 1 && n <= options.length ? n : null;
    };
  }

  /** Campuses the actor may add into, and their current-year classes (RLS narrows both to the actor). */
  private places(a: Actor): Promise<Places> {
    return this.db.withTenant(tenantCtx(a), async (tx) => ({
      campuses: (
        await tx.execute<{ id: string; name: string }>(
          sql`select id, name from campuses where status = 'active' order by name`,
        )
      ).rows,
      classes: (
        await tx.execute<{ id: string; campusId: string; name: string; section: string }>(sql`
          select c.id, c.campus_id as "campusId", c.name, s.name as section
          from classes c join sections s on s.id = c.section_id
          left join academic_sessions y on y.id = c.session_id
          where c.session_id is null or y.is_current
          order by c.name`)
      ).rows,
    }));
  }
```

- [ ] **Step 4: Match inside `readImport`**

At the end of `readImport`, replace `return { ...read, generatedUsernames: blank.length };` with:

```ts
    if (kind !== 'students') return { ...read, generatedUsernames: blank.length };
    const placed = read.rows.filter((r) => (r.place as { className?: string } | undefined)?.className);
    const wanted = placed.map((r) => {
      const p = r.place as { className?: string; section?: string; campus?: string };
      const w = { className: p.className ?? '', section: p.section ?? '', campus: p.campus ?? '' };
      r.matchKey = placeKey(w);
      return w;
    });
    const places = await this.places(a);
    const matches = wanted.length
      ? await matchPlaces(
          wanted,
          places,
          'campusId' in a.campus ? a.campus.campusId : null,
          this.pick(a.institutionId),
        )
      : [];
    return { ...read, generatedUsernames: blank.length, places, matches };
```

- [ ] **Step 5: Run the test**

Run: `cd backend && corepack pnpm exec vitest run test/bulk-students.test.ts test/placement-match.test.ts`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add backend/src/modules/people/application/people-tools.service.ts backend/test/bulk-students.test.ts
git commit -m "feat(import): the read step matches classes and campuses for review

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 9: Add the whole file in one transaction (batch insert, flags, passwords sheet)

**Files:**
- Modify: `backend/src/modules/integrations/application/webhooks.ts` (add `emitEvents`)
- Modify: `backend/src/modules/people/application/people.service.ts` (add `insertStudentBatch`, `BatchRow`)
- Modify: `backend/src/modules/people/http/people.controller.ts` (export `importRow`)
- Modify: `backend/src/modules/people/http/people-tools.controller.ts:120-131` (max 2,000)
- Modify: `backend/src/modules/people/application/people-tools.service.ts:128-216` (`importStudents` rewritten)
- Test: `backend/test/bulk-students.test.ts`, `backend/test/people-tools.test.ts` (update the old import tests)

**Interfaces:**
- Consumes: `PeopleService.tempKey` (Task 2), `parentUsername` (Task 5), `hashTempPassword`, `generateTempPassword`.
- Produces:
  - `importRow` zod: `{ name; username; classId?: uuid; guardian?: { name?; email?; phone? }; profile?: unknown; confirmDuplicate?: boolean }`
  - `POST /v1/student-tools/import/students { rows (1..2000), dryRun }` → `{ dryRun: boolean; valid: number; errors: { row: number; field?: string; message: string }[]; flags: { row: number; message: string }[]; created: { row: number; name: string; className: string | null; username: string; tempPassword: string; parentUsername: string | null; parentEmail: string | null; parentTempPassword: string | null }[] }`
  - `emitEvents(tx, institutionId, event, datas: Record<string, unknown>[])`

- [ ] **Step 1: Write the failing tests**

Append to `backend/test/bulk-students.test.ts`:

```ts
const imp = (rows: unknown[], dryRun: boolean) =>
  h.call('POST', '/student-tools/import/students', h.adminA, { rows, dryRun });
const uniq = () => Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36);

describe('adding the file', () => {
  it('adds 2,000 students and their parents in one go, in seconds', async () => {
    const tag = uniq();
    const rows = Array.from({ length: 2000 }, (_, i) => ({
      name: `Student ${tag} ${i}`,
      username: `s${tag}${i}`.slice(0, 30),
      classId: g5a,
    }));
    const t = Date.now();
    const res = await imp(rows, false);
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.created).toHaveLength(2000);
    expect(Date.now() - t).toBeLessThan(30_000);
    expect(body.created[0]).toMatchObject({
      className: 'Grade 5 A',
      parentUsername: `${rows[0]?.username}.parent`,
      parentEmail: null,
    });
    expect(body.created[0].tempPassword).toMatch(/^[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}$/);
    // Roll numbers continue: 1..2000 in file order.
    const [last] = (
      await h.db.withPlatform({ actor: 't', action: 't', reason: 't' }, (tx) =>
        tx.execute<{ roll: string }>(sql`
          select s.placement_roll_no as roll from students s
          join login_identifiers l on l.user_id = s.user_id where l.username = ${rows[1999]?.username}`),
      )
    ).rows;
    expect(last?.roll).toBe('2000');
  }, 120_000);

  it('flags names already in the class and same names in the file; ticking adds them anyway', async () => {
    const name = `Muhammad Ali ${uniq()}`;
    const rows = [
      { name, username: `ma${uniq()}`, classId: g5a },
      { name: name.toUpperCase(), username: `mb${uniq()}`, classId: g5a },
    ];
    const check = (await imp(rows, true)).json();
    expect(check.flags.map((f: { row: number }) => f.row)).toEqual([2]);
    await imp(rows.map((r) => ({ ...r, confirmDuplicate: true })), false);
    // Uploading the same file again: every row is now already in the class.
    const again = (await imp(rows.map((r) => ({ ...r, username: `x${r.username}` })), true)).json();
    expect(again.flags.map((f: { row: number }) => f.row)).toEqual([1, 2]);
    expect(again.valid).toBe(0);
  });

  it('refuses rows over a class capacity and rows with problems, and adds the rest', async () => {
    const tag = uniq();
    const rows = Array.from({ length: 4 }, (_, i) => ({ name: `Cap ${tag} ${i}`, username: `c${tag}${i}`, classId: g5b }));
    const check = (await imp(rows, true)).json();
    expect(check.errors.map((e: { row: number; message: string }) => [e.row, e.message])).toEqual([[4, 'the class is full']]);
    // A repeated username is reported on its row; the other rows are added.
    const res = (await imp([rows[0], { ...rows[1], username: rows[0]?.username }], false)).json();
    expect(res.errors.map((e: { row: number; field?: string }) => [e.row, e.field])).toEqual([[2, 'username']]);
    expect(res.created.map((c: { username: string }) => c.username)).toEqual([rows[0]?.username]);
  });

  it('uses the guardian columns when the file has them, joining siblings by email', async () => {
    const email = `fam-${uniq()}@example.test`;
    const g = { name: 'Imran Khan', email, phone: '0300 1234567' };
    const res = await imp(
      [
        { name: 'Sib A', username: `sa${uniq()}`, classId: g5a, guardian: g },
        { name: 'Sib B', username: `sb${uniq()}`, classId: g5a, guardian: g },
      ],
      false,
    );
    const [a, b] = res.json().created;
    expect([a.parentEmail, a.parentUsername, b.parentEmail]).toEqual([email, null, email]);
    expect(a.parentTempPassword).toBe(b.parentTempPassword);
  });
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `cd backend && corepack pnpm exec vitest run test/bulk-students.test.ts`
Expected: FAIL — 400 (max 300 rows / unknown `classId`).

- [ ] **Step 3: `emitEvents`**

Append to `backend/src/modules/integrations/application/webhooks.ts`:

```ts
/** emitEvent for many records in one statement (a bulk import emits one event per student). */
export async function emitEvents(
  tx: Tx,
  institutionId: string,
  event: WebhookEvent,
  datas: Record<string, unknown>[],
): Promise<void> {
  if (!datas.length) return;
  await tx.execute(sql`
    insert into webhook_deliveries (institution_id, id, endpoint_id, event, payload)
    select ${institutionId}, x.id, x.endpoint_id, ${event},
      jsonb_build_object('id', x.id, 'event', ${event}::text, 'at', now(), 'data', x.data)
    from (select uuidv7() as id, e.id as endpoint_id, d.data
          from webhook_endpoints e cross join jsonb_array_elements(${JSON.stringify(datas)}::jsonb) as d(data)
          where e.active and ${event} = any(e.events)) x`);
}
```

- [ ] **Step 4: `insertStudentBatch` in `people.service.ts`**

Add (imports: `inArray` from `drizzle-orm`; `auditLog` from `../../../platform/audit/schema.js`; `emitEvents`; `generateTempPassword`, `hashTempPassword`; `membershipRoles`, `roles` are already imported for `createMembership`):

```ts
export interface BatchRow {
  row: number;
  name: string;
  username: string;
  campusId: string;
  placement: { classId: string; sessionId: string; rollNo: string } | null;
  profile: Partial<Pick<typeof students.$inferInsert, 'admissionNo' | 'gender' | 'dateOfBirth' | 'address'>>;
  /** Siblings share a key (their guardian's email); a username parent's key is unique to the row. */
  parent:
    | { kind: 'existing'; userId: string }
    | { kind: 'new'; key: string; name: string; email: string | null; username: string | null; phone: string | null };
}
export interface BatchMade {
  row: number;
  userId: string;
  tempPassword: string;
  parentTempPassword: string | null;
}

const CHUNK = 500; // rows per INSERT: well under Postgres's 65,535 parameters
const chunks = <T>(xs: T[]) =>
  Array.from({ length: Math.ceil(xs.length / CHUNK) }, (_, i) => xs.slice(i * CHUNK, (i + 1) * CHUNK));
```

and the method:

```ts
  /**
   * Adds many pending students (and their new parents) in the caller's transaction with a few
   * multi-row inserts (spec 2026-12-15 §4.4). The caller checked every row; this writes them.
   */
  async insertStudentBatch(tx: Tx, a: Actor, rows: BatchRow[]): Promise<BatchMade[]> {
    if (!rows.length) return [];
    await assertHeadroom(tx, a.institutionId, 'students', rows.length);
    const roleId = new Map(
      (await tx.select({ key: roles.key, id: roles.id }).from(roles).where(inArray(roles.key, ['student', 'guardian']))).map(
        (r) => [r.key, r.id],
      ),
    );
    const newIds = async (n: number) =>
      (await tx.execute<{ id: string }>(sql`select uuidv7()::text as id from generate_series(1, ${n})`)).rows.map(
        (r) => r.id,
      );
    const parents = new Map<string, { userId: string; membershipId: string; password: string; p: Extract<BatchRow['parent'], { kind: 'new' }> }>();
    for (const r of rows)
      if (r.parent.kind === 'new' && !parents.has(r.parent.key))
        parents.set(r.parent.key, { userId: '', membershipId: '', password: generateTempPassword(), p: r.parent });
    const total = rows.length + parents.size;
    const [userIds, memberIds] = [await newIds(total), await newIds(total)];
    let k = 0;
    for (const p of parents.values()) [p.userId, p.membershipId] = [userIds[k] as string, memberIds[k++] as string];
    const kids = rows.map((r) => ({
      r,
      userId: userIds[k] as string,
      membershipId: memberIds[k++] as string,
      password: generateTempPassword(),
    }));
    const people = [
      ...[...parents.values()].map((p) => ({ userId: p.userId, membershipId: p.membershipId, password: p.password, name: p.p.name, email: p.p.email, role: 'guardian' })),
      ...kids.map((s) => ({ userId: s.userId, membershipId: s.membershipId, password: s.password, name: s.r.name, email: null, role: 'student' })),
    ];
    const inst = a.institutionId;
    for (const c of chunks(people)) {
      await tx.insert(users).values(c.map((p) => ({ id: p.userId, email: p.email, displayName: p.name })));
      await tx.insert(credentials).values(
        c.map((p) => ({ userId: p.userId, passwordHash: hashTempPassword(this.tempKey, p.password), mustChangePassword: true })),
      );
      await tx.insert(memberships).values(c.map((p) => ({ id: p.membershipId, institutionId: inst, userId: p.userId, status: 'pending_payment' })));
      // Students and guardians hold their role with no campus (assignmentCampus).
      await tx.insert(membershipRoles).values(
        c.map((p) => ({ institutionId: inst, membershipId: p.membershipId, roleId: roleId.get(p.role) as string, campusId: null })),
      );
    }
    const logins = [
      ...[...parents.values()].filter((p) => p.p.username).map((p) => ({ institutionId: inst, userId: p.userId, username: p.p.username as string })),
      ...kids.map((s) => ({ institutionId: inst, userId: s.userId, username: s.r.username })),
    ];
    for (const c of chunks(logins)) await tx.insert(loginIdentifiers).values(c);
    for (const c of chunks([...parents.values()]))
      await tx.insert(guardians).values(
        c.map((p) => ({ institutionId: inst, userId: p.userId, phone: p.p.phone ? this.box.sealPii(p.p.phone, inst, p.userId) : null })),
      );
    for (const c of chunks(kids)) {
      await tx.insert(students).values(
        c.map((s) => ({
          institutionId: inst,
          campusId: s.r.campusId,
          userId: s.userId,
          placementSessionId: s.r.placement?.sessionId ?? null,
          placementClassId: s.r.placement?.classId ?? null,
          placementRollNo: s.r.placement?.rollNo ?? null,
          ...this.seal(a, s.userId, s.r.profile, SEALED_STUDENT),
        })),
      );
      await tx.insert(guardianLinks).values(
        c.map((s) => ({
          institutionId: inst,
          guardianUserId: s.r.parent.kind === 'existing' ? s.r.parent.userId : (parents.get(s.r.parent.key)?.userId as string),
          studentUserId: s.userId,
        })),
      );
      await tx.insert(auditLog).values(
        c.map((s) => ({ institutionId: inst, actorUserId: a.userId, action: 'people.student_added', entityType: 'membership', entityId: s.membershipId })),
      );
    }
    await emitEvents(tx, inst, 'student.created', kids.map((s) => ({ id: s.userId, name: s.r.name })));
    return kids.map((s) => ({
      row: s.r.row,
      userId: s.userId,
      tempPassword: s.password,
      parentTempPassword: s.r.parent.kind === 'new' ? (parents.get(s.r.parent.key)?.password ?? null) : null,
    }));
  }
```

(If `this.seal` has a different signature than `(a, userId, patch, SEALED)` as used in `updateStudentProfile`, follow that call exactly. If `auditLog` columns differ from `recordAudit`'s `AuditEntry`, use `AuditEntry`'s field names.)

- [ ] **Step 5: `importRow` and the 2,000-row limit**

In `people.controller.ts`:

```ts
/** One row of a bulk student import (spec 2026-12-15 §4.4). */
export const importRow = z.object({
  name,
  username: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9._-]{2,29}$/),
  classId: z.string().uuid().optional(),
  guardian: guardianForm.optional(),
  profile: z.unknown().optional(),
  confirmDuplicate: z.boolean().optional(),
});
```

In `people-tools.controller.ts` `import/students`: `.max(300)` → `.max(2000)`.

- [ ] **Step 6: Rewrite `importStudents`**

Replace the method in `people-tools.service.ts` (imports: `importRow`; `parentUsername`, `BatchRow` from people.service; `currentSessionId` from academics.service):

```ts
  /**
   * Checks every row (shape, usernames, class, capacity, plan, names already in the class); with
   * `dryRun` false adds every ready row in ONE transaction: all or none (spec 2026-12-15 §4.4).
   */
  async importStudents(a: Actor, raw: unknown[], dryRun: boolean) {
    const errors: ImportRow[] = [];
    const flags: { row: number; message: string }[] = [];
    type Ok = { row: number; v: z.infer<typeof importRow>; profile: z.infer<typeof studentProfile> };
    const ok: Ok[] = [];
    const seen = new Map<string, number>();
    raw.forEach((r, i) => {
      const v = importRow.safeParse(r);
      const p = studentProfile.safeParse((r as { profile?: unknown } | null)?.profile ?? {});
      for (const [under, x] of [['', v], ['profile.', p]] as const)
        for (const issue of x.error?.issues ?? [])
          errors.push({ row: i + 1, field: under + issue.path.join('.'), message: issue.message });
      if (!v.success || !p.success) return;
      if (seen.has(v.data.username))
        return void errors.push({ row: i + 1, field: 'username', message: `same username as row ${seen.get(v.data.username)}` });
      seen.set(v.data.username, i + 1);
      ok.push({ row: i + 1, v: v.data, profile: p.data });
    });

    const classNames = new Map<string, string>();
    const run = async (tx: Tx) => {
      if (!ok.length) return { ready: [] as BatchRow[], made: [] as Awaited<ReturnType<PeopleService['insertStudentBatch']>> };
      const usernames = ok.map((o) => o.v.username);
      const patterns = usernames.map((u) => `${u.slice(0, 20).replace(/[._-]+$/, '')}.parent%`);
      const taken = new Set(
        (await tx.execute<{ username: string }>(
          sql`select username from login_identifiers where username in (${inList(usernames)}) or username like any (array[${inList(patterns)}]::text[])`,
        )).rows.map((r) => r.username),
      );
      const classIds = [...new Set(ok.flatMap((o) => (o.v.classId ? [o.v.classId] : [])))];
      const current = classIds.length ? await currentSessionId(tx) : null;
      const classes = new Map(
        (classIds.length
          ? (await tx.execute<{ id: string; name: string; campus_id: string; session_id: string | null; capacity: number | null; seats: number; max_roll: number }>(sql`
              select c.id, c.name, c.campus_id, c.session_id, c.capacity,
                (select count(*)::int from class_enrolments e where e.class_id = c.id and e.session_id = coalesce(c.session_id, ${current}) and e.status = 'enrolled')
                + (select count(*)::int from students st where st.placement_class_id = c.id and st.archived_at is null) as seats,
                greatest(
                  coalesce((select max(nullif(regexp_replace(e.roll_no, '\\D', '', 'g'), '')::int) from class_enrolments e
                            where e.class_id = c.id and e.session_id = coalesce(c.session_id, ${current}) and e.status = 'enrolled'), 0),
                  coalesce((select max(nullif(regexp_replace(st.placement_roll_no, '\\D', '', 'g'), '')::int) from students st
                            where st.placement_class_id = c.id and st.archived_at is null), 0))::int as max_roll
              from classes c where c.id in (${inList(classIds)}) for update`)).rows
          : []
        ).map((c) => [c.id, c]),
      );
      for (const c of classes.values()) classNames.set(c.id, c.name);
      const inClass = new Set(
        (classIds.length
          ? (await tx.execute<{ k: string }>(sql`
              select x.class_id || '|' || lower(u.display_name) as k from (
                select student_user_id as user_id, class_id from class_enrolments where class_id in (${inList(classIds)}) and status = 'enrolled'
                union all
                select user_id, placement_class_id from students where placement_class_id in (${inList(classIds)}) and archived_at is null) x
              join users u on u.id = x.user_id`)).rows
          : []
        ).map((r) => r.k),
      );
      const emails = [...new Set(ok.flatMap((o) => (o.v.guardian?.email ? [o.v.guardian.email.toLowerCase()] : [])))];
      const known = new Map(
        (emails.length
          ? (await tx.execute<{ email: string; user_id: string; guardian: boolean }>(sql`
              select u.email, u.id as user_id, exists (select 1 from guardians g where g.user_id = u.id) as guardian
              from users u where u.email in (${inList(emails)})`)).rows
          : []
        ).map((r) => [r.email, r]),
      );

      const ready: BatchRow[] = [];
      const fileNames = new Set<string>();
      const used = new Map<string, number>(); // class id -> seats used so far
      for (const o of ok) {
        if (taken.has(o.v.username)) {
          errors.push({ row: o.row, field: 'username', message: 'already used in this organization' });
          continue;
        }
        const c = o.v.classId ? classes.get(o.v.classId) : undefined;
        if (o.v.classId && !c) {
          errors.push({ row: o.row, field: 'classId', message: 'class not found in a campus you manage' });
          continue;
        }
        if (c) {
          const nameKey = `${c.id}|${o.v.name.trim().toLowerCase()}`;
          if ((inClass.has(nameKey) || fileNames.has(nameKey)) && !o.v.confirmDuplicate) {
            flags.push({ row: o.row, message: `a student called ${o.v.name} is already in ${c.name}` });
            fileNames.add(nameKey);
            continue;
          }
          fileNames.add(nameKey);
          const seat = (used.get(c.id) ?? c.seats) + 1;
          if (c.capacity !== null && seat > c.capacity) {
            errors.push({ row: o.row, field: 'classId', message: 'the class is full' });
            continue;
          }
          used.set(c.id, seat);
        }
        const email = o.v.guardian?.email?.toLowerCase() ?? null;
        const k = email ? known.get(email) : undefined;
        if (k && !k.guardian) {
          errors.push({ row: o.row, field: 'guardian.email', message: 'PEOPLE_EMAIL_IN_USE' });
          continue;
        }
        let parentUser: string | null = null;
        if (!email) {
          parentUser = parentUsername(o.v.username, taken);
          taken.add(parentUser);
        }
        ready.push({
          row: o.row,
          name: o.v.name,
          username: o.v.username,
          campusId: c?.campus_id ?? ('campusId' in a.campus ? a.campus.campusId : ''),
          placement: c
            ? { classId: c.id, sessionId: c.session_id ?? (current as string), rollNo: String(c.max_roll + (used.get(`roll:${c.id}`) ?? 0) + 1) }
            : null,
          profile: o.profile,
          parent: k
            ? { kind: 'existing', userId: k.user_id }
            : {
                kind: 'new',
                key: email ?? `row:${o.row}`,
                name: o.v.guardian?.name?.trim() || `Parent of ${o.v.name.trim()}`,
                email,
                username: parentUser,
                phone: o.v.guardian?.phone ?? null,
              },
        });
        if (c) used.set(`roll:${c.id}`, (used.get(`roll:${c.id}`) ?? 0) + 1);
        taken.add(o.v.username);
      }
      const noCampus = ready.filter((r) => !r.campusId);
      for (const r of noCampus) errors.push({ row: r.row, field: 'classId', message: 'choose a class (no campus is selected)' });
      const go = ready.filter((r) => r.campusId);
      const fits = await this.withinPlan(a, 'students', go, errors);
      if (dryRun) return { ready: fits, made: [] as Awaited<ReturnType<PeopleService['insertStudentBatch']>> };
      if (fits.length !== go.length) throw new AppError('BILLING_PLAN_LIMIT_REACHED');
      return { ready: fits, made: await this.people.insertStudentBatch(tx, a, fits) };
    };

    let out: Awaited<ReturnType<typeof run>> = { ready: [], made: [] };
    try {
      out = await this.db.withTenant(tenantCtx(a), run);
    } catch (e) {
      if (dryRun) throw e;
      // All or none: one failure inside the transaction adds nothing.
      errors.push({ row: 0, message: e instanceof AppError ? e.code : 'nothing was added' });
    }
    const byRow = new Map(out.ready.map((r) => [r.row, r]));
    return {
      dryRun,
      valid: out.ready.length,
      errors: errors.sort((x, y) => x.row - y.row),
      flags,
      created: out.made.map((m) => {
        const r = byRow.get(m.row) as BatchRow;
        return {
          row: m.row,
          name: r.name,
          className: r.placement ? (classNames.get(r.placement.classId) ?? null) : null,
          username: r.username,
          tempPassword: m.tempPassword,
          parentUsername: r.parent.kind === 'new' ? r.parent.username : null,
          parentEmail: r.parent.kind === 'new' ? r.parent.email : null,
          parentTempPassword: m.parentTempPassword,
        };
      }),
    };
  }
```

`inList` is the existing helper this file already uses for `in (...)` lists. Check `withinPlan`'s error code for "over the plan" (it pushes row errors); if the code used by `assertHeadroom` differs from `BILLING_PLAN_LIMIT_REACHED`, use the code `assertHeadroom` throws.

- [ ] **Step 7: Update the old import tests**

In `backend/test/people-tools.test.ts` `describe('importing students')`:
- the limit test: `.max(300)` → 2,000: send 2,001 rows and expect 400.
- the row helper `row(...)` still works (guardian with email → sibling/email path). Expectations on `created[n].guardianTempPassword` become `parentTempPassword`.
- the PDF "reads a student list" test: rows now carry `place`/`matchKey`; send them on as they are (the add step ignores unknown keys). If the test asserts the exact read rows, add the `place` values the PDF gives.

- [ ] **Step 8: Run the tests**

Run: `cd backend && corepack pnpm exec vitest run test/bulk-students.test.ts test/people-tools.test.ts test/parent-accounts.test.ts`
Expected: PASS. The 2,000-row test prints its duration; it must be under 30 s on the dev machine.

- [ ] **Step 9: Typecheck, lint changed files, full backend suite**

Run:
```bash
corepack pnpm --filter @edura/backend typecheck
corepack pnpm exec biome check --write backend/src/modules/people backend/src/modules/integrations/application/webhooks.ts backend/test/bulk-students.test.ts backend/test/people-tools.test.ts
cd backend && corepack pnpm exec vitest run
```
Expected: all PASS.

- [ ] **Step 10: Commit**

```bash
git add backend/src backend/test
git commit -m "feat(import): add up to 2,000 students in one transaction with duplicate and capacity checks

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 10: Web — student importer with sample CSV, review table and passwords sheet

**Files:**
- Create: `frontend/web/app/(app)/students/import/student-importer.tsx`
- Modify: `frontend/web/app/(app)/students/import/page.tsx` (render `StudentImporter` for students)
- Modify: `frontend/web/app/(app)/students/import/importer.tsx` (drop the `students` branch: `WORDS.students`, guardian password column; staff only)

**Interfaces:**
- Consumes: read answer `{ rows, columns, missing, ignored, generatedUsernames, places, matches }` (Task 8); add answer (Task 9).

- [ ] **Step 1: Write the component**

Create `student-importer.tsx`:

```tsx
'use client';

import { useMemo, useState } from 'react';
import { messageFor, send } from '../../../../lib/client';

const MAX = 2000;
// Ten demo students over 2 campuses, sections A and B, 4 classes (spec 2026-12-15 §4.1).
const SAMPLE = `Student name,Class,Section,Campus
Amna Khan,Grade 5,A,Main Campus
Bilal Ahmed,Grade 5,A,Main Campus
Fatima Noor,Grade 5,A,Main Campus
Sara Ali,Grade 5,B,Main Campus
Hamza Tariq,Grade 5,B,Main Campus
Usman Raza,Grade 6,A,City Campus
Zainab Hussain,Grade 6,A,City Campus
Omar Farooq,Grade 6,A,City Campus
Ali Hassan,Grade 6,B,City Campus
Maryam Iqbal,Grade 6,B,City Campus
`;
const HOW: Record<string, string> = {
  exact: 'Exact',
  letter: 'Section read as a letter',
  ai: 'AI guess: please check',
  none: 'Not matched',
};
const OWN = {
  UNSUPPORTED_MEDIA_TYPE: 'That file could not be read. Upload a CSV (or PDF) file.',
  PAYLOAD_TOO_LARGE: 'That file is too big. A file can be up to 5 MB.',
};

type Row = Record<string, unknown> & { name: string; username: string; matchKey?: string };
interface Match { key: string; className: string; section: string; campus: string; classId: string | null; how: string }
interface Read {
  rows: Row[];
  missing: string[];
  places: { campuses: { id: string; name: string }[]; classes: { id: string; campusId: string; name: string; section: string }[] };
  matches: Match[];
}
interface Result {
  valid: number;
  errors: { row: number; field?: string; message: string }[];
  flags: { row: number; message: string }[];
  created: { name: string; className: string | null; username: string; tempPassword: string; parentUsername: string | null; parentEmail: string | null; parentTempPassword: string | null }[];
}
const said = (m: string) => (/^[A-Z][A-Z0-9_]+$/.test(m) ? messageFor(m) : m);

export function StudentImporter() {
  const [file, setFile] = useState<Read | null>(null);
  const [choice, setChoice] = useState<Record<string, string>>({});
  const [ticked, setTicked] = useState<Set<number>>(new Set());
  const [check, setCheck] = useState<Result | null>(null);
  const [done, setDone] = useState<Result | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const campusName = useMemo(
    () => new Map(file?.places.campuses.map((c) => [c.id, c.name]) ?? []),
    [file],
  );
  const needClass = file
    ? file.rows.filter((r) => r.matchKey && !choice[r.matchKey]).length
    : 0;

  async function read(picked: File | undefined) {
    setFile(null);
    setCheck(null);
    setDone(null);
    setProblem(null);
    if (!picked) return;
    setBusy(true);
    try {
      const res = await fetch('/api/student-tools/import/read?kind=students', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/octet-stream' },
        body: picked,
      });
      const data = (await res.json().catch(() => ({}))) as Read & { code?: string };
      if (!res.ok) return setProblem(messageFor(data, OWN));
      if (!data.rows.length) return setProblem('No students were found in this file. Download the sample to see the layout.');
      if (data.missing.length) return setProblem(`This file has no column for: ${data.missing.join(', ')}.`);
      if (data.rows.length > MAX)
        return setProblem(`A file can hold up to ${MAX} students (this one has ${data.rows.length}). Split it and import in parts.`);
      setChoice(Object.fromEntries(data.matches.map((m) => [m.key, m.classId ?? ''])));
      setTicked(new Set());
      setFile(data);
    } catch {
      setProblem('The file could not be uploaded. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  async function run(dryRun: boolean) {
    if (!file) return;
    setBusy(true);
    setProblem(null);
    const rows = file.rows.map((r, i) => {
      const { matchKey, place: _place, ...rest } = r;
      return {
        ...rest,
        ...(matchKey && choice[matchKey] ? { classId: choice[matchKey] } : {}),
        ...(ticked.has(i + 1) ? { confirmDuplicate: true } : {}),
      };
    });
    const { ok, data } = await send('POST', '/student-tools/import/students', { rows, dryRun });
    setBusy(false);
    if (!ok) return setProblem(messageFor(data.code as string | undefined));
    if (dryRun) setCheck(data as unknown as Result);
    else {
      setDone(data as unknown as Result);
      setFile(null);
    }
  }

  function downloadPasswords() {
    const head = ['student_name', 'class', 'username', 'temporary_password', 'parent_username_or_email', 'parent_temporary_password'];
    const csv = [head.join(','), ...(done?.created ?? []).map((c) =>
      [c.name, c.className ?? '', c.username, c.tempPassword, c.parentUsername ?? c.parentEmail ?? '', c.parentTempPassword ?? '']
        .map((v) => `"${String(v).replace(/"/g, '""')}"`)
        .join(','),
    )].join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = 'new-student-passwords.csv';
    a.click();
    URL.revokeObjectURL(a.href);
  }

  return (
    <div className="stack quiz-form">
      <section className="card">
        <div className="card-body stack-sm">
          <p>
            Upload a CSV with one student on each line: <b>student name, class, section, campus</b>. A
            header row is optional, and capital or small letters do not matter. Up to {MAX} students
            at a time. Each student and a parent get a username and temporary password; email is
            not needed now and is confirmed when they first sign in.{' '}
            <a href={`data:text/csv;charset=utf-8,${encodeURIComponent(SAMPLE)}`} download="students-sample.csv">
              Download a sample with 10 students
            </a>
            .
          </p>
          <label>
            CSV or PDF file
            <input type="file" accept=".csv,.pdf,text/csv,application/pdf" disabled={busy} onChange={(e) => void read(e.target.files?.[0])} />
          </label>
          {busy && <p className="muted">Working…</p>}
          {problem && <p role="alert" className="alert">{problem}</p>}
        </div>
      </section>

      {file && (
        <section className="card">
          <div className="card-body stack-sm">
            <p role="status" className={`status ${needClass ? 'warn' : 'ok'}`}>
              {file.rows.length} students read: {file.rows.length - needClass} ready
              {needClass ? `, ${needClass} need a class` : ''}.
            </p>
            {file.matches.length > 0 && (
              <table className="table">
                <thead>
                  <tr><th>The file says</th><th>Edura class</th><th>How</th></tr>
                </thead>
                <tbody>
                  {file.matches.map((m) => (
                    <tr key={m.key} className={m.how === 'ai' || !choice[m.key] ? 'row-attention' : undefined}>
                      <td>{[m.className, m.section, m.campus].filter(Boolean).join(' · ')}</td>
                      <td>
                        <select
                          aria-label={`Class for ${m.className}`}
                          value={choice[m.key] ?? ''}
                          onChange={(e) => setChoice({ ...choice, [m.key]: e.target.value })}
                        >
                          <option value="">Choose a class…</option>
                          {file.places.classes.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name} ({c.section}, {campusName.get(c.campusId) ?? ''})
                            </option>
                          ))}
                        </select>
                      </td>
                      <td>{choice[m.key] && choice[m.key] !== (m.classId ?? '') ? 'Chosen by you' : HOW[m.how]}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <button type="button" className="btn" disabled={busy} onClick={() => void run(true)}>
              Check the file
            </button>
            {check && (
              <div className="stack-sm">
                <p role="status" className="status ok">{check.valid} students are ready to add.</p>
                {check.flags.map((f) => (
                  <label key={`f${f.row}`} className="check">
                    <input
                      type="checkbox"
                      checked={ticked.has(f.row)}
                      onChange={(e) => {
                        const next = new Set(ticked);
                        if (e.target.checked) next.add(f.row);
                        else next.delete(f.row);
                        setTicked(next);
                      }}
                    />
                    Row {f.row}: {f.message}. Already added? Tick to add anyway.
                  </label>
                ))}
                {check.errors.map((e) => (
                  <p key={`e${e.row}${e.field ?? ''}`} className="alert">Row {e.row}: {said(e.message)}</p>
                ))}
                <button type="button" className="btn primary" disabled={busy || check.valid === 0} onClick={() => void run(false)}>
                  Add {check.valid} students
                </button>
              </div>
            )}
          </div>
        </section>
      )}

      {done && (
        <section className="card">
          <div className="card-body stack-sm">
            <p role="status" className="status ok">
              {done.created.length} students added. They wait for payment approval, as new students do.
            </p>
            {done.errors.map((e) => (
              <p key={`d${e.row}`} className="alert">{e.row ? `Row ${e.row}: ` : ''}{said(e.message)}</p>
            ))}
            {done.created.length > 0 && (
              <button type="button" className="btn primary" onClick={downloadPasswords}>
                Download the passwords sheet
              </button>
            )}
            <p className="hint">The temporary passwords are shown only now. Keep the sheet safe and hand each one out privately.</p>
          </div>
        </section>
      )}
    </div>
  );
}
```

- [ ] **Step 2: Wire it in and trim the shared importer**

In `page.tsx`, render `<StudentImporter />` where it rendered `<Importer kind="students" ... />`. In `importer.tsx`, delete `WORDS.students`, the guardian password column in `download`, and the `kind === 'students'` body branch so the component is staff-only (keep its `kind` prop typed `'staff'`). Check `frontend/web/app/(app)/staff/import/page.tsx` still compiles.

- [ ] **Step 3: Typecheck, lint, build**

Run:
```bash
corepack pnpm --filter @edura/web typecheck
corepack pnpm exec biome check --write "frontend/web/app/(app)/students/import"
```
Expected: PASS. If `row-attention`, `status warn` or `check` classes do not exist in `globals.css`, use the existing classes the old importer used (`alert`, `status ok`, `hint`) rather than adding CSS (the owner has uncommitted `globals.css` edits).

- [ ] **Step 4: Check it in the browser**

Start the local stack per the project's local-run rule (`~/.local/bin/edura-dev` runs latest `main`; for this branch run the backend and web from the worktree with the same commands it uses). Sign in as a dev admin **only if the owner agrees** (memory: no browser sign-in without asking); otherwise verify with the backend tests and a screenshot of the signed-out sample download. Upload the sample CSV; expect "10 students read", matches listed with "Not matched" for classes your dev organization lacks.

- [ ] **Step 5: Commit**

```bash
git add "frontend/web/app/(app)/students/import"
git commit -m "feat(web): student importer with sample CSV, class review and passwords sheet

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 11: Web — `/verify-email` page and username sign-in on the Guardians door

**Files:**
- Modify: `frontend/web/lib/session.ts` (Session type; `requireSession`)
- Create: `frontend/web/app/verify-email/page.tsx`, `frontend/web/app/verify-email/verify-email-form.tsx`
- Modify: `frontend/web/app/login/login-form.tsx` (guardian door)
- Modify: `frontend/web/app/login/roles.ts` (guardian hint)
- Modify: `frontend/web/lib/client.ts` (messages for the new codes, if it holds a code → text table)

**Interfaces:**
- Consumes: `/auth/me.mustVerifyEmail`; `POST /api/auth/contact-email/send|confirm` (Task 4).

- [ ] **Step 1: Session and redirect**

In `session.ts`: add `mustVerifyEmail: boolean;` after `mustChangePassword` in `Session`, add `allowEmailVerification?: boolean` to `requireSession`'s options, and after the password redirect:

```ts
  if (session.mustVerifyEmail && !session.mustChangePassword && !opts.allowEmailVerification)
    redirect('/verify-email');
```

- [ ] **Step 2: The page**

Create `frontend/web/app/verify-email/page.tsx`:

```tsx
import { redirect } from 'next/navigation';
import { requireSession } from '../../lib/session';
import { Logo } from '../icons';
import { LogoutButton } from '../logout-button';
import { VerifyEmailForm } from './verify-email-form';

export const metadata = { title: 'Confirm your email' };

export default async function VerifyEmailPage() {
  const session = await requireSession({ allowEmailVerification: true, allowWithoutMfa: true });
  if (!session.mustVerifyEmail) redirect('/dashboard');
  return (
    <div className="auth-main solo">
      <div className="auth-form">
        <Logo />
        <div className="auth-head">
          <h1>Confirm your email</h1>
          <p>
            Add an email address you can open. We send a 6-digit code to it. A family can use one
            address for a parent and every child.
          </p>
        </div>
        <VerifyEmailForm />
        <LogoutButton />
      </div>
    </div>
  );
}
```

Create `frontend/web/app/verify-email/verify-email-form.tsx`:

```tsx
'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';

const MESSAGES: Record<string, string> = {
  AUTH_EMAIL_CODE_INCORRECT: 'That code is wrong or has expired. Check the email or send a new code.',
  RATE_LIMITED: 'Too many codes for now. Please wait and try again later.',
  EMAIL_NOT_SENT: 'The email could not be sent. Try again in a few minutes.',
  EMAIL_NOT_CONFIGURED: 'Email is not set up yet. Ask your organization for help.',
  VALIDATION_FAILED: 'Check the email address (and that the code has 6 digits).',
};

export function VerifyEmailForm() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function post(path: string, body: object) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/auth/contact-email/${path}`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (res.ok) return true;
      const b = (await res.json().catch(() => ({}))) as { code?: string };
      setError(MESSAGES[b.code ?? ''] ?? 'Something went wrong. Please try again.');
    } catch {
      setError('Could not reach the server. Please try again.');
    } finally {
      setBusy(false);
    }
    return false;
  }

  async function sendCode(e?: FormEvent<HTMLFormElement>) {
    e?.preventDefault();
    if (await post('send', { email })) setSentTo(email.trim().toLowerCase());
  }

  async function confirm(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const code = String(new FormData(e.currentTarget).get('code') ?? '').trim();
    if (await post('confirm', { email: sentTo, code })) {
      router.replace('/dashboard');
      router.refresh();
    }
  }

  return sentTo ? (
    <form method="post" onSubmit={confirm} className="form">
      <p>We sent a code to <b>{sentTo}</b>. It works for 10 minutes.</p>
      <label>
        6-digit code
        <input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} required />
      </label>
      {error && <p role="alert" className="alert">{error}</p>}
      <button type="submit" className="btn primary" disabled={busy}>Confirm</button>
      <button type="button" className="btn" disabled={busy} onClick={() => void sendCode()}>Send again</button>
      <button type="button" className="btn link" disabled={busy} onClick={() => setSentTo(null)}>Use another email</button>
    </form>
  ) : (
    <form method="post" onSubmit={sendCode} className="form">
      <label>
        Email
        <input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
      </label>
      {error && <p role="alert" className="alert">{error}</p>}
      <button type="submit" className="btn primary" disabled={busy}>Send code</button>
    </form>
  );
}
```

- [ ] **Step 3: Guardians door accepts a username**

In `login-form.tsx`: compute `const guardian = door === 'guardian';` and keep a `const [login, setLogin] = useState('')`. For the guardian door render a single field labelled **Email or username** (`name="login"`, `value={login}`, `onChange`), and when `!login.includes('@') && login.trim()` and `!school`, also render the **Organization code** field (same markup as the student branch). In `onSubmit`, build the body:

```ts
        body: JSON.stringify({
          ...(student || (guardian && !login.includes('@'))
            ? {
                school: school?.code ?? String(form.get('school') ?? '').trim(),
                username: String(form.get(student ? 'username' : 'login') ?? '').trim(),
              }
            : {
                email: String(form.get(guardian ? 'login' : 'email') ?? ''),
                ...(school ? { institutionSlug: school.code } : {}),
              }),
```

In `roles.ts`, guardian `hint`: `'Use the email, or the organization code and username, and the password your child’s organization gave you.'`

- [ ] **Step 4: Typecheck and lint**

Run:
```bash
corepack pnpm --filter @edura/web typecheck
corepack pnpm exec biome check --write frontend/web/lib/session.ts frontend/web/app/verify-email frontend/web/app/login/login-form.tsx frontend/web/app/login/roles.ts
```
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add frontend/web/lib/session.ts frontend/web/app/verify-email frontend/web/app/login
git commit -m "feat(web): confirm-your-email page and guardian username sign-in

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 12: Flutter — email step in the app and guardian username sign-in

**Files:**
- Modify: `frontend/mobile/lib/features/auth/session.dart` (field)
- Modify: `frontend/mobile/lib/app/router.dart:53`
- Modify: `frontend/mobile/lib/features/auth/action_screen.dart`
- Modify: `frontend/mobile/lib/features/auth/login_screen.dart:107-124`
- Test: `frontend/mobile/test/app_test.dart`

**Interfaces:**
- Consumes: `/auth/me.mustVerifyEmail`, `POST /auth/contact-email/send|confirm`.
- Produces: `Session.mustVerifyEmail: bool`.

- [ ] **Step 1: Write the failing widget test**

Add to `app_test.dart` (beside the owner 2FA test; `studentMe` / `adminMe` helpers exist in the file — if the student one is named differently, use that one and add `'mustVerifyEmail': true` to its map):

```dart
  testWidgets('student: confirms an email with a code in the app before the home opens', (tester) async {
    var verified = false;
    final api = await start(tester, {
      ...studentRoutes(),
      'GET /auth/me': (_) => ok({...studentMe(), 'mustVerifyEmail': !verified}),
      'POST /auth/contact-email/send': (_) => ok({'expiresInS': 600}),
      'POST /auth/contact-email/confirm': (_) {
        verified = true;
        return const Answer(204);
      },
    }, secure: storedCookie);
    expect(find.text('Confirm your email'), findsOneWidget);
    await tester.enterText(find.byType(TextFormField).at(0), 'family@example.com');
    await tapVisible(tester, find.text('Send code'));
    await tester.enterText(find.byType(TextFormField).at(0), '123456');
    await tapVisible(tester, find.text('Confirm'));
    expect(
      (api.requests.lastWhere((r) => r.path == '/auth/contact-email/confirm').data as Map),
      {'email': 'family@example.com', 'code': '123456'},
    );
    expect(find.text('Confirm your email'), findsNothing);
  });

  testWidgets('guardian: signs in with organization code and username', (tester) async {
    final api = await start(tester, {
      'POST /auth/login': (_) => ok({'user': {}}, cookie: sessionCookie),
      'GET /auth/me': (_) => ok(adminMe()),
      'GET /communications/notifications': (_) => ok(<Object>[]),
    });
    await tapVisible(tester, find.text('Guardians'));
    await tester.enterText(find.byType(TextFormField).at(0), 'amna.khan.parent');
    await tester.pump();
    await tester.enterText(find.byType(TextFormField).at(1), 'alpha-school');
    await tester.enterText(find.byType(TextFormField).at(2), 'secret-password');
    await tapVisible(tester, find.text('Sign in'));
    expect(api.requests.firstWhere((r) => r.path == '/auth/login').data, {
      'school': 'alpha-school',
      'username': 'amna.khan.parent',
      'password': 'secret-password',
      'door': 'guardian',
    });
  });
```

- [ ] **Step 2: Run it to see it fail**

Run: `cd frontend/mobile && /opt/flutter/bin/flutter test test/app_test.dart --plain-name "confirms an email"`
Expected: FAIL — "Confirm your email" not found.

- [ ] **Step 3: Session field and route**

`session.dart`: add `required this.mustVerifyEmail,` to the constructor, `mustVerifyEmail: j['mustVerifyEmail'] == true,` in `fromJson`, and `final bool mustVerifyEmail;`.

`router.dart` line 53: `if (s.mustChangePassword || s.needsMfa || s.mustVerifyEmail) {`

- [ ] **Step 4: Email step on the action screen**

In `action_screen.dart`, when `s.mustVerifyEmail && !s.mustChangePassword`, return a new `_EmailStep()` widget instead of the website text. Add to the file:

```dart
/// The email step (spec 2026-12-15 §2.3): an address, a 6-digit code, then the app opens.
class _EmailStep extends ConsumerStatefulWidget {
  const _EmailStep();
  @override
  ConsumerState<_EmailStep> createState() => _EmailStepState();
}

class _EmailStepState extends ConsumerState<_EmailStep> {
  final _field = TextEditingController();
  String? _sentTo;
  String? _error;
  bool _busy = false;

  static const _messages = {
    'AUTH_EMAIL_CODE_INCORRECT': 'That code is wrong or has expired. Check the email or send a new code.',
    'RATE_LIMITED': 'Too many codes for now. Please wait and try again later.',
    'EMAIL_NOT_SENT': 'The email could not be sent. Try again in a few minutes.',
    'VALIDATION_FAILED': 'Check the email address (and that the code has 6 digits).',
  };

  Future<void> _post(String path, Map<String, Object?> body, void Function() then) async {
    setState(() => (_busy, _error) = (true, null));
    try {
      await ref.read(dioProvider).post<void>('/auth/contact-email/$path', data: body);
      then();
    } on DioException catch (e) {
      final code = (e.response?.data is Map) ? (e.response!.data as Map)['code'] as String? : null;
      setState(() => _error = _messages[code] ?? 'Something went wrong. Please try again.');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  void dispose() {
    _field.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final sent = _sentTo != null;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text('Confirm your email', style: t.headlineSmall),
        const SizedBox(height: 12),
        Text(
          sent
              ? 'We sent a code to $_sentTo. It works for 10 minutes.'
              : 'Add an email address you can open. We send a 6-digit code to it. A family can use one address for a parent and every child.',
          style: t.bodyLarge?.copyWith(color: Edu.muted),
        ),
        const SizedBox(height: 16),
        TextFormField(
          controller: _field,
          keyboardType: sent ? TextInputType.number : TextInputType.emailAddress,
          decoration: InputDecoration(labelText: sent ? '6-digit code' : 'Email'),
        ),
        if (_error != null) ...[const SizedBox(height: 8), Text(_error!, style: TextStyle(color: Theme.of(context).colorScheme.error))],
        const SizedBox(height: 16),
        FilledButton(
          onPressed: _busy
              ? null
              : () => sent
                  ? _post('confirm', {'email': _sentTo, 'code': _field.text.trim()}, () => ref.invalidate(sessionProvider))
                  : _post('send', {'email': _field.text.trim()}, () {
                      setState(() => _sentTo = _field.text.trim().toLowerCase());
                      _field.clear();
                    }),
          child: Text(sent ? 'Confirm' : 'Send code'),
        ),
        if (sent)
          TextButton(
            onPressed: _busy ? null : () => _post('send', {'email': _sentTo}, () {}),
            child: const Text('Send again'),
          ),
        OutlinedButton(
          onPressed: () => ref.read(sessionProvider.notifier).signOut(),
          child: const Text('Sign out'),
        ),
      ],
    );
  }
}
```

(Imports: `package:dio/dio.dart` and the file that defines `dioProvider` — the same one `session.dart` imports.)

- [ ] **Step 5: Guardian username on the login screen**

In `login_screen.dart`: add `bool get _guardian => _door?.slug == 'guardian';` and `bool get _byUsername => _student || (_guardian && !_login.text.contains('@'));`. Label the login field `Email or username` for guardians, call `setState` on its change, show the organization-code field when `_byUsername` (it is shown for students today; reuse that widget), and send:

```dart
            email: _byUsername ? null : _login.text.trim(),
            school: _byUsername ? _school.text.trim().toLowerCase() : null,
            username: _byUsername ? _login.text.trim() : null,
```

- [ ] **Step 6: Run the tests and format**

Run:
```bash
cd frontend/mobile && /opt/flutter/bin/dart format lib/features/auth/session.dart lib/app/router.dart lib/features/auth/action_screen.dart lib/features/auth/login_screen.dart test/app_test.dart
/opt/flutter/bin/flutter test test/app_test.dart
```
Expected: PASS (the known pre-existing "Yesterday" failure in another test file is not this task's).

- [ ] **Step 7: Commit**

```bash
git add frontend/mobile/lib frontend/mobile/test/app_test.dart
git commit -m "feat(mobile): confirm-your-email step and guardian username sign-in

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 13: User guide, Rahbar knowledge and feature search

**Files:**
- Modify: `docs/user-guide/build.py` (entries at lines ~114-130, ~386-405, ~1069-1075, ~1158-1162, FAQ / quick-reference rows that mention guardian email or 300 rows)
- Modify: `docs/user-guide/export-assistant.py` (`GATE` renumbering only if sections moved)
- Regenerate: `docs/user-guide/Edura-User-Guide.pdf`, its HTML, `backend/src/modules/assistant/content/manual.ts`, `frontend/web/app/(app)/features.ts`
- Modify (if ids moved): `backend/src/modules/assistant/accuracy.cases.ts` (`importStudents` id)

- [ ] **Step 1: Edit the entries**

- "Sign in": guardians line becomes `"Guardians: type your email and password, or, if your organization gave you a username, the organization code, your username and your password."`
- "First sign-in and changing your password": add the step `"Students and parents who sign in with a username are then asked for an email address: type it, press <b>Send code</b>, and type the 6-digit code from the email. A family can use one address for a parent and every child."` and in the good-to-know: `"No code? Check spam, wait a minute and press <b>Send again</b> (up to 3 codes an hour)."`
- "Add a student": step 4 becomes `"Enter the guardian's name and mobile number. The email is optional: with an email, a guardian who already has a child here is linked to the same account; without one, Edura makes the guardian a username (the student's username + <b>.parent</b>)."`
- "Import many students...": rewrite to the 4-column file: needs only the student's name, with class, section and campus; header optional; case does not matter; **Download a sample with 10 students**; Edura matches classes (exact, section as a letter, or an AI guess for odd spellings, shown for you to check) and you can change any match; names already in a class are flagged; all ready students are added together or none; up to 2,000 students and 5 MB; download the passwords sheet (student and parent usernames and temporary passwords) once.
- "Sign in as a guardian": `"The organization creates your account when it enrols your child: with your email, or with a username if it has no email for you."`; steps: email or organization code + username; first time, choose a password, then confirm an email with a code.
- Search the file for `300 people` and `guardian's name, email` and fix every other mention.

- [ ] **Step 2: Rebuild and regenerate**

Run:
```bash
cd /home/hassan-ali/Eduverse-bulk-students
python3 docs/user-guide/build.py
python3 docs/user-guide/export-assistant.py
```
Expected: the build prints the feature count and how many were located in the PDF (all located); `manual.ts` and `features.ts` change.

- [ ] **Step 3: Check sections, gates and Rahbar**

Run `git diff --stat docs/user-guide backend/src/modules/assistant frontend/web/app/\(app\)/features.ts`. No feature was added or removed, so section numbers should not move; if they did, update `GATE`. Then:

```bash
cd backend && corepack pnpm exec vitest run test/../src/modules/assistant
```
(or the assistant test files: `src/modules/assistant/accuracy.test.ts`, `engine.test.ts`, `rahbar-name.test.ts`). If `importStudents` moved to another manual id, update `K.importStudents` in `accuracy.cases.ts` (positional id trap: check by title).

- [ ] **Step 4: Commit**

```bash
git add docs/user-guide backend/src/modules/assistant "frontend/web/app/(app)/features.ts"
git commit -m "docs(guide): username accounts, email step and the 4-column student import

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 14: Whole-branch check and pull request

- [ ] **Step 1: Everything green**

Run:
```bash
cd /home/hassan-ali/Eduverse-bulk-students
corepack pnpm lint && corepack pnpm typecheck
cd backend && corepack pnpm exec vitest run
cd ../frontend/mobile && /opt/flutter/bin/flutter test
```
Expected: PASS (note any pre-existing failure by name, with proof it fails on `origin/main` too).

- [ ] **Step 2: Push and open the PR (push as gh account `edura-verse` over HTTPS)**

PR title: `feat: username accounts, email confirmed at first sign-in, 2,000-student CSV import`. Body: what changed (spec link), migration 0069 (renumber if another branch takes it), owner actions (GitHub secret `RESEND_API_KEY` + variable `MAIL_FROM` on a Resend-verified domain, and the `_DEV` pair; until then the email step stays off in production), the expected conflict with the owner's uncommitted `store-form.tsx`, and "user guide updated and regenerated". End with `🤖 Generated with [Claude Code](https://claude.com/claude-code)`. Do not merge.
