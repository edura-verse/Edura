# Platform Gaps Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add letters, human-readable record history, a free plan, custom fields, read aloud, and an Enterprise public API with webhooks to Edura (web + backend), plus the everyday parts in the Flutter app.

**Architecture:** NestJS modular monolith (`backend/src/modules/<name>/{application,http,infrastructure}`), Postgres with forced row-level security per tenant (and per campus), drizzle schema + hand-finished SQL migrations, Next.js app router web (`frontend/web/app/(app)`), Flutter app in `frontend/mobile` (separate branch). New modules: `letters`, `integrations`. Audit wording lives in one pure function in `platform/audit/describe.ts`.

**Tech Stack:** TypeScript, NestJS 12 + Fastify, drizzle-orm 0.45, Postgres 18 (embedded in tests), zod 4, pdfkit, vitest; Next.js; Flutter 3 + Riverpod 3.

**Spec:** `docs/superpowers/specs/2026-12-08-platform-gaps-design.md`

## Global Constraints

- Work only in worktree `/home/hassan-ali/Eduverse-platform` (branch `feat/platform-gaps`) for Tasks 1–15 and 17. Task 16 (mobile) works in `/home/hassan-ali/Eduverse` on `feat/flutter-app` and commits with `git commit -- frontend/mobile` ONLY: that checkout holds the owner's uncommitted files (`fees.service.ts`, `voucher-pdf.ts`, `globals.css`, `pricing.ts`, …) which must never be written, staged, stashed or reset.
- Never merge to `main`; never push unless asked.
- Package manager: `corepack pnpm` (pnpm is not on PATH). Disk has ~3 GB free: install once (`corepack pnpm install --frozen-lockfile` at the worktree root), do not install new npm packages.
- Formatting: run `corepack pnpm exec biome check --write <changed files>` ONLY on files you changed, never a whole folder.
- Every API error is an `AppError` with a code from `backend/src/platform/errors/error-codes.ts`; a new code must also be added to `docs/api-errors.md` (a test keeps them in sync).
- Every new table with `institution_id` needs `SELECT enable_tenant_rls('<t>'::regclass);` and, if it has `campus_id`, `SELECT enable_campus_rls('<t>'::regclass, false);` in the migration (`backend/test/rls-inventory.test.ts` enforces it).
- Data migrations that touch tenant rows loop institutions and `set_config('app.tenant_id', …, true)` (see `database/migrations/0038_m30_games_access.sql`), or they silently do nothing.
- Money is minor units (paisa) in the API; shown as `PKR 1,234`.
- Times shown in Pakistan time (`Asia/Karachi`).
- Plans: free = `{"max_campuses":1,"max_students":50,"max_teachers":5}`, features `{}`, PKR 0 + 0; letters, history, custom fields and read aloud on every plan; API + webhooks need plan feature `integrations` (Enterprise only).
- Copy rules: plain words, no emoji, sentence case, British spelling as the rest of the app.
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **Audit text for an action with no wording entry or odd meta** (old rows, `meta` null, unknown keys): must still produce a readable sentence, never throw or print `[object Object]`. Test in Task 3.
2. **Webhook URL that resolves to a private address after save** (DNS rebinding) or an IPv6 literal like `[::ffff:127.0.0.1]`: must be refused at send time, not only at save. Test in Task 9.
3. **Letter placeholder in the issuer-edited text or a template body with a typo** (`{{nmae}}`): refused at template save; issuer-edited text containing `{{`…`}}` is printed literally, never re-filled. Test in Task 7.
4. **Free school at exactly 50 students restoring an archived student or importing a CSV**: the 51st is refused through every path (add, import, restore), because all go through `assertHeadroom`. Test in Task 2.
5. **Custom field archived or retyped after values exist**: old values stay readable; a write with a now-invalid old value for an untouched field must not block saving other fields. Test in Task 6.

---

## File Map

| File | Responsibility |
|---|---|
| `database/migrations/0051_m43_platform_gaps.sql` (+ `meta/` snapshot, journal) | all tables, columns, RLS, free plan, `integrations` feature, permissions, lookup functions |
| `backend/src/platform/authz/permissions.ts` | `letters:issue`, `letters:manage`, `integrations:manage` |
| `backend/src/platform/audit/describe.ts` (+ `.test.ts`) | `areaOf`, `describeEntry`, `changes` |
| `backend/src/platform/audit/audit.controller.ts` | filters, cursor, record history |
| `backend/src/modules/billing/...`, `ads/rules.ts` | free plan |
| `backend/src/modules/people/domain/custom-fields.ts` | custom field validation (pure) |
| `backend/src/modules/people/http/custom-fields.controller.ts` | field definitions CRUD |
| `backend/src/modules/letters/**` | templates, filling, PDF, issue/revoke |
| `backend/src/modules/integrations/**` | API keys, public read API, webhooks (outbox, worker, signing, SSRF guard) |
| `frontend/web/app/(app)/admin/audit/*`, `history-panel.tsx` | readable audit log + History panels |
| `frontend/web/app/(app)/admin/custom-fields/*` | custom field setup |
| `frontend/web/app/(app)/people/letter-templates/*`, `letters-panel.tsx` | letters UI |
| `frontend/web/app/(app)/read-aloud.tsx` | read aloud button |
| `frontend/web/app/(app)/admin/integrations/*` | API keys + webhooks UI |
| `frontend/mobile/lib/features/{students,letters}/*`, `core/read_aloud.dart` | mobile parts |
| `docs/user-guide/build.py`, `export-assistant.py` | guide |

---

### Task 0: Worktree setup and baseline

**Files:** none changed.

- [ ] **Step 1: Install dependencies**

Run: `cd /home/hassan-ali/Eduverse-platform && corepack pnpm install --frozen-lockfile`
Expected: completes; `df -h /home` still shows > 1 GB free.

- [ ] **Step 2: Baseline tests**

Run: `cd /home/hassan-ali/Eduverse-platform/backend && corepack pnpm exec vitest run test/plans.test.ts test/rls-inventory.test.ts`
Expected: PASS. If the test database cannot start, read `backend/test/global-setup.ts` for the env it needs and stop to report.

---

### Task 1: Migration, schemas and permissions

**Files:**
- Create: `backend/src/modules/letters/infrastructure/schema.ts`
- Create: `backend/src/modules/integrations/infrastructure/schema.ts`
- Modify: `backend/src/modules/people/infrastructure/schema.ts` (add `customFields` table, `custom` jsonb on `students` and `staffProfiles`)
- Modify: `backend/src/platform/authz/permissions.ts`
- Create: `database/migrations/0051_m43_platform_gaps.sql` (generated, then finished by hand)
- Modify: `backend/src/modules/billing/http/require-feature.ts` (add `'integrations'` to `Feature`)
- Test: `backend/test/platform-gaps-schema.test.ts`

**Interfaces:**
- Produces tables: `letter_templates`, `letters`, `letter_counters`, `custom_fields`, `api_keys`, `webhook_endpoints`, `webhook_deliveries`; columns `students.custom`, `staff_profiles.custom` (jsonb, default `'{}'`); plan `free`; feature `integrations` on `enterprise`; SQL functions `api_key_resolve(p_hash text)` and `webhook_due_institutions()`.
- Produces drizzle exports: `letterTemplates`, `letters`, `letterCounters` (letters schema); `customFields` (people schema); `apiKeys`, `webhookEndpoints`, `webhookDeliveries` (integrations schema).
- Produces permissions `'letters:issue' | 'letters:manage' | 'integrations:manage'`.

- [ ] **Step 1: Write the failing test**

```ts
// backend/test/platform-gaps-schema.test.ts
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';

let c: pg.Client;
beforeAll(async () => {
  c = new pg.Client({ connectionString: process.env.TEST_MIGRATOR_DATABASE_URL });
  await c.connect();
});
afterAll(async () => {
  await c.end();
});

describe('migration 0051', () => {
  it('adds the free plan with PKR 0 prices and Basic limits of 50/5/1', async () => {
    const { rows } = await c.query(
      `select p.limits, p.features, p.position, r.monthly_fee_minor, r.enrollment_fee_minor
       from plans p join pricing_rules r on r.plan_id = p.id where p.key = 'free'`,
    );
    expect(rows).toEqual([
      {
        limits: { max_campuses: 1, max_students: 50, max_teachers: 5 },
        features: [],
        position: 0,
        monthly_fee_minor: 0,
        enrollment_fee_minor: 0,
      },
    ]);
  });

  it('gives integrations to Enterprise only', async () => {
    const { rows } = await c.query(
      `select key from plans where 'integrations' = any(features) order by key`,
    );
    expect(rows.map((r) => r.key)).toEqual(['enterprise']);
  });

  it('creates the new tables and custom columns', async () => {
    const { rows } = await c.query(
      `select table_name from information_schema.tables where table_schema='public' and table_name = any($1) order by 1`,
      [['api_keys', 'custom_fields', 'letter_counters', 'letter_templates', 'letters', 'webhook_deliveries', 'webhook_endpoints']],
    );
    expect(rows).toHaveLength(7);
    const cols = await c.query(
      `select table_name from information_schema.columns where column_name='custom' and table_name in ('students','staff_profiles') order by 1`,
    );
    expect(cols.rows.map((r) => r.table_name)).toEqual(['staff_profiles', 'students']);
  });
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `cd backend && corepack pnpm exec vitest run test/platform-gaps-schema.test.ts`
Expected: FAIL (no `free` plan, tables missing).

- [ ] **Step 3: Add the drizzle schemas**

Follow the column helpers already used in `backend/src/modules/incidents/infrastructure/schema.ts` and `backend/src/platform/db/columns.ts` (`tenantCol`, `idCol`, `campusDefaultCol`, `campusFk`, `createdAt`). Read those first and use the same helpers.

```ts
// backend/src/modules/letters/infrastructure/schema.ts
import { sql } from 'drizzle-orm';
import { index, integer, pgTable, primaryKey, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { campusDefaultCol, campusFk, createdAt, idCol, tenantCol } from '../../../platform/db/columns.js';

/** A school's own template, or its edited copy of a built-in one (same key). Built-ins live in code. */
export const letterTemplates = pgTable(
  'letter_templates',
  {
    institutionId: tenantCol(),
    id: idCol().primaryKey(),
    key: text('key').notNull(),
    title: text('title').notNull(),
    audience: text('audience').notNull(), // 'student' | 'staff'
    body: text('body').notNull(),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique('letter_templates_key').on(t.institutionId, t.key)],
);

/** An issued letter keeps its final text: template edits never change it. */
export const letters = pgTable(
  'letters',
  {
    institutionId: tenantCol(),
    campusId: campusDefaultCol(),
    id: idCol().primaryKey(),
    userId: uuid('user_id').notNull(),
    templateKey: text('template_key').notNull(),
    title: text('title').notNull(),
    body: text('body').notNull(),
    serial: text('serial').notNull(),
    issuedBy: uuid('issued_by').notNull(),
    issuedAt: createdAt('issued_at'),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    revokedBy: uuid('revoked_by'),
  },
  (t) => [
    unique('letters_serial').on(t.institutionId, t.serial),
    index('letters_user_idx').on(t.institutionId, t.userId),
    campusFk(t),
  ],
);

/** Next letter number per organization and year (org-level: serials are unique across campuses). */
export const letterCounters = pgTable(
  'letter_counters',
  {
    institutionId: tenantCol(),
    year: integer('year').notNull(),
    last: integer('last').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.institutionId, t.year] })],
);
```

If `createdAt()` takes no name argument, use `timestamp('issued_at', { withTimezone: true }).notNull().defaultNow()` instead.

```ts
// backend/src/modules/integrations/infrastructure/schema.ts
import { sql } from 'drizzle-orm';
import { boolean, index, integer, jsonb, pgTable, smallint, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { createdAt, idCol, tenantCol } from '../../../platform/db/columns.js';

/** Read-only API keys (spec §6). Only the sha256 of the key is stored. Organization level. */
export const apiKeys = pgTable('api_keys', {
  institutionId: tenantCol(),
  id: idCol().primaryKey(),
  label: text('label').notNull(),
  keyHash: text('key_hash').notNull().unique(),
  /** First 12 characters, shown in the list so a key can be recognised. */
  prefix: text('prefix').notNull(),
  createdBy: uuid('created_by').notNull(),
  createdAt: createdAt(),
  lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
});

export const webhookEndpoints = pgTable('webhook_endpoints', {
  institutionId: tenantCol(),
  id: idCol().primaryKey(),
  url: text('url').notNull(),
  events: text('events').array().notNull(),
  /** Signing secret, sealed with SecretBox (never stored in plain text). */
  secretSealed: text('secret_sealed').notNull(),
  active: boolean('active').notNull().default(true),
  failuresInRow: integer('failures_in_row').notNull().default(0),
  createdBy: uuid('created_by').notNull(),
  createdAt: createdAt(),
});

/** Outbox: written in the same transaction as the change, sent by the worker. */
export const webhookDeliveries = pgTable(
  'webhook_deliveries',
  {
    institutionId: tenantCol(),
    id: idCol().primaryKey(),
    endpointId: uuid('endpoint_id')
      .notNull()
      .references(() => webhookEndpoints.id, { onDelete: 'cascade' }),
    event: text('event').notNull(),
    payload: jsonb('payload').notNull(),
    status: text('status').notNull().default('pending'), // pending | sent | failed | skipped
    attempts: smallint('attempts').notNull().default(0),
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).notNull().defaultNow(),
    lastStatusCode: integer('last_status_code'),
    lastError: text('last_error'),
    createdAt: createdAt(),
  },
  (t) => [index('webhook_deliveries_due_idx').on(t.status, t.nextAttemptAt)],
);
```

In `backend/src/modules/people/infrastructure/schema.ts` add to `students` and `staffProfiles`:

```ts
    /** Values of the school's custom fields, keyed by field key (validated in domain/custom-fields.ts). */
    custom: jsonb('custom').notNull().default(sql`'{}'::jsonb`),
```

and a new table (organization level, no campus):

```ts
export const customFields = pgTable(
  'custom_fields',
  {
    institutionId: tenantCol(),
    id: idCol().primaryKey(),
    audience: text('audience').notNull(), // 'student' | 'staff'
    key: text('key').notNull(),
    label: text('label').notNull(),
    type: text('type').notNull(), // text | number | date | boolean | choice
    options: text('options').array().notNull().default(sql`'{}'`),
    required: boolean('required').notNull().default(false),
    position: smallint('position').notNull().default(0),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
  },
  (t) => [unique('custom_fields_key').on(t.institutionId, t.audience, t.key)],
);
```

(Add any missing imports: `boolean`, `jsonb`, `smallint`, `unique`, `timestamp`, `sql`.)

- [ ] **Step 4: Permissions**

In `backend/src/platform/authz/permissions.ts`, add to `PERMISSIONS` after `'faces:manage'`:

```ts
  // Issue, list, download and revoke letters (leaving, character, fee certificates…).
  'letters:issue',
  // Edit letter templates.
  'letters:manage',
  // API keys and webhooks (Enterprise). Owner and Institute Administrator only.
  'integrations:manage',
```

Add `'integrations:manage'` to the exclusion lists of the `administrator` and `campus_admin` templates, and `'letters:issue'` to the `principal` template's permissions. `INSTITUTE_ADMIN` already takes everything but `billing:manage`.

In `require-feature.ts` add `| 'integrations'` to `Feature` with the comment `// Public API keys and webhooks (Enterprise, spec 2026-12-08 §6).`

- [ ] **Step 5: Generate the migration**

Run: `cd backend && corepack pnpm exec drizzle-kit generate --name m43_platform_gaps`
Expected: creates `database/migrations/0051_m43_platform_gaps.sql`, a snapshot and a journal entry. Open the SQL and check it only contains the new tables/columns (if it contains unrelated changes, stop and report).

- [ ] **Step 6: Finish the migration by hand** — append:

