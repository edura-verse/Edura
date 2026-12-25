# Architecture

Status: **Draft for review (Stage 1/2)**. No implementation exists yet. Versions were checked against the npm registry and endoflife.date on 2026-11-05 and must be re-verified and pinned in Stage 3.

## 1. Principles

1. **Modular monolith, one repo, one deployable backend.** Module boundaries are enforced in code so a module can be extracted later. No microservices (ADR-0001).
2. **Tenant isolation is defence in depth**: verified identity → app-layer scoping → PostgreSQL Row-Level Security → tenant-prefixed cache/storage/jobs → automated cross-tenant tests (ADR-0003).
3. **Every external dependency sits behind a port** (payment collection, email, SMS, push, video, storage, biometric). No fake adapter in a production path. Payment collection is deferred (ADR-0005): `PaymentCollectionPort` is an interface only; meanwhile staff record received payments as internal append-only records.
4. **Boring and cheap first**: Postgres does the work of queue, outbox and search until measurements say otherwise.
5. **Server is the authority.** Clients never supply trusted tenant IDs, permissions, time-window decisions, or grades.
6. **Local first.** The system runs entirely on a developer machine (`cloud.md` Part A). No domain, hosting, cloud account or payment credential exists; deployment is a future, separately approved step.

## 2. System context

```mermaid
flowchart LR
  subgraph Clients
    W[web: institution / teacher / student / parent portals]
    PA[platform-admin app]
    M[mobile - Phase 3]
  end
  subgraph Backend[One NestJS codebase, two entrypoints]
    API[api: REST + WebSocket]
    WRK[worker: jobs, schedulers]
  end
  PG[(PostgreSQL 18<br/>RLS enforced)]
  OBJ[(Object storage<br/>S3-compatible)]
  EXT[Providers via ports:<br/>billing, fee payments, email, SMS,<br/>push, video, biometric]
  W --> API
  PA --> API
  M --> API
  API --> PG
  WRK --> PG
  API --> OBJ
  WRK --> EXT
  API --> EXT
```

Redis is **optional** and not in the MVP topology. The API uses it as a shared read cache when `REDIS_URL` is set (permissions, the plan shown in the app bar) and otherwise keeps its caches in-process. Rate limits and WebSocket fan-out stay in-process until one of the triggers in ADR-0002 is hit (multi-instance WebSockets, rate-limit sharing).

## 3. Final repository structure

Review of the proposed tree (decisions in bold):

