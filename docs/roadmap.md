# Development Roadmap, Risks and Estimates

Status: **Draft for review.** Estimates are rough (±40%) and assume **one senior full-stack engineer working with AI assistance**. Calibrate after Q4 (team size) is answered and again after M2, when real velocity is known. Each milestone is a Plan → Implement → Review cycle with its own report, and ends with all acceptance criteria for its features passing as permanent tests.

## 1. Sequencing changes from the suggested order

1. **Notification core moves before attendance** (M4): absence notifications are an attendance acceptance criterion.
2. **Entitlement tables and `entitlements.check()` arrive in M2** with a seeded, real "Pilot" plan; the lifecycle, invoicing and platform admin UI stay in M9. Limit checks therefore exist from the first write path instead of being retrofitted.
3. **Tenant-isolation harness is built in M1** (before any business module), so every later module adds its tests to an existing, CI-enforced suite.
4. **Messaging and communication policy** are last in MVP (M8): highest moderation/safeguarding complexity, lowest dependency for the first pilot term.

### 1b. Solo-founder adjustment (proposed, needs your OK)

You are the only developer, so the full MVP (~11–15 months) is too long to wait before showing a school anything. Pakistani schools and academies typically buy for **attendance, fee collection and parent communication**; assignments and online exams are secondary. Proposed pilot-first order:

| Step        | Milestones                                                                       | Pilot value                                                                                                   | Cumulative (est.) |
| ----------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ----------------- |
| **Pilot 1** | M0 → M1 → M2 → M3 → M4 → **M7 (fees + parent portal, with internal payment records)** | Students/guardians, attendance with parent alerts, fee vouchers with staff-recorded payments, parent portal | ~7–9 months |
| **Pilot 2** | M5 (courses, assignments) → M8 (messaging)                                       | Teacher/student portals, assignments, controlled messaging                                                    | +3–4 months       |
| **Pilot 3** | M6 (assessments/results) → M9 (subscriptions/platform admin) → M10 (readiness)   | Exams, report cards, billing, hardening                                                                       | +4–5 months       |

Until M9, the platform owner (you) onboards institutions and records subscription payments by hand through a minimal platform-admin screen delivered in M2 (approve institution, assign the seeded plan). M10 readiness checks apply **before the first real student data goes live**, so security review, backup drill and isolation evidence are pulled forward to the end of Pilot 1 (a reduced M10), not skipped. If you prefer the original order, say so.

## 2. Milestones

| M       | Scope                                                                                                                                                                                                                                                                      | Est. (weeks)                     | Exit criteria                                                                            |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- | ---------------------------------------------------------------------------------------- |
| **M0**  | **Foundation** (Stage 3): repo, pnpm workspace, TS/lint/format, Docker Compose (Postgres 18, API, web), CI, migration runner, health/readiness, env validation, boundary rules, library spikes (NestJS 12 + Drizzle + pg-boss + Testcontainers; auth library decision ADR) | 2–3                              | Clean clone → `docker compose up` → healthy; CI green; ADR for auth library; spike notes |
| **M1**  | **Identity, tenancy, authz, audit, isolation harness**: users, sessions, MFA, recovery, memberships, invitations, roles/permissions, `withTenant`, RLS roles, audit log, table-inventory test, first isolation tests                                                       | 4–6                              | Isolation + authN/Z tests green as `app_runtime`; table-inventory test enforced          |
| **M2**  | **Institution and academics**: institution settings/branding, campuses, years/terms, levels/sections/subjects/offerings, calendar, timetable with conflict constraints, entitlement tables + pilot plan, institution-admin portal shell, i18n + RTL shell                  | 4–5                              | Admin sets up a school and a college structure; a11y/RTL smoke in E2E                    |
| **M3**  | **People**: students, guardians (links, consents), staff, import/export CSV/XLSX, admissions-lite, documents + secure upload pipeline (AV scan), promotions/transfers                                                                                                      | 5–6                              | Import 2,000 students; guardian-scope tests; upload abuse tests                          |
| **M4**  | **Attendance + notification core**: sessions/records/policies/corrections, staff attendance, leave, outbox + templates + in-app + email adapter, preferences/consent, delivery log                                                                                         | 4–5                              | Attendance acceptance criteria incl. time-zone and notification tests                    |
| **M5**  | **Courses + assignments + teacher/student portals**                                                                                                                                                                                                                        | 5–6                              | Assignment criteria; file scan + download scope tests                                    |
| **M6**  | **Assessments + results**: question bank, quizzes/exams, attempts, grading, approval gate, report cards, transcripts, rechecks                                                                                                                                             | 5–7                              | "No publish without approval" tests; server-clock timer tests                            |
| **M7**  | **Fees + parent portal**: structures, vouchers (bulk), discounts, fines, partial payments, refunds, receipts, reports; parent portal                                                                                                                                       | 6–8                              | Money invariants (property tests), golden examples; guardian-scope tests                 |
| **M8**  | **Messaging + communication policy + announcements + emergency alerts**                                                                                                                                                                                                    | 4–5                              | Window/role-pair enforcement tests with fake clock; WS isolation tests                   |
| **M9** | **Pricing, billing and platform admin**: pricing engine (PKR, effective-dated, configurable), student billing ledger and runs, invoices, internal payment records, subscription lifecycle, platform portal, approvals, announcements, audit review. **Gate: owner approves the student billing rules (`subscription-model.md` §4) before this milestone starts** | 4–5 | Billing and lifecycle tests; deletion verified end-to-end |
| **M10** | **Production readiness** (Stage 6): external security review/pen test, load tests, backup + restore drill (incl. single-tenant restore), a11y audit, i18n QA, runbooks, rollback rehearsal, pilot onboarding                                                               | 4–6                              | Evidence pack: all checks in Stage 6 with artefacts; explicit go/no-go                   |
|         | **MVP total (solo, AI-assisted)**                                                                                                                                                                                                                                          | **~47–62 weeks (≈11–15 months)** | Pilot 1 slice (§1b) ≈ 7–9 months                                                         |