```sql
--> statement-breakpoint
SELECT enable_tenant_rls('letter_templates'::regclass);
--> statement-breakpoint
SELECT enable_tenant_rls('letters'::regclass);
--> statement-breakpoint
SELECT enable_campus_rls('letters'::regclass, false);
--> statement-breakpoint
SELECT enable_tenant_rls('letter_counters'::regclass);
--> statement-breakpoint
SELECT enable_tenant_rls('custom_fields'::regclass);
--> statement-breakpoint
SELECT enable_tenant_rls('api_keys'::regclass);
--> statement-breakpoint
SELECT enable_tenant_rls('webhook_endpoints'::regclass);
--> statement-breakpoint
SELECT enable_tenant_rls('webhook_deliveries'::regclass);
--> statement-breakpoint
-- Free plan (owner 2026-12-08): no time limit, Basic features, 50 students, 5 teachers, one campus.
INSERT INTO plans (key, name, position, features, limits) VALUES
  ('free', 'Free', 0, '{}', '{"max_campuses": 1, "max_students": 50, "max_teachers": 5}');
--> statement-breakpoint
INSERT INTO pricing_rules (plan_id, effective_from, enrollment_fee_minor, monthly_fee_minor, monthly_min_minor, monthly_max_minor)
  SELECT id, date '2026-01-01', 0, 0, 0, 0 FROM plans WHERE key = 'free';
--> statement-breakpoint
UPDATE plans SET features = array_append(features, 'integrations') WHERE key = 'enterprise';
--> statement-breakpoint
-- New permissions for the roles that should have them (per organization, RLS forced on roles).
DO $do$
DECLARE
  i record;
BEGIN
  FOR i IN SELECT id FROM institutions LOOP
    PERFORM set_config('app.tenant_id', i.id::text, true);
    INSERT INTO role_permissions (institution_id, role_id, permission_key)
      SELECT institution_id, id, p FROM roles,
        unnest(ARRAY['letters:issue', 'letters:manage']) AS p
      WHERE institution_id = i.id AND key IN ('owner', 'institute_admin', 'administrator', 'campus_admin')
      ON CONFLICT DO NOTHING;
    INSERT INTO role_permissions (institution_id, role_id, permission_key)
      SELECT institution_id, id, 'letters:issue' FROM roles
      WHERE institution_id = i.id AND key = 'principal'
      ON CONFLICT DO NOTHING;
    INSERT INTO role_permissions (institution_id, role_id, permission_key)
      SELECT institution_id, id, 'integrations:manage' FROM roles
      WHERE institution_id = i.id AND key IN ('owner', 'institute_admin')
      ON CONFLICT DO NOTHING;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END
$do$;
--> statement-breakpoint
-- An API key arrives before the tenant is known: resolve it by hash (the only cross-tenant read).
CREATE FUNCTION api_key_resolve(p_hash text)
RETURNS TABLE (o_institution_id uuid, o_key_id uuid, o_created_by uuid)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
  UPDATE api_keys SET last_used_at = now()
  WHERE key_hash = p_hash AND revoked_at IS NULL
  RETURNING institution_id, id, created_by;
$fn$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION api_key_resolve(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION api_key_resolve(text) TO app_runtime;
--> statement-breakpoint
-- The webhook worker asks which organizations have deliveries due, then works inside each tenant.
CREATE FUNCTION webhook_due_institutions()
RETURNS TABLE (o_institution_id uuid, o_actor uuid)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
  -- o_actor: an endpoint creator, used as the actor of the worker's tenant transaction.
  SELECT d.institution_id, (array_agg(e.created_by))[1]
  FROM webhook_deliveries d JOIN webhook_endpoints e ON e.id = d.endpoint_id
  WHERE d.status = 'pending' AND d.next_attempt_at <= now()
  GROUP BY d.institution_id LIMIT 100;
$fn$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION webhook_due_institutions() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION webhook_due_institutions() TO app_runtime;
```

Check the runtime role's real name in an earlier migration (`grep -n "GRANT EXECUTE" database/migrations/0003_m2_signup.sql`) and use it if it is not `app_runtime`. Check the owner role key is really `'owner'` and the template roles' keys match `ROLE_TEMPLATES` (`administrator`, `campus_admin`, `principal`) and `INSTITUTE_ADMIN.key`.

Check the migration `when` in `meta/_journal.json` is larger than entry 50's (`1796661772829`); if not, set it to `1796661772829 + 1000` (drizzle skips migrations whose `when` is older than the last applied one).

- [ ] **Step 7: Seed type** — in `backend/test/fixtures.ts`, widen `plan?: 'basic' | 'standard' | 'enterprise'` to include `'free'`.

- [ ] **Step 8: Run tests**

Run: `cd backend && corepack pnpm exec vitest run test/platform-gaps-schema.test.ts test/rls-inventory.test.ts test/plans.test.ts`
Expected: PASS. If `plans.test.ts` fails because it lists exactly three plans, update its expectation to four plans in order `free, basic, standard, enterprise`.

- [ ] **Step 9: Commit**

```bash
git add database/migrations backend/src backend/test
git commit -m "feat(db): migration 0051 for letters, custom fields, free plan, API keys and webhooks

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: Free plan (backend + ads + web)

**Files:**
- Modify: `backend/src/modules/billing/application/billing.service.ts` (`ensure`, `signUp`)
- Modify: `backend/src/modules/tenancy/http/signup.controller.ts` (comment only; default stays `basic`)
- Modify: `ads/rules.ts`, `ads/rules.test.ts`
- Modify: `frontend/web/app/plan-cards.tsx`, `frontend/web/app/pricing/page.tsx`, `frontend/web/app/signup/signup-form.tsx`, `frontend/web/app/page.tsx` (line ~67 copy)
- Test: `backend/test/plans.test.ts` (add cases)

**Interfaces:**
- Consumes: plan row `free` (Task 1).
- Produces: `signUp(institutionId, userId, 'free', count)` starts `status='active'`, `trial_ends_on = null`, plan `free`.

- [ ] **Step 1: Write the failing tests** (append to `backend/test/plans.test.ts`; reuse that file's existing setup and helpers — read it first; the snippet below assumes its harness `h` and a sign-up helper; if there is none, POST `/v1/signup` with the same body the file's other sign-up test uses, `planKey: 'free'`, `students: 10`, `teachers: 2`)

```ts
describe('free plan', () => {
  it('signs up on Free with no trial and no end date', async () => {
    const { cookie } = await signUp({ planKey: 'free', students: 10, teachers: 2 });
    const o = await h.ok<{ plan: { key: string; trial: boolean }; status: string; trialEndsOn: string | null }>(
      h.call('GET', '/billing/subscription', cookie),
    );
    expect(o.plan.key).toBe('free');
    expect(o.plan.trial).toBe(false);
    expect(o.status).toBe('active');
    expect(o.trialEndsOn).toBeNull();
  });

  it('refuses sign-up on Free with more than 50 students', async () => {
    const r = await signUpRaw({ planKey: 'free', students: 51, teachers: 2 });
    expect(r.json().code).toBe('PLAN_STUDENT_LIMIT');
  });

  it('refuses the 51st student by every path (add, restore)', async () => {
    const t = await seedTenant(h.db, 'freecap', { plan: 'free' });
    // fill to 50 directly in the database (fast), then try to add one more over HTTP
    // …use the same bulk-fill helper the existing student-limit test in this file uses…
  });
});
```

Use the real route the subscription page calls (`grep -n "@Get" backend/src/modules/billing/http/billing.controller.ts`) instead of `/billing/subscription` if it differs. For the third case copy the existing Basic 180-student limit test in `plans.test.ts` and change the plan to `free` and the number to 50 (it already covers add and restore); if no such test exists, insert 50 `students` rows with the platform role like `harness.ts`'s `setStatus` does, then expect `POST /people/students` to fail with `PLAN_STUDENT_LIMIT`.

- [ ] **Step 2: Run to see them fail**

Run: `cd backend && corepack pnpm exec vitest run test/plans.test.ts -t "free plan"`
Expected: FAIL (signs up on Basic trial).

- [ ] **Step 3: Implement**

In `billing.service.ts`:

```ts
/** The free plan has no trial: it is free for as long as the school fits it (owner 2026-12-08). */
const FREE_PLAN = 'free';

async function ensure(tx: Tx, institutionId: string, planKey = DEFAULT_PLAN) {
  const free = planKey === FREE_PLAN;
  await tx.execute(sql`
    insert into subscriptions (institution_id, plan_id, status, trial_ends_on)
    select ${institutionId}, id, ${free ? 'active' : 'trial'},
      ${free ? null : sql`current_date + ${TRIAL_DAYS}::int`}
    from plans where key = ${planKey} and active
    on conflict do nothing`);
}
```

(Keep whatever `on conflict` clause the current `ensure` has; only the status/trial columns change.)

In `signUp`:

```ts
        const start = planKey === FREE_PLAN ? FREE_PLAN : DEFAULT_PLAN;
        await ensure(tx, institutionId, start);
        await event(tx, institutionId, userId, 'signed_up', { plan: planKey, headcount: count });
        if (planKey !== start) await this.request(tx, institutionId, userId, planKey, count);
```

and update its doc comment: "Free starts on Free with no trial; every other pick starts the Basic trial …".

`changePlan` already treats a higher `position` as an upgrade (request) and lower as an instant move checked against limits, so Free→Basic is a request and Basic→Free is instant if it fits. When moving down to Free, also set `status='active', trial_ends_on=null`:

```ts
      await tx.execute(
        sql`update subscriptions set plan_id = (select id from plans where key = ${planKey}), requested_plan_id = null, requested_headcount = null
            ${planKey === FREE_PLAN ? sql`, status = 'active', trial_ends_on = null` : sql``}`,
      );
```

Check the internal portal's approve-upgrade code (`grep -rn "requested_plan_id" backend/src --include=*.ts`) still works when the current plan is `free` (it should only swap `plan_id` and set `status='active'`).

- [ ] **Step 4: Ads** — `ads/rules.ts`:

```ts
const GAP_MS: Record<string, number> = { free: 3 * 60_000, basic: 3 * 60_000, standard: 7.5 * 60_000 };
```

Update the header comment to say Free shows ads like Basic. Add to `ads/rules.test.ts`:

```ts
it('shows Free the same ads as Basic', () => {
  expect(adGapMs({ key: 'free', trial: false })).toBe(3 * 60_000);
});
```

- [ ] **Step 5: Web**

`frontend/web/app/plan-cards.tsx`: add `free: { tagline: 'Free for small schools, up to 50 students.', points: BASIC }` to `COPY`, and where a price is shown render `Free` when `monthlyMinor === 0 && enrollmentMinor === 0`. Check `pkr()` callers in that file.

`frontend/web/app/pricing/page.tsx`: action label: `p.key === 'free' ? 'Start free' : p.key === 'basic' ? 'Start 14-day free trial' : \`Sign up for ${p.name}\``. Change the intro to: "Start free with up to 50 students, or take a 14-day free trial of Basic. Pick a bigger plan and Edura moves you to it once your payment is confirmed. Pay only for active students, and keep all your data when you change plan."

`frontend/web/app/signup/signup-form.tsx` (~line 154): the note reads: "Free stays free while you have up to 50 students and 5 teachers. Other plans start with a 14-day free trial on Basic; if you pick a bigger plan, Edura moves you…" (keep the rest of the existing sentence).

`frontend/web/app/page.tsx` (~line 67): "Create your school and choose a plan: start free, or try any paid plan free for 14 days."

The grid of plan cards: check `plan-cards.tsx` CSS class for column count (`grep -n "plan-grid\|plans-grid" frontend/web/app/*.css frontend/web/app/globals.css`); with four plans use `repeat(auto-fit, minmax(220px, 1fr))` if it is a fixed 3-column grid. NOTE: `globals.css` is modified uncommitted in the owner's main checkout; in this worktree edit it only if needed and keep the change to one rule.

- [ ] **Step 6: Run tests**

Run: `cd backend && corepack pnpm exec vitest run test/plans.test.ts` and `cd ../ads && corepack pnpm exec vitest run` and `cd ../frontend/web && corepack pnpm exec tsc --noEmit`
Expected: PASS / no type errors.

- [ ] **Step 7: Commit** — `git add backend ads frontend/web && git commit -m "feat(billing): free plan up to 50 students …"` (with the Co-Authored-By line).

---

### Task 3: Readable audit text (pure)

**Files:**
- Create: `backend/src/platform/audit/describe.ts`
- Test: `backend/src/platform/audit/describe.test.ts` (check `backend/vitest.config.*` includes `src/**/*.test.ts`; if only `test/**`, put it at `backend/test/audit-describe.test.ts`)

**Interfaces:**
- Produces:
  - `type Area = 'fees' | 'finance' | 'results' | 'people' | 'signin' | 'settings' | 'learning' | 'other'`
  - `AREAS: { key: Area; label: string; prefixes: string[] }[]`
  - `areaOf(action: string): Area`
  - `areaPrefixes(area: Area): string[]`
  - `type Changes = Record<string, [unknown, unknown]>`
  - `changes(before: Record<string, unknown>, after: Record<string, unknown>, opts?: { secret?: string[] }): Changes` — only keys present in `after` whose value differs; keys in `secret` recorded as `['•', '•']` (changed, value hidden).
  - `describeEntry(e: { actor: string | null; action: string; entityType: string | null; entityId: string | null; meta: Record<string, unknown> | null }): string`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, it } from 'vitest';
import { areaOf, changes, describeEntry } from './describe.js';

const e = (action: string, meta: Record<string, unknown> | null = null, actor: string | null = 'Ayesha Khan') => ({
  actor, action, entityType: null, entityId: null, meta,
});

describe('areaOf', () => {
  it('maps prefixes to areas', () => {
    expect(areaOf('fees.payment_recorded')).toBe('fees');
    expect(areaOf('finance.adjustment_added')).toBe('finance');
    expect(areaOf('results.marks_saved')).toBe('results');
    expect(areaOf('assessment.published')).toBe('results');
    expect(areaOf('people.student_added')).toBe('people');
    expect(areaOf('auth.session_started')).toBe('signin');
    expect(areaOf('billing.plan_changed')).toBe('settings');
    expect(areaOf('quiz.live')).toBe('learning');
    expect(areaOf('something.new')).toBe('other');
  });
});

describe('changes', () => {
  it('keeps only changed keys present in after, and hides secrets', () => {
    expect(changes({ a: 1, b: 'x', phone: '0300' }, { a: 2, b: 'x', phone: '0311' }, { secret: ['phone'] }))
      .toEqual({ a: [1, 2], phone: ['•', '•'] });
  });
  it('treats null and undefined before as empty', () => {
    expect(changes({}, { admissionNo: 'A1' })).toEqual({ admissionNo: [null, 'A1'] });
  });
});

describe('describeEntry', () => {
  it('writes a known action as a sentence', () => {
    expect(describeEntry(e('fees.payment_recorded', { amountMinor: 250000, voucherNo: 100015 })))
      .toBe('Ayesha Khan recorded a payment of PKR 2,500 on voucher 100015');
  });
  it('adds before → after for changes, formatting money and labels', () => {
    expect(
      describeEntry(e('finance.adjustment_added', { voucherNo: 100015, changes: { lateFeeMinor: [0, 20000] } })),
    ).toBe('Ayesha Khan adjusted voucher 100015: late fee from PKR 0 to PKR 200');
  });
  it('shows hidden values as changed without the value', () => {
    expect(describeEntry(e('people.student_profile_updated', { name: 'Ali', changes: { phone: ['•', '•'] } })))
      .toBe("Ayesha Khan updated Ali's profile: phone changed");
  });
  it('falls back to readable words for unknown actions and null meta', () => {
    expect(describeEntry(e('widgets.colour_set', null, null))).toBe('System: widgets colour set');
  });
  it('never prints [object Object] for nested meta', () => {
    const s = describeEntry(e('people.relationship_set', { deep: { x: 1 } }));
    expect(s).not.toContain('[object Object]');
  });
});
```

- [ ] **Step 2: Run to see it fail** — `corepack pnpm exec vitest run <path>` → FAIL (module missing).

- [ ] **Step 3: Implement**

```ts
// backend/src/platform/audit/describe.ts
/**
 * Plain-English wording for audit entries (spec 2026-12-08 §2). One table maps an action to a
 * sentence; anything not in it still reads as words. Pure: no database, safe on old rows.
 */
export type Area = 'fees' | 'finance' | 'results' | 'people' | 'signin' | 'settings' | 'learning' | 'other';
export type Changes = Record<string, [unknown, unknown]>;
type Meta = Record<string, unknown>;

export const AREAS: { key: Area; label: string; prefixes: string[] }[] = [
  { key: 'fees', label: 'Fees', prefixes: ['fees.'] },
  { key: 'finance', label: 'Finance', prefixes: ['finance.'] },
  { key: 'results', label: 'Results and marks', prefixes: ['results.', 'assessment.'] },
  { key: 'people', label: 'People', prefixes: ['people.', 'promoted', 'graduated', 'archive', 'letters.', 'custom_fields.'] },
  { key: 'signin', label: 'Sign-in and security', prefixes: ['auth.', 'mcp.', 'integrations.'] },
  { key: 'settings', label: 'Settings and plan', prefixes: ['billing.', 'institution.', 'organization.', 'settings.', 'campus'] },
  { key: 'learning', label: 'Courses and learning', prefixes: ['course.', 'content.', 'quiz.', 'pathway.', 'learning.', 'literacy.', 'games.', 'discussion.'] },
];