| Proposed                                                                                    | Decision                                                                                                                                                                                                                                                                                      | Reason                                                                                                                                                                           |
| ------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 5 separate web apps                                                                         | **Merge to 2**: `web` (institution, teacher, student, parent as route groups with role-specific layouts) + `platform-admin`                                                                                                                                                                   | Five Next.js apps means five builds, five auth integrations, duplicated shell. Platform admin stays separate because it needs its own origin, cookie and authorization boundary. |
| `frontend/shared-ui`                                                                        | **Rename `ui`, create when the second app needs a component**                                                                                                                                                                                                                                 | Avoid speculative library.                                                                                                                                                       |
| `frontend/mobile`                                                                           | **Defer to Phase 3**                                                                                                                                                                                                                                                                          | Responsive PWA covers MVP; offline attendance queue is a PWA concern.                                                                                                            |
| `backend/api` + `backend/workers` + `backend/modules`                                       | **One package `backend/` with `src/main.ts` (api), `src/worker.ts` (worker), `src/modules/*`**                                                                                                                                                                                                | Same code, two processes. Separate packages would force modules into a third shared package for no benefit.                                                                      |
| 30+ module folders                                                                          | **Create a module folder only when its phase starts**; merge overlapping ones (below)                                                                                                                                                                                                         | Empty scaffolding is noise.                                                                                                                                                      |
| `modules/{quizzes,examinations,assignments,grading}`                                        | **`assessments`** (question bank, quizzes, exams, grading) + **`assignments`**                                                                                                                                                                                                                | Quizzes and exams share the question bank, attempt and grading engine.                                                                                                           |
| `modules/{communication,messaging,notifications}`                                           | **`messaging`** (conversations, announcements, communication policy) + **`notifications`** (channels, templates, delivery)                                                                                                                                                                    | "communication" duplicated "messaging".                                                                                                                                          |
| `modules/{students,guardians,teachers,staff}`                                               | **`students`, `guardians`, `staff`** (teacher = staff with teaching role)                                                                                                                                                                                                                     | A separate `teachers` module duplicates staff HR data.                                                                                                                           |
| `modules/{institutions,campuses,tenancy}`                                                   | **`tenancy`** (institution lifecycle, membership, settings, campuses)                                                                                                                                                                                                                         | One aggregate.                                                                                                                                                                   |
| `modules/finance` vs `modules/subscriptions`                                                | **`fees`** (institution→parent money) and **`subscriptions`** (platform→institution money)                                                                                                                                                                                                    | "finance" and "subscriptions" collide conceptually; two different ledgers.                                                                                                       |
| `modules/{courses,academics,timetables}`                                                    | **`academics`** (years, levels, sections, subjects, offerings, timetable, calendar)                                                                                                                                                                                                           | Highly coupled; split later if it grows.                                                                                                                                         |
| `modules/{analytics,reports}`                                                               | **`reports`**                                                                                                                                                                                                                                                                                 | Analytics are reports with charts.                                                                                                                                               |
| `library, transport, hostel, inventory, live-classes, certificates, biometric`              | **Defer** (Phase 2/3); certificates become part of `documents`                                                                                                                                                                                                                                | Not MVP.                                                                                                                                                                         |
| `database/{migrations,schemas,seeds,policies}`                                              | **`database/{migrations,seeds}`**; schema lives in TS (Drizzle) in `backend/src/db`; RLS policies are migrations                                                                                                                                                                              | `schemas` and `policies` duplicated migrations.                                                                                                                                  |
| `integrations/*`                                                                            | **`backend/src/integrations/<port>/<provider>`**                                                                                                                                                                                                                                              | They are backend adapters, not a separate deployable.                                                                                                                            |
| `packages/{types,validation,shared-contracts,utilities,config}`                             | **`packages/contracts`** (Zod schemas + inferred types, the single source for FE/BE) + **`packages/config`** (tsconfig/eslint)                                                                                                                                                                | `types`, `validation`, `shared-contracts` are one thing. `utilities` is a dumping ground; created only on demand.                                                                |
| `infrastructure/ci-cd`                                                                      | **Drop**; workflows must live in `.github/workflows`                                                                                                                                                                                                                                          | Forced location.                                                                                                                                                                 |
| `infrastructure/{docker,cloud,monitoring,logging,backup}`                                   | **`infrastructure/{docker,deploy,runbooks}`**                                                                                                                                                                                                                                                 | Monitoring/logging/backup are mostly runbooks and config.                                                                                                                        |
| `tests/{unit,...}`                                                                          | **Unit tests co-located with code. Top-level `tests/{integration,e2e,tenant-isolation,security,performance}` only**                                                                                                                                                                           | Co-location keeps units with their code.                                                                                                                                         |
| `docs/*`                                                                                    | **Keep:** architecture, product-requirements, competitor-analysis, database-design, security (absorbs `user-roles`), subscription-model, roadmap, decisions/. **Drop:** `api-documentation.md` (generated from OpenAPI), `deployment.md` (lives in `cloud.md`), `testing.md` (section 9 here) | No duplicated docs.                                                                                                                                                              |
| Root: `CONTRIBUTING.md, SECURITY.md, LICENSE, .gitignore, docker-compose.yml` | **Create in Stage 3**, not now                                                                                                                                                                                                                                                                | LICENSE needs your decision (open question Q6).                                                                                                                                  |

Final tree (directories appear when first needed):