Phase 2 (after pilot feedback; ~4–6 months): online fee payment adapters, SMS + WhatsApp, web push, live-class link integration, offline attendance PWA, biometric, passkeys/SSO, advanced analytics, support-access, parent-teacher meetings, ID cards, discipline, progress tracking, self-serve billing via the chosen provider.

Future: embedded video, library/transport/hostel/inventory, alumni, payroll, mobile apps, AI assistance, public API/webhooks, proctoring, plagiarism integration.

## 3. Complexity by area

| Area                                                         | Complexity             | Why                                                          |
| ------------------------------------------------------------ | ---------------------- | ------------------------------------------------------------ |
| Tenant isolation + RLS + test harness                        | High                   | Foundation of trust; subtle with pooling and background jobs |
| Fees (money correctness, bulk jobs, country variation)       | High                   | Invariants, rounding, idempotency, auditing                  |
| Assessments (timers, randomisation, grading rules, approval) | High                   | Server-authoritative state, fairness                         |
| Subscription lifecycle + billing provider                    | High                   | State machine, webhooks, dunning, retention                  |
| Messaging + communication policy + moderation                | High                   | Safeguarding, real-time, abuse handling                      |
| Timetable (constraints)                                      | Medium                 | Exclusion constraints; auto-generation deferred              |
| Attendance                                                   | Medium                 | Volume at peak times, time zones, offline later              |
| Import/export                                                | Medium                 | Validation UX, large files                                   |
| Notifications                                                | Medium                 | Provider variability, consent                                |
| Academic structure                                           | Medium                 | Flexibility without over-abstraction                         |
| Students/staff/guardians CRUD                                | Low–Medium             | Many fields, permissions                                     |
| i18n/RTL/a11y                                                | Medium (cross-cutting) | Needs discipline from day one                                |

## 4. Risk register