export const areaOf = (action: string): Area =>
  AREAS.find((a) => a.prefixes.some((p) => action.startsWith(p)))?.key ?? 'other';

export const areaPrefixes = (area: Area): string[] => AREAS.find((a) => a.key === area)?.prefixes ?? [];

export const HIDDEN = '•';

export function changes(before: Meta, after: Meta, opts: { secret?: string[] } = {}): Changes {
  const out: Changes = {};
  for (const [k, v] of Object.entries(after)) {
    if (v === undefined) continue;
    const was = before[k] ?? null;
    if (JSON.stringify(was) === JSON.stringify(v ?? null)) continue;
    out[k] = opts.secret?.includes(k) ? [HIDDEN, HIDDEN] : [was, v ?? null];
  }
  return out;
}

const pkr = (minor: number) =>
  `PKR ${(minor / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;

/** camelCase / snake_case key -> words, without a trailing "minor". */
const words = (k: string) =>
  k.replace(/Minor$/, '').replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().trim();

function value(k: string, v: unknown): string {
  if (v === null || v === undefined || v === '') return 'blank';
  if (typeof v === 'number' && /Minor$/.test(k)) return pkr(v);
  if (typeof v === 'boolean') return v ? 'yes' : 'no';
  if (typeof v === 'object') return Array.isArray(v) ? v.map((x) => value('', x)).join(', ') : 'details';
  return String(v);
}

function changeText(c: unknown): string {
  if (!c || typeof c !== 'object') return '';
  return Object.entries(c as Changes)
    .map(([k, [a, b]]) =>
      a === HIDDEN ? `${words(k)} changed` : `${words(k)} from ${value(k, a)} to ${value(k, b)}`,
    )
    .join(', ');
}

const s = (m: Meta, k: string) => (typeof m[k] === 'string' || typeof m[k] === 'number' ? String(m[k]) : '');
const money = (m: Meta, k: string) => (typeof m[k] === 'number' ? pkr(m[k] as number) : '');
const voucher = (m: Meta) => (s(m, 'voucherNo') ? `voucher ${s(m, 'voucherNo')}` : 'a voucher');
const who = (m: Meta, fallback: string) => s(m, 'name') || s(m, 'studentName') || fallback;

/** Sentence after the actor's name. Keep alphabetical by action. */
const TEXT: Record<string, (m: Meta) => string> = {
  'assessment.published': (m) => `published ${s(m, 'title') || 'an assessment'}`,
  'assessment.results_saved': (m) => `saved results for ${s(m, 'title') || 'an assessment'}`,
  'auth.mfa_enabled': () => 'turned on two-step verification',
  'auth.session_started': () => 'signed in',
  'billing.plan_changed': (m) => `changed the plan from ${s(m, 'from')} to ${s(m, 'to')}`,
  'billing.plan_requested': (m) => `asked to move from ${s(m, 'from')} to ${s(m, 'to')}`,
  'custom_fields.saved': (m) => `saved the custom field ${s(m, 'label')}`,
  'fees.payment_recorded': (m) => `recorded a payment of ${money(m, 'amountMinor')} on ${voucher(m)}`,
  'fees.vouchers_created': (m) => `created ${s(m, 'count') || 'new'} fee voucher${s(m, 'count') === '1' ? '' : 's'}`,
  'fees.vouchers_deleted': (m) => `deleted ${s(m, 'count') || 'some'} fee vouchers`,
  'finance.adjustment_added': (m) => `adjusted ${voucher(m)}`,
  'finance.late_fees_applied': (m) => `applied a late fee of ${money(m, 'amountMinor')} to ${s(m, 'count') || 'overdue'} vouchers`,
  'finance.ledger_added': (m) => `added a ${s(m, 'kind') || 'ledger'} entry of ${money(m, 'amountMinor')}`,
  'finance.ledger_voided': (m) => `voided a ledger entry${s(m, 'reason') ? ` (${s(m, 'reason')})` : ''}`,
  'finance.structure_created': (m) => `created the fee structure ${s(m, 'name')}`,
  'finance.structure_active_set': (m) => `${m.active ? 'turned on' : 'turned off'} the fee structure ${s(m, 'name')}`,
  'finance.vouchers_generated': (m) => `generated ${s(m, 'count')} vouchers from ${s(m, 'name') || 'a fee structure'} for ${s(m, 'period')}`,
  'integrations.key_created': (m) => `created the API key ${s(m, 'label')}`,
  'integrations.key_revoked': (m) => `revoked the API key ${s(m, 'label')}`,
  'integrations.webhook_saved': (m) => `saved the webhook ${s(m, 'url')}`,
  'integrations.webhook_deleted': (m) => `deleted the webhook ${s(m, 'url')}`,
  'letters.issued': (m) => `issued ${s(m, 'title')} ${s(m, 'serial')} to ${who(m, 'someone')}`,
  'letters.revoked': (m) => `revoked letter ${s(m, 'serial')}`,
  'letters.template_saved': (m) => `saved the letter template ${s(m, 'title')}`,
  'people.password_reset': (m) => `reset the password of ${who(m, 'a member')}`,
  'people.staff_added': (m) => `added staff member ${who(m, '')}`.trim(),
  'people.staff_profile_updated': (m) => `updated ${who(m, 'a staff member')}'s profile`,
  'people.student_added': (m) => `added student ${who(m, '')}`.trim(),
  'people.student_profile_updated': (m) => `updated ${who(m, 'a student')}'s profile`,
  'people.teacher_added': (m) => `added teacher ${who(m, '')}`.trim(),
  'results.bands_saved': () => 'changed the grading bands',
  'results.exam_approved': (m) => `approved ${s(m, 'exam') || 'an exam'}`,
  'results.exam_created': (m) => `created the exam ${s(m, 'exam')}`,
  'results.exam_published': (m) => `published ${s(m, 'exam') || 'an exam'}`,
  'results.exam_returned': (m) => `returned ${s(m, 'exam') || 'an exam'} to draft`,
  'results.exam_submitted': (m) => `submitted ${s(m, 'exam') || 'an exam'} marks`,
  'results.marks_saved': (m) => `changed ${s(m, 'subject') || 'exam'} marks in ${s(m, 'exam') || 'an exam'}`,
};

export function describeEntry(e: {
  actor: string | null;
  action: string;
  entityType: string | null;
  entityId: string | null;
  meta: Meta | null;
}): string {
  const m: Meta = e.meta && typeof e.meta === 'object' ? e.meta : {};
  const actor = e.actor ?? 'System';
  const known = TEXT[e.action];
  let body: string;
  try {
    body = known ? known(m) : e.action.replace(/[._]/g, ' ').trim();
  } catch {
    body = e.action.replace(/[._]/g, ' ').trim();
  }
  const c = changeText(m.changes);
  const marks = Array.isArray(m.marks)
    ? (m.marks as { student?: string; from?: unknown; to?: unknown }[])
        .slice(0, 5)
        .map((x) => `${x.student ?? 'a student'} ${value('', x.from)} → ${value('', x.to)}`)
        .join(', ')
    : '';
  const tail = [c, marks].filter(Boolean).join('; ');
  return known ? `${actor} ${body}${tail ? `: ${tail}` : ''}` : `${actor}: ${body}${tail ? ` (${tail})` : ''}`;
}
```

Adjust the test expectations only if a deliberate wording choice above differs; the behaviour (sentence, money formatting, hidden values, fallback, no `[object Object]`) must hold.

- [ ] **Step 4: Run** → PASS. **Step 5: Commit** `feat(audit): plain-English audit wording`.

---

### Task 4: Record before → after on money, marks and profile changes

**Files:**
- Modify: `backend/src/modules/finance/application/finance.service.ts` (`createStructure`, `setStructureActive`, `generate`, `adjust`, `applyLateFees`, `addLedger`, `voidLedger`)
- Modify: `backend/src/modules/results/application/results.service.ts` (`setBands`, `create`, `saveMarks`, `submit`, `returnToDraft`, `approve`, `publish`)
- Modify: `backend/src/modules/people/application/people.service.ts` (`updateStudentProfile`, `updateStaffProfile`: add `name` and `changes`)
- Modify: `backend/src/modules/fees/application/fees.service.ts` ONLY to add `voucherNo` and `amountMinor` to the existing `fees.payment_recorded` meta and `count` to `fees.vouchers_created`/`fees.vouchers_deleted` if missing (smallest possible edit: the owner has uncommitted edits to this file in the main checkout, so keep the diff to the meta objects)
- Test: `backend/test/audit-history.test.ts`

**Interfaces:**
- Consumes: `changes()` and `HIDDEN` from `platform/audit/describe.ts` (Task 3); `this.audit(tx, a, action, entityType, entityId, meta)` from `TenantService`.
- Produces audit actions (exact strings, used by Task 3's TEXT table and Task 5's record history): `finance.structure_created`, `finance.structure_active_set`, `finance.vouchers_generated`, `finance.adjustment_added` (entityType `fee_voucher`, entityId voucher id, meta `{voucherNo, studentUserId, changes}`), `finance.late_fees_applied`, `finance.ledger_added`, `finance.ledger_voided`, `results.bands_saved`, `results.exam_created`, `results.marks_saved` (entityType `exam`, entityId exam id, meta `{exam, subject, marks: [{studentUserId, student, from, to}]}`), `results.exam_submitted`, `results.exam_returned`, `results.exam_approved`, `results.exam_published`. Student/staff profile updates: meta `{name, changes}`.

- [ ] **Step 1: Write the failing test**

```ts
// backend/test/audit-history.test.ts
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { harness } from './harness.js';

type H = Awaited<ReturnType<typeof harness>>;
let h: H;
beforeAll(async () => { h = await harness(); }, 120_000);
afterAll(async () => { await h?.close(); });

type Row = { action: string; meta: Record<string, unknown> | null; entityId: string | null };
const audit = async (action: string) =>
  (await h.ok<Row[]>(h.call('GET', `/audit?action=${action}&limit=20`, h.adminA))).filter((r) => r.action === action);

describe('history of money, marks and profiles', () => {
  it('records a fee adjustment with the voucher number and before/after', async () => {
    const k = await h.student(h.adminA);
    await h.ok(h.call('POST', '/fees/vouchers', h.adminA, { title: 'Tuition fee', amountPkr: 5000, dueOn: '2030-01-10', studentUserIds: [k.userId] }), 201);
    const v = (await h.ok<{ id: string; studentUserId: string }[]>(h.call('GET', '/fees/vouchers', h.adminA))).find((x) => x.studentUserId === k.userId)!;
    // Use the real adjustment route and body from finance.controller.ts:
    await h.ok(h.call('POST', '/finance/adjustments', h.adminA, { voucherId: v.id, kind: 'discount', amountMinor: 50000, reason: 'Sibling' }), 201);
    const [row] = await audit('finance.adjustment_added');
    expect(row?.entityId).toBe(v.id);
    expect(row?.meta?.voucherNo).toBeTypeOf('number');
    expect(row?.meta?.changes).toBeTruthy();
  }, 60_000);

  it('records changed fields of a student profile, hiding sealed contact details', async () => {
    const k = await h.student(h.adminA);
    await h.ok(h.call('PATCH', `/people/students/${k.userId}/profile`, h.adminA, { admissionNo: 'ADM-9', phone: '0300 1111111' }), 200);
    const row = (await audit('people.student_profile_updated')).find((r) => r.entityId === k.userId);
    expect(row?.meta?.changes).toEqual({ admissionNo: [null, 'ADM-9'], phone: ['•', '•'] });
    expect(row?.meta?.name).toMatch(/^Kid /);
  }, 60_000);

  it('records only the marks that changed, with before and after', async () => {
    // Build an exam the way test/results*.test.ts or test/fixtures does (grep -rln "saveMarks\|/results/exams" backend/test),
    // save marks {s1: 40}, then save {s1: 45, s2: <unchanged>} and expect one marks entry [40 -> 45].
  }, 60_000);
});
```

Before writing the third case, find an existing results test (`grep -rln "/results/exams" backend/test`) and copy its exam setup verbatim; then assert `meta.marks` equals `[{ studentUserId, student, from: 40, to: 45 }]`. Use the real adjustment route/body (`grep -n "@Post" backend/src/modules/finance/http/finance.controller.ts`) and real profile PATCH status code.

- [ ] **Step 2: Run** → FAIL.

- [ ] **Step 3: Implement** (pattern, apply to each listed method)

For an update, read the row before the change inside the same transaction, then audit with `changes(before, after)`:

```ts
import { changes } from '../../../platform/audit/describe.js';
// in adjust(...), after the voucher row `v` is loaded and the adjustment inserted:
await this.audit(tx, a, 'finance.adjustment_added', 'fee_voucher', v.id, {
  voucherNo: v.voucherNo,
  studentUserId: v.studentUserId,
  changes: { [`${input.kind}Minor`]: [0, input.amountMinor] },
  reason: input.reason,
});
```

For `saveMarks`, load the existing marks for the exam/subject/students before writing; after writing, build:

```ts
const marks = input.rows
  .filter((r) => (before.get(r.studentUserId) ?? null) !== (r.marks ?? null))
  .map((r) => ({ studentUserId: r.studentUserId, student: names.get(r.studentUserId) ?? '', from: before.get(r.studentUserId) ?? null, to: r.marks ?? null }));
if (marks.length)
  await this.audit(tx, a, 'results.marks_saved', 'exam', examId, { exam: exam.name, subject: subject.name, marks: marks.slice(0, 200) });
```

(Use the real field names of the `saveMarks` input — read the method — and an `absent` flag if it has one: `from`/`to` = `'absent'` in that case.)

For `updateStudentProfile`: select the current row's plain columns (`admissionNo, gender, dateOfBirth, placementRollNo, custom`) and the user's display name before the update; audit with
`{ name, changes: changes(before, input, { secret: ['phone','address','emergencyName','emergencyPhone'] }) }`. Same for staff with secret `['phone','salaryMinor']`. Do not log when `changes` is empty.

For state changes (`submit`, `approve`, …) audit `{ exam: <exam name> }` with entityType `exam`.

- [ ] **Step 4: Run** `vitest run test/audit-history.test.ts` plus the existing suites for the touched modules (`test/fee-charges.test.ts test/fee-vouchers.test.ts test/audit-finance.test.ts test/audit-people.test.ts` and any `results` test) → PASS.

- [ ] **Step 5: Commit** `feat(audit): record before and after on fees, finance, marks and profiles`.

---

### Task 5: Audit API — filters, paging, record history, sentences

**Files:**
- Modify: `backend/src/platform/audit/audit.controller.ts`
- Test: `backend/test/audit-log-api.test.ts`

**Interfaces:**
- Consumes: `describeEntry`, `areaOf`, `areaPrefixes`, `AREAS` (Task 3).
- Produces:
  - `GET /audit` keeps returning an array (the web and mobile dashboards read it), each row now also carrying `text` and `area`, and accepts the new filters.
  - NEW `GET /audit/log?actor=<userId>&from=YYYY-MM-DD&to=YYYY-MM-DD&area=<Area>&action=&entityType=&entityId=&before=<at>|<id>&limit=` → `{ rows: AuditRow[], next: string | null, areas: {key,label}[], actors: {id,name}[] }` where `AuditRow = { id, at, actor, actorId, action, area, text, entityType, entityId, meta, campus }`.
  - `GET /audit/record/:type/:id` → `AuditRow[]` (newest first, max 100): entries whose `entity_type = type and entity_id = id`; for `type=user` also entries whose `meta->>'studentUserId' = id` or whose `meta->'marks'` contains that student (`meta->'marks' @> jsonb_build_array(jsonb_build_object('studentUserId', id))`).
  - Both require `audit:read`.

- [ ] **Step 1: Failing test**

```ts
// backend/test/audit-log-api.test.ts
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { harness } from './harness.js';
type H = Awaited<ReturnType<typeof harness>>;
let h: H;
beforeAll(async () => { h = await harness(); }, 120_000);
afterAll(async () => { await h?.close(); });

type Log = { rows: { id: string; text: string; area: string; at: string; entityId: string | null }[]; next: string | null };

