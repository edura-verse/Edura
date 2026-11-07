# Multi-campus Slice 1 (Foundation) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every organization has campuses (existing ones get "Main campus"), every request runs inside one campus or at organization level, the database refuses to show or change another campus's rows, and the super admin can switch level from the top bar.

**Architecture:** A `campuses` table plus a `campus_id` column on campus-owned and org-default tables, stamped from a transaction-local `app.campus_id` setting. RESTRICTIVE row-level-security policies (`TO app_runtime`) require `campus_id` to match the active campus unless `app.org_level = 'on'`. The session stores the chosen level; the resolver computes the allowed campuses from campus-scoped role assignments on every request.

**Tech Stack:** NestJS 12 + Fastify, Drizzle ORM 0.45 / drizzle-kit, PostgreSQL 18 (RLS), Vitest 5 (embedded Postgres), Next.js 16 (App Router), Zod.

**Spec:** `docs/superpowers/specs/2026-11-07-multi-campus-design.md` (§3, §4 and §7 are this slice; §5 dashboard, §6 transfer and the Slice 2 items below are NOT in this plan).

## Global Constraints

- Organization isolation is untouched: campus policies are `AS RESTRICTIVE ... TO app_runtime` and only ever narrow `tenant_isolation`.
- Fail closed: a missing campus setting means no campus rows; a campus-owned insert at organization level fails (`NOT NULL`) and maps to `CAMPUS_NOT_SELECTED`.
- Campus scope comes only from the verified session; `POST /v1/auth/scope` is validated server-side and rotates the session token.
- `ALL_CAMPUSES` (organization-wide scope) is used only at organization level and in the trusted internal files pinned by `security-hygiene.test.ts`.
- A single-campus organization sees no difference: its owner and staff land inside "Main campus".
- Every new route declares access; errors use the catalog in `backend/src/platform/errors/error-codes.ts` and are listed in `docs/api-errors.md`.
- Owner standing rules: do NOT commit, push or open a PR without the owner's explicit approval. The "Commit" steps below are **checkpoints**: stage nothing, run the checks, report, and continue. No sub-agents (owner rule): execute inline.
- Run backend commands from `backend/` with local binaries (`pnpm` is not on the agent's PATH): `./node_modules/.bin/vitest`, `./node_modules/.bin/tsc`, `./node_modules/.bin/drizzle-kit`; lint from repo root with `./node_modules/.bin/biome`.

### Spec clarifications made while planning (fold into the spec in Task 6)

1. One campus at a time: inside a campus the session sees exactly one campus, so the database needs `app.campus_id` (active campus) and `app.org_level`, not a list (`app.campus_ids`).
2. Landing: org level only when the member holds an org-wide (non student/guardian) role AND the organization has 2+ active campuses; otherwise the member lands in their first allowed campus.
3. Existing non-owner staff role assignments become scoped to "Main campus" in the migration; owners stay org-wide; student and guardian assignments stay unscoped.
4. Deferred to Slice 2 (only reachable once a second campus can be created in the product): `staff_campuses`, the Campus Administrator template, campus-scoped custom roles, `membership_roles` uniqueness per campus, per-campus uniqueness of names (classes, rooms, roles, admission numbers, current academic session).
5. A member left with no campus (e.g. staff whose campus access was removed) keeps a valid session but every module route answers `CAMPUS_NOT_SELECTED` (403), instead of the spec's 401.

## Review Focus

1. Owner at organization level submits a create form from an existing page (add student, new course): expect a clear "choose a campus first" message (`CAMPUS_NOT_SELECTED`), never a 500. Pinned in Task 4 (HTTP) and Task 5 (message).
2. Session whose stored campus was archived or is no longer allowed: expect a silent fall back to the member's default level, not an error. Pinned in Task 2 (`pickLevel` unit test).
3. Staff member with no campus left: module routes must refuse (`CAMPUS_NOT_SELECTED`) rather than fall back to organization-wide data. Pinned in Task 2 (`actorOf` unit test).
4. Owner at organization level lists courses: expect rows from every campus (not just Main). Pinned in Task 4.
5. Students and guardians keep their family screens (`/v1/me/*`) after campuses exist. Pinned in Task 4 (student lands in own campus) and by the existing `modules.test.ts` guardian suite in the full run.

---

## File Structure

| File | Responsibility |
| ---- | -------------- |
| `backend/src/platform/db/db.ts` (modify) | `CampusScope`, `ALL_CAMPUSES`, `TenantContext.campus`; `withTenant` sets `app.campus_id` / `app.org_level` |
| `backend/src/platform/authz/actor.ts` (modify) | `Actor.campus`, `actorOf` derives it from the session, `tenantCtx(actor)` |
| `backend/src/platform/db/columns.ts` (modify) | `campusCol`, `campusDefaultCol`, `campusFk` helpers |
| `backend/src/modules/tenancy/infrastructure/schema.ts` (modify) | `campuses` table |
| `backend/src/modules/*/infrastructure/schema.ts`, `backend/src/platform/authz/schema.ts`, `backend/src/modules/identity/infrastructure/schema.ts` (modify) | `campus_id` columns, `membership_roles.campus_id`, `sessions.active_campus_id` |
| `database/migrations/0011_m8_campuses.sql` (generated + hand-edited) | columns, Main campus backfill, `NOT NULL`, defaults, `signup_institution` update |
| `database/migrations/0012_m8_campus_rls.sql` (custom) | `enable_campus_rls` and its application |
| `backend/src/modules/tenancy/application/tenancy.service.ts` (modify) | Main campus on create; `campusAccess`; `accessFor` per campus |
| `backend/src/modules/identity/application/campus-level.ts` (create) | pure `pickLevel` |
| `backend/src/modules/identity/application/sessions.service.ts`, `auth.service.ts`, `http/auth.controller.ts` (modify) | level in session, `POST /auth/scope`, `/auth/me` fields |
| `backend/src/platform/http/problem.ts`, `backend/src/platform/errors/error-codes.ts`, `docs/api-errors.md` (modify) | `CAMPUS_NOT_SELECTED`, `CAMPUS_NOT_ALLOWED`, pg error mapping |
| `backend/test/campus-tables.ts` (create) | the table classification (single source for tests) |
| `backend/test/campuses.test.ts` (create) | migration shape, stamping, levels, switching |
| `backend/src/platform/db/rls.test.ts` (modify) | classification inventory + generic campus isolation |
| `frontend/web/lib/session.ts`, `frontend/web/app/(app)/campus-switch.tsx` (create), `topbar.tsx`, `layout.tsx`, `lib/client.ts` (modify) | the switcher |

---

### Task 1: Campus scope plumbing (no behaviour change)

**Files:**
- Modify: `backend/src/platform/db/db.ts`
- Modify: `backend/src/platform/authz/actor.ts`
- Modify: `backend/src/platform/db/tenant-service.ts:9-11`
- Modify: every production `withTenant(` call site (list in Step 4)
- Modify: `backend/test/fixtures.ts` (add `actorFor`)
- Modify: tests that build actors or call `withTenant` (found by `tsc`, Step 6)
- Test: `backend/src/platform/db/hardening.test.ts` (one new case)

**Interfaces:**
- Produces: `type CampusScope = { campusId: string } | { orgLevel: true }`; `const ALL_CAMPUSES: CampusScope`; `TenantContext { tenantId; actorUserId?; campus: CampusScope }`; `Actor { institutionId; userId; campus: CampusScope }`; `tenantCtx(a: Actor): TenantContext`; test helper `actorFor(t: Tenant, userId?: string): Actor`.

- [ ] **Step 1: Write the failing test** (append to `backend/src/platform/db/hardening.test.ts`, inside its top-level describe; reuse that file's `db` and imports, adding `ALL_CAMPUSES` from `./db.js`)

```ts
  it('withTenant sets the campus settings for the transaction only', async () => {
    const tenantId = '00000000-0000-7000-8000-000000000001';
    const campusId = '00000000-0000-7000-8000-000000000002';
    const read = (campus: Parameters<Db['withTenant']>[0]['campus']) =>
      db.withTenant({ tenantId, campus }, async (tx) => {
        const r = await tx.execute<{ c: string; o: string }>(
          sql`select current_setting('app.campus_id', true) as c, current_setting('app.org_level', true) as o`,
        );
        return r.rows[0];
      });
    expect(await read({ campusId })).toEqual({ c: campusId, o: '' });
    expect(await read(ALL_CAMPUSES)).toEqual({ c: '', o: 'on' });
    await expect(read({ campusId: 'not-a-uuid' })).rejects.toThrow(/campusId must be a UUID/);
  });
```

- [ ] **Step 2: Run it to verify it fails**

Run: `./node_modules/.bin/vitest run src/platform/db/hardening.test.ts`
Expected: FAIL (type error / `ALL_CAMPUSES` is not exported).

- [ ] **Step 3: Implement in `db.ts`**

Replace the `TenantContext` interface and the `withTenant` method with:

```ts
/**
 * Which campus rows a transaction may touch (spec §4.3). Inside a campus: exactly that campus.
 * orgLevel: every campus of the tenant (organization level, or a pinned trusted internal read).
 */
export type CampusScope = { campusId: string } | { orgLevel: true };
export const ALL_CAMPUSES: CampusScope = { orgLevel: true };

export interface TenantContext {
  tenantId: string;
  actorUserId?: string;
  campus: CampusScope;
}
```

```ts
  async withTenant<T>(ctx: TenantContext, fn: (tx: Tx) => Promise<T>): Promise<T> {
    assertUuid(ctx.tenantId, 'tenantId');
    if (ctx.actorUserId) assertUuid(ctx.actorUserId, 'actorUserId');
    const campusId = 'campusId' in ctx.campus ? ctx.campus.campusId : '';
    if (campusId) assertUuid(campusId, 'campusId');
    const orgLevel = 'orgLevel' in ctx.campus ? 'on' : '';
    return this.runtime.transaction(async (tx) => {
      await tx.execute(
        sql`select set_config('app.tenant_id', ${ctx.tenantId}, true), set_config('app.user_id', ${ctx.actorUserId ?? ''}, true), set_config('app.campus_id', ${campusId}, true), set_config('app.org_level', ${orgLevel}, true)`,
      );
      return fn(tx);
    });
  }
```

- [ ] **Step 4: Actor, tenantCtx and production call sites**

`backend/src/platform/authz/actor.ts` becomes:

```ts
import { ALL_CAMPUSES, type CampusScope, type TenantContext } from '../db/db.js';
import { AppError } from '../errors/app-error.js';
import type { AuthContext } from './access.js';

export interface Actor {
  institutionId: string;
  userId: string;
  campus: CampusScope;
}

/** The verified caller inside a tenant. Never built from client-supplied ids. */
export function actorOf(a: AuthContext): Actor {
  if (!a.institutionId) throw new AppError('TENANT_NOT_SELECTED');
  // Task 2 replaces this with the session's level; until then one campus exists per tenant.
  return { institutionId: a.institutionId, userId: a.userId, campus: ALL_CAMPUSES };
}

/** The tenant transaction context for an actor (the only way services should build one). */
export const tenantCtx = (a: Actor): TenantContext => ({
  tenantId: a.institutionId,
  actorUserId: a.userId,
  campus: a.campus,
});
```

Replace the actor-derived contexts mechanically:

```bash
cd backend/src
grep -rl "{ tenantId: a.institutionId, actorUserId: a.userId }" --include=*.ts . \
  | xargs sed -i 's/{ tenantId: a\.institutionId, actorUserId: a\.userId }/tenantCtx(a)/g'
```

Add `import { tenantCtx } from '<relative>/platform/authz/actor.js';` to each changed file (`tenant-service.ts`, `audit.controller.ts`, `people.service.ts`, `fees.service.ts`, `courses.service.ts`; run `grep -rln "tenantCtx(a)" .` to list them).

Then fix the remaining production sites by hand:

| File | Change |
| ---- | ------ |
| `platform/authz/roles.controller.ts:108` | `return tenantCtx(actorOf(auth));` (import both) |
| `modules/identity/application/mfa.service.ts:94` | add `campus: ALL_CAMPUSES` (audit_log is org-only) |
| `modules/identity/http/auth.controller.ts:143` | add `campus: ALL_CAMPUSES` (reads institution_settings, org-only) |
| `modules/identity/application/auth.service.ts:56` and `:193` | add `campus: ALL_CAMPUSES` (login_identifiers / audit_log, org-only) |
| `modules/tenancy/application/tenancy.service.ts:191` | add `campus: ALL_CAMPUSES` (membership_roles / roles, read-only) |
| `modules/me/http/me.controller.ts:32` | `const actor = { institutionId: a.institutionId, userId: a.userId, campus: ALL_CAMPUSES };` with the comment `// Family reads: services filter to the caller's own/linked students; children may be in different campuses.` |

- [ ] **Step 5: Test helper** (append to `backend/test/fixtures.ts`)

```ts
import type { Actor } from '../src/platform/authz/actor.js';
import { ALL_CAMPUSES } from '../src/platform/db/db.js';

/** A service-level actor in tenant t (Task 2 scopes it to the tenant's Main campus). */
export const actorFor = (t: Tenant, userId: string = t.ownerUserId): Actor => ({
  institutionId: t.institutionId,
  userId,
  campus: ALL_CAMPUSES,
});
```

- [ ] **Step 6: Fix test call sites found by the compiler**

Run: `./node_modules/.bin/tsc --noEmit`
For every error in a test file:
- an object literal `{ institutionId: X.institutionId, userId: Y }` used as an `Actor` (or spread into a scope) → `actorFor(X, Y)` (spread `...actorFor(X, Y)` where extra fields like `all: true` follow);
- `db.withTenant({ tenantId: ... })` → add `campus: ALL_CAMPUSES`.
Repeat until `tsc` reports no errors.

- [ ] **Step 7: Run the whole suite**

Run: `./node_modules/.bin/vitest run`
Expected: all tests pass (438 + 1 new). Nothing reads the settings yet, so behaviour is unchanged.

- [ ] **Step 8: Checkpoint** — report the diff summary to the owner; do not commit.

---

### Task 2: Campuses exist and every request runs in a campus

**Files:**
- Modify: `backend/src/modules/tenancy/infrastructure/schema.ts` (add `campuses`)
- Modify: `backend/src/platform/db/columns.ts`
- Modify: the schema files listed in Step 3, `backend/src/platform/authz/schema.ts`, `backend/src/modules/identity/infrastructure/schema.ts`
- Create: `database/migrations/0011_m8_campuses.sql` (generated, then edited) + its `meta/` snapshot and journal entry
- Create: `backend/src/modules/identity/application/campus-level.ts`
- Modify: `tenancy.service.ts`, `sessions.service.ts`, `platform/authz/access.ts`, `platform/authz/actor.ts`, `people/application/people.service.ts:515-533`, `people/application/members.service.ts:100-103`, `platform/errors/error-codes.ts`, `platform/http/problem.ts`
- Create: `backend/test/campus-tables.ts`, `backend/test/campuses.test.ts`
- Modify: `backend/test/fixtures.ts`, `backend/test/security-hygiene.test.ts`, `backend/src/platform/db/rls.test.ts` (`TENANT_TABLES` gains `'campuses'`)

**Interfaces:**
- Consumes: Task 1 `CampusScope`, `ALL_CAMPUSES`, `tenantCtx`, `actorFor`.
- Produces: `campuses` drizzle table; `campusCol()`, `campusDefaultCol()`, `campusFk(t)`; `TenancyService.campusAccess(institutionId, userId, membershipId): Promise<CampusAccess>` with `CampusAccess = { orgWide: boolean; campuses: { id: string; name: string }[] }`; `TenancyService.accessFor(institutionId, userId, membershipId, campusId: string | null)`; `pickLevel(stored: string | null, access: CampusAccess): { campusId: string | null; orgLevel: boolean }`; `AuthContext.campusId: string | null`, `.orgLevel: boolean`, `.canOrgLevel: boolean`, `.campuses: { id: string; name: string }[]`; `NewSession.activeCampusId?: string | null`; `createInstitution` returns `campusId`; `Tenant.campusId`; error codes `CAMPUS_NOT_SELECTED`, `CAMPUS_NOT_ALLOWED`; test constants `CAMPUS_OWNED`, `ORG_DEFAULT`, `ORG_ONLY`.

- [ ] **Step 1: Table classification** — create `backend/test/campus-tables.ts`

```ts
/** Spec §3.2. Every tenant table is in exactly one list (enforced in rls.test.ts). */
export const CAMPUS_OWNED = [
  'aptitude_ratings', 'assessments', 'attendance', 'book_loans', 'books', 'class_attendance',
  'class_attendance_days', 'class_enrolments', 'class_subjects', 'classes', 'courses',
  'enrollments', 'exam_marks', 'exam_papers', 'exams', 'fee_adjustments', 'fee_payments',
  'fee_vouchers', 'homework', 'homework_submissions', 'incidents', 'notification_deliveries',
  'notifications', 'promotions', 'requisitions', 'results', 'rooms', 'sections',
  'staff_attendance', 'students', 'teacher_remarks', 'timetable_entries',
] as const;

export const ORG_DEFAULT = [
  'academic_sessions', 'announcements', 'aptitude_skills', 'calendar_events', 'comment_bank',
  'fee_structures', 'grade_bands', 'ledger_entries', 'roles', 'subjects', 'terms',
  'timetable_periods',
] as const;

export const ORG_ONLY = [
  'audit_log', 'campuses', 'guardian_links', 'guardians', 'institution_settings',
  'login_identifiers', 'membership_roles', 'memberships', 'role_permissions', 'staff_profiles',
  'subscription_events', 'subscriptions',
] as const;
```

- [ ] **Step 2: Write the failing tests** — create `backend/test/campuses.test.ts`

```ts
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pickLevel } from '../src/modules/identity/application/campus-level.js';
import { CoursesService } from '../src/modules/courses/application/courses.service.js';
import { TenancyService } from '../src/modules/tenancy/application/tenancy.service.js';
import type { AuthContext } from '../src/platform/authz/access.js';
import { actorOf } from '../src/platform/authz/actor.js';
import type { Db } from '../src/platform/db/db.js';
import { CAMPUS_OWNED, ORG_DEFAULT } from './campus-tables.js';
import { actorFor, newDb, seedTenant, type Tenant } from './fixtures.js';

let db: Db;
let A: Tenant;
const platform = <T>(q: ReturnType<typeof sql>) =>
  db.withPlatform({ actor: 'test', action: 'test.read', reason: 'campus test' }, (tx) =>
    tx.execute<T & Record<string, unknown>>(q),
  );

beforeAll(async () => {
  db = newDb();
  A = await seedTenant(db, 'campus');
});
afterAll(() => db.close());

describe('campuses exist', () => {
  it('a new organization gets exactly one active Main campus (platform create and sign-up)', async () => {
    const own = await platform<{ name: string; code: string; status: string }>(
      sql`select name, code, status from campuses where institution_id = ${A.institutionId}`,
    );
    expect(own.rows).toEqual([{ name: 'Main campus', code: 'main', status: 'active' }]);
    expect(own.rows.length).toBe(1);

    const s = await new TenancyService(db).signUpInstitution({
      slug: `su-${Date.now().toString(36)}`,
      legalName: 'Signed Up School',
      type: 'school',
      owner: { email: `su-${Date.now()}@example.test`, displayName: 'Su Owner', password: 'correct horse battery staple' },
    });
    const signed = await platform<{ name: string }>(
      sql`select name from campuses where institution_id = ${s.institutionId}`,
    );
    expect(signed.rows).toEqual([{ name: 'Main campus' }]);
  });

  it('campus columns have the right shape', async () => {
    const cols = await platform<{ table_name: string; is_nullable: string; column_default: string | null }>(sql`
      select table_name, is_nullable, column_default from information_schema.columns
      where table_schema = 'public' and column_name = 'campus_id'`);
    const by = new Map(cols.rows.map((c) => [c.table_name, c]));
    for (const t of CAMPUS_OWNED) {
      expect(by.get(t)?.is_nullable, t).toBe('NO');
      expect(by.get(t)?.column_default, t).toContain('app.campus_id');
    }
    for (const t of ORG_DEFAULT) {
      expect(by.get(t)?.is_nullable, t).toBe('YES');
      expect(by.get(t)?.column_default, t).toContain('app.campus_id');
    }
  });

  it('rows created inside a campus are stamped with it', async () => {
    const c = await new CoursesService(db).create(actorFor(A), { name: 'Stamped' });
    const r = await platform<{ campus_id: string }>(sql`select campus_id from courses where id = ${c.id}`);
    expect(r.rows[0]?.campus_id).toBe(A.campusId);
  });
});

describe('levels', () => {
  const access = (orgWide: boolean, ids: string[]) => ({
    orgWide,
    campuses: ids.map((id) => ({ id, name: id })),
  });

  it('pickLevel: stored choice if allowed, org level only for org-wide with 2+ campuses', () => {
    expect(pickLevel(null, access(true, ['a']))).toEqual({ campusId: 'a', orgLevel: false });
    expect(pickLevel(null, access(true, ['a', 'b']))).toEqual({ campusId: null, orgLevel: true });
    expect(pickLevel('b', access(true, ['a', 'b']))).toEqual({ campusId: 'b', orgLevel: false });
    expect(pickLevel(null, access(false, ['a', 'b']))).toEqual({ campusId: 'a', orgLevel: false });
    // stored campus archived or no longer allowed: silent fall back (Review Focus 2)
    expect(pickLevel('gone', access(false, ['a']))).toEqual({ campusId: 'a', orgLevel: false });
    expect(pickLevel('gone', access(true, ['a', 'b']))).toEqual({ campusId: null, orgLevel: true });
    expect(pickLevel(null, access(false, []))).toEqual({ campusId: null, orgLevel: false });
  });

  it('actorOf refuses a session with no campus and no org level (Review Focus 3)', () => {
    const base = { sessionId: 's', userId: A.ownerUserId, institutionId: A.institutionId, permissions: new Set<string>(), mfaVerified: true, mfaRequired: false, roles: [], mustChangePassword: false, campuses: [], canOrgLevel: false } satisfies Partial<AuthContext>;
    expect(() => actorOf({ ...base, campusId: null, orgLevel: false } as AuthContext)).toThrow(
      expect.objectContaining({ code: 'CAMPUS_NOT_SELECTED' }),
    );
    expect(actorOf({ ...base, campusId: 'c', orgLevel: false } as AuthContext).campus).toEqual({ campusId: 'c' });
    expect(actorOf({ ...base, campusId: null, orgLevel: true } as AuthContext).campus).toEqual({ orgLevel: true });
  });
});
```

- [ ] **Step 3: Schema changes**

`backend/src/modules/tenancy/infrastructure/schema.ts` (after `institutions`; add `unique` is already imported):

```ts
export const campuses = pgTable(
  'campuses',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    institutionId: uuid('institution_id')
      .notNull()
      .references(() => institutions.id),
    name: text('name').notNull(),
    code: text('code').notNull(),
    address: text('address'),
    status: text('status').notNull().default('active'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('campuses_tenant_id_key').on(t.institutionId, t.id),
    unique('campuses_tenant_code_key').on(t.institutionId, t.code),
    check('campuses_status_valid', sql`${t.status} in ('active', 'archived')`),
    check('campuses_code_format', sql`${t.code} ~ '^[a-z0-9][a-z0-9-]{0,30}$'`),
  ],
);
```

`backend/src/platform/db/columns.ts` (add `campuses` to the tenancy import):

```ts
/** The session's active campus (empty at organization level => NULL). Spec §3.3. */
const activeCampus = sql`nullif(current_setting('app.campus_id', true), '')::uuid`;

/** Campus-owned row: always belongs to one campus, stamped from the session. */
export const campusCol = () => uuid('campus_id').notNull().default(activeCampus);
/** Org default (NULL, shared by every campus) or a campus override (set). */
export const campusDefaultCol = () => uuid('campus_id').default(activeCampus);

/** Composite FK: the campus belongs to the SAME institution as the row. */
export const campusFk = (t: { institutionId: unknown; campusId: unknown }) =>
  foreignKey({
    columns: [t.institutionId as never, t.campusId as never],
    foreignColumns: [campuses.institutionId, campuses.id],
  });
```

In every table of `CAMPUS_OWNED` add the column `campusId: campusCol(),` right after `institutionId: tenantCol(),` (or after the institution column the table already has), and add `campusFk(t),` to its constraint callback (add `(t) => [campusFk(t)]` if the table has none). Do the same with `campusDefaultCol()` for every table in `ORG_DEFAULT`. Files and tables:

| File | Campus-owned | Org default |
| ---- | ------------ | ----------- |
| `modules/academics/infrastructure/schema.ts` | sections, classes, class_subjects, class_enrolments, promotions, rooms, timetable_entries, class_attendance, class_attendance_days, staff_attendance | academic_sessions, terms, subjects, timetable_periods, calendar_events |
| `modules/assessments/infrastructure/schema.ts` | assessments, results | |
| `modules/attendance/infrastructure/schema.ts` | attendance | |
| `modules/communications/infrastructure/schema.ts` | notifications, notification_deliveries | announcements |
| `modules/courses/infrastructure/schema.ts` | courses, enrollments | |
| `modules/fees/infrastructure/schema.ts` | fee_vouchers, fee_payments | |
| `modules/finance/infrastructure/schema.ts` | fee_adjustments | fee_structures, ledger_entries |
| `modules/homework/infrastructure/schema.ts` | homework, homework_submissions | |
| `modules/incidents/infrastructure/schema.ts` | incidents | |
| `modules/library/infrastructure/schema.ts` | books, book_loans | |
| `modules/people/infrastructure/schema.ts` | students | |
| `modules/requisitions/infrastructure/schema.ts` | requisitions | |
| `modules/results/infrastructure/schema.ts` | exams, exam_papers, exam_marks, teacher_remarks, aptitude_ratings | grade_bands, comment_bank, aptitude_skills |
| `platform/authz/schema.ts` | | roles |

Also in `platform/authz/schema.ts`, `membershipRoles` gains `campusId: uuid('campus_id'),` (NULL = org-wide; no default) and the FK

```ts
    foreignKey({
      columns: [t.institutionId, t.campusId],
      foreignColumns: [campuses.institutionId, campuses.id],
    }),
```

and in `modules/identity/infrastructure/schema.ts`, `sessions` gains `activeCampusId: uuid('active_campus_id'),` (NULL = default level, see `pickLevel`).

- [ ] **Step 4: Generate the migration**

Run (from `backend/`): `./node_modules/.bin/drizzle-kit generate --name m8_campuses`
Expected: `database/migrations/0011_m8_campuses.sql` plus `meta/0011_snapshot.json` and a journal entry.

- [ ] **Step 5: Hand-edit `0011_m8_campuses.sql`** so existing rows can be backfilled before `NOT NULL`

5a. Make every added `campus_id` column plain nullable (the final default and `NOT NULL` are applied at the end):

```bash
sed -i -E 's/ADD COLUMN "campus_id" uuid DEFAULT nullif\(current_setting\(.app\.campus_id., true\), ..\)::uuid( NOT NULL)?;/ADD COLUMN "campus_id" uuid;/' ../database/migrations/0011_m8_campuses.sql
grep -c 'ADD COLUMN "campus_id" uuid;' ../database/migrations/0011_m8_campuses.sql   # expect 45 (32 + 12 + membership_roles)
```

5b. Append (after all generated statements):

```sql
--> statement-breakpoint
-- Every existing organization gets "Main campus"; all its campus-owned rows move into it; existing
-- non-owner staff role assignments become scoped to it (owners stay org-wide; students/guardians unscoped).
DO $do$
DECLARE
  i record;
  v_campus uuid;
  t text;
  owned text[] := ARRAY['aptitude_ratings', 'assessments', 'attendance', 'book_loans', 'books',
    'class_attendance', 'class_attendance_days', 'class_enrolments', 'class_subjects', 'classes',
    'courses', 'enrollments', 'exam_marks', 'exam_papers', 'exams', 'fee_adjustments',
    'fee_payments', 'fee_vouchers', 'homework', 'homework_submissions', 'incidents',
    'notification_deliveries', 'notifications', 'promotions', 'requisitions', 'results', 'rooms',
    'sections', 'staff_attendance', 'students', 'teacher_remarks', 'timetable_entries'];
BEGIN
  FOR i IN SELECT id FROM institutions LOOP
    PERFORM set_config('app.tenant_id', i.id::text, true);
    INSERT INTO campuses (institution_id, name, code) VALUES (i.id, 'Main campus', 'main')
      RETURNING id INTO v_campus;
    FOREACH t IN ARRAY owned LOOP
      EXECUTE format('UPDATE %I SET campus_id = $1 WHERE institution_id = $2', t) USING v_campus, i.id;
    END LOOP;
    UPDATE membership_roles mr SET campus_id = v_campus
      FROM roles r
      WHERE r.id = mr.role_id AND r.institution_id = mr.institution_id AND mr.institution_id = i.id
        AND r.key NOT IN ('owner', 'student', 'guardian');
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END
$do$;
--> statement-breakpoint
DO $do$
DECLARE
  t text;
  owned text[] := ARRAY['aptitude_ratings', 'assessments', 'attendance', 'book_loans', 'books',
    'class_attendance', 'class_attendance_days', 'class_enrolments', 'class_subjects', 'classes',
    'courses', 'enrollments', 'exam_marks', 'exam_papers', 'exams', 'fee_adjustments',
    'fee_payments', 'fee_vouchers', 'homework', 'homework_submissions', 'incidents',
    'notification_deliveries', 'notifications', 'promotions', 'requisitions', 'results', 'rooms',
    'sections', 'staff_attendance', 'students', 'teacher_remarks', 'timetable_entries'];
  defaults text[] := ARRAY['academic_sessions', 'announcements', 'aptitude_skills',
    'calendar_events', 'comment_bank', 'fee_structures', 'grade_bands', 'ledger_entries', 'roles',
    'subjects', 'terms', 'timetable_periods'];
BEGIN
  FOREACH t IN ARRAY owned || defaults LOOP
    EXECUTE format($q$ALTER TABLE %I ALTER COLUMN campus_id SET DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid$q$, t);
  END LOOP;
  FOREACH t IN ARRAY owned LOOP
    EXECUTE format('ALTER TABLE %I ALTER COLUMN campus_id SET NOT NULL', t);
  END LOOP;
END
$do$;
--> statement-breakpoint
SELECT enable_tenant_rls('campuses');
--> statement-breakpoint
-- Sign-up also creates the organization's first campus (same 8-argument function as 0005, plus one insert).
CREATE OR REPLACE FUNCTION signup_institution(
  p_slug text, p_legal_name text, p_type text, p_email text, p_display_name text,
  p_password_hash text, p_permissions text[], p_teacher_permissions text[]
) RETURNS TABLE (o_institution_id uuid, o_user_id uuid, o_membership_id uuid)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_inst uuid;
  v_user uuid;
  v_role uuid;
  v_teacher uuid;
  v_mem uuid;
BEGIN
  IF EXISTS (SELECT 1 FROM users WHERE email = p_email) THEN
    RAISE EXCEPTION 'email unavailable' USING ERRCODE = 'EDU01';
  END IF;
  IF EXISTS (SELECT 1 FROM institutions WHERE slug = p_slug) THEN
    RAISE EXCEPTION 'school code unavailable' USING ERRCODE = 'EDU02';
  END IF;

  INSERT INTO institutions (slug, legal_name, type, status)
    VALUES (p_slug, p_legal_name, p_type, 'active') RETURNING id INTO v_inst;
  PERFORM set_config('app.tenant_id', v_inst::text, true);
  PERFORM set_config('app.campus_id', '', true);
  INSERT INTO campuses (institution_id, name, code) VALUES (v_inst, 'Main campus', 'main');

  INSERT INTO users (email, display_name) VALUES (p_email, p_display_name) RETURNING id INTO v_user;
  INSERT INTO credentials (user_id, password_hash) VALUES (v_user, p_password_hash);

  INSERT INTO roles (institution_id, key, name, is_system, requires_mfa)
    VALUES (v_inst, 'owner', 'Owner', true, true) RETURNING id INTO v_role;
  INSERT INTO role_permissions (institution_id, role_id, permission_key)
    SELECT v_inst, v_role, unnest(p_permissions);
  INSERT INTO roles (institution_id, key, name, is_system)
    VALUES (v_inst, 'teacher', 'Teacher', true) RETURNING id INTO v_teacher;
  INSERT INTO role_permissions (institution_id, role_id, permission_key)
    SELECT v_inst, v_teacher, unnest(p_teacher_permissions);
  INSERT INTO roles (institution_id, key, name, is_system)
    VALUES (v_inst, 'student', 'Student', true), (v_inst, 'guardian', 'Guardian', true);

  INSERT INTO memberships (institution_id, user_id) VALUES (v_inst, v_user) RETURNING id INTO v_mem;
  INSERT INTO membership_roles (institution_id, membership_id, role_id) VALUES (v_inst, v_mem, v_role);

  INSERT INTO audit_log (institution_id, actor_user_id, action, entity_type, entity_id)
    VALUES (v_inst, v_user, 'institution.signed_up', 'institution', v_inst::text);
  INSERT INTO platform_audit_log (actor, action, reason, target_institution_id)
    VALUES ('self-signup', 'institution.signed_up', 'public organization sign-up', v_inst);

  PERFORM set_config('app.tenant_id', '', true);
  RETURN QUERY SELECT v_inst, v_user, v_mem;
END
$fn$;
```

Before running, open the generated file and confirm: `CREATE TABLE "campuses"` comes before the first `ADD CONSTRAINT ... campuses` foreign key (move the `CREATE TABLE` to the top if not), and no generated line still says `NOT NULL` for `campus_id`.

- [ ] **Step 6: Platform create also makes Main campus** — in `TenancyService.createInstitution`, right after the institution insert:

```ts
        const [campus] = await tx
          .insert(campuses)
          .values({ institutionId: inst.id, name: 'Main campus', code: 'main' })
          .returning({ id: campuses.id });
        if (!campus) throw new Error('campus insert failed');
```

and return `{ institutionId: inst.id, ownerUserId: user.id, ownerMembershipId: membership.id, campusId: campus.id }`. Import `campuses` from `../infrastructure/schema.js`.

- [ ] **Step 7: Campus access, per-campus permissions** — in `TenancyService`:

```ts
export interface CampusAccess {
  /** Holds an org-wide (not student/guardian) role: may work in every campus and at org level. */
  orgWide: boolean;
  /** Active campuses this member may work in, by name. */
  campuses: { id: string; name: string }[];
}
```

```ts
  /** Spec §4.2. Trusted internal read (pinned ALL_CAMPUSES use). */
  campusAccess(institutionId: string, userId: string, membershipId: string): Promise<CampusAccess> {
    return this.db.withTenant(
      { tenantId: institutionId, actorUserId: userId, campus: ALL_CAMPUSES },
      async (tx) => {
        const r = await tx.execute<{ org_wide: boolean; scoped: string[] | null; own: string | null }>(sql`
          select
            coalesce(bool_or(mr.campus_id is null and r.key not in ('student', 'guardian')), false) as org_wide,
            (array_agg(mr.campus_id) filter (where mr.campus_id is not null))::text[] as scoped,
            (select s.campus_id::text from students s where s.user_id = ${userId}) as own
          from membership_roles mr
          join roles r on r.id = mr.role_id and r.institution_id = mr.institution_id
          where mr.membership_id = ${membershipId}`);
        const row = r.rows[0];
        const orgWide = row?.org_wide ?? false;
        const ids = new Set([...(row?.scoped ?? []), ...(row?.own ? [row.own] : [])]);
        const all = await tx.execute<{ id: string; name: string }>(
          sql`select id, name from campuses where status = 'active' order by name`,
        );
        return { orgWide, campuses: all.rows.filter((c) => orgWide || ids.has(c.id)) };
      },
    );
  }
```

Change `accessFor` to take the active campus (null = organization level) and only count roles that apply there. Its signature becomes `accessFor(institutionId: string, userId: string, membershipId: string, campusId: string | null)`, its `withTenant` context gets `campus: ALL_CAMPUSES`, and each of its three queries adds this line to its `where`:

```sql
          and (mr.campus_id is null or mr.campus_id = ${campusId}::uuid)
```

- [ ] **Step 8: `pickLevel`** — create `backend/src/modules/identity/application/campus-level.ts`

```ts
import type { CampusAccess } from '../../tenancy/application/tenancy.service.js';

/**
 * Spec §4.2. The stored choice if still allowed; organization level only for an org-wide member
 * of an organization with 2+ campuses (single-campus organizations see no difference); otherwise
 * the first allowed campus. A member with no campus gets neither (actorOf then refuses).
 */
export function pickLevel(
  stored: string | null,
  access: CampusAccess,
): { campusId: string | null; orgLevel: boolean } {
  if (stored && access.campuses.some((c) => c.id === stored)) {
    return { campusId: stored, orgLevel: false };
  }
  if (access.orgWide && access.campuses.length > 1) return { campusId: null, orgLevel: true };
  return { campusId: access.campuses[0]?.id ?? null, orgLevel: false };
}

/** Whether this member may choose organization level at all. */
export const canUseOrgLevel = (access: CampusAccess): boolean =>
  access.orgWide && access.campuses.length > 1;
```

- [ ] **Step 9: Session carries the level**

`platform/authz/access.ts` — add to `AuthContext`:

```ts
  /** Active campus; null at organization level or when the member has no campus (guardians). */
  campusId: string | null;
  /** True only at organization level (org-wide role, 2+ campuses). */
  orgLevel: boolean;
  /** Whether POST /auth/scope may choose organization level. */
  canOrgLevel: boolean;
  /** Campuses this member may switch into. */
  campuses: { id: string; name: string }[];
```

`sessions.service.ts`:
- `NewSession` gains `activeCampusId?: string | null;` and `create()` writes `activeCampusId: input.activeCampusId ?? null`.
- In `resolve()`, the initial `ctx` gets `campusId: null, orgLevel: false, canOrgLevel: false, campuses: []`.
- Replace the `const access = await this.tenancy.accessFor(...)` block with:

```ts
      const campusAccess = await this.tenancy.campusAccess(
        session.activeInstitutionId,
        session.userId,
        session.membershipId,
      );
      const level = pickLevel(session.activeCampusId, campusAccess);
      const access = await this.tenancy.accessFor(
        session.activeInstitutionId,
        session.userId,
        session.membershipId,
        level.campusId,
      );
```

and add to the `ctx = { ...ctx, ... }` object: `campusId: level.campusId, orgLevel: level.orgLevel, canOrgLevel: canUseOrgLevel(campusAccess), campuses: campusAccess.campuses,`.

`platform/authz/actor.ts` — `actorOf` becomes:

```ts
export function actorOf(a: AuthContext): Actor {
  if (!a.institutionId) throw new AppError('TENANT_NOT_SELECTED');
  const campus: CampusScope | null = a.orgLevel
    ? ALL_CAMPUSES
    : a.campusId
      ? { campusId: a.campusId }
      : null;
  if (!campus) throw new AppError('CAMPUS_NOT_SELECTED');
  return { institutionId: a.institutionId, userId: a.userId, campus };
}
```

- [ ] **Step 10: Error codes and pg mapping**

`platform/errors/error-codes.ts`, next to the `TENANT_*` entries:

```ts
  CAMPUS_NOT_SELECTED: { status: 403, title: 'Choose a campus before doing this' },
  CAMPUS_NOT_ALLOWED: { status: 403, title: 'You do not have access to that campus' },
```

`docs/api-errors.md`, next to the `TENANT_*` rows:

```md
| `CAMPUS_NOT_SELECTED` | 403 | Choose a campus before doing this |
| `CAMPUS_NOT_ALLOWED` | 403 | You do not have access to that campus |
```

`platform/http/problem.ts` — add the constants and a column reader next to `pgCode`, and two branches before the `PG_UNIQUE_VIOLATION` branch:

```ts
const PG_NOT_NULL_VIOLATION = '23502';
const PG_RLS_VIOLATION = '42501';

function pgColumn(err: unknown): string | undefined {
  for (let e: unknown = err; e; e = (e as { cause?: unknown }).cause) {
    const c = (e as { column?: unknown }).column;
    if (typeof c === 'string') return c;
  }
  return undefined;
}
```

```ts
    } else if (pgCode(err) === PG_NOT_NULL_VIOLATION && pgColumn(err) === 'campus_id') {
      // A campus-owned row created at organization level (spec §3.3, fail closed).
      body = problem('CAMPUS_NOT_SELECTED', undefined, requestId);
    } else if (pgCode(err) === PG_RLS_VIOLATION) {
      body = problem('AUTHZ_PERMISSION_DENIED', undefined, requestId);
```

- [ ] **Step 11: Staff role assignments are campus-scoped**

`people.service.ts` `createMembership` — replace the `membershipRoles` insert with:

```ts
    await tx.insert(membershipRoles).values({
      institutionId: a.institutionId,
      membershipId: m.id,
      roleId: role.id,
      campusId: assignmentCampus(a, roleKey),
    });
```

and add at the bottom of the file (exported, also used by `members.service.ts`):

```ts
/**
 * Students and guardians are org-level members (their campus comes from the student record);
 * staff roles are given in the campus the administrator is working in. At organization level a
 * campus must be chosen first (Slice 2 adds a campus picker).
 */
export function assignmentCampus(a: Actor, roleKey: string): string | null {
  if (roleKey === 'student' || roleKey === 'guardian') return null;
  if ('campusId' in a.campus) return a.campus.campusId;
  throw new AppError('CAMPUS_NOT_SELECTED');
}
```

`members.service.ts` `assignRole` — the insert values get `campusId: assignmentCampus(a, role.key),` (import from `./people.service.js`).

- [ ] **Step 12: Fixtures and inventories**

`backend/test/fixtures.ts`: `Tenant` gains `campusId: string`; `seedTenant` returns `campusId: r.campusId`; `actorFor` returns `campus: { campusId: t.campusId }` (drop the `ALL_CAMPUSES` import if unused). `addMember`'s `membershipRoles` insert stays unscoped (org-wide custom role), which is correct for those tests.

`backend/src/platform/db/rls.test.ts`: add `'campuses'` to `TENANT_TABLES` (alphabetical).

`backend/test/security-hygiene.test.ts`: add

```ts
  it('ALL_CAMPUSES is used only in the pinned trusted places', () => {
    const ALLOWED = new Set([
      'src/platform/db/db.ts',
      'src/platform/authz/actor.ts',
      'src/modules/me/http/me.controller.ts',
      'src/modules/identity/http/auth.controller.ts',
      'src/modules/identity/application/auth.service.ts',
      'src/modules/identity/application/mfa.service.ts',
      'src/modules/tenancy/application/tenancy.service.ts',
    ]);
    const backend = join(root, 'backend');
    const hits = execSync('grep -rl "ALL_CAMPUSES" src --include=*.ts', { cwd: backend })
      .toString()
      .trim()
      .split('\n')
      .filter((f) => !f.endsWith('.test.ts'));
    for (const f of hits) expect(ALLOWED, `${f} uses ALL_CAMPUSES`).toContain(f);
  });
```

(import `execSync` from `node:child_process` and reuse the file's `root`/`join`.)

- [ ] **Step 13: Run the new tests, then the suite**

Run: `./node_modules/.bin/tsc --noEmit && ./node_modules/.bin/vitest run test/campuses.test.ts`
Expected: PASS.
Run: `./node_modules/.bin/vitest run`
Expected: all pass. If a test fails with `CAMPUS_NOT_SELECTED`, it built an actor or session at org level for a write: switch it to `actorFor(t)`.

- [ ] **Step 14: Checkpoint** — report; do not commit.

---

### Task 3: The database campus rule

**Files:**
- Create: `database/migrations/0012_m8_campus_rls.sql` (via `drizzle-kit generate --custom`)
- Modify: `backend/src/platform/db/rls.test.ts`

**Interfaces:**
- Consumes: Task 2 columns, `CAMPUS_OWNED` / `ORG_DEFAULT` / `ORG_ONLY`, `Tenant.campusId`, `actorFor`.
- Produces: policies `campus_all` (campus-owned) and `campus_read` / `campus_insert` / `campus_update` / `campus_delete` (org default), all `RESTRICTIVE TO app_runtime`.

- [ ] **Step 1: Write the failing tests** (append to `rls.test.ts`; import `CAMPUS_OWNED, ORG_DEFAULT, ORG_ONLY` from `'../../../test/campus-tables.js'`, `ALL_CAMPUSES` from `'./db.js'`; `pg`, `errText`, `failsWith`, `A`, `B`, `db` and `TENANT_TABLES` already exist in that file)

```ts
describe('campus inventory (every tenant table is classified and carries the right policies)', () => {
  it('classification covers every tenant table exactly once', () => {
    const all = [...CAMPUS_OWNED, ...ORG_DEFAULT, ...ORG_ONLY];
    expect(new Set(all).size).toBe(all.length);
    expect([...all].sort()).toEqual([...TENANT_TABLES].sort());
  });

  it('policies match the classification', async () => {
    const r = await db.withPlatform({ actor: 'test', action: 'test.read', reason: 'inventory' }, (tx) =>
      tx.execute<{ tablename: string; policyname: string; permissive: string; roles: string[] }>(sql`
        select tablename, policyname, permissive, roles::text[] as roles from pg_policies
        where schemaname = 'public' and policyname like 'campus_%'`),
    );
    const names = (t: string) => r.rows.filter((p) => p.tablename === t).map((p) => p.policyname).sort();
    for (const p of r.rows) {
      expect(p.permissive, p.policyname).toBe('RESTRICTIVE');
      expect(p.roles, p.policyname).toEqual(['app_runtime']);
    }
    for (const t of CAMPUS_OWNED) expect(names(t), t).toEqual(['campus_all']);
    for (const t of ORG_DEFAULT)
      expect(names(t), t).toEqual(['campus_delete', 'campus_insert', 'campus_read', 'campus_update']);
    for (const t of ORG_ONLY) expect(names(t), t).toEqual([]);
  });
});

describe('campus isolation inside one organization (generic, every campus-owned table)', () => {
  let A2: string;
  const migrator = () => new pg.Client({ connectionString: process.env.TEST_MIGRATOR_DATABASE_URL });
  // The migrator owns the tables: not bound by the runtime-only campus policies or append-only revokes.
  const moveAll = async (table: string, to: string) => {
    const c = migrator();
    await c.connect();
    try {
      await c.query('begin');
      await c.query(`select set_config('app.tenant_id', $1, true)`, [A.institutionId]);
      await c.query(`update "${table}" set campus_id = $1 where institution_id = $2`, [to, A.institutionId]);
      await c.query('commit');
    } finally {
      await c.end();
    }
  };
  const inCampus = (campusId: string) => ({ tenantId: A.institutionId, campus: { campusId } });
  const count = (ctx: Parameters<Db['withTenant']>[0], t: string) =>
    db.withTenant(ctx, async (tx) =>
      Number((await tx.execute<{ n: number }>(sql`select count(*)::int as n from ${sql.raw(`"${t}"`)}`)).rows[0]?.n),
    );

  beforeAll(async () => {
    const [c] = (
      await db.withPlatform({ actor: 'test', action: 'test.campus', reason: 'fixture' }, (tx) =>
        tx.execute<{ id: string }>(
          sql`insert into campuses (institution_id, name, code) values (${A.institutionId}, 'Second', 'second') returning id`,
        ),
      )
    ).rows;
    A2 = (c as { id: string }).id;
  });

  for (const table of CAMPUS_OWNED) {
    it(`${table}: another campus's rows are invisible and untouchable`, async () => {
      const before = await count({ tenantId: A.institutionId, campus: ALL_CAMPUSES }, table);
      expect(before, 'fixture seeds rows in every campus-owned table').toBeGreaterThan(0);
      await moveAll(table, A2);
      try {
        expect(await count(inCampus(A.campusId), table)).toBe(0);
        expect(await count(inCampus(A2), table)).toBe(before);
        expect(await count({ tenantId: A.institutionId, campus: ALL_CAMPUSES }, table)).toBe(before);
        expect(await count({ tenantId: B.institutionId, campus: ALL_CAMPUSES }, table)).toBeGreaterThan(0);
        // Writes from the other campus touch nothing. Append-only tables (fee_payments,
        // fee_adjustments, promotions) refuse UPDATE/DELETE outright: "permission denied" also passes.
        const t = sql.raw(`"${table}"`);
        const del = await db
          .withTenant(inCampus(A.campusId), (tx) => tx.execute(sql`delete from ${t} where campus_id = ${A2}`))
          .then((r) => r.rowCount, (e) => errText(e));
        expect(del === 0 || /permission denied/.test(String(del)), String(del)).toBe(true);
        // A campus cannot push its rows into another campus.
        await failsWith(
          db.withTenant(inCampus(A2), (tx) => tx.execute(sql`update ${t} set campus_id = ${A.campusId}`)),
          /row-level security|permission denied/,
        );
      } finally {
        await moveAll(table, A.campusId);
      }
    });
  }

  it('org defaults: shared rows readable everywhere, writable only at org level; overrides stay in their campus', async () => {
    const orgLevel = { tenantId: A.institutionId, campus: ALL_CAMPUSES };
    await db.withTenant(orgLevel, (tx) =>
      tx.execute(sql`insert into rooms (institution_id, campus_id, name) values (${A.institutionId}, ${A2}, 'Org-level made room')`),
    );
    const shared = (
      await db.withTenant(orgLevel, (tx) =>
        tx.execute<{ id: string }>(sql`insert into subjects (institution_id, name) values (${A.institutionId}, 'Shared Subject') returning id`),
      )
    ).rows[0]?.id;
    const seen = (ctx: Parameters<Db['withTenant']>[0]) =>
      db.withTenant(ctx, async (tx) =>
        (await tx.execute<{ name: string }>(sql`select name from subjects where name like '%Subject%' order by name`)).rows.map((r) => r.name),
      );
    expect(await seen(inCampus(A2))).toContain('Shared Subject');
    const upd = await db.withTenant(inCampus(A2), (tx) => tx.execute(sql`update subjects set name = 'Hijacked' where id = ${shared}`));
    expect(upd.rowCount).toBe(0);
    await db.withTenant(inCampus(A2), (tx) =>
      tx.execute(sql`insert into subjects (institution_id, name) values (${A.institutionId}, 'A2 Override Subject')`),
    );
    expect(await seen(inCampus(A2))).toContain('A2 Override Subject');
    expect(await seen(inCampus(A.campusId))).not.toContain('A2 Override Subject');
    expect(await seen(orgLevel)).toEqual(expect.arrayContaining(['Shared Subject', 'A2 Override Subject']));
    await failsWith(
      db.withTenant(inCampus(A2), (tx) =>
        tx.execute(sql`insert into subjects (institution_id, campus_id, name) values (${A.institutionId}, ${A.campusId}, 'Planted')`),
      ),
      /row-level security/,
    );
  });

  it('a campus-owned insert at organization level without a campus fails closed', async () => {
    await failsWith(
      db.withTenant({ tenantId: A.institutionId, campus: ALL_CAMPUSES }, (tx) =>
        tx.execute(sql`insert into rooms (institution_id, name) values (${A.institutionId}, 'Nowhere')`),
      ),
      /campus_id/,
    );
  });
});
```

Also update the file's existing generic tenant checks: every `db.withTenant({ tenantId: ... })` there gets `campus: ALL_CAMPUSES` (Task 1 already did this if `tsc` flagged them).

- [ ] **Step 2: Run to verify they fail**

Run: `./node_modules/.bin/vitest run src/platform/db/rls.test.ts`
Expected: FAIL (no `campus_*` policies; other campus rows visible).

- [ ] **Step 3: Create the migration**

Run: `./node_modules/.bin/drizzle-kit generate --custom --name m8_campus_rls`, then put this in the generated `0012_m8_campus_rls.sql`:

```sql
-- Campus isolation inside one organization (spec §4.3). RESTRICTIVE + TO app_runtime: these only
-- ever narrow tenant_isolation, and the audited platform role and the migrator are unaffected.
-- Inside a campus: app.campus_id = that campus. Organization level: app.org_level = 'on'.
CREATE FUNCTION enable_campus_rls(tbl regclass, org_default boolean) RETURNS void LANGUAGE plpgsql AS $fn$
DECLARE
  here text := $$campus_id = nullif(current_setting('app.campus_id', true), '')::uuid$$;
  org text := $$current_setting('app.org_level', true) = 'on'$$;
