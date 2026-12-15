# School OS foundations: contracts for Stages 2-10

Written by Stage 1. Everything here is **built and covered by a passing test** (the test file is named in each section). Signatures are stable: from the `CONTRACT-STABLE` marker on, Stage 1 only adds, never renames or changes. Paths are under `backend/src/platform/` unless they start with `frontend/` or `database/`.

If a section says "not yet", do not build against it.

## 0. Rules for using this

- **Extension is by registration.** You never edit Stage 1 files to add an approval kind or a job kind. You add `backend/src/modules/<your-module>/register.ts` (section 1).
- Kinds are **plain strings** checked at runtime against the registry (`'fee_refund'`, `'hr.leave_balance_roll'`). There is no shared union type to extend.
- **Money** is integer paisa (`amount_minor bigint` in tables, `number` when it fits in the app), rates are basis points (bps), percentages go through `pct()` (section 4).
- **Dates and times** from `tx.execute(sql...)` come back as **strings** for `timestamptz` (drizzle raw execute does not build `Date`). Use `iso(v)` / `isoOrNull(v)` from `platform/db/iso.ts` before `.toISOString()` or sending to a client.
- Every new table needs RLS (`enable_tenant_rls`, plus `enable_campus_rls` for campus data), as in migration `0059_os1_foundations.sql`.

## 1. Registration: `modules/<name>/register.ts`

`loadRegistrations()` (`platform/registrations.ts`) imports `platform/approvals/register.ts` first, then every `modules/<name>/register.(ts|js)` in alphabetical order. The API calls it in `createApp()` and the worker calls it at start, so a kind or handler registered there exists in **both** processes. Safe to call twice. A duplicate kind with a different definition throws at boot (never at request time).

```ts
// backend/src/modules/fees/register.ts
import { registerApprovalKind } from '../../platform/approvals/registry.js';
import { registerJobHandler } from '../../platform/jobs/registry.js';
import { refundApplied, refundRejected } from './application/refunds.hooks.js';

registerApprovalKind({
  kind: 'fee_refund',
  title: 'Fee refund',
  defaultPolicy: { steps: [{ permission: 'finance:manage' }], escalateAfterDays: 2 },
  onApproved: refundApplied,   // runs in the SAME tx as the final approval
  onRejected: refundRejected,
});

registerJobHandler('fees.send_reminders', async (ctx) => { /* ... */ }, { schedule: 'daily' });
```

Test: `backend/test/registrations.test.ts`, `registrations-platform.test.ts`. In your own vitest files you may also call `registerApprovalKind(...)` / `registerJobHandler(...)` directly in `beforeAll`; registrations are module state, so register each kind once per test file.

## 2. Approvals engine (`platform/approvals/`)

Tests: `backend/test/approvals.test.ts` (27), `approvals-http.test.ts` (16).

### 2.1 Types (`registry.ts`)

```ts
interface ApprovalStep { permission: Permission; minAmountMinor?: number }   // skipped when amount < minAmountMinor
interface ApprovalPolicy { steps: ApprovalStep[]; escalateAfterDays?: number | null; allowSameApprover?: boolean }
type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';
interface ApprovalRequest { id; kind; subjectId; summary; amountMinor: number | null; status; currentStep: number;
  steps: ApprovalStep[]; campusId; requestedBy; createdAt: string; decidedAt: string | null }
interface ApprovalHookContext { tx: Tx; actor: Actor; request: ApprovalRequest; note?: string }
interface ApprovalKindDef {
  kind: string;                       // /^[a-z][a-z0-9_]{1,40}$/
  title: string;                      // "Fee refund"
  defaultPolicy: ApprovalPolicy;      // 1-5 steps; at least one step without minAmountMinor
  onApproved(ctx): Promise<void>;     // same tx as the final approval; throw = the whole decision rolls back
  onRejected(ctx): Promise<void>;     // same tx as the rejection
  onCancelled?(ctx): Promise<void>;
  summarize?(ctx: { tx; request }): Promise<{ details?: { label; value }[]; link?: string } | undefined>;
}
registerApprovalKind(def): void       // throws on a bad kind name or an unusable default policy
approvalKind(kind) / approvalKinds()
```

### 2.2 Engine functions (`engine.ts`)

All take the **caller's `tx`** (so the subject row and its request commit together or not at all).