describe('audit log API', () => {
  it('returns sentences, filters by area and pages with a cursor', async () => {
    for (let i = 0; i < 3; i++) await h.student(h.adminA);
    const p1 = await h.ok<Log>(h.call('GET', '/audit/log?area=people&limit=2', h.adminA));
    expect(p1.rows).toHaveLength(2);
    expect(p1.rows.every((r) => r.area === 'people')).toBe(true);
    expect(p1.rows[0]?.text).toMatch(/added student|updated/);
    expect(p1.next).toBeTruthy();
    const p2 = await h.ok<Log>(h.call('GET', `/audit/log?area=people&limit=2&before=${encodeURIComponent(p1.next!)}`, h.adminA));
    expect(p2.rows[0]?.id).not.toBe(p1.rows[0]?.id);
    expect(new Date(p2.rows[0]!.at) <= new Date(p1.rows[1]!.at)).toBe(true);
  }, 60_000);

  it('shows one record history and keeps tenants apart', async () => {
    const k = await h.student(h.adminA);
    await h.ok(h.call('PATCH', `/people/students/${k.userId}/profile`, h.adminA, { admissionNo: 'Z1' }), 200);
    const mine = await h.ok<{ text: string }[]>(h.call('GET', `/audit/record/user/${k.userId}`, h.adminA));
    expect(mine.some((r) => r.text.includes('profile'))).toBe(true);
    const other = await h.ok<unknown[]>(h.call('GET', `/audit/record/user/${k.userId}`, h.adminB));
    expect(other).toEqual([]);
  }, 60_000);

  it('refuses bad filters', async () => {
    expect((await h.call('GET', '/audit/log?area=nope', h.adminA)).statusCode).toBe(400);
    expect((await h.call('GET', '/audit/log?from=2026-13-01', h.adminA)).statusCode).toBe(400);
  });
});
```

(Use the real PATCH success status from Task 4.)

- [ ] **Step 2: Run** → FAIL.

- [ ] **Step 3: Implement** — rewrite `audit.controller.ts`:

```ts
import { Controller, Get, Inject, Param, Query } from '@nestjs/common';
import { type SQL, sql } from 'drizzle-orm';
import { z } from 'zod';
import { Auth, type AuthContext, RequirePermission } from '../authz/access.js';
import { actorOf, tenantCtx } from '../authz/actor.js';
import { Db, type Tx } from '../db/db.js';
import { AREAS, type Area, areaOf, areaPrefixes, describeEntry } from './describe.js';

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)));
const q = z.object({
  action: z.string().max(60).optional(),
  entityType: z.string().max(40).optional(),
  entityId: z.string().max(80).optional(),
  actor: z.string().uuid().optional(),
  area: z.enum(['fees', 'finance', 'results', 'people', 'signin', 'settings', 'learning', 'other']).optional(),
  from: day.optional(),
  to: day.optional(),
  before: z.string().max(80).regex(/^[^|]+\|[0-9a-f-]{36}$/).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});
type Raw = { id: string; at: string; actor: string | null; actor_id: string | null; action: string; entity_type: string | null; entity_id: string | null; meta: Record<string, unknown> | null; campus_id: string | null; campus_name: string | null };

const shape = (x: Raw) => ({
  id: x.id, at: x.at, actor: x.actor, actorId: x.actor_id, action: x.action, area: areaOf(x.action),
  text: describeEntry({ actor: x.actor, action: x.action, entityType: x.entity_type, entityId: x.entity_id, meta: x.meta }),
  entityType: x.entity_type, entityId: x.entity_id, meta: x.meta,
  campus: x.campus_id ? { id: x.campus_id, name: x.campus_name ?? '' } : null,
});

const SELECT = sql`select l.id, l.at::text, u.display_name as actor, l.actor_user_id as actor_id, l.action, l.entity_type, l.entity_id, l.meta,
  l.campus_id, c.name as campus_name
  from audit_log l left join users u on u.id = l.actor_user_id left join campuses c on c.id = l.campus_id`;

function areaWhere(area: Area): SQL {
  if (area === 'other') {
    const all = AREAS.flatMap((a) => a.prefixes);
    return sql`and not (${sql.join(all.map((p) => sql`l.action like ${`${p}%`}`), sql` or `)})`;
  }
  return sql`and (${sql.join(areaPrefixes(area).map((p) => sql`l.action like ${`${p}%`}`), sql` or `)})`;
}

@Controller('audit')
export class AuditController {
  constructor(@Inject(Db) private readonly db: Db) {}

  private rows(tx: Tx, f: z.infer<typeof q>) {
    const [bAt, bId] = f.before?.split('|') ?? [];
    return tx.execute<Raw>(sql`${SELECT} where true
      ${f.action ? sql`and l.action like ${`${f.action}%`}` : sql``}
      ${f.entityType ? sql`and l.entity_type = ${f.entityType}` : sql``}
      ${f.entityId ? sql`and l.entity_id = ${f.entityId}` : sql``}
      ${f.actor ? sql`and l.actor_user_id = ${f.actor}` : sql``}
      ${f.area ? areaWhere(f.area) : sql``}
      ${f.from ? sql`and l.at >= (${f.from}::date::timestamp at time zone 'Asia/Karachi')` : sql``}
      ${f.to ? sql`and l.at < ((${f.to}::date + 1)::timestamp at time zone 'Asia/Karachi')` : sql``}
      ${bAt ? sql`and (l.at, l.id) < (${bAt}::timestamptz, ${bId}::uuid)` : sql``}
      order by l.at desc, l.id desc limit ${f.limit + 1}`);
  }

  /** Old shape (array), kept for existing callers; rows now carry `text` and `area`. */
  @RequirePermission('audit:read')
  @Get()
  list(@Auth() auth: AuthContext, @Query() raw: unknown) {
    const f = q.parse(raw);
    return this.db.withTenant(tenantCtx(actorOf(auth)), async (tx) =>
      (await this.rows(tx, f)).rows.slice(0, f.limit).map(shape),
    );
  }

  @RequirePermission('audit:read')
  @Get('log')
  log(@Auth() auth: AuthContext, @Query() raw: unknown) {
    const f = q.parse(raw);
    return this.db.withTenant(tenantCtx(actorOf(auth)), async (tx) => {
      const all = (await this.rows(tx, f)).rows;
      const rows = all.slice(0, f.limit).map(shape);
      const last = rows.at(-1);
      const actors = (
        await tx.execute<{ id: string; name: string }>(sql`
          select distinct u.id, u.display_name as name from audit_log l join users u on u.id = l.actor_user_id
          where l.at > now() - interval '180 days' order by 2 limit 300`)
      ).rows;
      return {
        rows,
        next: all.length > f.limit && last ? `${last.at}|${last.id}` : null,
        areas: AREAS.map(({ key, label }) => ({ key, label })).concat({ key: 'other', label: 'Other' }),
        actors,
      };
    });
  }