BEGIN
  IF org_default THEN
    EXECUTE format('CREATE POLICY campus_read ON %s AS RESTRICTIVE FOR SELECT TO app_runtime USING (campus_id IS NULL OR %s OR %s)', tbl, org, here);
    EXECUTE format('CREATE POLICY campus_insert ON %s AS RESTRICTIVE FOR INSERT TO app_runtime WITH CHECK (%s OR %s)', tbl, org, here);
    EXECUTE format('CREATE POLICY campus_update ON %s AS RESTRICTIVE FOR UPDATE TO app_runtime USING (%s OR %s) WITH CHECK (%s OR %s)', tbl, org, here, org, here);
    EXECUTE format('CREATE POLICY campus_delete ON %s AS RESTRICTIVE FOR DELETE TO app_runtime USING (%s OR %s)', tbl, org, here);
  ELSE
    EXECUTE format('CREATE POLICY campus_all ON %s AS RESTRICTIVE FOR ALL TO app_runtime USING (%s OR %s) WITH CHECK (%s OR %s)', tbl, org, here, org, here);
  END IF;
END
$fn$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION enable_campus_rls(regclass, boolean) FROM PUBLIC;
--> statement-breakpoint
SELECT enable_campus_rls(t::regclass, false) FROM unnest(ARRAY['aptitude_ratings', 'assessments',
  'attendance', 'book_loans', 'books', 'class_attendance', 'class_attendance_days',
  'class_enrolments', 'class_subjects', 'classes', 'courses', 'enrollments', 'exam_marks',
  'exam_papers', 'exams', 'fee_adjustments', 'fee_payments', 'fee_vouchers', 'homework',
  'homework_submissions', 'incidents', 'notification_deliveries', 'notifications', 'promotions',
  'requisitions', 'results', 'rooms', 'sections', 'staff_attendance', 'students',
  'teacher_remarks', 'timetable_entries']) AS t;