```ts
interface ApprovalActor extends Actor { permissions: ReadonlySet<string> }  // build: { ...actorOf(auth), permissions: auth.permissions }

requestApproval(tx, actor: Actor, { kind, subjectId, summary, amountMinor?, campusId? }): Promise<ApprovalRequest>
decideApproval(tx, actor: ApprovalActor, requestId, { action: 'approve' | 'reject', note? }): Promise<ApprovalRequest>
cancelApproval(tx, actor: ApprovalActor, requestId, reason?): Promise<ApprovalRequest>
commentOnApproval(tx, actor: ApprovalActor, requestId, note): Promise<void>
canDecide(tx, actor: ApprovalActor, requestId): Promise<{ ok: true } | { ok: false; code: string }>
effectivePolicy(tx, kind): Promise<EffectivePolicy>       // the institute's edited policy, else the kind's default
isApprovalRequired(tx, kind): Promise<boolean>             // false = the institute switched approval OFF for this kind
approvalStatusOf(tx, kind, subjectIds: string[]): Promise<Map<subjectId, ApprovalRequest>>  // latest request per subject, one query
createDelegation(tx, actor, { toUserId, fromDate, toDate }) / revokeDelegation(tx, actor, id)   // dates 'YYYY-MM-DD', Asia/Karachi, <= 90 days
escalateOverdue(tx): Promise<number>                       // run by the daily job `approvals.escalate`
```

Behaviour you can rely on (each is tested):