```text
education-platform/
├── frontend/
│   ├── web/                     # Next.js: (institution) (teacher) (student) (parent) route groups
│   ├── platform-admin/          # Next.js, separate origin + auth boundary
│   └── ui/                      # shared design system, created on 2nd consumer
├── backend/                     # single NestJS package
│   └── src/
│       ├── main.ts              # api entrypoint
│       ├── worker.ts            # worker entrypoint
│       ├── platform/            # config, db (tenant tx wrapper), authz, audit, queue, storage, i18n
│       ├── modules/<context>/   # domain, application, infrastructure, http
│       └── integrations/<port>/<provider>/
├── database/
│   ├── migrations/              # SQL: tables, RLS policies, roles, grants
│   └── seeds/                   # synthetic data only, never real students
├── packages/
│   ├── contracts/               # Zod schemas + types (FE/BE)
│   └── config/
├── tests/                       # integration, e2e, tenant-isolation, security, performance
├── infrastructure/              # docker, deploy, runbooks
├── docs/                        # + decisions/ (ADRs)
├── .github/workflows/
├── cloud.md
└── README.md
```

Tooling: **pnpm workspaces** only. Turborepo/Nx is added when CI time justifies it. Formatting/linting: Biome or ESLint+Prettier chosen in Stage 3 (one of them, not both).

## 4. Backend structure and module rules

Each module under `backend/src/modules/<context>/`:

```text
domain/          entities, invariants, domain events (no framework imports)
application/     use cases / services, ports (interfaces) it needs
infrastructure/  Drizzle repositories, adapters
http/            controllers, DTO mapping (Zod from packages/contracts)
```

Rules (enforced by dependency-cruiser in CI, added in Stage 3):

1. A module reads/writes **only its own tables**. Cross-module needs go through the other module's exported application service or a domain event.
2. `domain/` imports nothing from NestJS, Drizzle or other modules.
3. Controllers contain no business logic; every route declares `@RequirePermission(...)`; a route without it fails a startup check (deny by default).
4. No module imports `integrations/*` directly; it depends on a port interface and the adapter is bound in DI.

Initial module list and phase:

| Module                                                                     | Phase                          | Owns                                                                     |
| -------------------------------------------------------------------------- | ------------------------------ | ------------------------------------------------------------------------ |
| `identity`                                                                 | MVP                            | users, credentials, sessions, MFA, recovery                              |
| `tenancy`                                                                  | MVP                            | institutions, campuses, memberships, invitations, institution settings   |
| `authz` (in `platform/`)                                                   | MVP                            | roles, permissions, policy evaluation                                    |
| `audit` (in `platform/`)                                                   | MVP                            | audit log                                                                |
| `academics`                                                                | MVP                            | years, terms, levels, sections, subjects, offerings, timetable, calendar |
| `students`, `guardians`, `staff`                                           | MVP                            | profiles, links, employment, leave                                       |
| `admissions`                                                               | MVP-lite (application + enrol) | applications                                                             |
| `attendance`                                                               | MVP                            | sessions, records, corrections, staff attendance                         |
| `assignments`                                                              | MVP                            | assignments, submissions, rubrics                                        |
| `assessments`                                                              | MVP                            | question bank, quizzes, exams, attempts, grading, results                |
| `fees` | MVP | structures, assignments, vouchers, internal payment records, refunds |
| `notifications`                                                            | MVP                            | templates, preferences, consent, deliveries                              |
| `messaging`                                                                | MVP-late                       | announcements, conversations, communication policy                       |
| `subscriptions` | MVP | per-student pricing engine, billing ledger and runs, invoices, internal payment records, subscription lifecycle, entitlements (rules: `subscription-model.md`) |
| `platform-admin`                                                           | MVP                            | platform staff, institution approval, platform announcements             |
| `documents`, `reports`                                                     | MVP-lite                       | files, certificates, transcripts, report cards, exports                  |
| `live-classes`, `library`, `transport`, `hostel`, `inventory`, `biometric` | Phase 2/3                      | —                                                                        |

## 5. Request lifecycle and tenant context