--> statement-breakpoint
SELECT enable_campus_rls(t::regclass, true) FROM unnest(ARRAY['academic_sessions',
  'announcements', 'aptitude_skills', 'calendar_events', 'comment_bank', 'fee_structures',
  'grade_bands', 'ledger_entries', 'roles', 'subjects', 'terms', 'timetable_periods']) AS t;
```

- [ ] **Step 4: Run the RLS tests, then the suite**

Run: `./node_modules/.bin/vitest run src/platform/db/rls.test.ts`
Expected: PASS. If a `CAMPUS_OWNED` table fails "fixture seeds rows", extend the existing `beforeAll` seeding in `rls.test.ts` for that table (it already seeds every tenant table; a new failure means a seed runs at org level and must use `actorFor`).
Run: `./node_modules/.bin/vitest run`
Expected: all pass.

- [ ] **Step 5: Checkpoint** — report; do not commit.

---

### Task 4: Switching level over HTTP

**Files:**
- Modify: `backend/src/modules/identity/application/auth.service.ts` (add `switchCampus`; carry the level through `changePassword` / `rotateAfterMfa`)
- Modify: `backend/src/modules/identity/http/auth.controller.ts` (`POST /auth/scope`, `/auth/me` fields)
- Modify: `backend/test/fixtures.ts` (`addCampus`)
- Test: `backend/test/campuses.test.ts`

**Interfaces:**
- Consumes: Task 2 `campusAccess`, `canUseOrgLevel`, `AuthContext` campus fields, `NewSession.activeCampusId`.
- Produces: `POST /v1/auth/scope { campusId: uuid | null } → 200 { campusId }`; `GET /v1/auth/me` adds `campus: {id,name} | null`, `campuses: {id,name}[]`, `orgLevel: boolean`, `canOrgLevel: boolean`; fixture `addCampus(db, t, name): Promise<string>`.

- [ ] **Step 1: Fixture** (append to `backend/test/fixtures.ts`)

```ts
/** A second (third, ...) campus in tenant t, created through the audited platform role. */
export async function addCampus(db: Db, t: Tenant, name: string): Promise<string> {
  const code = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 30);
  const r = await db.withPlatform({ actor: 'test-suite', action: 'test.add_campus', reason: 'fixture' }, (tx) =>
    tx.execute<{ id: string }>(
      sql`insert into campuses (institution_id, name, code) values (${t.institutionId}, ${name}, ${code}) returning id`,
    ),
  );
  return must(r.rows[0], 'campus').id;
}
```

- [ ] **Step 2: Write the failing HTTP tests** (append to `backend/test/campuses.test.ts`; add imports `closeApp, createApp` from `'../src/app.js'`, `PeopleService` from `'../src/modules/people/application/people.service.js'`, `SecretBox` from `'../src/platform/crypto/secretbox.js'`, `addCampus, PASSWORD, TEST_ENCRYPTION_KEY, testEnv` from `'./fixtures.js'`, and `memberships` from `'../src/modules/tenancy/infrastructure/schema.js'`, `eq` from `'drizzle-orm'`)

```ts
describe('switching level over HTTP', () => {
  let app: Awaited<ReturnType<typeof createApp>>;
  let M: Tenant; // multi-campus organization
  let north: string;
  const ORIGIN = { origin: 'http://localhost:3000' };
  const json = { ...ORIGIN, 'content-type': 'application/json' };
  const login = async (payload: Record<string, unknown>) => {
    const res = await app.inject({ method: 'POST', url: '/v1/auth/login', headers: json, payload });
    const c = res.cookies.find((x) => x.name === 'edura_session');
    return c ? `edura_session=${c.value}` : '';
  };
  const call = (method: 'GET' | 'POST', url: string, cookie: string, payload?: unknown) =>
    app.inject({ method, url, headers: { cookie, ...(payload === undefined ? ORIGIN : json) }, payload: payload as never });
  const scope = async (cookie: string, campusId: string | null) => {
    const res = await call('POST', '/v1/auth/scope', cookie, { campusId });
    const c = res.cookies.find((x) => x.name === 'edura_session');
    return { res, cookie: c ? `edura_session=${c.value}` : cookie };
  };

  beforeAll(async () => {
    app = await createApp(testEnv());
    await app.getHttpAdapter().getInstance().ready();
    M = await seedTenant(db, 'multi');
    north = await addCampus(db, M, 'North Campus');
  });
  afterAll(() => closeApp(app));

  it('a single-campus owner lands inside Main campus and cannot choose org level', async () => {
    const c = await login({ email: A.ownerEmail, password: PASSWORD });
    const me = (await call('GET', '/v1/auth/me', c)).json();
    expect(me).toMatchObject({ campus: { id: A.campusId, name: 'Main campus' }, orgLevel: false, canOrgLevel: false });
    expect((await scope(c, null)).res.json().code).toBe('CAMPUS_NOT_ALLOWED');
  });

  it('a multi-campus owner lands at org level, must pick a campus to create, and sees every campus from org level', async () => {
    const org = await login({ email: M.ownerEmail, password: PASSWORD });
    expect((await call('GET', '/v1/auth/me', org)).json()).toMatchObject({ campus: null, orgLevel: true, canOrgLevel: true });
    // Review Focus 1: a create at org level gets a clear code, not a 500.
    const nowhere = await call('POST', '/v1/courses', org, { name: 'Nowhere course' });
    expect(nowhere.statusCode).toBe(403);
    expect(nowhere.json().code).toBe('CAMPUS_NOT_SELECTED');

    const inNorth = await scope(org, north);
    expect(inNorth.res.statusCode).toBe(200);
    expect((await call('GET', '/v1/auth/me', org)).statusCode).toBe(401); // old token revoked
    expect((await call('GET', '/v1/auth/me', inNorth.cookie)).json().campus).toEqual({ id: north, name: 'North Campus' });
    expect((await call('POST', '/v1/courses', inNorth.cookie, { name: 'North course' })).statusCode).toBe(201);

    const inMain = await scope(inNorth.cookie, M.campusId);
    expect((await call('POST', '/v1/courses', inMain.cookie, { name: 'Main course' })).statusCode).toBe(201);
    const mainList = (await call('GET', '/v1/courses', inMain.cookie)).json() as { name: string }[];
    expect(mainList.map((c) => c.name)).toContain('Main course');
    expect(mainList.map((c) => c.name)).not.toContain('North course');

    // Review Focus 4: org level lists every campus.
    const back = await scope(inMain.cookie, null);
    const all = (await call('GET', '/v1/courses', back.cookie)).json() as { name: string }[];
    expect(all.map((c) => c.name)).toEqual(expect.arrayContaining(['Main course', 'North course']));
  });

  it('a teacher stays in their campus: other campuses, org level and other organizations are refused', async () => {
    const people = new PeopleService(db, new SecretBox(TEST_ENCRYPTION_KEY));
    const t = await people.addTeacher(actorFor(M), { name: 'Main Teacher', email: `mt-${Date.now()}@example.test` });
    const c = await login({ email: t.email, password: t.tempPassword });
    // temporary password: change it first
    const changed = await call('POST', '/v1/auth/change-password', c, { currentPassword: t.tempPassword, newPassword: PASSWORD });
    const cookie = changed.cookies.find((x) => x.name === 'edura_session');
    const tc = cookie ? `edura_session=${cookie.value}` : c;
    expect((await call('GET', '/v1/auth/me', tc)).json()).toMatchObject({
      campus: { id: M.campusId },
      campuses: [{ id: M.campusId, name: 'Main campus' }],
      orgLevel: false,
      canOrgLevel: false,
    });
    for (const target of [north, null, A.campusId]) {
      const r = await scope(tc, target);
      expect(r.res.statusCode, String(target)).toBe(403);
      expect(r.res.json().code).toBe('CAMPUS_NOT_ALLOWED');
    }
  });

  it('a student lands in their own campus (Review Focus 5)', async () => {
    const people = new PeopleService(db, new SecretBox(TEST_ENCRYPTION_KEY));
    const s = await people.addStudent(actorFor(M), {
      name: 'North Kid',
      username: `nk${Date.now().toString(36)}`,
      guardian: { name: 'NK Parent', email: `nkp-${Date.now()}@example.test`, phone: '+923001234567' },
    });
    await db.withPlatform({ actor: 't', action: 't', reason: 'activate' }, (tx) =>
      tx.update(memberships).set({ status: 'active' }).where(eq(memberships.id, s.membershipId)),
    );
    const c = await login({ school: M.slug, username: s.username, password: s.tempPassword });
    expect((await call('GET', '/v1/auth/me', c)).json().campus).toEqual({ id: M.campusId, name: 'Main campus' });
  });
});
```

(Use `must` from `./fixtures.js` if the file does not import it yet.)

- [ ] **Step 3: Run to verify they fail**

Run: `./node_modules/.bin/vitest run test/campuses.test.ts`
Expected: FAIL (`/v1/auth/scope` is 404; `me.campus` undefined).

- [ ] **Step 4: Implement `switchCampus`** in `auth.service.ts` (import `canUseOrgLevel` from `./campus-level.js`, `AuthContext` type from `../../../platform/authz/access.js`):

```ts
  /** Spec §4.2: choose a campus (or organization level); validated here, session rotated. */
  async switchCampus(auth: AuthContext, campusId: string | null, meta: ClientMeta) {
    if (!auth.institutionId || !auth.membershipId) throw new AppError('TENANT_NOT_SELECTED');
    const access = await this.tenancy.campusAccess(auth.institutionId, auth.userId, auth.membershipId);
    const allowed =
      campusId === null ? canUseOrgLevel(access) : access.campuses.some((c) => c.id === campusId);
    if (!allowed) throw new AppError('CAMPUS_NOT_ALLOWED');
    const session = await this.sessions.create({
      userId: auth.userId,
      institutionId: auth.institutionId,
      membershipId: auth.membershipId,
      activeCampusId: campusId,
      mfaVerifiedAt: auth.mfaVerified ? new Date() : undefined,
      ...meta,
    });
    await this.sessions.revoke(auth.sessionId, 'switched_campus');
    return session;
  }