- Applicable steps are **frozen at request time** from the policy and the amount; a later policy edit does not change an open request.
- **One open request per `(kind, subjectId)`**; asking again while pending throws `APPROVAL_ALREADY_PENDING`. A decided subject may be asked again.
- **Nobody decides their own request** (`APPROVAL_OWN_REQUEST`), even holding the permission, even through a delegation.
- A step is decided by a holder of its `permission` (org-wide role, or a role at the request's campus). Each step needs a **different approver** unless `allowSameApprover` (`APPROVAL_SAME_APPROVER`).
- A **rejection needs a reason** (3+ characters).
- The decision locks the request row (`FOR UPDATE`): two people at once are handled in turn. The final approval / rejection runs your hook **in the same transaction**; a hook that throws saves nothing.
- A decided request is immutable (DB trigger); `approval_actions` is append-only (`UPDATE`/`DELETE` revoked).
- Delegation: while a window is active the delegate may decide what the delegator could decide. The timeline records who decided and on whose behalf.
- Escalation: after `escalateAfterDays` with no decision a timeline entry is added and the step's holders plus `approvals:manage` holders are notified (again only after another full period).
- Notifications (`notifications.kind = 'approval'`) go to the current step's holders on request and on each step change, and to the requester on the final decision.
- Audit rows: `approval.requested|approved|rejected|cancelled|delegated|delegation_revoked|escalated|policy_changed|policy_reset`.

Module pattern (inside your own service, in one tenant tx):

```ts
const a: ApprovalActor = { ...actorOf(auth), permissions: auth.permissions };
await this.tenant(a, async (tx) => {
  const refund = await insertRefund(tx, ...);                    // status 'awaiting_approval'
  if (!(await isApprovalRequired(tx, 'fee_refund'))) return applyRefund(tx, refund);
  await requestApproval(tx, a, {
    kind: 'fee_refund', subjectId: refund.id, amountMinor: refund.amountMinor,
    summary: `Refund PKR ${refund.amountMinor / 100} to ${student} (voucher ${no})`,
  });
});
```

In your list page: `const st = await approvalStatusOf(tx, 'fee_refund', rows.map(r => r.id))` then show `st.get(r.id)?.status`.

### 2.3 HTTP (`approvals.controller.ts`), every plan

| Route | Who |
|---|---|
| `GET /approvals?view=queue\|mine\|history&status=&kind=&q=&page=&pageSize=&sort=&format=csv\|xlsx` | any signed-in non-family person; the **queue** only lists what you may decide now; **history** shows your own unless you hold `approvals:manage` |
| `GET /approvals/:id` | only the requester, a holder of any step's permission, someone who already acted, a current delegate (whose delegator holds the step) or `approvals:manage`; for everyone else **404** (no leak). Returns `steps[]` (state approved/current/rejected/waiting), `timeline[]`, `details[]`, `link`, `canDecide`, `cannotDecide`, `canCancel` |
| `POST /approvals/:id/approve` `{ note? }`, `POST /approvals/:id/reject` `{ reason }`, `POST /approvals/:id/cancel` `{ reason? }` (all 200), `POST /approvals/:id/comment` `{ note }` (204) | decided by the engine (step permission or delegation), not by a route permission |
| `GET/POST/DELETE /approvals/delegations`, `GET /approvals/delegates` | own delegations |
| `GET /approvals/rules`, `PUT /approvals/rules/:kind`, `DELETE /approvals/rules/:kind` | `approvals:manage` |

List response is the standard envelope (section 6). The demo-free production kinds are the ones modules register.

### 2.4 The `demo` kind (tests and dev only)

`demo` (two steps: `finance:manage`, then `approvals:manage` from PKR 5,000; escalates after 1 day) is registered **only** when `NODE_ENV=test` or `EDURA_DEMO_APPROVALS=on` (the e2e stack sets it). The process **refuses to start** with that flag in production (`platform/config/env.ts` and `approvals/register.ts`). A summary containing `FAIL_ON_APPROVE` / `FAIL_ON_REJECT` makes the demo hook throw (rollback tests). Never use `demo` in product code.

## 3. Job queue and worker (`platform/jobs/`)

Tests: `backend/test/jobs.test.ts` (16).

```ts
registerJobHandler<P>(kind: string, handler: (ctx: JobContext<P>) => Promise<void>, options?: {
  title?: string; payload?: z.ZodType<P>; maxAttempts?: number /*1-10, default 6*/;
  schedule?: 'hourly' | 'daily'; timeoutMs?: number /*default 4 min*/ }): void   // kind: /^[a-z][a-z0-9_.]{1,60}$/

interface JobContext<P> { job: { id; kind; payload: P; attempt /*1-based*/; maxAttempts; idempotencyKey; institutionId; campusId; actorUserId };
  db: Db; tenant: TenantContext; run<T>(fn: (tx: Tx) => Promise<T>): Promise<T>;  // ONE tenant tx (RLS applies, all campuses)
  signal: AbortSignal; heartbeat(): Promise<void> }
class PermanentJobError extends Error {}    // throw: no more retries, status 'dead'

enqueueJob(tx: Tx, owner: { institutionId; userId?; campusId? }, input: { kind; payload?; runAt?: Date; idempotencyKey?: string; maxAttempts? }): Promise<{ id: string; replayed: boolean }>
runDueJobs(db: Db): Promise<{ claimed; done; failed; dead }>      // tests: one deterministic pass, no timers
new JobRunner(db).scheduleDue(now?)                               // enqueue this period's `schedule`d jobs (idempotent per kind@period)
```

- **Enqueue inside the same transaction as the change that needs it**: the job exists if and only if the change committed. `idempotencyKey` is unique per institution; repeating returns the first job (`replayed: true`). Use keys like `send-campaign:<id>` or `fee-reminder:2026-12-13`.
- An unknown kind throws `JOB_KIND_UNKNOWN`; a payload failing the zod schema throws a validation error at enqueue and again at run.
- Handlers run **as the job's tenant** (`app.tenant_id`, `app.user_id` = enqueuer, campus = all). Do database work inside `ctx.run(tx => ...)`, not around the whole handler.
- Delivery is **at-least-once**: a worker that dies after the work but before "done" runs the job again. Make handlers safe to repeat (key on `job.id` or your own idempotency key).
- Retry/backoff: after failed attempt n the next run waits `[30 s, 2 min, 10 min, 1 h, 6 h][n-1]` (last value after that); when `attempts >= maxAttempts` the job is `dead`. `PermanentJobError` goes straight to `dead`.
- A killed worker: the claim is a 5-minute lease (`locked_until`); an expired `running` job is picked up by the next pass; if it has no attempts left it becomes `dead` instead of looping.
- Two workers: `FOR UPDATE SKIP LOCKED` claims, each job runs once per attempt (tested with parallel runners).
- The worker (`worker.ts`) runs `JobRunner.tick()` every pass; the API also ticks every 10 s when `JOBS_WORKER=on` (default on; the AWS compose sets `off` for the API because the worker container does it).
- Handlers should not talk to a provider for something that must be exactly-once without that provider's own idempotency key.

Test recipe (how to run a job deterministically):

```ts
await db.withTenant(ctx, (tx) => enqueueJob(tx, { institutionId }, { kind: 'fees.send_reminders', payload: { ... } }));
const r = await runDueJobs(db);                       // { claimed: 1, done: 1, failed: 0, dead: 0 }
// a future runAt / a backed-off failed job: make it due first
await db.global((tx) => tx.execute(sql`update jobs set run_at = now() where id = ${id}`));
```

Background Tasks HTTP (`jobs.controller.ts`, permission **`settings:manage`**, every plan): `GET /jobs?status=attention|queued|running|done|failed|dead|all&kind=&page=...` (default `attention` = failed + dead), `POST /jobs/:id/retry` (only `failed` or `dead`; `JOB_NOT_RETRYABLE` otherwise). Jobs are visible to the whole institute (not per campus) for people who can see all campuses, and campus-scoped admins see their campus plus organization-level jobs.

## 4. Percentages: `money/pct.ts`

```ts
pct(amountMinor: number, bps: number): number      // half away from zero; throws RangeError on non-integer or overflow
pctBig(amountMinor: bigint, bps: bigint | number): bigint
pct(10_001, 1250) === 1250;  pct(-10_001, 1250) === -1250;  pct(3, 5000) === 2;
```

Round **once per line**, never on a total. Test: `platform/money/pct.test.ts`.

## 5. Idempotency: `http/idempotency.ts`

```ts
idempotencyKey = z.uuid(); idempotencyKeyOptional;
ON_REPEAT_DO_NOTHING = sql`on conflict (institution_id, idempotency_key) do nothing`
once<T>(insert: () => Promise<T | undefined>, existing: () => Promise<T>): Promise<{ row: T; replayed: boolean }>
```

The table has `idempotency_key text` and `unique (institution_id, idempotency_key)`; the form sends a UUID made when it opens.

```ts
const { row, replayed } = await once(
  async () => (await tx.execute(sql`insert into payouts (..., idempotency_key) values (..., ${key}) ${ON_REPEAT_DO_NOTHING} returning id`)).rows[0],
  async () => (await tx.execute(sql`select id from payouts where idempotency_key = ${key}`)).rows[0],
);
if (!replayed) await sendNotification(...);          // skip side effects on a repeat
```

Two simultaneous requests with the same key give one row (the second waits on the unique index). Used by `enqueueJob`; tests in `jobs.test.ts` ("same idempotency key").

## 6. Lists: `http/list-query.ts` and `export/table-export.ts`

One query-string for every list endpoint: `?page=2&pageSize=25&sort=-createdAt,name&q=ali&<filters>&format=csv|xlsx`.

```ts
const SPEC: ListSpec = {
  sorts: { createdAt: 'r.created_at', name: 'p.name' },       // public key -> SQL expression (code constants only)
  defaultSort: '-createdAt', tiebreak: 'r.id',
  filters: { status: z.enum(['open', 'closed']).optional() }, // defaultPageSize 25, maxPageSize 100, exportMax 10 000
};
// controller:
const p = parseList<{ status?: 'open' | 'closed' }>(query, SPEC);   // throws a validation error for a bad page/sort key (max 3 sort keys)
// service:
const total = Number((await tx.execute(sql`select count(*) n from t r where ${cond}`)).rows[0].n);
const rows = await tx.execute(sql`select ... from t r where ${cond} order by ${orderBy(p, SPEC)} ${limitOffset(p)}`);
return envelope(rows.rows.map(shape), total, p);                      // { items, page, pageSize, total, totalPages }
// text search: p.q && sql`name ilike ${containsPattern(p.q)}`  (%, _, \ typed by the person are literal)
// export: with format=csv|xlsx parseList returns offset 0, limit exportMax; the controller returns
return p.format ? sendExport(reply, p.format, 'things', COLS, page.items) : page;   // @Res({ passthrough: true }) reply
```

`COLS: ExportColumn<Item>[] = [{ header, value: (row) => string|number|null }]`. **CSV cells that start with `=`, `@`, tab, or `+`/`-` followed by anything but digits are prefixed with `'`** (formula injection); the file starts with a BOM so Excel reads Urdu. Tests: `list-query.test.ts`, `table-export.test.ts` (unit), `approvals-http.test.ts` (end to end).

## 7. Web Table kit (`frontend/web/app/(app)/ui.tsx` + `table-kit.tsx`)

The old call style is unchanged (the unit test `frontend/web/test/table-kit.test.tsx` proves it): `<Table cols={...} rows={...} empty="..." id={(r) => r.id} />`.

```tsx
interface Col<T> { h: string; r: (row: T) => ReactNode; right?: boolean; sort?: string /* API sort key: header becomes a sort link */ }
<Table cols rows empty id
  server={{ total, page, pageSize, sort, q, path: '/approvals', params: { view: 'queue' },
            filters: [{ name: 'kind', label: 'Type', options: [{ value: 'fee_refund', label: 'Fee refund' }], value: kind }],
            exportPath: '/api/approvals' /* shows the Export menu: CSV, Excel */ }}
  loading={false} />
```

Server mode is **server components + plain links**: the page reads `searchParams`, calls the API with `?page&pageSize&sort&q&filters`, and passes the envelope numbers into `server`. Sorting, filtering, paging and search are URL changes (back button works, links shareable), no client JavaScript needed. `aria-sort` is set on the active header. Skeleton: put `<TableSkeleton cols={5} rows={8} />` in the route's `loading.tsx` or pass `loading`. Helpers exported from `table-kit.tsx`: `TableServer`, `TableFilter`, `hrefOf`, `SortHeader`, `FilterBar`, `ExportMenu`, `Pager`, `TableSkeleton`, `ServerShell`. The shared CSS block is tagged `os-s1` at the end of `frontend/web/app/globals.css`.

## 8. Provider credentials: `secrets/provider-secrets.ts`

Per-institution credentials for outside providers (payment gateway, SMS, WhatsApp, email), table `provider_credentials` (RLS), AES-256-GCM, AAD `institutionId:provider:keyName`. Test: `backend/test/provider-secrets.test.ts`.

```ts
@Inject(ProviderSecrets) secrets            // exported by AppModule; or new ProviderSecrets({ NODE_ENV, PROVIDER_SECRETS_KEY })
secrets.set(tx, actor, 'easypaisa', 'api_key', value): Promise<CredentialInfo>    // upsert, audited WITHOUT the value
secrets.describe(tx, 'easypaisa'): Promise<{ provider; keyName; set: true; last4: string | null; setAt }[]>   // what a settings page may show
secrets.reveal(tx, institutionId, 'easypaisa', 'api_key'): Promise<string | null> // BACKEND ADAPTER ONLY: never return it from a controller
secrets.remove(tx, actor, provider, keyName): Promise<boolean>
```

- Provider and key names: `lower_snake_case`, 2-41 characters. Value 1-4096 characters. `last4` is shown only for values of 12+ characters.
- **Key**: env `PROVIDER_SECRETS_KEY` (base64, 32 bytes). Production without it does not stop the boot; the first `set`/`reveal` throws `PROVIDER_SECRETS_NOT_CONFIGURED` (503) so unrelated features keep working. Development and tests use a fixed dev key (`DEV_KEY_LABEL`; `secrets.usingDevKey === true`), never in production.
- Plain text is never returned by `set`/`describe` and never written to logs or audit rows.

## 9. Provider webhooks: `webhooks/verify.ts`

For inbound provider callbacks (payments, SMS delivery reports). Test: `provider-secrets.test.ts` (webhook section).

```ts
verifyHmac(secret, rawBody, signatureHeader, { algorithm?: 'sha256', encoding?: 'hex', prefix?: 'sha256=' }): boolean   // constant time
assertSignature(secret, rawBody, header, opts?)       // throws WEBHOOK_SIGNATURE_INVALID (401)
assertFresh(timestampSeconds, { toleranceS?: 300, now? })   // throws WEBHOOK_TOO_OLD (400): replay window, either direction
recordWebhookEvent(tx, { institutionId, provider, eventId, eventType?, payload? }): Promise<{ first: boolean; id: string | null }>
markWebhookProcessed(tx, id)
```

Order in your webhook controller: read the **raw body** -> `assertSignature` (before parsing) -> `assertFresh` -> parse -> in the tenant tx `recordWebhookEvent`; `first === false` means a duplicate delivery: answer 200 and do nothing. Dedupe is unique `(provider, event_id)` globally, so use the provider's own event id. Apply the event in the same tx, then `markWebhookProcessed`.

## 10. Recipes

### 10.1 A permission key, with role templates and backfill

1. Add the key to `PERMISSIONS` in `platform/authz/permissions.ts` (tag the line with a comment containing your stage tag, e.g. `// os-s4`). The permission catalog is code; roles are tenant data.
2. Decide the defaults: add it to the role templates in `ROLE_TEMPLATES` that should have it (the `administrator` and `campus_admin` templates are *all permissions except an exclusion list*: add the key to the exclusion lists if they must not get it). Owner gets every key automatically.
3. Existing institutions need a **migration backfill**. Roles have forced RLS, so loop the institutions and set the tenant (see `0059_os1_foundations.sql` and the trap in memory "Migration RLS trap"):

```sql
DO $do$
DECLARE i record;
BEGIN
  FOR i IN SELECT id FROM institutions LOOP
    PERFORM set_config('app.tenant_id', i.id::text, true);
    INSERT INTO role_permissions (institution_id, role_id, permission_key)
      SELECT institution_id, id, 'hr:manage' FROM roles
      WHERE institution_id = i.id AND key IN ('owner', 'institute_admin')
      ON CONFLICT DO NOTHING;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END $do$;
```

4. Tests that enumerate permissions (`audit-role-keys`, `mcp-access-matrix`, `plans`) fail until you update them; run them.

### 10.2 A plan feature key (paid plan)

`Feature` union in `modules/billing/http/require-feature.ts`, then `@RequireFeature('your_key')` on the controller; add the key to the plans in a migration (`UPDATE plans SET features = array_append(features, 'your_key') WHERE key IN (...) AND NOT ('your_key' = ANY (features));`, see `0051_m43_platform_gaps.sql`), and `feature: 'your_key'` on the nav item and in `frontend/web/lib/pricing.ts` for the plan cards. **Approvals, Approval Rules and Background Tasks have no feature key: they exist on every plan (decision D1).**

### 10.3 A menu entry (web)

Add an item to the right group in `frontend/web/app/(app)/nav-config.ts`: `{ label, href, perm?: 'x:manage', feature?: 'x', family?: boolean, everyone?: boolean }` (tag the line `os-s<N>`). It shows only when the person has the permission and the plan has the feature. Stage 1 adds the Approvals, Approval Rules and Background Tasks entries (Admin group); do not add them yourself.

### 10.4 A user-guide chapter and its gate

In `docs/user-guide/build.py` add a `chapter(...)` with `F(...)` feature entries (plus any quick-reference/FAQ/glossary rows), add its link in `LINKS`, give each new section number a permission in `GATE` in `docs/user-guide/export-assistant.py` (adding a section **renumbers** the ones after it: re-check the numbers), then `python3 docs/user-guide/build.py` and `python3 docs/user-guide/export-assistant.py`. Never hand-edit `manual.ts` or `features.ts`. These are heavy: run them through `heavy.sh`. Positional assistant ids shift when sections are inserted; regenerate, do not patch.

### 10.5 A Flutter feature

Not yet. Stage 1 adds `frontend/mobile/lib/features/approvals/` after the marker; its folder layout (`api`, `models`, `screens`, route in `router.dart`, entry in `nav.dart`, `fake_api` test) is the pattern to copy once committed.

### 10.6 tools/e2e (headless browser tests)

Not yet verified. See the stage-1 progress file for when it is.

## 11. Decisions that affect you

- **Approvals and Background Tasks are on every plan** (D1).
- **Background Tasks page = `settings:manage`** (Owner, Institute Administrator by default). **Approval Rules page = new key `approvals:manage`** (Owner and Institute Administrator only; not in the `administrator` or `campus_admin` templates).
- **Approvals list/detail/decide are `@SessionOnly()` with no route permission**: eligibility is the request's step permission (or a delegation), enforced in the engine. The Approvals menu entry (added by Stage 1 after the marker) is for staff; students and guardians do not get it, and cannot open a request that is not theirs (404).
- `PROVIDER_SECRETS_KEY` is **not** required at boot (deviation from "production requires it"): production refuses the first credential read/write instead, so a missing key cannot take the whole API down.
- Error codes added (see `docs/api-errors.md`, section "Approvals, background tasks and provider webhooks"): `APPROVAL_KIND_UNKNOWN`, `APPROVAL_DISABLED`, `APPROVAL_ALREADY_PENDING`, `APPROVAL_NOT_PENDING`, `APPROVAL_OWN_REQUEST`, `APPROVAL_NOT_ELIGIBLE`, `APPROVAL_SAME_APPROVER`, `JOB_KIND_UNKNOWN`, `JOB_NOT_RETRYABLE`, `PROVIDER_SECRETS_NOT_CONFIGURED`, `WEBHOOK_SIGNATURE_INVALID`, `WEBHOOK_TOO_OLD`.
- Audit wording: every audit action string needs a sentence in `platform/audit/describe.ts` (a test enforces it). Stage 1 added `approval.*`, `job.retried`, `provider_credential.*`.

## 12. Not built yet (after the marker)

Approvals page, Approval Rules page and Background Tasks page (web), Flutter Approvals queue, the nav entries, the guide chapters, `tools/e2e` smoke-run notes. The HTTP contract above is what those pages call and is already stable.