| #   | Risk                                                                                                                                                                   | Likelihood          | Impact   | Mitigation                                                                                                                                                            | Owner         |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| R1  | Cross-tenant leak                                                                                                                                                      | Low (with controls) | Critical | RLS + composite FKs + isolation suite + table inventory + external review                                                                                             | Engineering   |
| R2  | Scope explosion (30+ modules)                                                                                                                                          | High                | High     | Strict MVP, module created only when scheduled, pilot-driven Phase 2                                                                                                  | Product owner |
| R3 | Payment collection is deferred (owner will supply the QR/method after the app is stable) and Stripe is not available for Pakistan, so money is collected outside the product at first | High | Medium | Internal payment records and invoices work without any integration; `PaymentCollectionPort` keeps the later integration small; no placeholder QR or provider | Product owner |
| R4  | Local payment/SMS integrations slower than expected (PTA sender-ID registration reported at 3–5 days to >20 business days depending on source; carriers vary)          | High                | Medium   | Email + in-app first; start SMS registration early in M4; WhatsApp evaluation                                                                                         | Product owner |
| R5  | Privacy/legal exposure (children's data, multiple jurisdictions; PK law still a bill per sources)                                                                      | Medium              | High     | Minimisation, consent, export/delete; counsel review before each market launch; no compliance claims                                                                  | Product owner |
| R6  | Young framework versions (NestJS 12 released 2026-08-27; pre-1.0 Drizzle/Kysely)                                                                                       | Medium              | Medium   | M0 spike, pin versions, repository abstraction, documented fallback                                                                                                   | Engineering   |
| R7  | Solo-founder capacity/bus factor                                                                                                                                       | High                | High     | Docs-as-you-go, runbooks, simple stack, managed DB, automation                                                                                                        | Product owner |
| R8  | RLS/pooler pitfalls (session vars, owner bypass)                                                                                                                       | Medium              | High     | Transaction-local settings, non-owner role, tests run as `app_runtime`                                                                                                | Engineering   |
| R9  | Uptime/data loss on cheap infra                                                                                                                                        | Medium              | High     | Managed Postgres with PITR, off-site backups, restore drills, status monitoring                                                                                       | Engineering   |
| R10 | Urdu/Arabic typography and RTL regressions                                                                                                                             | Medium              | Medium   | RTL in E2E from M2, native review, font testing                                                                                                                       | Engineering   |
| R11 | Pilot churn due to missing features (e.g. SMS, online fee payment)                                                                                                     | Medium              | Medium   | Validate must-haves with pilots before M7; keep manual flows excellent                                                                                                | Product owner |
| R12 | Child-safety incident in messaging                                                                                                                                     | Low                 | Critical | Windows/role pairs/report/block/moderation queue, retention, guardian visibility; ship messaging last                                                                 | Product owner |
| R13 | Dependency supply-chain compromise                                                                                                                                     | Low                 | High     | Lockfile, audit, minimal deps, provenance checks, CI scanning                                                                                                         | Engineering   |
| R14 | Vendor lock-in/cost spikes (managed DB)                                                                                                                                | Low                 | Medium   | Standard Postgres only; portable Docker deployment; documented migration path                                                                                         | Engineering   |

## 5. External dependencies

**None are needed today.** Development is local only (`cloud.md` Part A). The items below become relevant only after the owner approves hosting; none is purchased, registered or provisioned now.

| Dependency | Needed by | Notes |
| ---------- | --------- | ----- |
| Email provider + SPF/DKIM/DMARC | After local notification work, before any real sending | Local development uses a mail-capture tool; verify pricing at purchase |
| Domain, DNS, TLS | Staging/production only | Deferred; `*.localhost` is used locally |
| Managed PostgreSQL, hosting VM, object storage | Staging/production only | Options and PKR estimates in `cloud.md` Parts B–D |
| Error tracking, uptime monitoring | Staging/production only | Free tiers at pilot |
| SMS provider + PTA/carrier sender-ID registration | Phase 2 | Lead time varies widely; start well before needed |
| **Payment method (QR, provider, bank)** | **Future, supplied and approved by the owner after the app is stable** | Not requested now; integrates via `PaymentCollectionPort` (ADR-0005) |
| Legal counsel (privacy, terms, DPA) | Before pilot | Not engineering, but gating |
| External penetration test | M10 | Budget item |

## 6. Cost summary

Hosting is not being purchased. Estimated future infrastructure in PKR (`cloud.md` D1): **pilot ≈ PKR 20,000–35,000/month**, **growth ≈ PKR 100,000–170,000**, **scale ≈ PKR 460,000–1,140,000**, excluding SMS/WhatsApp pass-through. At the decided PKR 30 per student per month, pilot infrastructure alone needs roughly 700–1,200 students to break even (see the business check in `cloud.md` D1). Development cost is time, as estimated in §2.

## 7. Stage gates

| Gate                                         | Condition                                                                                                                                                                          |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Stage 1/2 → 3 | Done: documents approved and build started by the owner |
| Stage 3 → M1 | `pnpm test` and the local run commands in `cloud.md` Part A work from a clean clone; CI green on a PR; auth-library ADR merged (ADR-0004a) |
| Each milestone                               | PLAN reviewed → IMPLEMENT → REVIEW (tests, lint, types, build, security checks, isolation suite, acceptance criteria evidence) → progress report → your approval before push/merge |
| Pilot go-live                                | M10 evidence pack and your explicit approval                                                                                                                                       |
| Billing code (M9) | Owner approves the student billing rules in `subscription-model.md` §4 |
| Any hosting, domain, paid service, payment method, or production deploy | Your explicit approval, every time; none is planned until the app is stable |
| Merge into `main` | Your explicit approval of each PR |