```

In `changePassword` and `rotateAfterMfa`, add `campusId?: string | null` to the `auth` parameter type and pass `activeCampusId: auth.campusId ?? null` to `sessions.create`, so a password change or MFA enrolment keeps the member where they were.

- [ ] **Step 5: Controller** — in `auth.controller.ts`:

```ts
const scopeBody = z.object({ campusId: z.string().uuid().nullable() });
```

```ts
  @SessionOnly()
  @Post('scope')
  @HttpCode(200)
  async scope(
    @Auth() auth: AuthContext,
    @Body() raw: unknown,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const { campusId } = scopeBody.parse(raw);
    const r = await this.auth.switchCampus(auth, campusId, {
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });
    this.setCookie(reply, r.token);
    return { campusId };
  }
```

and in `me()` add to the returned object:

```ts
      campus: auth.campuses.find((c) => c.id === auth.campusId) ?? null,
      campuses: auth.campuses,
      orgLevel: auth.orgLevel,
      canOrgLevel: auth.canOrgLevel,
```

- [ ] **Step 6: Run the tests, then the suite**

Run: `./node_modules/.bin/vitest run test/campuses.test.ts test/security.test.ts`
Expected: PASS (the route sweep in `security.test.ts` must show `POST /v1/auth/scope` answering 401 without a session; the pinned public-route list is unchanged).
Run: `./node_modules/.bin/vitest run`
Expected: all pass.

- [ ] **Step 7: Checkpoint** — report; do not commit.

---

### Task 5: Campus switcher in the web app

**Files:**
- Modify: `frontend/web/lib/session.ts` (`Session` fields)
- Create: `frontend/web/app/(app)/campus-switch.tsx`
- Modify: `frontend/web/app/(app)/topbar.tsx`, `frontend/web/app/(app)/layout.tsx`, `frontend/web/lib/client.ts`, `frontend/web/app/globals.css`

**Interfaces:**
- Consumes: Task 4 `/auth/me` fields and `POST /auth/scope`.
- Produces: `<CampusSwitch campus campuses canOrgLevel />`.

- [ ] **Step 1: Session type** — in `lib/session.ts` `Session` add:

```ts
  campus: { id: string; name: string } | null;
  campuses: { id: string; name: string }[];
  orgLevel: boolean;
  canOrgLevel: boolean;