  @RequirePermission('audit:read')
  @Get('record/:type/:id')
  record(@Auth() auth: AuthContext, @Param('type') type: string, @Param('id') id: string) {
    const t = z.enum(['user', 'fee_voucher', 'exam', 'letter']).parse(type);
    const i = z.string().uuid().parse(id);
    return this.db.withTenant(tenantCtx(actorOf(auth)), async (tx) =>
      (
        await tx.execute<Raw>(sql`${SELECT}
          where (l.entity_type = ${t} and l.entity_id = ${i})
          ${t === 'user' ? sql`or l.meta->>'studentUserId' = ${i} or l.meta->'marks' @> jsonb_build_array(jsonb_build_object('studentUserId', ${i}::text))` : sql``}
          order by l.at desc, l.id desc limit 100`)
      ).rows.map(shape),
    );
  }
}
```

Note: zod parse errors must become `VALIDATION_FAILED` 400 — check how other controllers rely on a global zod filter (they call `.parse` directly, so it is global). Note `users` is not tenant-scoped; the `actors` query only reads ids present in this tenant's `audit_log` (RLS), so it cannot leak other tenants' users.

- [ ] **Step 4: Run** `vitest run test/audit-log-api.test.ts test/audit-history.test.ts` → PASS. Also run `grep -rn "audit" backend/test/*.test.ts -l` suites that call `GET /audit` and confirm they pass.

- [ ] **Step 5: Commit** `feat(audit): filters, paging and per-record history with plain sentences`.

---

### Task 6: Custom fields (backend)

**Files:**
- Create: `backend/src/modules/people/domain/custom-fields.ts` (+ test `backend/test/custom-fields.test.ts`)
- Create: `backend/src/modules/people/http/custom-fields.controller.ts`
- Modify: `backend/src/modules/people/application/people.service.ts` (`updateStudentProfile`, `saveStaffDetails`, `insertStudent`, `listStudents`, `listStaff`: read/write `custom`)
- Modify: `backend/src/modules/people/http/people.controller.ts` (zod bodies accept `custom`)
- Modify: `backend/src/app.module.ts` (register `CustomFieldsController`)

**Interfaces:**
- Produces:
  - `type FieldType = 'text' | 'number' | 'date' | 'boolean' | 'choice'`
  - `interface CustomField { id: string; audience: 'student' | 'staff'; key: string; label: string; type: FieldType; options: string[]; required: boolean; position: number; archivedAt: string | null }`
  - `keyFromLabel(label: string): string` — lower snake case, a–z0–9_, max 40, must start with a letter (prefix `f_` otherwise).
  - `cleanCustom(fields: CustomField[], before: Record<string, unknown>, input: Record<string, unknown>, opts: { enforceRequired: boolean }): Record<string, string | number | boolean>` — merges `input` over `before`; validates ONLY keys present in `input`; unknown or archived keys in `input` → `AppError('VALIDATION_FAILED', [{ path: 'custom.<key>', message }])`; `null`/`''` deletes the key; `enforceRequired` checks every active required field is present after the merge.
  - `loadFields(tx, audience): Promise<CustomField[]>` (in the same file, uses drizzle `customFields`).
  - Routes: `GET /custom-fields?audience=student|staff` (`people:read`; includes archived with `?all=1` for `settings:manage`), `POST /custom-fields` (`settings:manage`, `{audience,label,type,options?,required?}` → `{id,key}`; max 30 active per audience → `RESOURCE_CONFLICT`), `PATCH /custom-fields/:id` (`{label?,options?,required?,position?}`; type and key never change), `POST /custom-fields/:id/archive`, `POST /custom-fields/:id/restore`. Each write audits `custom_fields.saved` with `{label}`.
  - Student rows from `GET /people/students` and staff rows from `GET /people/staff` gain `custom: Record<string, unknown>`; `PATCH /people/students/:userId/profile` and `PATCH /people/staff/:userId/profile` and `POST /people/students` accept `custom`.

- [ ] **Step 1: Failing tests**

```ts
// backend/test/custom-fields.test.ts
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type CustomField, cleanCustom, keyFromLabel } from '../src/modules/people/domain/custom-fields.js';
import { harness } from './harness.js';

const f = (p: Partial<CustomField>): CustomField => ({
  id: 'x', audience: 'student', key: 'k', label: 'K', type: 'text', options: [], required: false, position: 0, archivedAt: null, ...p,
});

describe('cleanCustom (pure)', () => {
  const fields = [
    f({ key: 'blood_group', type: 'choice', options: ['A+', 'B+', 'O+'] }),
    f({ key: 'siblings', type: 'number' }),
    f({ key: 'cnic_seen', type: 'boolean', required: true }),
    f({ key: 'old', archivedAt: '2026-01-01' }),
    f({ key: 'joined', type: 'date' }),
  ];
  it('accepts valid values and converts numbers', () => {
    expect(cleanCustom(fields, {}, { blood_group: 'B+', siblings: '2', cnic_seen: true, joined: '2026-03-01' }, { enforceRequired: true }))
      .toEqual({ blood_group: 'B+', siblings: 2, cnic_seen: true, joined: '2026-03-01' });
  });
  it('refuses unknown keys, archived keys, bad choices, bad numbers and bad dates', () => {
    for (const bad of [{ nope: 1 }, { old: 'x' }, { blood_group: 'Z' }, { siblings: 'two' }, { joined: '2026-02-30' }])
      expect(() => cleanCustom(fields, {}, bad, { enforceRequired: false })).toThrow();
  });
  it('enforces required only when asked', () => {
    expect(() => cleanCustom(fields, {}, { siblings: 1 }, { enforceRequired: true })).toThrow();
    expect(cleanCustom(fields, {}, { siblings: 1 }, { enforceRequired: false })).toEqual({ siblings: 1 });
  });
  it('keeps untouched old values even if no longer valid, and deletes on blank', () => {
    expect(cleanCustom(fields, { blood_group: 'AB-', old: 'kept' }, { siblings: '', cnic_seen: false }, { enforceRequired: false }))
      .toEqual({ blood_group: 'AB-', old: 'kept', cnic_seen: false });
  });
  it('makes keys from labels', () => {
    expect(keyFromLabel('Blood Group')).toBe('blood_group');
    expect(keyFromLabel('2nd Phone')).toBe('f_2nd_phone');
    expect(keyFromLabel('  B-Form No. ')).toBe('b_form_no');
  });
});

describe('custom fields over HTTP', () => {
  let h: Awaited<ReturnType<typeof harness>>;
  beforeAll(async () => { h = await harness(); }, 120_000);
  afterAll(async () => { await h?.close(); });

  it('defines a field, saves a value on a student and reads it back; other schools cannot see it', async () => {
    const { key } = await h.ok<{ key: string }>(h.call('POST', '/custom-fields', h.adminA, { audience: 'student', label: 'Blood group', type: 'choice', options: ['A+', 'B+'] }), 201);
    const k = await h.student(h.adminA);
    await h.ok(h.call('PATCH', `/people/students/${k.userId}/profile`, h.adminA, { custom: { [key]: 'A+' } }), 200);
    const rows = await h.ok<{ userId: string; custom: Record<string, unknown> }[]>(h.call('GET', '/people/students', h.adminA));
    expect(rows.find((r) => r.userId === k.userId)?.custom).toEqual({ [key]: 'A+' });
    const bad = await h.call('PATCH', `/people/students/${k.userId}/profile`, h.adminA, { custom: { [key]: 'Z' } });
    expect(bad.statusCode).toBe(400);
    expect(await h.ok<unknown[]>(h.call('GET', '/custom-fields?audience=student', h.adminB))).toEqual([]);
  }, 60_000);
});
```

- [ ] **Step 2: Run** → FAIL.

- [ ] **Step 3: Implement the domain file**

```ts
// backend/src/modules/people/domain/custom-fields.ts
import { and, asc, eq, isNull } from 'drizzle-orm';
import type { Tx } from '../../../platform/db/db.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { customFields } from '../infrastructure/schema.js';

export type FieldType = 'text' | 'number' | 'date' | 'boolean' | 'choice';
export interface CustomField {
  id: string; audience: 'student' | 'staff'; key: string; label: string; type: FieldType;
  options: string[]; required: boolean; position: number; archivedAt: string | null;
}
export const MAX_FIELDS = 30;
type Value = string | number | boolean;

export function keyFromLabel(label: string): string {
  const k = label.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
  return /^[a-z]/.test(k) ? k : `f_${k}`.slice(0, 40);
}

const bad = (key: string, message: string) =>
  new AppError('VALIDATION_FAILED', [{ path: `custom.${key}`, message }]);

function one(f: CustomField, v: unknown): Value {
  switch (f.type) {
    case 'text': {
      const s = String(v).trim();
      if (s.length > 500) throw bad(f.key, 'at most 500 characters');
      return s;
    }
    case 'number': {
      const n = typeof v === 'number' ? v : Number(String(v).trim());
      if (!Number.isFinite(n)) throw bad(f.key, 'must be a number');
      return n;
    }
    case 'date': {
      const s = String(v);
      const d = new Date(`${s}T00:00:00Z`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s)
        throw bad(f.key, 'must be a date (YYYY-MM-DD)');
      return s;
    }
    case 'boolean':
      if (typeof v === 'boolean') return v;
      if (v === 'true' || v === 'false') return v === 'true';
      throw bad(f.key, 'must be yes or no');
    case 'choice': {
      const s = String(v);
      if (!f.options.includes(s)) throw bad(f.key, `must be one of: ${f.options.join(', ')}`);
      return s;
    }
  }
}

export function cleanCustom(
  fields: CustomField[],
  before: Record<string, unknown>,
  input: Record<string, unknown>,
  opts: { enforceRequired: boolean },
): Record<string, Value> {
  const byKey = new Map(fields.map((f) => [f.key, f]));
  const out: Record<string, Value> = { ...(before as Record<string, Value>) };
  for (const [key, v] of Object.entries(input)) {
    const f = byKey.get(key);
    if (!f || f.archivedAt) throw bad(key, 'unknown field');
    if (v === null || v === undefined || v === '') delete out[key];
    else out[key] = one(f, v);
  }
  if (opts.enforceRequired)
    for (const f of fields)
      if (f.required && !f.archivedAt && (out[f.key] === undefined || out[f.key] === ''))
        throw bad(f.key, 'is required');
  return out;
}

export async function loadFields(tx: Tx, audience: 'student' | 'staff', all = false): Promise<CustomField[]> {
  const rows = await tx
    .select()
    .from(customFields)
    .where(and(eq(customFields.audience, audience), all ? undefined : isNull(customFields.archivedAt)))
    .orderBy(asc(customFields.position), asc(customFields.label));
  return rows.map((r) => ({
    id: r.id, audience: r.audience as CustomField['audience'], key: r.key, label: r.label,
    type: r.type as FieldType, options: r.options, required: r.required, position: r.position,
    archivedAt: r.archivedAt?.toISOString() ?? null,
  }));
}
```

Note: `cleanCustom` must load ALL fields (including archived) to keep untouched archived values and to refuse writes to archived ones, so callers use `loadFields(tx, aud, true)`.

- [ ] **Step 4: Controller** — `custom-fields.controller.ts`, same style as `incidents.controller.ts` (zod body, `@RequirePermission`, `actorOf`), with service logic inline using `this.db.withTenant(tenantCtx(actorOf(a)), …)` and `recordAudit`. Body schemas:

```ts
const create = z.object({
  audience: z.enum(['student', 'staff']),
  label: z.string().trim().min(1).max(60),
  type: z.enum(['text', 'number', 'date', 'boolean', 'choice']),
  options: z.array(z.string().trim().min(1).max(60)).max(30).default([]),
  required: z.boolean().default(false),
}).refine((b) => b.type !== 'choice' || b.options.length >= 2, { path: ['options'], message: 'a choice needs at least two options' });
const patch = z.object({
  label: z.string().trim().min(1).max(60).optional(),
  options: z.array(z.string().trim().min(1).max(60)).max(30).optional(),
  required: z.boolean().optional(),
  position: z.number().int().min(0).max(100).optional(),
});
```

Duplicate key on insert (`pgConstraint(err) === 'custom_fields_key'`) → `RESOURCE_CONFLICT`. More than `MAX_FIELDS` active → `RESOURCE_CONFLICT`.

- [ ] **Step 5: People service** — in `updateStudentProfile`, when `input.custom` is present: `const fields = await loadFields(tx, 'student', true); const [cur] = await tx.select({ custom: students.custom }).from(students).where(eq(students.userId, userId)); input.custom = cleanCustom(fields, cur?.custom ?? {}, input.custom, { enforceRequired: false });` before the update. Same in `saveStaffDetails` with `staffProfiles` and `'staff'`. In `insertStudent`, `cleanCustom(fields, {}, input.custom ?? {}, { enforceRequired: false })` (required is enforced by the web form, not on import, so CSV imports never break). Add `custom` to the select of `listStudents` and `listStaff`. In `people.controller.ts` zod schemas add `custom: z.record(z.string().max(40), z.union([z.string().max(500), z.number(), z.boolean(), z.null()])).optional()`.

- [ ] **Step 6: Register** `CustomFieldsController` in `app.module.ts` controllers.

- [ ] **Step 7: Run** `vitest run test/custom-fields.test.ts test/audit-people.test.ts test/people-tools.test.ts` → PASS.

- [ ] **Step 8: Commit** `feat(people): custom fields for students and staff`.

---

### Task 7: Letters (backend)

**Files:**
- Create: `backend/src/modules/letters/domain/templates.ts`
- Create: `backend/src/modules/letters/application/letter-pdf.ts`
- Create: `backend/src/modules/letters/application/letters.service.ts`
- Create: `backend/src/modules/letters/http/letters.controller.ts`
- Modify: `backend/src/app.module.ts`
- Modify: `backend/src/platform/errors/error-codes.ts`, `docs/api-errors.md` (add `LETTER_TEMPLATE_INVALID` 400 "The letter template uses an unknown placeholder")
- Test: `backend/test/letters.test.ts`

**Interfaces:**
- Consumes: `letterTemplates`, `letters`, `letterCounters` (Task 1); `loadFields` (Task 6); `recordAudit`.
- Produces:
  - `BUILT_INS: { key: string; title: string; audience: 'student'|'staff'; body: string; asks: Ask[] }[]` with keys `leaving`, `character`, `fee_clearance`, `bonafide`, `experience`
  - `type Ask = 'reason' | 'conduct' | 'leaving_date' | 'note'`
  - `PLACEHOLDERS: readonly string[]` (base names); `unknownPlaceholders(body: string, customKeys: string[]): string[]`
  - `asksOf(body: string): Ask[]`
  - `fill(body: string, values: Record<string, string>): string` — replaces `{{name}}` / `{{custom.key}}` once, left to right; unknown → `''`; never re-scans inserted text.
  - `renderLetter(school: LetterSchool, l: { title; body; serial; issuedOn; revoked: boolean }): Promise<Buffer>`, plus `renderLetters(school, ls[])` (one page each)
  - Routes (spec §1): `GET /letters/templates` (`letters:issue`) → `{key,title,audience,body,asks,builtIn,edited}[]`; `POST /letters/templates` (`letters:manage`) `{title,audience,body}` → `{key}` (key `custom_<keyFromLabel(title)>`); `PUT /letters/templates/:key` `{title,body}`; `DELETE /letters/templates/:key` (archive custom; for a built-in key deletes the edited copy = restore default); `POST /letters/preview` (`letters:issue`) `{templateKey,userId,inputs}` → `{title, body}`; `POST /letters` `{templateKey,userId,title,body}` → `{id,serial}` (201); `GET /letters?userId=` → `{id,title,serial,issuedAt,issuedBy,revokedAt,templateKey}[]`; `GET /letters/:id/pdf` (issuer, or the student themself, or a linked guardian; revoked shows a REVOKED watermark for issuers and 404 for families); `POST /letters/:id/revoke` (204); `GET /letters/mine?studentId=` (student / guardian: non-revoked).
  - Audit actions: `letters.issued` (entityType `letter`, meta `{title, serial, name, studentUserId: userId}`), `letters.revoked` (`{serial}`), `letters.template_saved` (`{title}`).

- [ ] **Step 1: Failing tests**

```ts
// backend/test/letters.test.ts
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asksOf, BUILT_INS, fill, unknownPlaceholders } from '../src/modules/letters/domain/templates.js';
import { harness } from './harness.js';

describe('letter templates (pure)', () => {
  it('has the five built-ins and every built-in uses only known placeholders', () => {
    expect(BUILT_INS.map((t) => t.key)).toEqual(['leaving', 'character', 'fee_clearance', 'bonafide', 'experience']);
    for (const t of BUILT_INS) expect(unknownPlaceholders(t.body, [])).toEqual([]);
  });
  it('finds unknown placeholders, allowing known custom keys', () => {
    expect(unknownPlaceholders('Hi {{nmae}} {{custom.blood}} {{custom.zzz}}', ['blood'])).toEqual(['nmae', 'custom.zzz']);
  });
  it('fills once and never re-fills inserted text', () => {
    expect(fill('{{name}} of {{class}}', { name: '{{class}}', class: '5-A' })).toBe('{{class}} of 5-A');
    expect(fill('{{missing}}!', {})).toBe('!');
  });
  it('lists what the issuer must type', () => {
    expect(asksOf('Left on {{leaving_date}} because {{reason}}. {{reason}}')).toEqual(['leaving_date', 'reason']);
  });
});

describe('letters over HTTP', () => {
  let h: Awaited<ReturnType<typeof harness>>;
  beforeAll(async () => { h = await harness(); }, 120_000);
  afterAll(async () => { await h?.close(); });

  it('previews, issues with a yearly serial, downloads a PDF, lists for the family, revokes', async () => {
    const k = await h.student(h.adminA);
    const pre = await h.ok<{ title: string; body: string }>(
      h.call('POST', '/letters/preview', h.adminA, { templateKey: 'leaving', userId: k.userId, inputs: { reason: 'Moving city', leaving_date: '2026-12-01', conduct: 'Good' } }),
    );
    expect(pre.body).toContain(`Kid ${k.username}`);
    expect(pre.body).toContain('Moving city');
    const a = await h.ok<{ id: string; serial: string }>(h.call('POST', '/letters', h.adminA, { templateKey: 'leaving', userId: k.userId, title: pre.title, body: pre.body }), 201);
    const b = await h.ok<{ serial: string }>(h.call('POST', '/letters', h.adminA, { templateKey: 'character', userId: k.userId, title: 'Character Certificate', body: 'Good.' }), 201);
    expect(a.serial).toMatch(/^LTR-\d{4}-\d{4}$/);
    expect(Number(b.serial.slice(-4))).toBe(Number(a.serial.slice(-4)) + 1);
    const pdf = await h.call('GET', `/letters/${a.id}/pdf`, h.adminA);
    expect(pdf.statusCode).toBe(200);
    expect(pdf.headers['content-type']).toContain('application/pdf');
    expect(pdf.rawPayload.subarray(0, 4).toString()).toBe('%PDF');
    // family sees it
    const g = await h.signIn({ email: k.guardianEmail }, k.guardianTemp as string);
    const mine = await h.ok<{ id: string }[]>(h.call('GET', `/letters/mine?studentId=${k.userId}`, g));
    expect(mine.map((x) => x.id)).toContain(a.id);
    // other school cannot
    expect((await h.call('GET', `/letters/${a.id}/pdf`, h.adminB)).statusCode).toBe(404);
    // revoke hides it from the family
    await h.ok(h.call('POST', `/letters/${a.id}/revoke`, h.adminA), 204);
    const after = await h.ok<{ id: string }[]>(h.call('GET', `/letters/mine?studentId=${k.userId}`, g));
    expect(after.map((x) => x.id)).not.toContain(a.id);
  }, 90_000);

  it('refuses a template with an unknown placeholder and lets an edited built-in be restored', async () => {
    const r = await h.call('POST', '/letters/templates', h.adminA, { title: 'Sports letter', audience: 'student', body: 'Dear {{nmae}}' });
    expect(r.json().code).toBe('LETTER_TEMPLATE_INVALID');
    await h.ok(h.call('PUT', '/letters/templates/character', h.adminA, { title: 'Character Certificate', body: 'Edited {{name}}' }), 200);
    let t = (await h.ok<{ key: string; body: string; edited: boolean }[]>(h.call('GET', '/letters/templates', h.adminA))).find((x) => x.key === 'character');
    expect(t?.edited).toBe(true);
    await h.ok(h.call('DELETE', '/letters/templates/character', h.adminA), 204);
    t = (await h.ok<{ key: string; edited: boolean }[]>(h.call('GET', '/letters/templates', h.adminA))).find((x) => x.key === 'character');
    expect(t?.edited).toBe(false);
  }, 60_000);

  it('a teacher without letters:issue is refused', async () => {
    const t = await h.teacher(h.adminA);
    expect((await h.call('GET', '/letters/templates', t.cookie)).statusCode).toBe(403);
  }, 60_000);
});
```

- [ ] **Step 2: Run** → FAIL.

- [ ] **Step 3: Domain**

```ts
// backend/src/modules/letters/domain/templates.ts
export type Ask = 'reason' | 'conduct' | 'leaving_date' | 'note';
export const ASKS: readonly Ask[] = ['reason', 'conduct', 'leaving_date', 'note'];
export const PLACEHOLDERS = [
  'name', 'father_name', 'admission_no', 'class', 'date_of_birth', 'gender',
  'employee_id', 'designation', 'joined_on', 'fees_status',
  'school', 'campus', 'today', 'serial', ...ASKS,
] as const;

const RE = /\{\{\s*([a-z0-9_.]+)\s*\}\}/g;

export function unknownPlaceholders(body: string, customKeys: string[]): string[] {
  const out: string[] = [];
  for (const [, name] of body.matchAll(RE)) {
    const ok = (PLACEHOLDERS as readonly string[]).includes(name as string) ||
      (name?.startsWith('custom.') && customKeys.includes(name.slice(7)));
    if (!ok && name && !out.includes(name)) out.push(name);
  }
  return out;
}

export function asksOf(body: string): Ask[] {
  const out: Ask[] = [];
  for (const [, name] of body.matchAll(RE))
    if ((ASKS as readonly string[]).includes(name as string) && !out.includes(name as Ask)) out.push(name as Ask);
  return out;
}

/** One pass: text put in by a value is never read again as a placeholder. */
export const fill = (body: string, values: Record<string, string>): string =>
  body.replace(RE, (_, name: string) => values[name] ?? '');

export const BUILT_INS: { key: string; title: string; audience: 'student' | 'staff'; body: string }[] = [
  {
    key: 'leaving',
    title: 'School Leaving Certificate',
    audience: 'student',
    body:
      'This is to certify that {{name}}, son/daughter of {{father_name}}, admission number {{admission_no}}, ' +
      'date of birth {{date_of_birth}}, was a student of {{school}} and studied in {{class}}.\n\n' +
      'He/She left the school on {{leaving_date}}. Reason for leaving: {{reason}}.\n\n' +
      'Conduct and character: {{conduct}}. Fees: {{fees_status}}.\n\nWe wish him/her every success.',
  },
  {
    key: 'character',
    title: 'Character Certificate',
    audience: 'student',
    body:
      'This is to certify that {{name}}, son/daughter of {{father_name}}, admission number {{admission_no}}, ' +
      'is a bona fide student of {{school}} in {{class}}.\n\nTo the best of our knowledge he/she bears a {{conduct}} ' +
      'moral character and has not taken part in any activity against the rules of the school.\n\n{{note}}',
  },
  {
    key: 'fee_clearance',
    title: 'Fee Clearance Certificate',
    audience: 'student',
    body:
      'This is to certify that {{name}}, son/daughter of {{father_name}}, admission number {{admission_no}}, ' +
      'of {{class}} at {{school}}: {{fees_status}} as on {{today}}.\n\n{{note}}',
  },
  {
    key: 'bonafide',
    title: 'Bonafide Certificate',
    audience: 'student',
    body:
      'This is to certify that {{name}}, son/daughter of {{father_name}}, date of birth {{date_of_birth}}, ' +
      'admission number {{admission_no}}, is a regular student of {{school}}, {{campus}}, currently studying in {{class}}.\n\n' +
      'This certificate is issued on request for {{reason}}.',
  },
  {
    key: 'experience',
    title: 'Experience Letter',
    audience: 'staff',
    body:
      'This is to certify that {{name}}, employee number {{employee_id}}, has worked at {{school}} as {{designation}} ' +
      'since {{joined_on}}.\n\nDuring this time we found him/her hardworking and of {{conduct}} character.\n\n{{note}}\n\n' +
      'We wish him/her the best for the future.',
  },
];
```

- [ ] **Step 4: PDF** — `letter-pdf.ts` with pdfkit, A4 portrait, margin 56 pt: logo (max 60×60, wrapped in try/catch as `voucher-pdf.ts` does) + school name (bold 18, brand colour, same `brand` fallback `#1e4d3b`) + address/phone/email (9 pt muted) + a rule; then serial (right) and date (left) at 10 pt; title centred bold 16 underlined; body 11.5 pt `align: 'justify'`, `lineGap: 4`, paragraphs split on `\n\n`; signature line 160 pt wide at the bottom right with "Principal / Head of Institution" under it; when `revoked`, a diagonal light-red "REVOKED" (60 pt, opacity 0.2). Interface:

```ts
export interface LetterSchool { name: string; address: string | null; phone: string | null; email: string | null; brandColor: string | null; logo: Buffer | null }
export interface LetterDoc { title: string; body: string; serial: string; issuedOn: string; revoked: boolean }
export function renderLetters(school: LetterSchool, ls: LetterDoc[]): Promise<Buffer>
```

Copy the stream/`done` promise pattern from `renderVouchers` (`backend/src/modules/fees/application/voucher-pdf.ts:113-133`).

- [ ] **Step 5: Service** — `LettersService extends TenantService`. Key parts:

```ts
// values for a person, inside the tenant transaction
private async values(tx: Tx, a: Actor, userId: string, inputs: Partial<Record<Ask, string>>, serial = '') {
  // 1. user display name (users), student row (admission_no, gender, date_of_birth, custom) or staff_profiles row
  //    (employee_id, designation, joined_on, custom) — whichever exists; neither → RESOURCE_NOT_FOUND.
  // 2. father: guardian_links join users where relationship ilike 'father' first, else first link.
  // 3. class: current class enrolment name (look at how fees.service `pdf()` builds className/sectionName and reuse that SQL).
  // 4. fees_status: sum of open voucher balances for the student (reuse the balance expression used by fees.service list/studentRecord;
  //    if 0 → 'all fees are paid', else `PKR X is outstanding`).
  // 5. school/campus names; today in Asia/Karachi ('8 December 2026' via toLocaleDateString('en-GB', { day:'numeric', month:'long', year:'numeric', timeZone:'Asia/Karachi' })).
  // 6. dates printed as '1 December 2026'; custom.<key> for each custom value (booleans 'Yes'/'No').
  // returns Record<string,string>
}

private async nextSerial(tx: Tx, a: Actor): Promise<string> {
  const year = Number(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi', year: 'numeric' }).format(new Date()));
  const [r] = (await tx.execute<{ last: number }>(sql`
    insert into letter_counters (institution_id, year, last) values (${a.institutionId}, ${year}, 1)
    on conflict (institution_id, year) do update set last = letter_counters.last + 1 returning last`)).rows;
  return `LTR-${year}-${String(r?.last ?? 1).padStart(4, '0')}`;
}
```