```text
HTTP request
 → TLS, rate limit (IP + tenant + user dimensions)
 → AuthGuard: opaque session cookie → session row → user, active membership (institution_id, role set)
 → TenantContextInterceptor:
       tenantId := session.active_membership.institution_id          # NEVER from header/body/path
       if URL host/subdomain or X-Tenant selector present and != tenantId → 403 (selector mismatch)
       re-check membership.status = active, institution.status = active (cached ≤ 60 s)
 → PermissionGuard: permission string from @RequirePermission, then scope/relationship predicate
 → EntitlementGuard (where route consumes a plan feature/limit)
 → Handler runs inside db.withTenant(tenantId, actor, fn):
       BEGIN;
       SELECT set_config('app.tenant_id', $1, true);   -- transaction-local, pool-safe
       SELECT set_config('app.actor_id',  $2, true);
       ... queries (RLS enforces tenant_id = current_setting('app.tenant_id', true)::uuid) ...
       COMMIT;
```

- The runtime DB role (`app_runtime`) is **not** the table owner, has `NOBYPASSRLS`, and tables use `FORCE ROW LEVEL SECURITY`. A separate `app_migrator` role owns objects. A missing/empty setting yields zero rows (fail closed).
- Raw `db.query()` outside `withTenant` is not exported to modules; only `withTenant` and `withPlatform(reason, actor)` are.
- **Platform cross-tenant access** uses `withPlatform`, which connects as `app_platform` (explicit, audited RLS policies, read-mostly), requires a platform-staff session with MFA, and writes an audit record with tenant, reason and query class.
- Composite foreign keys `(tenant_id, id)` prevent a row in tenant A from referencing a row in tenant B even if app code is wrong.

### Tenant-aware resources

| Resource     | Rule                                                                                                                                                 |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cache keys   | `t:{tenantId}:{domain}:{key}`; authorize before reading protected entries                                                                            |
| Object keys  | `tenants/{tenantId}/{domain}/{uuid}`; pre-signed URLs issued only after authz, TTL ≤ 5 min, scoped to a single object                                |
| Jobs         | Payload carries `tenantId` + `actorId` + `jobId`; consumer re-loads tenant, re-checks status, opens `withTenant`; retries/dedupe keys include tenant |
| Logs/metrics | `tenant_id`, `request_id`, `actor_id` on every line; no PII payloads                                                                                 |
| Rate limits  | Dimensions: IP, user, tenant; per-tenant queue/concurrency caps to contain noisy neighbours                                                          |
| Audit        | Tenant audit log readable only within tenant; platform audit log separate                                                                            |

Upgrade path: `institutions.data_plane` column (default `shared`) reserved so an enterprise tenant can later be routed to a dedicated database without code changes in modules (the tenant tx wrapper picks the pool).

## 6. Cross-cutting conventions