```

- [ ] **Step 2: The switcher** — create `frontend/web/app/(app)/campus-switch.tsx`

```tsx
'use client';

import { useState } from 'react';
import { messageFor, send } from '../../lib/client';

const ORG = 'org';

/** Top-bar level picker. The backend validates every switch; this only asks. */
export function CampusSwitch({
  campus,
  campuses,
  canOrgLevel,
}: {
  campus: { id: string; name: string } | null;
  campuses: { id: string; name: string }[];
  canOrgLevel: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!canOrgLevel && campuses.length < 2) {
    return campus ? <span className="campus-name">{campus.name}</span> : null;
  }
  const change = async (value: string) => {
    setBusy(true);
    setError(null);
    const r = await send('POST', '/auth/scope', { campusId: value === ORG ? null : value });
    if (r.ok) window.location.assign('/dashboard');
    else {
      setBusy(false);
      setError(messageFor(r.data.code));
    }
  };
  return (
    <label className="campus-switch">
      <span className="sr-only">Working in</span>
      <select value={campus?.id ?? ORG} disabled={busy} onChange={(e) => change(e.target.value)}>
        {canOrgLevel && <option value={ORG}>Whole organization</option>}
        {campuses.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </select>
      {error && <small role="alert">{error}</small>}
    </label>
  );
}
```

- [ ] **Step 3: Wire it in** — `topbar.tsx`: add props `campus`, `campuses`, `canOrgLevel` (same types) and render `<CampusSwitch campus={campus} campuses={campuses} canOrgLevel={canOrgLevel} />` inside `.who`, directly under the `<small title={institution}>` line. `layout.tsx`: pass `campus={session.campus} campuses={session.campuses} canOrgLevel={session.canOrgLevel}` to `<Topbar>`.

`lib/client.ts` `COMMON` gains:

```ts
  CAMPUS_NOT_SELECTED:
    'Choose a campus first: pick one from the menu at the top, then try again.',
  CAMPUS_NOT_ALLOWED: 'You do not have access to that campus.',
```

`globals.css` (near the `.topbar-user` rules):

```css
.campus-switch select {
  max-width: 180px;
  padding: 2px 6px;
  font-size: 0.8125rem;
  color: var(--text);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius);
}
.campus-name {
  font-size: 0.8125rem;
  color: var(--muted);
}
```

- [ ] **Step 4: Verify**

Run: `cd frontend/web && npx tsc --noEmit` → no errors.
Manual (dev servers running, API on the port in the web server's `API_ORIGIN`): sign in as `owner@alpha.test` → top bar shows "Main campus" with no menu. Add a second campus to `alpha-school` with the platform role:

```bash
cd backend && ./node_modules/.bin/tsx --env-file-if-exists=../.env -e "
import('pg').then(async ({ default: pg }) => {
  const c = new pg.Client({ connectionString: process.env.PLATFORM_DATABASE_URL });
  await c.connect();
  await c.query(\"insert into campuses (institution_id, name, code) select id, 'North Campus', 'north' from institutions where slug = 'alpha-school'\");
  await c.end();
});"
```

then sign in again → menu shows "Whole organization", "Main campus", the new campus; choosing a campus reloads the dashboard inside it; at "Whole organization", adding a course shows the "Choose a campus first" message.

- [ ] **Step 5: Checkpoint** — report; do not commit.

---

### Task 6: Documentation and full verification

**Files:**
- Modify: `docs/superpowers/specs/2026-11-07-multi-campus-design.md` (fold in the five clarifications listed under Global Constraints)
- Modify: `docs/security-audit.md` (new "Review 2026-11-07 (campuses)" rows: campus rule, scope switch, fail-closed stamping, pinned `ALL_CAMPUSES`, residual: `app.campus_id`/`app.org_level` settable by runtime SQL like `app.tenant_id`)
- Modify: `docs/database-design.md` §2.1/§2.2 (campuses columns as built; `membership_roles.campus_id`; `sessions.active_campus_id`)

- [ ] **Step 1: Update the three docs** with the content above (spec §4.3 now reads `app.campus_id` + `app.org_level`; §4.2 landing rule; §7 notes Slice 2 deferrals).

- [ ] **Step 2: Full verification**

Run (from `backend/`): `./node_modules/.bin/tsc --noEmit && ./node_modules/.bin/vitest run`
Expected: all test files pass (count = previous 438 + the new campus, inventory, isolation and hygiene tests).
Run (repo root): `./node_modules/.bin/biome check backend/src backend/test frontend/web/app frontend/web/lib`
Expected: no errors.
Run: `cd frontend/web && npx tsc --noEmit`
Expected: no errors.

- [ ] **Step 3: Apply to the local dev database**

Run (from `backend/`, dev DB running): `./node_modules/.bin/tsx --env-file-if-exists=../.env src/platform/db/migrate.ts`
Expected: "migrations applied"; `alpha-school` and `beta-college` each have one "Main campus".

- [ ] **Step 4: Report to the owner** (phase report: Implemented / Testing / Security / Remaining / Next = Slice 2 plan). Ask before any commit.