`issue()`: check the person is in scope (student: `students` row visible under campus RLS; staff: `memberships` with `memberInScope('memberships')` — copy from `updateStaffProfile`), then insert into `letters` with `campusId` = the student's campus (or the actor's current campus for staff; at org level use the campus of the person's first campus role, else null), audit, return `{id, serial}`. Title max 120, body max 6000 (zod in controller).

`templates()`: merge `BUILT_INS` with `letter_templates` rows (row with built-in key = edited copy; other non-archived rows = custom), each with `asks: asksOf(body)`, `builtIn`, `edited`.

`saveTemplate()`: `unknownPlaceholders(body, customKeys)` non-empty → `AppError('LETTER_TEMPLATE_INVALID', [{ path: 'body', message: \`Unknown: ${list}\` }])`; upsert by `(institution_id, key)`.

PDF access: issuer (`letters:issue`) → any letter visible under RLS; else the requester must be the letter's `user_id` or a guardian linked to it (`guardian_links` where `guardian_user_id = me and student_user_id = letter.user_id`), and revoked → `RESOURCE_NOT_FOUND`. Family requests run with `campus: ALL_CAMPUSES` (guardians have no campus — copy how `/fees/...` family routes or `/me` routes build the actor; `grep -rn "guardian" backend/src/modules/me/*.ts`).

Letterhead: copy the 12-line `institution_settings` query from `fees.service.ts:480-497` (name, address, phone, email, brand_color, logo) into a private `school(tx, a)` method. Do not import from or edit `fees.service.ts`.

- [ ] **Step 6: Controller** — routes as listed in Interfaces; `@RequirePermission('letters:issue')` / `('letters:manage')`; `/letters/mine` and `/letters/:id/pdf` use the signed-in-everyone decorator the `/me` or family routes use (find it: `grep -n "SessionOnly\|Signed\|everyone" backend/src/platform/authz/access.ts`). PDF response: `reply.header('content-type','application/pdf').header('content-disposition', \`attachment; filename="${serial}.pdf"\`).send(buf)` — copy the voucher PDF route in `fees.controller.ts`.

- [ ] **Step 7: Register** controller + service in `app.module.ts`; add `LETTER_TEMPLATE_INVALID` to `error-codes.ts` and `docs/api-errors.md` (same table format).

- [ ] **Step 8: Run** `vitest run test/letters.test.ts` and the error-code sync test (`grep -rln "api-errors.md" backend/test`) → PASS.

- [ ] **Step 9: Commit** `feat(letters): leaving, character, fee clearance, bonafide and experience letters as PDFs`.

---

### Task 8: Public API keys and read endpoints

**Files:**
- Create: `backend/src/modules/integrations/application/api-keys.ts` (generate/hash, pure)
- Create: `backend/src/modules/integrations/application/integrations.service.ts` (keys + webhooks admin)
- Create: `backend/src/modules/integrations/http/integrations.controller.ts` (admin, `/integrations/...`)
- Create: `backend/src/modules/integrations/http/public-api.controller.ts` (`/public/...`)
- Modify: `backend/src/platform/http/rate-limits.ts` (`publicApi = new RateLimiter(600, MINUTE)`)
- Modify: `backend/src/platform/errors/error-codes.ts` + `docs/api-errors.md`: `INTEGRATION_LIMIT` (409, "The organization already has the most API keys or webhooks allowed")
- Modify: `backend/src/app.module.ts`
- Test: `backend/test/public-api.test.ts`

**Interfaces:**
- Consumes: `api_keys`, `api_key_resolve()` (Task 1), `currentPlan()` from billing.
- Produces:
  - `newApiKey(): { key: string; hash: string; prefix: string }` — key `edura_sk_` + 32 random bytes base64url; hash = sha256 hex; prefix = first 12 chars.
  - `hashKey(key: string): string`
  - Admin routes (all `@RequireFeature('integrations')` + `@RequirePermission('integrations:manage')`): `GET /integrations/keys` → `{id,label,prefix,createdAt,lastUsedAt,revokedAt}[]`; `POST /integrations/keys` `{label}` → `{id, key}` (201, key shown once; max 10 active → `INTEGRATION_LIMIT`); `POST /integrations/keys/:id/revoke` (204). Audits `integrations.key_created` / `integrations.key_revoked` with `{label}`.
  - Public routes (`@Public()`, Bearer key): `GET /public/students|staff|classes|attendance|fee-vouchers|payments` → `{ data: T[], next: string | null }`, `?after=<id>&limit=1..200` (default 100), ordered by `id` (uuid v7 = time order).
- Shapes (no secrets, no sealed PII, no notes, no CNIC, no face data):
  - student `{id, name, admissionNo, gender, dateOfBirth, classId, className, campusId, status, custom}`
  - staff `{id, name, email, employeeId, designation, department, joinedOn, campusIds}`
  - class `{id, name, campusId}`
  - attendance (`?date=YYYY-MM-DD` required) `{studentId, classId, date, status}`
  - fee voucher (`?status=open|paid|all&from=&to=` on due date) `{id, voucherNo, studentId, title, amountMinor, paidMinor, balanceMinor, dueOn, status}`
  - payment (`?from=&to=` on paid date) `{id, voucherId, voucherNo, studentId, amountMinor, paidOn, method}`
  Read the real column/table names from each module's `infrastructure/schema.ts` before writing the SQL, and reuse each module's existing balance expression for vouchers (fees.service) rather than inventing one.

- [ ] **Step 1: Failing test**

```ts
// backend/test/public-api.test.ts
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashKey, newApiKey } from '../src/modules/integrations/application/api-keys.js';
import { seedTenant } from './fixtures.js';
import { harness } from './harness.js';

let h: Awaited<ReturnType<typeof harness>>;
beforeAll(async () => { h = await harness(); }, 120_000);
afterAll(async () => { await h?.close(); });

const get = (url: string, key: string) =>
  h.app.inject({ method: 'GET', url: `/v1/public${url}`, headers: { authorization: `Bearer ${key}` } });

describe('api keys (pure)', () => {
  it('makes a prefixed key and hashes it', () => {
    const k = newApiKey();
    expect(k.key).toMatch(/^edura_sk_[A-Za-z0-9_-]{40,}$/);
    expect(k.hash).toBe(hashKey(k.key));
    expect(k.prefix).toBe(k.key.slice(0, 12));
  });
});

describe('public API', () => {
  it('creates a key once, reads students with paging, and is isolated per school', async () => {
    const s1 = await h.student(h.adminA);
    await h.student(h.adminA);
    await h.student(h.adminB);
    const { key, id } = await h.ok<{ key: string; id: string }>(h.call('POST', '/integrations/keys', h.adminA, { label: 'ERP' }), 201);
    const list = await h.ok<{ prefix: string }[]>(h.call('GET', '/integrations/keys', h.adminA));
    expect(JSON.stringify(list)).not.toContain(key);
    const p1 = await get('/students?limit=1', key);
    expect(p1.statusCode).toBe(200);
    const b1 = p1.json() as { data: { id: string; name: string }[]; next: string | null };
    expect(b1.data).toHaveLength(1);
    expect(b1.next).toBeTruthy();
    const all = (await get('/students?limit=200', key)).json() as { data: { id: string }[] };
    expect(all.data.map((s) => s.id)).toContain(s1.userId);
    expect(JSON.stringify(all)).not.toMatch(/password|phone|address|emergency/i);
    // revoked key stops working
    await h.ok(h.call('POST', `/integrations/keys/${id}/revoke`, h.adminA), 204);
    expect((await get('/students', key)).statusCode).toBe(401);
  }, 90_000);

  it('refuses no key, a bad key and a school no longer on Enterprise', async () => {
    expect((await h.app.inject({ method: 'GET', url: '/v1/public/students' })).statusCode).toBe(401);
    expect((await get('/students', 'edura_sk_nope')).statusCode).toBe(401);
    const basic = await seedTenant(h.db, 'basicapi', { plan: 'basic' });
    const owner = (await h.login({ email: basic.ownerEmail, password: 'correct horse battery staple' })).cookie;
    expect((await h.call('POST', '/integrations/keys', owner, { label: 'x' })).statusCode).toBe(403);
  }, 60_000);

  it('validates the attendance date', async () => {
    const { key } = await h.ok<{ key: string }>(h.call('POST', '/integrations/keys', h.adminA, { label: 'att' }), 201);
    expect((await get('/attendance', key)).statusCode).toBe(400);
    expect((await get('/attendance?date=2026-12-01', key)).statusCode).toBe(200);
  }, 60_000);
});
```

Add a test for the plan downgrade case after Task 2 exists: create a key on Enterprise, move the school to Basic with the platform role (`UPDATE subscriptions SET plan_id = (select id from plans where key='basic')` via `h.db.withPlatform`), expect `/public/students` → 403 `PLAN_FEATURE_NOT_INCLUDED`.

- [ ] **Step 2: Run** → FAIL.

- [ ] **Step 3: Implement**

```ts
// api-keys.ts
import { createHash, randomBytes } from 'node:crypto';
export const API_KEY_PREFIX = 'edura_sk_';
export const hashKey = (key: string) => createHash('sha256').update(key).digest('hex');
export function newApiKey() {
  const key = API_KEY_PREFIX + randomBytes(32).toString('base64url');
  return { key, hash: hashKey(key), prefix: key.slice(0, 12) };
}
```

Public controller core (each route calls `this.run(req, reply, fn)`):

```ts
private async run<T>(req: FastifyRequest, fn: (tx: Tx) => Promise<T>) {
  const h = req.headers.authorization ?? '';
  const token = h.startsWith('Bearer ') ? h.slice(7).trim() : '';
  if (!token.startsWith(API_KEY_PREFIX) || token.length > 100) throw new AppError('AUTH_UNAUTHENTICATED');
  const [k] = (await this.db.global((tx) =>
    tx.execute<{ o_institution_id: string; o_key_id: string; o_created_by: string }>(sql`select * from api_key_resolve(${hashKey(token)})`),
  )).rows;
  if (!k) throw new AppError('AUTH_UNAUTHENTICATED');
  const limit = this.limits.publicApi.check(k.o_key_id);
  if (!limit.allowed) throw new AppError('RATE_LIMITED', undefined, limit.retryAfterS);
  return this.db.withTenant({ tenantId: k.o_institution_id, actorUserId: k.o_created_by, campus: ALL_CAMPUSES }, async (tx) => {
    const plan = await currentPlan(tx, k.o_institution_id);
    if (!plan.features.includes('integrations')) throw new AppError('PLAN_FEATURE_NOT_INCLUDED', { feature: 'integrations' });
    return fn(tx);
  });
}
```

Check that `@Public()` routes are skipped by the global Origin check for non-browser callers (the MCP route is called by AI apps without Origin, so it already works; mirror its decorators). Check `AppError('AUTH_UNAUTHENTICATED')` returns 401.

Paging helper:

```ts
const page = z.object({ after: z.string().uuid().optional(), limit: z.coerce.number().int().min(1).max(200).default(100) });
const out = <T extends { id: string }>(rows: T[], limit: number) => ({
  data: rows.slice(0, limit),
  next: rows.length > limit ? (rows[limit - 1] as T).id : null,
});
// query with `where (${p.after ?? null}::uuid is null or x.id > ${p.after ?? null}::uuid) order by x.id limit ${p.limit + 1}`
```

For attendance / payments (no single id column in the order) page on the row's own id column; read the schema.

- [ ] **Step 4: Run** `vitest run test/public-api.test.ts` → PASS.

- [ ] **Step 5: Commit** `feat(integrations): read-only public API with per-school API keys`.

---

### Task 9: Webhooks (outbox, signing, SSRF guard, worker)

**Files:**
- Create: `backend/src/modules/integrations/application/webhook-sign.ts`
- Create: `backend/src/modules/integrations/application/ssrf.ts`
- Create: `backend/src/modules/integrations/application/webhooks.ts` (`emitEvent`)
- Create: `backend/src/modules/integrations/application/webhook-worker.ts`
- Modify: `integrations.service.ts` / `integrations.controller.ts` (endpoints CRUD, deliveries list, test event)
- Modify: `backend/src/platform/config/env.ts` (`WEBHOOK_WORKER: z.enum(['on','off']).default('on')`), `backend/test/fixtures.ts` testEnv (`WEBHOOK_WORKER: 'off'`)
- Modify (one `emitEvent` call each, inside the existing transaction, after the write):
  - `people.service.ts` `insertStudent` → `student.created`; `updateStudentProfile` → `student.updated`; `setArchived` (students only) → `student.archived`
  - `attendance.service.ts` daily/class register save → `attendance.marked` (one event per save: `{classId, date, count}`)
  - `fees.service.ts` `create` → `fee_voucher.created` (`{ids, count}`), `pay` → `payment.recorded` (`{voucherId, voucherNo, amountMinor}`) — smallest possible edits (owner has uncommitted edits to this file elsewhere)
- Modify: `error-codes.ts` + `docs/api-errors.md`: `WEBHOOK_URL_NOT_ALLOWED` (400, "The webhook address is not allowed")
- Test: `backend/test/webhooks.test.ts`

**Interfaces:**
- Produces:
  - `WEBHOOK_EVENTS = ['student.created','student.updated','student.archived','attendance.marked','fee_voucher.created','payment.recorded'] as const; type WebhookEvent`
  - `emitEvent(tx: Tx, institutionId: string, event: WebhookEvent, data: Record<string, unknown>): Promise<void>` — `insert into webhook_deliveries (institution_id, endpoint_id, event, payload) select …, id, event, jsonb from webhook_endpoints where active and $event = any(events)`; payload `{ id: <delivery uuid generated in SQL: uuidv7()>, event, at: now(), data }`. Cheap no-op when no endpoint.
  - `sign(secret: string, body: string, t: number): string` → `t=${t},v1=${hmacHex}`; `verify(secret, body, header, now, toleranceS = 300): boolean` (for the docs and tests).
  - `assertPublicUrl(url: string, lookup = dns.lookup): Promise<{ host: string; address: string }>` — https only, port 443 or none, no credentials in URL, resolves ALL addresses (`{ all: true }`), throws `AppError('WEBHOOK_URL_NOT_ALLOWED')` if any address is private/loopback/link-local/multicast/unspecified/reserved/CGNAT/IPv4-mapped-private (use `node:net` `BlockList`).
  - `RETRY_DELAYS_S = [60, 300, 1800, 7200, 43200]`; after the 6th failed attempt status `failed`; an endpoint with `failures_in_row >= 20` → `active=false` and a notification to the creator (find the notifications insert helper: `grep -rn "insert into notifications\|notifications)" backend/src --include=*.ts | head`).
  - `WebhookWorker.runOnce(fetchImpl = fetch): Promise<number>` (deliveries attempted). Starts an interval (10 s) in `onApplicationBootstrap` when `env.WEBHOOK_WORKER === 'on'`, cleared in `onModuleDestroy`.
  - Admin routes (`integrations` feature + `integrations:manage`): `GET /integrations/webhooks` → `{id,url,events,active,failuresInRow,createdAt}[]`; `POST /integrations/webhooks` `{url, events[]}` → `{id, secret}` (201, secret shown once; max 5 → `INTEGRATION_LIMIT`); `PATCH /integrations/webhooks/:id` `{url?, events?, active?}`; `DELETE /integrations/webhooks/:id` (204); `GET /integrations/webhooks/:id/deliveries` → last 50 `{id,event,status,attempts,lastStatusCode,lastError,createdAt}`; `POST /integrations/webhooks/:id/test` (queues a `ping` delivery, 202). Audits `integrations.webhook_saved` / `integrations.webhook_deleted` with `{url}`.

- [ ] **Step 1: Failing tests**