- **API**: REST under `/v1`, OpenAPI generated by NestJS (`@nestjs/swagger`), RFC 9457 problem+json errors with a stable, catalogued `code` (single source `backend/src/platform/errors/error-codes.ts`, listed in `docs/api-errors.md`, bare Nest exceptions rejected by a test), cursor pagination, `Idempotency-Key` on payment/voucher/submission POSTs, ETag/`If-Match` on edit forms.
- **Realtime**: WebSocket gateway authenticated by the same session; rooms are `t:{tenantId}:u:{userId}` and `t:{tenantId}:conv:{id}`; membership re-checked on join.
- **IDs**: UUIDv7 (time-ordered), generated app-side.
- **Time**: all instants `timestamptz` (UTC). Attendance/timetable/due-dates that mean "local" store `date`/`time` + institution IANA time zone. Never store local time as UTC.
- **Money**: integer minor units + ISO 4217 currency on every amount; no floats. Rounding policy per currency in `currencies`.
- **Soft delete**: only for entities with legal/educational record value (students, grades, payments are never hard-deleted by users; deletion is a retention workflow). Others hard delete.
- **i18n**: ICU message catalogs (`en`, `ur`, `ar`); Tailwind logical properties for RTL; dates via `Intl` with institution locale/time zone; notification templates are per-locale rows. Fonts include Nastaliq-capable Urdu font (Noto Nastaliq Urdu) – verify rendering early.
- **Accessibility**: WCAG 2.2 AA; component primitives from an accessible headless library (Radix/React Aria via shadcn/ui); axe checks in Playwright.
- **Configuration**: environment variables validated by Zod at boot; secrets never in repo; per-institution settings are database rows, never constants.
- **Approvals, background jobs, provider secrets** (os-s1; contracts in `docs/superpowers/specs/os-foundations-contracts.md`): modules register approval kinds and job handlers from `modules/<name>/register.ts` (loaded by both the API and the worker); the job queue (`jobs` table, at-least-once, lease + backoff) is run by the worker, and by the API too when `JOBS_WORKER=on` (the AWS compose sets it `off` for the API); per-institution provider credentials are encrypted with `PROVIDER_SECRETS_KEY` (base64, 32 bytes; production refuses to store or read one without it, development uses a labelled dev key); the `demo` approval kind exists only under `NODE_ENV=test` or the dev-only `EDURA_DEMO_APPROVALS=on` (refused in production).
- **Observability**: pino JSON logs, OpenTelemetry traces, Sentry-compatible error tracking, health endpoints `/healthz` (liveness) and `/readyz` (db reachable, migrations current).

## 7. Notification engine

```text
domain event (e.g. attendance.absent_recorded)
  → notification rule (institution-configurable, default provided)
  → recipient resolver (guardians of student; consent + preference + quiet hours)
  → template render (locale per recipient)
  → notification_deliveries row per channel (queued)   ← written in the SAME transaction as the event (outbox)
  → pg-boss job → channel adapter (in-app | email | sms | push | whatsapp-later)
  → delivery status, provider message id, retry with backoff, dead-letter, per-tenant counters (usage metering)
```

Emergency alerts bypass quiet hours and channel preference but not consent records for lawful contact; each bypass is audited.

## 8. Communication policy enforcement (backend)

`communication_policies` per institution: timezone, weekly windows, holidays (from calendar), allowed role pairs (student↔teacher, parent↔teacher, …), emergency exception roles. `messaging.send()` evaluates the policy server-side using the **server clock** and institution time zone, returning a typed `outside_window` error; messages are never accepted and held silently. Emergency exceptions require an `emergency` flag permitted only for configured roles and are audited. Tests drive the clock.

## 9. Testing strategy

| Level                    | Tooling                                                                      | Scope                                                                                                                                                                                                                                                                                                            |
| ------------------------ | ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unit                     | Vitest, co-located                                                           | Domain rules (attendance %, fee late fine, grading, negative marking, entitlement checks, policy windows with fake clock)                                                                                                                                                                                        |
| Integration              | Vitest on real PostgreSQL 18 as **`app_runtime`** (`postgres:18` service in CI, embedded PG 18 locally; Testcontainers dropped)       | Repositories, RLS, migrations apply from empty, outbox, jobs                                                                                                                                                                                                                                                     |
| API                      | Vitest + supertest                                                           | AuthN/Z matrix per route, validation, problem+json                                                                                                                                                                                                                                                               |
| Tenant isolation         | `tests/tenant-isolation`                                                     | For **every tenant-owned table and route**: seed tenants A and B, act as A, attempt read/update/delete/list/search/export/file-download/websocket-join of B's resources; assert 403/404/zero rows. A **table inventory test** fails CI if a table with `tenant_id` lacks RLS + FORCE + a covering isolation test |
| Security                 | `tests/security`                                                             | Session fixation/rotation/revocation, CSRF, IDOR, upload abuse, rate limits, header checks, dependency audit, secret scan                                                                                                                                                                                        |
| E2E                      | Playwright (+ axe)                                                           | Role journeys per portal, RTL smoke                                                                                                                                                                                                                                                                              |
| Payments / subscriptions | Vitest + provider sandbox/contract tests                                     | State machine transitions, webhook idempotency/replay, proration, dunning/grace, partial payments                                                                                                                                                                                                                |
| Notifications            | Integration with fake **test-only** transport (never bound in production DI) | Recipient resolution, consent, quiet hours, retries                                                                                                                                                                                                                                                              |
| Performance              | k6                                                                           | Attendance burst at 08:00, fee voucher bulk generation, report queries, per-tenant limits                                                                                                                                                                                                                        |

