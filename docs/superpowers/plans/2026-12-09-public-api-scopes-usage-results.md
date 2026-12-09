# Public API: Per-Key Data Choice, Usage Log and Exam Results Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close the gaps between the read-only school API that already exists and what schools were promised: each key reads only the lists it was given, the school can see how each key is used, and published exam results can be read.

**Architecture:** The API is already built and merged (PR #78, spec `docs/superpowers/specs/2026-12-08-platform-gaps-design.md` §6): `edura_sk_` keys (sha256 only), `GET /v1/public/{students,staff,classes,attendance,fee-vouchers,payments}`, cursor paging, 600 calls a minute per key, Enterprise only, key dies with its creator's organization-wide `integrations:manage`, key create/revoke in the audit log, webhooks with signing and an SSRF guard. This plan adds a `scopes` column to `api_keys`, one daily usage counter table, and two endpoints for published exams. Everything goes through the existing `PublicApiController.run()`.

**Tech Stack:** NestJS 12 on Fastify 5, Drizzle + PostgreSQL 18, zod 4, vitest (embedded Postgres), Next.js 16 web app.

**Spec:** this plan's Decisions section, on top of the platform-gaps spec §6.

## Decisions (read first)

- **D1 Scopes are the API's lists.** `students`, `staff`, `classes`, `attendance`, `fee_vouchers`, `payments`, `exams` (new; covers both exam endpoints). A key holds 1 or more. Keys made before this change keep every list they could already read (the migration gives them the six old scopes). They do **not** get `exams` by themselves: results are more sensitive, so an admin opts in.
- **D2 Scopes are fixed at creation.** To change what a key reads, make a new key and revoke the old one. No edit screen (fewer ways to widen a key by mistake).
- **D3 Usage is counted, not audited per call.** A key may make 600 calls a minute; one audit sentence per call would bury the audit log. Instead one row per key, endpoint and day counts calls (`api_key_usage`), shown on the Integrations page for the last 30 days. Create and revoke stay in the audit log, unchanged.
- **D4 Exam results: published exams only.** `GET /v1/public/exams` lists published exams; `GET /v1/public/exam-results?examId=` gives each student's marks per subject for one published exam. Drafts, exams under review and approved-but-unpublished exams are invisible (404 for one asked by id), exactly like a parent's view.
- **D5 Still read-only.** Writing through the API (recording payments etc.) is not in this plan: it needs per-call idempotency keys, write scopes and a review of every write path. A separate plan when a school asks.
- **D6 No OAuth.** School-to-school-software keys need no OAuth; MCP OAuth phase 2 stays its own work (it is about people connecting AI apps, not school systems).
- **D7 Flutter: no change.** Key management is website-only today (PR #78 did not put Integrations in the app) and stays there. **Owner to confirm**: the mobile parity rule says every new feature goes in the app; this is an addition to a website-only admin screen.

## Global Constraints

- Migration `0054_m46_api_scopes_usage.sql` (journal `when` greater than 0053's `1796803068462`). If another branch merges an 0054 first, renumber this one and keep `when` above the latest (the drizzle `when` trap).
- New tenant table `api_key_usage` must have `SELECT enable_tenant_rls('api_key_usage'::regclass);` (`backend/test/rls-inventory.test.ts` enforces it). No `campus_id`.
- Data migration on `api_keys` (forced RLS) loops institutions with `set_config('app.tenant_id', ...)`, or it silently changes nothing.
- A key without the scope for a list gets `403 AUTHZ_PERMISSION_DENIED`; the check runs after the key, rate limit, creator and plan checks (a caller without a valid key learns nothing).
- Every exam endpoint answers only `status = 'published'` exams.
- Never return: passwords, CNIC, contact details, notes, face data, teacher remarks, unpublished marks.
- Biome on changed files only. Never merge to main; branch `feat/api-scopes`; work in a worktree.
- User guide in the same branch.

## Review Focus

- A key made before the migration must still read all six old lists and must be refused `exams` → test in Task 1.
- `scopes: []`, a scope name that does not exist, or the same scope twice at key creation → 400, not a key → test in Task 2.
- `exam-results` for a draft exam, another school's exam id, or a malformed id → 404/400, never marks → test in Task 3.
- The usage counter must not make a refused call (bad key, no scope) count against a key, and a burst of parallel calls must count exactly → test in Task 2.
- Paging `exam-results` across students must neither repeat nor skip a student (keyset on student id; all of one student's subjects in one row) → test in Task 3.

---

### Task 0: Workspace

- [ ] **Step 1**

```bash
cd /home/hassan-ali/Eduverse && git fetch -q origin main
git worktree add -b feat/api-scopes /home/hassan-ali/Eduverse-api-scopes origin/main
cd /home/hassan-ali/Eduverse-api-scopes && corepack pnpm install --prefer-offline --ignore-scripts
cd node_modules/.pnpm/@embedded-postgres+linux-x64*/node_modules/@embedded-postgres/linux-x64 && node scripts/hydrate-symlinks.js
```

- [ ] **Step 2: Baseline** `cd /home/hassan-ali/Eduverse-api-scopes/backend && TMPDIR=/var/tmp corepack pnpm exec vitest run test/public-api.test.ts test/rls-inventory.test.ts` → PASS. If not, stop and report.

---

### Task 1: Migration and schema

**Files:**
- Create: `database/migrations/0054_m46_api_scopes_usage.sql`
- Modify: `database/migrations/meta/_journal.json`
- Modify: `backend/src/modules/integrations/infrastructure/schema.ts`
- Modify: `backend/src/modules/integrations/application/api-keys.ts`
- Test: `backend/test/api-scopes.test.ts`

**Interfaces:**
- Produces: `API_SCOPES = ['students','staff','classes','attendance','fee_vouchers','payments','exams'] as const`, `type ApiScope = (typeof API_SCOPES)[number]` (in `api-keys.ts`); `api_keys.scopes text[] not null`; table `api_key_usage (institution_id, key_id, day date, endpoint text, calls int, primary key (key_id, day, endpoint))`; `api_key_resolve(hash)` also returns `o_scopes text[]`.

- [ ] **Step 1: Failing test** `backend/test/api-scopes.test.ts` (first case only for now):

```ts
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { harness } from './harness.js';

let h: Awaited<ReturnType<typeof harness>>;
beforeAll(async () => {
  h = await harness();
}, 120_000);
afterAll(async () => {
  await h?.close();
});

const get = (url: string, key: string) =>
  h.app.inject({ method: 'GET', url: `/v1/public${url}`, headers: { authorization: `Bearer ${key}` } });

describe('api key scopes', () => {
  it('a key made before scopes keeps the six old lists and not exams', async () => {
    const { key, id } = await h.ok<{ key: string; id: string }>(
      h.call('POST', '/integrations/keys', h.adminA, { label: 'Old ERP', scopes: ['students'] }),
      201,
    );
    // Simulate a pre-migration key: what 0054 gives existing rows.
    await h.db.withPlatform({ actor: 't', action: 't', reason: 't' }, (tx) =>
      tx.execute(
        sql`update api_keys set scopes = '{students,staff,classes,attendance,fee_vouchers,payments}' where id = ${id}`,
      ),
    );
    for (const p of ['/students', '/staff', '/classes', '/attendance?date=2026-12-01', '/fee-vouchers', '/payments'])
      expect((await get(p, key)).statusCode, p).toBe(200);
    expect((await get('/exams', key)).statusCode).toBe(403);
  }, 60_000);
});
```

- [ ] **Step 2: Run to see it fail**: `TMPDIR=/var/tmp corepack pnpm exec vitest run test/api-scopes.test.ts` → FAIL (`scopes` column missing).

- [ ] **Step 3: Migration** `database/migrations/0054_m46_api_scopes_usage.sql`:

```sql
-- Public API (owner request 2026-12-09): each key reads only the lists it was given, and calls are
-- counted per key, endpoint and day. Keys made before this keep the six lists they could read;
-- exam results are opt-in.
ALTER TABLE "api_keys" ADD COLUMN "scopes" text[];--> statement-breakpoint
DO $do$
DECLARE
  i record;
BEGIN
  -- api_keys FORCES row-level security: set the tenant, or the update silently changes nothing.
  FOR i IN SELECT id FROM institutions LOOP
    PERFORM set_config('app.tenant_id', i.id::text, true);
    UPDATE api_keys SET scopes = '{students,staff,classes,attendance,fee_vouchers,payments}'
      WHERE institution_id = i.id AND scopes IS NULL;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END
$do$;
--> statement-breakpoint
ALTER TABLE "api_keys" ALTER COLUMN "scopes" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_scopes_check" CHECK (
  cardinality("scopes") >= 1 AND "scopes" <@ ARRAY['students','staff','classes','attendance','fee_vouchers','payments','exams']::text[]
);--> statement-breakpoint
CREATE TABLE "api_key_usage" (
  "institution_id" uuid NOT NULL,
  "key_id" uuid NOT NULL,
  "day" date NOT NULL,
  "endpoint" text NOT NULL,
  "calls" integer DEFAULT 0 NOT NULL,
  CONSTRAINT "api_key_usage_pk" PRIMARY KEY ("key_id", "day", "endpoint")
);--> statement-breakpoint
ALTER TABLE "api_key_usage" ADD CONSTRAINT "api_key_usage_key_fk" FOREIGN KEY ("key_id") REFERENCES "api_keys"("id") ON DELETE cascade;--> statement-breakpoint
ALTER TABLE "api_key_usage" ADD CONSTRAINT "api_key_usage_institution_fk" FOREIGN KEY ("institution_id") REFERENCES "institutions"("id");--> statement-breakpoint
SELECT enable_tenant_rls('api_key_usage'::regclass);--> statement-breakpoint
-- The resolver also says which lists the key may read.
DROP FUNCTION api_key_resolve(text);--> statement-breakpoint
CREATE FUNCTION api_key_resolve(p_hash text)
RETURNS TABLE (o_institution_id uuid, o_key_id uuid, o_created_by uuid, o_scopes text[])
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_inst uuid;
  v_key uuid;
  v_by uuid;
  v_scopes text[];
BEGIN
  PERFORM set_config('app.api_key_hash', p_hash, true);
  UPDATE api_keys SET last_used_at = now()
    WHERE key_hash = p_hash AND revoked_at IS NULL
    RETURNING institution_id, id, created_by, scopes INTO v_inst, v_key, v_by, v_scopes;
  PERFORM set_config('app.api_key_hash', '', true);
  IF v_key IS NOT NULL THEN
    RETURN QUERY SELECT v_inst, v_key, v_by, v_scopes;
  END IF;
END
$fn$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION api_key_resolve(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION api_key_resolve(text) TO app_runtime;
```

Before writing it, read 0051 lines 140-192: if `api_keys` has a policy keyed on `app.api_key_hash` that the resolver relies on, the new function keeps the same `set_config` lines (it does above). If the existing tables use a `tenantFk` composite key pattern for foreign keys, copy that pattern for `api_key_usage_key_fk` instead of the plain one. Check also that `grant`s on new tables come from `enable_tenant_rls` (read its definition); if not, add `GRANT SELECT, INSERT, UPDATE ON api_key_usage TO app_runtime;`.

Journal entry:

```json
    {
      "idx": 54,
      "version": "7",
      "when": 1796900000000,
      "tag": "0054_m46_api_scopes_usage",
      "breakpoints": true
    }
```

- [ ] **Step 4: Drizzle schema** in `integrations/infrastructure/schema.ts`: `scopes: text('scopes').array().notNull(),` on `apiKeys`, and

```ts
/** Calls per key, endpoint and day (shown on Admin -> Integrations). */
export const apiKeyUsage = pgTable(
  'api_key_usage',
  {
    institutionId: tenantCol(),
    keyId: uuid('key_id').notNull(),
    day: date('day').notNull(),
    endpoint: text('endpoint').notNull(),
    calls: integer('calls').notNull().default(0),
  },
  (t) => [primaryKey({ name: 'api_key_usage_pk', columns: [t.keyId, t.day, t.endpoint] })],
);
```

In `api-keys.ts` add:

```ts
/** The lists a key may read (spec 2026-12-09 D1). `exams` covers /exams and /exam-results. */
export const API_SCOPES = [
  'students',
  'staff',
  'classes',
  'attendance',
  'fee_vouchers',
  'payments',
  'exams',
] as const;
export type ApiScope = (typeof API_SCOPES)[number];
```

- [ ] **Step 5: Verify** `TMPDIR=/var/tmp corepack pnpm exec vitest run test/rls-inventory.test.ts` → PASS (migrations apply; `api_key_usage` has RLS) and `corepack pnpm run typecheck` → no errors. `public-api.test.ts` and the new test fail on the `scopes` NOT NULL column until Task 2: expected.

- [ ] **Step 6: Commit** `git add -A database backend/src backend/test && git commit -m "feat(api): key scopes and daily usage tables (migration 0054)"`

---

### Task 2: Scopes and usage in the API and in key creation

**Files:**
- Modify: `backend/src/modules/integrations/http/integrations.controller.ts:20,46-50` (`newKey`, `createKey`), add `GET keys/:id/usage`
- Modify: `backend/src/modules/integrations/application/integrations.service.ts` (`listKeys`, `createKey`, new `keyUsage`)
- Modify: `backend/src/modules/integrations/http/public-api.controller.ts` (`run`)
- Modify: `backend/test/public-api.test.ts` (existing key creations pass `scopes`)
- Test: `backend/test/api-scopes.test.ts`

**Interfaces:**
- Consumes: `API_SCOPES`, `ApiScope`, `api_key_resolve(...).o_scopes`, `api_key_usage` (Task 1).
- Produces: `POST /v1/integrations/keys` body `{ label: string; scopes: ApiScope[] }` (1-7, unique); `GET /v1/integrations/keys` rows gain `scopes: ApiScope[]`; `GET /v1/integrations/keys/:id/usage` → `{ day: string; endpoint: string; calls: number }[]` for the last 30 days, newest first. `PublicApiController.run(req, scope: ApiScope, endpoint: string, fn)`.

- [ ] **Step 1: Failing tests**, appended to `api-scopes.test.ts`:

```ts
  it('reads only the lists a key was given', async () => {
    const { key } = await h.ok<{ key: string }>(
      h.call('POST', '/integrations/keys', h.adminA, { label: 'Fees only', scopes: ['fee_vouchers', 'payments'] }),
      201,
    );
    expect((await get('/fee-vouchers', key)).statusCode).toBe(200);
    expect((await get('/payments', key)).statusCode).toBe(200);
    const no = await get('/students', key);
    expect(no.statusCode).toBe(403);
    expect(no.json()).toMatchObject({ code: 'AUTHZ_PERMISSION_DENIED' });
    const list = await h.ok<{ label: string; scopes: string[] }[]>(h.call('GET', '/integrations/keys', h.adminA));
    expect(list.find((k) => k.label === 'Fees only')?.scopes).toEqual(['fee_vouchers', 'payments']);
  }, 60_000);

  it('refuses empty, unknown and repeated scopes', async () => {
    for (const scopes of [[], ['grades'], ['students', 'students'], undefined])
      expect(
        (await h.call('POST', '/integrations/keys', h.adminA, { label: 'x', scopes })).statusCode,
        JSON.stringify(scopes),
      ).toBe(400);
  }, 60_000);

  it('counts calls per endpoint and day, exactly, and never refused ones', async () => {
    const { key, id } = await h.ok<{ key: string; id: string }>(
      h.call('POST', '/integrations/keys', h.adminA, { label: 'Counter', scopes: ['classes'] }),
      201,
    );
    await Promise.all(Array.from({ length: 12 }, () => get('/classes', key)));
    expect((await get('/students', key)).statusCode).toBe(403); // no scope: not counted
    const usage = await h.ok<{ endpoint: string; calls: number }[]>(
      h.call('GET', `/integrations/keys/${id}/usage`, h.adminA),
    );
    expect(usage).toEqual([expect.objectContaining({ endpoint: 'classes', calls: 12 })]);
    // another school's admin cannot read it
    expect((await h.call('GET', `/integrations/keys/${id}/usage`, h.adminB)).statusCode).toBe(404);
  }, 60_000);
```

Check `h.adminA`/`h.adminB` are on Enterprise in the harness (the existing `public-api.test.ts` creates keys with `h.adminA`, so they are).

- [ ] **Step 2: Run to see them fail**: `TMPDIR=/var/tmp corepack pnpm exec vitest run test/api-scopes.test.ts` → FAIL.

- [ ] **Step 3: Key creation.** Controller:

```ts
const newKey = z.object({
  label: name,
  scopes: z
    .array(z.enum(API_SCOPES))
    .min(1)
    .max(API_SCOPES.length)
    .refine((s) => new Set(s).size === s.length, 'each list once'),
});
...
  createKey(@Auth() a: AuthContext, @Body() raw: unknown) {
    const b = newKey.parse(raw);
    return this.svc.createKey(actorOf(a), b.label, b.scopes);
  }

  @RequirePermission('integrations:manage')
  @Get('keys/:id/usage')
  usage(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.svc.keyUsage(actorOf(a), z.string().uuid().parse(id));
  }
```

Service `createKey(a, label, scopes: ApiScope[])` inserts `scopes` (`${sql.raw('ARRAY[')}...` is not needed: pass `${scopes}::text[]` the way other array parameters in this file or `fees.service.ts` are passed; read one first) and records `{ label, scopes }` in the audit meta. `listKeys` selects `k.scopes`. New:

```ts
  keyUsage(a: Actor, id: string) {
    return this.tenant(a, async (tx) => {
      const [k] = (await tx.execute(sql`select 1 from api_keys where id = ${id}`)).rows;
      if (!k) throw new AppError('RESOURCE_NOT_FOUND');
      return (
        await tx.execute<{ day: string; endpoint: string; calls: number }>(sql`
          select day::text as day, endpoint, calls from api_key_usage
          where key_id = ${id} and day > current_date - 30
          order by day desc, endpoint`)
      ).rows;
    });
  }
```

Update the audit sentence in `platform/audit/describe.ts` for `integrations.key_created` to name the lists when `meta.scopes` is present (and its test in `describe.test.ts`).

- [ ] **Step 4: `run()` checks the scope and counts.** Signature `run<T>(req, scope: ApiScope, endpoint: string, fn)`. Read `o_scopes` from the resolver row. Inside the tenant transaction, after the creator and plan checks:

```ts
        if (!k.o_scopes.includes(scope)) throw new AppError('AUTHZ_PERMISSION_DENIED');
        await tx.execute(sql`
          insert into api_key_usage (institution_id, key_id, day, endpoint, calls)
          values (${k.o_institution_id}, ${k.o_key_id}, current_date, ${endpoint}, 1)
          on conflict (key_id, day, endpoint) do update set calls = api_key_usage.calls + 1`);
        return fn(tx);
```

Each route passes its scope and its endpoint name, e.g. `this.run(req, 'fee_vouchers', 'fee-vouchers', async (tx) => ...)`. (`current_date` is the database's date, UTC on Supabase: say "days in UTC" in the guide.)

- [ ] **Step 5: Existing test.** In `public-api.test.ts`, every `POST /integrations/keys` body gains `scopes: ['students','staff','classes','attendance','fee_vouchers','payments']`. No other change.

- [ ] **Step 6: Run** `TMPDIR=/var/tmp corepack pnpm exec vitest run test/api-scopes.test.ts test/public-api.test.ts test/webhooks.test.ts platform/audit` (adjust the last path to where `describe.test.ts` runs from) → PASS. `corepack pnpm run typecheck`.

- [ ] **Step 7: Commit** `git commit -am "feat(api): keys read only their chosen lists; calls counted per day"` (plus `git add` for new files).

---

### Task 3: Exam endpoints

**Files:**
- Modify: `backend/src/modules/integrations/http/public-api.controller.ts`
- Test: `backend/test/api-scopes.test.ts`

**Interfaces:**
- Consumes: `run(req, 'exams', ...)` (Task 2).
- Produces:
  - `GET /v1/public/exams?after=&limit=&sessionId=` → `{ data: { id, name, type, classId, className, sessionId, termId, publishedAt }[], next }`, published only.
  - `GET /v1/public/exam-results?examId=&after=&limit=` → `{ data: { studentId, total, max, subjects: { subjectId, subjectName, marks: number | null, maxMarks, passMarks, absent }[] }[], next }`; 404 `RESOURCE_NOT_FOUND` when `examId` is not a published exam of this school.

- [ ] **Step 1: Failing test.** Build a published exam with marks the way `backend/test/` already does for report cards (search: `grep -ln "published" backend/test/*.test.ts`; reuse that helper or its calls, do not invent new fixtures). Then:

```ts
  it('reads published exams and their marks only', async () => {
    const { examId, draftId, otherSchoolExamId, studentIds } = await publishedExamWithMarks(h); // from the reused helper
    const { key } = await h.ok<{ key: string }>(
      h.call('POST', '/integrations/keys', h.adminA, { label: 'Results', scopes: ['exams'] }),
      201,
    );
    const exams = (await get('/exams?limit=200', key)).json() as { data: { id: string }[] };
    expect(exams.data.map((e) => e.id)).toContain(examId);
    expect(exams.data.map((e) => e.id)).not.toContain(draftId);

    const p1 = (await get(`/exam-results?examId=${examId}&limit=1`, key)).json() as {
      data: { studentId: string; subjects: { marks: number | null }[] }[];
      next: string | null;
    };
    expect(p1.data).toHaveLength(1);
    const p2 = (await get(`/exam-results?examId=${examId}&limit=200&after=${p1.next}`, key)).json() as {
      data: { studentId: string }[];
    };
    const seen = [p1.data[0]?.studentId, ...p2.data.map((r) => r.studentId)];
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen.sort()).toEqual([...studentIds].sort());
    expect(JSON.stringify(p1)).not.toMatch(/remark|comment/i);

    for (const bad of [draftId, otherSchoolExamId])
      expect((await get(`/exam-results?examId=${bad}`, key)).statusCode).toBe(404);
    expect((await get('/exam-results?examId=nope', key)).statusCode).toBe(400);
    expect((await get('/exam-results', key)).statusCode).toBe(400);
  }, 90_000);
```

If no reusable helper exists, write `publishedExamWithMarks` at the top of this test file using the same HTTP calls the results screens make (create exam, set papers, enter marks, approve, publish) as `h.adminA`, and one draft exam; `otherSchoolExamId` is a published exam made the same way as `h.adminB`.

- [ ] **Step 2: Run to see it fail** → 404 on `/v1/public/exams`.

- [ ] **Step 3: Implement** in `public-api.controller.ts`:

```ts
const examsQ = page.extend({ sessionId: z.string().uuid().optional() });
const examResultsQ = page.extend({ examId: z.string().uuid() });

  @Public()
  @Get('exams')
  exams(@Req() req: FastifyRequest, @Query() q: unknown) {
    return this.run(req, 'exams', 'exams', async (tx) => {
      const p = examsQ.parse(q);
      const r = await tx.execute<{ id: string }>(sql`
        select e.id, e.name, e.type, e.class_id as "classId", c.name as "className",
          e.session_id as "sessionId", e.term_id as "termId", e.published_at as "publishedAt"
        from exams e join classes c on c.id = e.class_id
        where e.status = 'published' and ${after(sql`e.id`, p)}
          and (${p.sessionId ?? null}::uuid is null or e.session_id = ${p.sessionId ?? null}::uuid)
        order by e.id limit ${p.limit + 1}`);
      return out(r.rows, p, byId);
    });
  }

  @Public()
  @Get('exam-results')
  examResults(@Req() req: FastifyRequest, @Query() q: unknown) {
    return this.run(req, 'exams', 'exam-results', async (tx) => {
      const p = examResultsQ.parse(q);
      const [exam] = (
        await tx.execute(sql`select 1 from exams where id = ${p.examId} and status = 'published'`)
      ).rows;
      if (!exam) throw new AppError('RESOURCE_NOT_FOUND');
      // One row per student with every subject, so a page edge never splits a student.
      const r = await tx.execute<{ studentId: string }>(sql`
        select m.student_user_id as "studentId",
          sum(coalesce(m.marks, 0))::float as total, sum(ep.max_marks)::int as max,
          json_agg(json_build_object(
            'subjectId', ep.subject_id, 'subjectName', s.name, 'marks', m.marks::float,
            'maxMarks', ep.max_marks, 'passMarks', ep.pass_marks, 'absent', m.absent)
            order by s.name) as subjects
        from exam_marks m
        join exam_papers ep on ep.exam_id = m.exam_id and ep.subject_id = m.subject_id
        join subjects s on s.id = m.subject_id
        where m.exam_id = ${p.examId} and ${after(sql`m.student_user_id`, p)}
        group by m.student_user_id
        order by m.student_user_id limit ${p.limit + 1}`);
      return out(r.rows, p, (x) => x.studentId);
    });
  }
```

`examResultsQ` parse failures (missing or malformed `examId`) are zod errors: check the global filter maps them to 400 (the existing `attendance` endpoint without `date` is the precedent).

- [ ] **Step 4: Run** `TMPDIR=/var/tmp corepack pnpm exec vitest run test/api-scopes.test.ts` → PASS.

- [ ] **Step 5: Commit** `git commit -am "feat(api): published exams and exam results for keys with the exams list"`

---

### Task 4: Integrations page

**Files:**
- Modify: `frontend/web/app/(app)/admin/integrations/keys.tsx`
- Test: `frontend/web/test/integrations-keys.test.tsx`

**Interfaces:**
- Consumes: `POST /integrations/keys { label, scopes }`, `GET /integrations/keys` (`scopes`), `GET /integrations/keys/:id/usage` (Task 2).

- [ ] **Step 1: Failing test** (render/fetch-mock pattern from `test/letters-panel.test.tsx`): the create form shows seven checkboxes labelled Students, Staff, Classes, Attendance, Fee vouchers, Payments, Exam results; the six old ones start ticked, Exam results unticked; untick all and the Create button is disabled; create with Fee vouchers + Payments sends `{ label, scopes: ['fee_vouchers','payments'] }`. The key list shows a "Reads" column with the list names. Pressing "Usage" on a key fetches `/integrations/keys/<id>/usage` and shows a small table (Day, List, Calls) or "No calls in the last 30 days."

- [ ] **Step 2: Run to see it fail**: `cd frontend/web && corepack pnpm exec vitest run test/integrations-keys.test.tsx`.

- [ ] **Step 3: Implement** in `keys.tsx`: a `SCOPES` constant `[['students','Students'], ['staff','Staff'], ['classes','Classes'], ['attendance','Attendance'], ['fee_vouchers','Fee vouchers'], ['payments','Payments'], ['exams','Exam results']] as const`; checkbox group (native `<input type="checkbox">` in a `<fieldset><legend>What this key can read</legend>`); include `scopes` in the POST body and the optimistic row; "Reads" column joins the labels; a "Usage" button per active key opening the table inline (no modal library). Hint under the fieldset: "To change what a key reads, create a new key and revoke the old one."

- [ ] **Step 4: Run, typecheck, lint, commit**

```bash
corepack pnpm exec vitest run test/integrations-keys.test.tsx && corepack pnpm exec tsc --noEmit
corepack pnpm exec biome check --write "app/(app)/admin/integrations/keys.tsx" test/integrations-keys.test.tsx
git add -A && git commit -m "feat(api): choose what a key reads; see its calls"
```

---

### Task 5: User guide

**Files:** `docs/user-guide/build.py`, `docs/user-guide/export-assistant.py` (GATE numbers only if moved), regenerated PDF/HTML, `manual.ts`, `features.ts`.

- [ ] **Step 1:** In `build.py`, "Integrations: API keys" (line ~299): replace "It sees the whole organization, every campus." with "It reads only the lists you tick when you make it (students, staff, classes, attendance, fee vouchers, payments, exam results), for the whole organization, every campus." Add steps: tick the lists; "Usage" shows calls per list per day (UTC) for 30 days; to change a key's lists, make a new key and revoke the old one; keys made before 9 December 2026 read the first six lists and not exam results.
- [ ] **Step 2:** "Integrations: reading data with the API" (line ~308): "six lists" → "eight lists", add `exams` (published exams; `sessionId` filter) and `exam-results?examId=` (one row per student with every subject; only published exams), and "a key without that list gets 403".
- [ ] **Step 3:** FAQ row: "Can the API change data, like recording a payment?" → "Not yet: the API only reads."
- [ ] **Step 4:** `python3 docs/user-guide/build.py` (all features located) and `python3 docs/user-guide/export-assistant.py`; `cd backend && TMPDIR=/var/tmp corepack pnpm exec vitest run test/assistant.test.ts` → PASS.
- [ ] **Step 5:** Commit `git add -A docs backend/src/modules/assistant/content/manual.ts "frontend/web/app/(app)/features.ts" && git commit -m "docs(guide): API key lists, usage and exam results"`

---

### Task 6: Whole-branch check

- [ ] `cd backend && TMPDIR=/var/tmp corepack pnpm exec vitest run` → PASS (or only failures that also fail on main).
- [ ] `cd frontend/web && corepack pnpm exec vitest run && corepack pnpm exec tsc --noEmit` → PASS.
- [ ] Push `feat/api-scopes`, open a PR (never merge). Hand-over: migration number 0054 (renumber if another 0054 merged first); "Flutter: no change, owner to confirm (D7)".