```ts
// backend/test/webhooks.test.ts
import { createHmac } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertPublicUrl } from '../src/modules/integrations/application/ssrf.js';
import { sign, verify } from '../src/modules/integrations/application/webhook-sign.js';
import { WebhookWorker } from '../src/modules/integrations/application/webhook-worker.js';
import { harness } from './harness.js';

const fakeLookup = (addrs: string[]) => (async () => addrs.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }))) as never;

describe('signing', () => {
  it('signs t.body with HMAC-SHA256 and verifies within tolerance', () => {
    const header = sign('s3cret', '{"a":1}', 1_800_000_000);
    expect(header).toBe(`t=1800000000,v1=${createHmac('sha256', 's3cret').update('1800000000.{"a":1}').digest('hex')}`);
    expect(verify('s3cret', '{"a":1}', header, 1_800_000_100)).toBe(true);
    expect(verify('s3cret', '{"a":2}', header, 1_800_000_100)).toBe(false);
    expect(verify('s3cret', '{"a":1}', header, 1_800_001_000)).toBe(false);
  });
});

describe('SSRF guard', () => {
  it.each([
    'http://example.com/hook', 'https://user:pw@example.com/', 'https://example.com:8443/', 'ftp://example.com',
  ])('refuses %s', async (u) => {
    await expect(assertPublicUrl(u, fakeLookup(['93.184.216.34']))).rejects.toThrow();
  });
  it.each([['127.0.0.1'], ['10.1.2.3'], ['172.16.0.9'], ['192.168.1.1'], ['169.254.169.254'], ['100.64.0.1'], ['0.0.0.0'], ['::1'], ['fe80::1'], ['fc00::1'], ['::ffff:127.0.0.1'], ['224.0.0.1']])(
    'refuses a host that resolves to %s', async (ip) => {
      await expect(assertPublicUrl('https://hooks.example.com/x', fakeLookup(['93.184.216.34', ip]))).rejects.toThrow();
    });
  it('refuses IP literals in private ranges and allows a public host', async () => {
    await expect(assertPublicUrl('https://[::ffff:7f00:1]/', fakeLookup([]))).rejects.toThrow();
    await expect(assertPublicUrl('https://hooks.example.com/x', fakeLookup(['93.184.216.34']))).resolves.toMatchObject({ address: '93.184.216.34' });
  });
});

describe('webhooks end to end', () => {
  let h: Awaited<ReturnType<typeof harness>>;
  beforeAll(async () => { h = await harness(); }, 120_000);
  afterAll(async () => { await h?.close(); });

  it('queues student.created in the same transaction, signs and sends it, retries on failure', async () => {
    // An IP-literal public address, so the test does not depend on DNS.
    const { id, secret } = await h.ok<{ id: string; secret: string }>(
      h.call('POST', '/integrations/webhooks', h.adminA, { url: 'https://93.184.216.34/hook', events: ['student.created'] }), 201);
    await h.student(h.adminA);
    const worker = h.app.get(WebhookWorker);
    const seen: { body: string; sig: string }[] = [];
    let fail = true;
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      seen.push({ body: String(init.body), sig: String((init.headers as Record<string, string>)['edura-signature']) });
      return new Response(null, { status: fail ? 500 : 200 });
    }) as typeof fetch;
    expect(await worker.runOnce(fetchImpl)).toBeGreaterThanOrEqual(1);
    let d = await h.ok<{ status: string; attempts: number; lastStatusCode: number }[]>(h.call('GET', `/integrations/webhooks/${id}/deliveries`, h.adminA));
    expect(d[0]).toMatchObject({ status: 'pending', attempts: 1, lastStatusCode: 500 });
    // not due yet: nothing sent
    expect(await worker.runOnce(fetchImpl)).toBe(0);
    // make it due, succeed
    await h.db.withPlatform({ actor: 't', action: 't', reason: 't' }, (tx) =>
      tx.execute(sql`update webhook_deliveries set next_attempt_at = now() where endpoint_id = ${id}`));
    fail = false;
    expect(await worker.runOnce(fetchImpl)).toBe(1);
    d = await h.ok(h.call('GET', `/integrations/webhooks/${id}/deliveries`, h.adminA));
    expect(d[0]?.status).toBe('sent');
    const last = seen.at(-1)!;
    const t = Number(/t=(\d+)/.exec(last.sig)?.[1]);
    expect(verify(secret, last.body, last.sig, t)).toBe(true);
    expect(JSON.parse(last.body)).toMatchObject({ event: 'student.created' });
  }, 90_000);

  it('refuses a private webhook address and more than five webhooks', async () => {
    const r = await h.call('POST', '/integrations/webhooks', h.adminA, { url: 'https://127.0.0.1/x', events: ['student.created'] });
    expect(r.json().code).toBe('WEBHOOK_URL_NOT_ALLOWED');
  }, 30_000);
});
```

The worker must re-check the URL with `assertPublicUrl` before every send and connect to the resolved address it checked (pass it to `fetch` via `new URL` with the IP and a `host` header is NOT reliable for TLS; instead use `undici`'s `Agent` with a `connect.lookup` that returns the checked address — undici ships inside Node: `import { Agent } from 'undici'` is not a dependency, so use the global `fetch` with `dispatcher` from `node:` … → simplest correct approach: resolve + check immediately before `fetch`; accept the small TOCTOU window and note it with a `ponytail:` comment naming the upgrade (pinned-address dispatcher).

- [ ] **Step 2: Run** → FAIL.

- [ ] **Step 3: Implement**

```ts
// webhook-sign.ts
import { createHmac, timingSafeEqual } from 'node:crypto';
export const sign = (secret: string, body: string, t: number) =>
  `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')}`;
export function verify(secret: string, body: string, header: string, now: number, toleranceS = 300): boolean {
  const m = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(header);
  if (!m) return false;
  const t = Number(m[1]);
  if (Math.abs(now - t) > toleranceS) return false;
  const want = Buffer.from(sign(secret, body, t).slice(-64), 'hex');
  return timingSafeEqual(want, Buffer.from(m[2] as string, 'hex'));
}
```

```ts
// ssrf.ts
import { lookup as dnsLookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { AppError } from '../../../platform/errors/app-error.js';

const blocked = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) blocked.addSubnet(net, bits, 'ipv4');
for (const [net, bits] of [
  ['::', 128], ['::1', 128], ['::ffff:0:0', 96], ['64:ff9b::', 96], ['100::', 64], ['2001:db8::', 32],
  ['fc00::', 7], ['fe80::', 10], ['ff00::', 8],
] as const) blocked.addSubnet(net, bits, 'ipv6');

const no = () => new AppError('WEBHOOK_URL_NOT_ALLOWED');
const isBlocked = (address: string) => {
  const v = isIP(address);
  if (v === 6) {
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
    if (mapped) return blocked.check(mapped[1] as string, 'ipv4') || true; // any v4-mapped literal: refuse
    return blocked.check(address, 'ipv6');
  }
  return v === 4 ? blocked.check(address, 'ipv4') : true;
};

type Lookup = (host: string, o: { all: true; verbatim: true }) => Promise<{ address: string; family: number }[]>;

export async function assertPublicUrl(raw: string, lookup: Lookup = dnsLookup as unknown as Lookup) {
  let u: URL;
  try { u = new URL(raw); } catch { throw no(); }
  if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443') || raw.length > 500) throw no();
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const addrs = isIP(host) ? [{ address: host, family: isIP(host) }] : await lookup(host, { all: true, verbatim: true }).catch(() => []);
  if (!addrs.length || addrs.some((a) => isBlocked(a.address))) throw no();
  return { host, address: (addrs[0] as { address: string }).address };
}
```

Note `new URL('https://[::ffff:127.0.0.1]/').hostname` is `[::ffff:7f00:1]`; the mapped-v4 regex will not match the hex form, so also refuse every address inside `::ffff:0:0/96` via the blocklist entry above (already included) — keep both.

Worker (sketch → write in full):

```ts
@Injectable()
export class WebhookWorker implements OnApplicationBootstrap, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private running = false;
  constructor(@Inject(Db) private readonly db: Db, @Inject(ENV) private readonly env: Env, @Inject(SecretBox) private readonly box: SecretBox) {}
  onApplicationBootstrap() {
    if (this.env.WEBHOOK_WORKER === 'on') this.timer = setInterval(() => void this.runOnce().catch(() => {}), 10_000);
  }
  onModuleDestroy() { clearInterval(this.timer); }

  async runOnce(fetchImpl: typeof fetch = fetch): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    try {
      const ids = (await this.db.global((tx) => tx.execute<{ o_institution_id: string; o_actor: string }>(sql`select * from webhook_due_institutions()`))).rows;
      let n = 0;
      for (const { o_institution_id: inst, o_actor: actor } of ids) n += await this.forTenant(inst, actor, fetchImpl);
      return n;
    } finally { this.running = false; }
  }

  private async forTenant(inst: string, actor: string, fetchImpl: typeof fetch) {
    // 1) inside withTenant(campus ALL): select d.*, e.url, e.secret_sealed, e.created_by from webhook_deliveries d join webhook_endpoints e …
    //    where d.status='pending' and d.next_attempt_at <= now() order by d.created_at limit 20 for update of d skip locked
    // 2) plan check: currentPlan(tx, inst).features.includes('integrations') else mark all 'skipped'
    // 3) for each: body = JSON.stringify(d.payload); t = Math.floor(Date.now()/1000);
    //    try { await assertPublicUrl(url); res = await fetchImpl(url, { method:'POST', redirect:'manual', signal: AbortSignal.timeout(5000),
    //          headers: { 'content-type':'application/json', 'user-agent':'Edura-Webhooks/1', 'edura-signature': sign(secret, body, t), 'edura-event': d.event, 'edura-delivery': d.id }, body }) }
    //    ok = res.status >= 200 && res.status < 300
    //    ok → status 'sent', endpoint failures_in_row = 0
    //    else attempts+1; attempts > RETRY_DELAYS_S.length → 'failed' else next_attempt_at = now() + RETRY_DELAYS_S[attempts-1] s;
    //         failures_in_row+1; if >= 20 → active=false + notification to created_by
    //    store last_status_code (null on network error) and last_error (message, max 300 chars)
  }
}
```

The tenant transaction's actor is `o_actor` from `webhook_due_institutions()` (Task 1): `withTenant({ tenantId: o_institution_id, actorUserId: o_actor, campus: ALL_CAMPUSES })`.

The secret: `SecretBox` seal/open (`grep -n "seal\|open" backend/src/platform/crypto/secretbox.ts`). New secret = `whsec_` + 24 random bytes base64url.

- [ ] **Step 4: Emit calls** — e.g. in `insertStudent` after the student insert: `await emitEvent(tx, a.institutionId, 'student.created', { id: userId, name, admissionNo });`. Keep payloads to non-secret fields (no phone/address).

- [ ] **Step 5: Register** `WebhookWorker` as a provider; add `WEBHOOK_WORKER` to env + testEnv; error code + docs.

- [ ] **Step 6: Run** `vitest run test/webhooks.test.ts test/public-api.test.ts` + suites for touched services (`test/people-tools.test.ts test/fee-vouchers.test.ts test/fee-charges.test.ts test/attendance-security.test.ts`) → PASS.

- [ ] **Step 7: Commit** `feat(integrations): signed webhooks with retries and a private-address guard`.

---

### Task 10: Web — readable Audit Log and History panels

**Files:**
- Modify: `frontend/web/app/(app)/admin/audit/page.tsx`
- Create: `frontend/web/app/(app)/history-panel.tsx`
- Modify: `frontend/web/app/(app)/students/[userId]/page.tsx`, `frontend/web/app/(app)/staff/[userId]/page.tsx`, `frontend/web/app/(app)/fees/[id]/page.tsx` (add the panel when `can(session,'audit:read')`)
- Modify: any caller of `/audit` that types rows (`grep -rn "'/audit" frontend/web`) — rows now have `text`; dashboard may show `text` instead of the raw action.

**Interfaces:**
- Consumes: `GET /audit/log` and `GET /audit/record/:type/:id` (Task 5).

- [ ] **Step 1: Audit page** (server component, GET form, no client JS):

```tsx
import Link from 'next/link';
import { apiGet, requirePermission } from '../../../../lib/session';
import { PageHead, Table } from '../../ui';

export const metadata = { title: 'Audit Log' };
interface Row { id: string; at: string; text: string; area: string; action: string; meta: Record<string, unknown> | null; campus: { name: string } | null }
interface Log { rows: Row[]; next: string | null; areas: { key: string; label: string }[]; actors: { id: string; name: string }[] }
type SP = { area?: string; actor?: string; from?: string; to?: string; before?: string; q?: string };