Every feature in `product-requirements.md` carries acceptance criteria; a feature is "done" only when each criterion has a passing permanent test.

## 10. Key risks in the architecture

| Risk                                       | Mitigation                                                                                                                                            |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| RLS performance or planner surprises       | Index `tenant_id` first in every composite index; policies reference only the row's own `tenant_id`; load-test in M2                                  |
| Pooler + session settings                  | Only `set_config(..., true)` inside a transaction; test with transaction-mode pooler                                                                  |
| Pre-1.0 libraries (Drizzle, Kysely)        | Pin versions; isolate behind repositories; SQL migrations are portable                                                                                |
| NestJS 12 is ~10 weeks old (ESM migration) | Foundation spike (M0) builds, tests, containers the skeleton; fallback is NestJS 11 (security-only support) or Fastify + hand-rolled module structure |
| Modular monolith decays into a ball of mud | dependency-cruiser rules in CI; module public API files only                                                                                          |

## 11. Head office and the reports hub (os-s10)

**Organization aggregates.** An organization is several institutes (tenants). Head-office pages never read another institute's rows directly. They call five `SECURITY DEFINER` functions (`org_enrollment_summary`, `org_attendance_summary`, `org_fee_summary`, `org_staff_summary`, `org_results_summary`, plus `org_franchise_basis` for billing). Each one checks that the caller is an `organization_admins` row of the organization in the session (`org_assert_admin`, error `EDU03`), switches `app.tenant_id` per institute inside the function, and returns **counts and sums per institute and campus only**, never a person. The service layer (`modules/organizations`) adds the Super Admin check again (`orgRun`) and the `org_reports` plan feature. Tests: `backend/test/head-office.test.ts` (hand-worked numbers, cross-organization attacks).

**Organization tables** (`org_shared_items`, `org_shared_copies`, `org_settings`, `franchise_*`) carry `organization_id` (default `current_org_id()`); their RLS policy lets a row through only to a Super Admin of that organization (`org_super_admin`). A shared item is *copied* into an institute (so tenancy stays strict); the copy belongs to the institute from then on. Franchise payments, adjustments and invoices are append-only (UPDATE/DELETE revoked; an invoice can only be voided, and not once it has a payment); every money write takes an idempotency key.

**Reports hub** (`modules/reports`). A report is registered once with `registerReport({ key, title, group, permission, feature, filters, columns, run, export })`. The hub gives every report the same filters (date range in Asia/Karachi, campus, class), paging, and CSV/XLSX/PDF export (`application/export.ts`; CSV/XLSX cells that start with `= + - @` are escaped; exports are audited; more than 20 000 rows is refused with `REPORT_TOO_LARGE`). A stage adds its reports by calling its own `register*` function from `modules/reports/register.ts`. Reports run inside the caller's own tenant and campus scope, so row-level security narrows every query.

**Scheduled reports** (`report_schedules`, `report_runs`). A schedule stores the report, period (relative, worked out again on each run), frequency, hour (PKT), format and recipients. The platform job `reports.run_due` (hourly, per institute, `platform/jobs`) claims due schedules with `FOR UPDATE SKIP LOCKED`, moves each to its next time **before** building the file, re-checks the creator's and every recipient's permission and the plan feature, stores the file (kept 30 days) and notifies in-app. A failed run pauses the schedule and tells its creator. No email is sent yet: the school app has no live email sender (see the ponytail note in `reports.service.ts`).