const when = (at: string) => new Date(at).toLocaleString('en-GB', { timeZone: 'Asia/Karachi', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

export default async function Audit({ searchParams }: { searchParams: Promise<SP> }) {
  await requirePermission('audit:read');
  const sp = await searchParams;
  const keep = Object.fromEntries(Object.entries({ area: sp.area, actor: sp.actor, from: sp.from, to: sp.to }).filter(([, v]) => v)) as Record<string, string>;
  const log = await apiGet<Log>(`/audit/log?${new URLSearchParams({ limit: '100', ...keep, ...(sp.before ? { before: sp.before } : {}) })}`);
  const rows = log?.rows ?? [];
  return (
    <div className="stack">
      <PageHead title="Audit Log" sub="Everything that changed, who changed it and when, in plain words. Nobody, including administrators, can edit or delete this log." />
      <form method="get" className="inline-form form card card-body">
        <label>Area
          <select name="area" defaultValue={sp.area ?? ''}>
            <option value="">All areas</option>
            {log?.areas.map((a) => <option key={a.key} value={a.key}>{a.label}</option>)}
          </select>
        </label>
        <label>Person
          <select name="actor" defaultValue={sp.actor ?? ''}>
            <option value="">Everyone</option>
            {log?.actors.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </label>
        <label>From<input type="date" name="from" defaultValue={sp.from} /></label>
        <label>To<input type="date" name="to" defaultValue={sp.to} /></label>
        <button className="btn" type="submit">Show</button>
        {Object.keys(keep).length ? <Link href="/admin/audit">Clear</Link> : null}
      </form>
      <Table
        rows={rows}
        id={(r) => r.id}
        empty="Nothing matches these filters."
        cols={[
          { h: 'When', r: (r) => when(r.at) },
          { h: 'What happened', r: (r) => r.text },
          { h: 'Campus', r: (r) => r.campus?.name ?? 'Whole organization' },
        ]}
      />
      {log?.next ? <Link className="btn btn-secondary" href={`/admin/audit?${new URLSearchParams({ ...keep, before: log.next })}`}>Older entries</Link> : null}
    </div>
  );
}
```

(Use the real secondary-button class from `globals.css`: `grep -n "btn-" frontend/web/app/globals.css | head`.)

- [ ] **Step 2: History panel** (server component):

```tsx
// frontend/web/app/(app)/history-panel.tsx
import { apiGet } from '../../lib/session';
import { Card } from './ui';

interface Row { id: string; at: string; text: string }
/** Plain-English history of one record (spec 2026-12-08 §2), for people with audit:read. */
export async function HistoryPanel({ type, id }: { type: 'user' | 'fee_voucher' | 'exam' | 'letter'; id: string }) {
  const rows = (await apiGet<Row[]>(`/audit/record/${type}/${id}`)) ?? [];
  return (
    <Card title="History">
      {rows.length ? (
        <ol className="history-list">
          {rows.map((r) => (
            <li key={r.id}>
              <time dateTime={r.at}>{new Date(r.at).toLocaleString('en-GB', { timeZone: 'Asia/Karachi', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</time>
              <span>{r.text}</span>
            </li>
          ))}
        </ol>
      ) : <p className="muted">No changes recorded yet.</p>}
    </Card>
  );
}
```

Check `Card`'s props (`frontend/web/app/(app)/ui.tsx:122`) and adapt. Add minimal CSS for `.history-list` (list without bullets, time muted on its own line) in the CSS module or the nearest page CSS module, NOT `globals.css` if avoidable.

- [ ] **Step 3: Place panels** at the bottom of the student page (`<HistoryPanel type="user" id={userId} />`), staff page, and voucher page (`type="fee_voucher"`), each wrapped in `can(session, 'audit:read') && …` (see how `students/[userId]/page.tsx` uses `can`).

- [ ] **Step 4: Check** — `cd frontend/web && corepack pnpm exec tsc --noEmit && corepack pnpm exec vitest run` → PASS. Biome on changed files.

- [ ] **Step 5: Commit** `feat(web): readable audit log with filters and History panels`.

---

### Task 11: Web — custom fields

**Files:**
- Create: `frontend/web/app/(app)/admin/custom-fields/page.tsx`, `field-list.tsx` (client: archive/restore/reorder buttons)
- Create: `frontend/web/app/(app)/custom-values.tsx` (shared: `customFormFields(defs, values): Field[]` and `<CustomValues defs values />` read-only list)
- Modify: student/staff profile pages and their edit forms, `students/new` and `staff/new` pages
- Modify: `frontend/web/app/(app)/nav-config.ts` (Admin → `{ label: 'Custom Fields', href: '/admin/custom-fields', perm: 'settings:manage' }` after Settings)

**Interfaces:**
- Consumes: `/custom-fields` routes, `custom` on student/staff rows and PATCH bodies (Task 6); `DataForm`/`Field` from `kit.tsx`.
- Produces: `customFormFields(defs: Def[], values?: Record<string, unknown>): Field[]` mapping `text→text`, `number→number`, `date→date`, `boolean→select (Yes/No)`, `choice→select(options)`; names `custom.<key>`.

- [ ] **Step 1:** Check how `DataForm` builds the body from field names (`kit.tsx` ~line 130-200). If it does not support dotted names, send custom values with a small client wrapper: collect `custom.<key>` entries into `{ custom: {...} }` before `send()`. Implement whichever is smaller; document it in a one-line comment.

- [ ] **Step 2: Setup page** — server page with `requirePermission('settings:manage')`, two sections (Students / Staff) each listing fields (label, type, required, options, archived) with Archive/Restore buttons (`ActionButton` from `kit.tsx`), and an add form (`DataForm` endpoint `/custom-fields`, fields: audience (hidden via `extra`), label, type select, options (textarea, one per line → split client-side or accept a comma list server-side — choose server-side: extend the zod body with `optionsText` → split on newlines, max 30), required checkbox). Intro text: "Add your own fields to student and staff profiles, for example blood group or B-Form number. You can use them in letters as {{custom.key}}."

- [ ] **Step 3: Profiles** — show `<CustomValues>` in the details card; append `customFormFields(defs, row.custom)` to the profile edit `DataForm` fields; on the add-student / add-staff forms append them with `required` from the definition.

- [ ] **Step 4: Check** — tsc + vitest + biome on changed files. Add a small render test if the web app has component tests (`ls frontend/web/**/*.test.tsx`): `customFormFields` maps all five types.

```ts
import { describe, expect, it } from 'vitest';
import { customFormFields } from './custom-values';
it('maps all five types', () => {
  const f = customFormFields([
    { key: 'a', label: 'A', type: 'text', options: [], required: true },
    { key: 'b', label: 'B', type: 'number', options: [], required: false },
    { key: 'c', label: 'C', type: 'date', options: [], required: false },
    { key: 'd', label: 'D', type: 'boolean', options: [], required: false },
    { key: 'e', label: 'E', type: 'choice', options: ['x', 'y'], required: false },
  ], { d: true });
  expect(f.map((x) => x.type)).toEqual(['text', 'number', 'date', 'select', 'select']);
  expect(f[0]?.required).toBe(true);
  expect(f[3]?.defaultValue).toBe('true');
});
```

- [ ] **Step 5: Commit** `feat(web): custom fields on student and staff profiles`.

---

### Task 12: Web — letters

**Files:**
- Create: `frontend/web/app/(app)/letters-panel.tsx` (client: list + issue flow)
- Create: `frontend/web/app/(app)/people/letter-templates/page.tsx` + `template-editor.tsx` (client)
- Modify: student and staff profile pages (panel when `can(session,'letters:issue')`), `frontend/web/app/(app)/family/page.tsx` (child's letters with Download)
- Modify: `nav-config.ts` (People → `{ label: 'Letter Templates', href: '/people/letter-templates', perm: 'letters:manage' }`)
- Check how PDFs are downloaded from the web today (voucher PDF link): `grep -rn "pdf" frontend/web/app/(app)/fees/*.tsx | head` and use the same `/api/...` link pattern.

**Interfaces:**
- Consumes: Task 7 routes.

- [ ] **Step 1: Letters panel** — props `{ userId: string; audience: 'student' | 'staff'; letters: L[]; templates: T[] }` (the page fetches both with `apiGet`). Flow: select template (filtered by audience) → inputs for `asks` (`reason`, `conduct` (select: Excellent / Good / Satisfactory, free text allowed), `leaving_date` (date), `note` (textarea)) → "Preview" (`POST /letters/preview`) → editable title + textarea body → "Issue letter" (`POST /letters`) → `window.open('/api/letters/<id>/pdf')` and `router.refresh()`. List: serial, title, date, issued by, Download, Revoke (`ActionButton`, confirm text "Revoke this letter? It stays in the records, marked revoked."). Errors through `messageFor(code)` as in `notes-panel.tsx`. Add `LETTER_TEMPLATE_INVALID` and `WEBHOOK_URL_NOT_ALLOWED`, `INTEGRATION_LIMIT` to the web `messageFor` map (`grep -n "PLAN_STUDENT_LIMIT" frontend/web/lib/client.ts`) with plain messages:
  - `LETTER_TEMPLATE_INVALID`: "The template uses a placeholder Edura does not know. Check the spelling inside {{ }}."
  - `WEBHOOK_URL_NOT_ALLOWED`: "That address cannot receive webhooks. Use a public https:// address."
  - `INTEGRATION_LIMIT`: "You already have the most allowed. Revoke or delete one first."

- [ ] **Step 2: Templates page** — list built-ins and custom templates; editor with title + body textarea and a placeholder cheat sheet (the table from the spec, plus the school's custom field keys from `/custom-fields?audience=…`); "Restore default" for edited built-ins (`DELETE`), "Archive" for custom ones.

- [ ] **Step 3: Family page** — for each child, `GET /letters/mine?studentId=` → list with Download links.

- [ ] **Step 4: Check** — tsc + vitest + biome. **Step 5: Commit** `feat(web): issue letters and edit letter templates`.

---

### Task 13: Web — read aloud

**Files:**
- Create: `frontend/web/app/(app)/read-aloud.tsx` (+ `read-aloud.test.ts` for the pure `pickVoice`)
- Modify: `frontend/web/app/(app)/assistant.tsx` (each Rahbar answer), `frontend/web/app/(app)/learn/lesson/[id]/…` (lesson text), the announcements list (`grep -rln "announcement" frontend/web/app/(app) | head`)

**Interfaces:**
- Produces: `<ReadAloud text: string />` client component; `pickVoice(voices: { lang: string; name: string }[], text: string): { lang: string; name: string } | null` — Urdu (`ur*`) when the text has Arabic-script letters (`/[؀-ۿ]/`), else English (`en-PK`, then `en-GB`, then any `en*`); null if none.

- [ ] **Step 1: Failing test**

```ts
import { describe, expect, it } from 'vitest';
import { pickVoice } from './read-aloud';
const V = [{ lang: 'en-US', name: 'US' }, { lang: 'en-GB', name: 'GB' }, { lang: 'ur-PK', name: 'Urdu' }];
describe('pickVoice', () => {
  it('uses Urdu for Urdu text', () => expect(pickVoice(V, 'آج کی حاضری')?.name).toBe('Urdu'));
  it('prefers en-PK then en-GB for English', () => {
    expect(pickVoice(V, 'Hello')?.name).toBe('GB');
    expect(pickVoice([...V, { lang: 'en-PK', name: 'PK' }], 'Hello')?.name).toBe('PK');
  });
  it('returns null when nothing fits', () => expect(pickVoice([{ lang: 'fr-FR', name: 'F' }], 'Hello')).toBeNull());
});
```

- [ ] **Step 2: Implement**

```tsx
'use client';
import { useEffect, useState } from 'react';

type V = { lang: string; name: string };
export function pickVoice<T extends V>(voices: T[], text: string): T | null {
  const urdu = /[؀-ۿ]/.test(text);
  const by = (p: (l: string) => boolean) => voices.find((v) => p(v.lang.toLowerCase())) ?? null;
  return urdu
    ? by((l) => l.startsWith('ur'))
    : by((l) => l === 'en-pk') ?? by((l) => l === 'en-gb') ?? by((l) => l.startsWith('en'));
}

/** Reads text with the browser's own speech (free, no server). Hidden where speech is missing. */
export function ReadAloud({ text }: { text: string }) {
  const [ok, setOk] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  useEffect(() => {
    setOk(typeof window !== 'undefined' && 'speechSynthesis' in window);
    return () => window.speechSynthesis?.cancel();
  }, []);
  if (!ok || !text.trim()) return null;
  return (
    <button
      type="button"
      className="icon-btn"
      aria-pressed={speaking}
      aria-label={speaking ? 'Stop reading' : 'Read aloud'}
      title={speaking ? 'Stop reading' : 'Read aloud'}
      onClick={() => {
        const s = window.speechSynthesis;
        if (speaking) { s.cancel(); setSpeaking(false); return; }
        s.cancel();
        const u = new SpeechSynthesisUtterance(text.slice(0, 5000));
        const v = pickVoice(s.getVoices(), text);
        if (v) { u.voice = v; u.lang = v.lang; }
        u.onend = u.onerror = () => setSpeaking(false);
        s.speak(u);
        setSpeaking(true);
      }}
    >
      {/* speaker icon: use the icon set the app already uses (grep -rn "lucide\|Icon" frontend/web/app/(app)/rahbar-bot.tsx) */}
    </button>
  );
}
```

Use the existing icon component/library for the speaker glyph (look at how other icon buttons are drawn) and the existing icon-button class.

- [ ] **Step 3: Place** the button next to each Rahbar answer (pass the plain text of the answer, not markdown), at the top of a lesson's text, and on each announcement.

- [ ] **Step 4: Check** tsc + vitest + biome. **Step 5: Commit** `feat(web): read aloud on Rahbar answers, lessons and announcements`.

---

### Task 14: Web — integrations page

**Files:**
- Create: `frontend/web/app/(app)/admin/integrations/page.tsx`, `keys.tsx`, `webhooks.tsx` (client parts)
- Modify: `nav-config.ts` (Admin → `{ label: 'Integrations', href: '/admin/integrations', feature: 'integrations', perm: 'integrations:manage' }`)

- [ ] **Step 1:** Page (`requirePermission('integrations:manage')`; if `!hasFeature(session,'integrations')` show a card "Integrations are part of Enterprise." with a link to `/admin/subscription`).
  - **API keys**: table (label, starts with `prefix…`, created, last used, status) + Revoke; create form (label) → shows the key ONCE in a read-only input with a Copy button and the text "Copy this key now. Edura will not show it again."; a short "How to use" block: `curl -H "Authorization: Bearer edura_sk_…" https://<site>/api/public/students` with the list of endpoints and the `?after=&limit=` paging note. Find how the web proxies `/api/*` to `/v1/*` (memory: Next rewrite) so the public URL in the help text is right.
  - **Webhooks**: table (url, events, active, failures) + Pause/Resume (PATCH active), Delete, Send test, Deliveries (expand: last 50 with status and response code); create form (url, events as `checks`) → shows the signing secret once; a "Verify signatures" note: `Edura-Signature: t=<time>,v1=<HMAC-SHA256 of "<time>.<body>" with your secret>`; reject if older than 5 minutes.
- [ ] **Step 2: Check** tsc + biome. **Step 3: Commit** `feat(web): Integrations page for API keys and webhooks`.

---

### Task 15: User guide and generated files

**Files:**
- Modify: `docs/user-guide/build.py`, `docs/user-guide/export-assistant.py`
- Regenerated: `docs/user-guide/Edura-User-Guide.pdf`, `docs/user-guide/edura-user-guide.html`, `backend/src/modules/assistant/content/manual.ts`, `frontend/web/app/(app)/features.ts`

- [ ] **Step 1:** Read `build.py`'s `chapter(...)`/`F(...)` entries and add (in the right chapters): **Letters** (issue a letter from a profile; the five built-ins; inputs; edit before issuing; serial; revoke; families download), **Letter templates** (edit, restore default, add your own, placeholders table incl. `{{custom.key}}`), **Custom fields**, **Read aloud** (where it appears; uses the device's voices; Urdu needs an Urdu voice installed), **Integrations: API keys** and **Integrations: webhooks** (events, signature check, retries, auto-pause after 20 failures; Enterprise), rewrite **Audit Log** (plain sentences, filters, Older entries, History panels on profiles and vouchers), update the **plans** entries and quick-reference/FAQ/glossary to four plans incl. **Free** (50 students, 5 teachers, no time limit, ads like Basic). Add `LINKS` for `/admin/custom-fields`, `/people/letter-templates`, `/admin/integrations`.
- [ ] **Step 2:** In `export-assistant.py` `GATE`, add the new section numbers → `letters:issue`, `letters:manage`, `settings:manage`, `integrations:manage`, `audit:read`; re-check numbers after the inserted sections (adding features renumbers later sections).
- [ ] **Step 3:** Run `python3 docs/user-guide/build.py` then `python3 docs/user-guide/export-assistant.py`. Expected: feature count printed, all located in the PDF; no "link names a feature that no longer exists" stop.
- [ ] **Step 4:** Run `cd backend && corepack pnpm exec vitest run test/assistant.test.ts` (and `accuracy` test if present) → PASS.
- [ ] **Step 5: Commit** `docs(guide): letters, custom fields, read aloud, integrations, free plan, readable audit log`.

---

### Task 16: Mobile (Flutter, branch feat/flutter-app)

**Work in `/home/hassan-ali/Eduverse` (feat/flutter-app). Commit with `git commit -- frontend/mobile` only. Flutter: `export PATH=/opt/flutter/bin:$PATH`. Adding `flutter_tts` needs `flutter pub get` (downloads ~1 MB; check `df -h /home` first; if < 500 MB free, skip the package and the read-aloud step and report).**

**Files:**
- Create: `frontend/mobile/lib/features/students/student_profile.dart` (route `/students/:userId`)
- Create: `frontend/mobile/lib/features/letters/letters.dart` (issue sheet, list, My letters route `/letters`)
- Create: `frontend/mobile/lib/features/history/history.dart` (`HistoryList(type, id)` widget)
- Create: `frontend/mobile/lib/core/read_aloud.dart` (`ReadAloudButton(text)` with `flutter_tts`)
- Modify: router (where `/fees/:id` is declared), attendance register rows and Collect fee search results (tap → student profile), fee voucher screen (History section), Rahbar sheet answers (ReadAloudButton), menu (My letters for students/guardians), `lib/app/icons.dart` (any new icon names — a test fails if an icon is missing)
- Modify: `frontend/mobile/test/fake_api.dart` + `test/app_test.dart` (new cases)

**Interfaces:**
- Consumes: `GET /people/students` row shape incl. `custom`, `GET /custom-fields?audience=student`, `GET /letters?userId=`, `GET /letters/templates`, `POST /letters/preview`, `POST /letters`, `GET /letters/:id/pdf`, `GET /letters/mine?studentId=`, `GET /audit/record/:type/:id`.

- [ ] **Step 1:** Read `lib/features/fees/fees.dart` (LoadedPage, softGet, PDF open via `open_filex` + `path_provider`) and `test/app_test.dart`/`fake_api.dart` to copy patterns exactly.
- [ ] **Step 2: Failing widget tests** (in `app_test.dart`, using the fake API): (a) student profile shows name, admission no and a custom field "Blood group: A+"; (b) Letters list shows `LTR-2026-0001` and tapping Download calls `/letters/<id>/pdf`; (c) Issue letter: pick "School Leaving Certificate", type reason, Preview shows the filled text, Issue posts `/letters`; (d) History section shows "Ayesha Khan recorded a payment of PKR 2,500 on voucher 100015" on the voucher screen only when the session has `audit:read`; (e) guardian "My letters" lists the child's letters; (f) Rahbar answer shows a Read aloud button (TTS mocked: wrap `FlutterTts` behind a `TtsSpeaker` interface provided by Riverpod so tests override it).
- [ ] **Step 3:** Implement the screens with the same widgets/styles as `fees.dart` (LoadedPage, error mapping, Pakistan-time dates via `nowPk()` helpers).
- [ ] **Step 4:** `cd frontend/mobile && flutter analyze && flutter test` → PASS.
- [ ] **Step 5:** Commit: `git add frontend/mobile && git commit -m "feat(mobile): student profile, letters, history and read aloud" -- frontend/mobile` (with Co-Authored-By line). Verify with `git status --short` that only `frontend/mobile` was committed and the owner's files are still modified and untouched.

---

### Task 17: Whole-branch verification

- [ ] **Step 1:** `cd /home/hassan-ali/Eduverse-platform/backend && corepack pnpm exec tsc --noEmit && corepack pnpm exec vitest run` — Expected: all pass (report exact counts; any failure that also fails on `main` is reported as pre-existing, with evidence).
- [ ] **Step 2:** `cd ../frontend/web && corepack pnpm exec tsc --noEmit && corepack pnpm exec vitest run`; `cd ../../ads && corepack pnpm exec vitest run`.
- [ ] **Step 3:** `corepack pnpm exec biome check $(git diff --name-only origin/main...HEAD -- '*.ts' '*.tsx')` — clean.
- [ ] **Step 4:** Spec check: walk the spec section by section and tick each requirement against the diff; list anything missing.
- [ ] **Step 5:** Update memory `project_platform_gaps.md` with status, commits, test counts and open follow-ups.
