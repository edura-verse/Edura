# Edura School OS expansion: design and 10-stage plan

Status: **Draft for owner review** (2026-12-13). Nothing in this document is built yet.
Source brief: the "Edura complete product enhancement" master prompt (2026-12-13).
Audit baseline: `origin/main` at `a9a831f` (PR #136). The local `main` checkout is 66 commits behind and was not used.

This document is three things at once:

1. **The gap analysis** the brief asks for (section 3): what exists today, with evidence.
2. **The shared design** every stage builds on (section 4).
3. **The 10-stage plan** (section 5) and the **stage gate** that runs after every stage (section 6): two separate test passes covering the code and the UI.

---

## 1. Goal and what "done" means

Make Edura a single, secure operating system for Pakistani schools, colleges and multi-campus organizations. That means covering finance, HR, payroll, admissions, communication, timetabling, inventory, teacher AI tools and head-office reporting, all built into the product that already exists.

A stage is **done** only when all of these hold:

- Every feature in the stage is persisted, permission-checked on the backend, tenant- and campus-isolated by RLS, audited, reachable from the menu and search, documented in the user guide, and on the phone app where its users are phone users.
- **Pass 1** (implementation) and **Pass 2** (adversarial) both pass (section 6), and every defect found has been fixed and re-tested.
- A stage report is appended to `docs/product/implementation-status.md` with the real commands and their real results.

If a feature depends on an outside account that does not exist yet (payment gateway, SMS, WhatsApp, push), the real integration code is built and tested against the provider's documented contract, and the feature is reported as **blocked on credentials**, never as working.

## 2. Ground rules carried into every stage

These are existing owner rules. The brief does not override them.

| Rule | Effect on this plan |
|---|---|
| Never merge to `main`; owner approves every merge | One branch and one PR per stage. I open the PR only when you say so. |
| Never touch the owner's uncommitted files | All work happens in worktrees (`~/Eduverse-os-sN`). The main checkout is not used. |
| User guide in sync (CLAUDE.md) | Every stage edits `docs/user-guide/build.py` and `GATE`, rebuilds the PDF, and regenerates `manual.ts` and `features.ts`. |
| Mobile parity (2026-12-08) | Every stage has a Flutter section. Admin-only back-office screens may be web-only **only if you approve** (decision D2). |
| Product text says organization / institute / campus, never "school" | Applies to all new screens, letters, PDFs and guide text. |
| Big next steps open on a new page | Wizards (payroll run, timetable generation, enquiry conversion, stock receipt) are routed pages, not growing panels. |
| Branches only, local verification, no deploys | No production or dev-server deploys, and no migrations run against Neon dev or production. |
| Migration RLS trap | Data migrations set `app.tenant_id` per institution or they silently do nothing. |
| No fake integrations | A sandbox payment adapter exists only outside production and is labelled **SANDBOX** on every screen that uses it. |
| Biome scope trap | Run `biome --write` only on changed files. |

## 3. Gap analysis: what exists today

Status key: **Exists** (complete), **Partial** (gap named), **Missing**.

### 3.1 Platform (what every new module reuses)

| Area | Status | Evidence / note |
|---|---|---|
| Tenant isolation | Exists | Institute = tenant. `Db.withTenant` sets `app.tenant_id`, `app.user_id`, `app.campus_id` and `app.org_level` per transaction (`platform/db/db.ts:59-68`). RLS comes from `enable_tenant_rls()` (0001) plus restrictive campus RLS (0012). |
| Campus-scoped access | Exists | `membership_roles.campus_id` (null = whole institute), `campusAccess()`, `actorIn` (`platform/authz/actor.ts:28`). |
| Permissions | Exists | Keys in code (`platform/authz/permissions.ts`), `@RequirePermission`, role templates in code, new keys backfilled by migration. |
| Plan features | Exists | `@RequireFeature` + `PlanGuard` on `plans.features` (`billing/http/require-feature.ts`). |
| Audit | Exists | `recordAudit(tx, …)` / `TenantService.audit()` in the same transaction. |
| Money | Exists | `int4` paisa everywhere (cap PKR 21.47 M per value). Totals are cast to `bigint` in SQL. No floats. |
| Approvals | Missing | Each module hand-codes its own status column (requisitions, quotes, results, calendar). |
| Background jobs | Partial | Only the webhook outbox worker (`worker.ts`, retries with backoff), an hourly recordings sweep, and in-memory meeting reminders that are lost on restart. No general queue. |
| Notifications out of the app | Partial | `notification_deliveries` has channel and status columns, but `ADAPTERS = {}`. Email (Resend) is wired only to the internal portal. No SMS, WhatsApp or push. |
| AI | Partial | `AiService.complete()` on Bedrock with budgets, a cache and rate limits. Used only by Rahbar. Output is capped at 300 tokens, per-tenant spend is kept in memory, `ai_usage` has no tenant column, and there is no plan gate. |
| Exports | Partial | pdfkit (vouchers, letters, certificates), a hand-made XLSX writer (people only), ledger CSV. |
| Search | Exists | Ctrl+K client-side search over lists, menu entries and the generated `features.ts`. |
| UI kit | Exists | `PageHead`, `Table` (no pagination or sorting), `Card`, `Stat`, `Pill`, `DataForm`, `ModalButton`, `globals.css`. |
| Tests | Exists | Backend Vitest with real Postgres 18 (embedded locally, container in CI), 54 integration files. Web Vitest with jsdom. Flutter test with a fake API. CI runs lint, typecheck, migration drift, test, build and audit. |
| E2E | Partial | No Playwright. A working headless-Chrome CDP harness lives **outside the repo** at `/var/tmp/edura-e2e` (used for PR #134). |

### 3.2 Feature areas in the brief

| Brief area | Status | What exists | What is missing |
|---|---|---|---|
| Fee structures | Exists | `fee_structures` (fixed `kind` enum), generation per period, idempotent | Custom fee heads |
| Concessions / scholarships / discounts | Partial | Per-voucher append-only `fee_adjustments` | Standing per-student concessions applied automatically; sibling discount is a label only |
| Installments | Missing | – | Everything |
| Late fees | Exists | Per-voucher rule, accrued when read; bulk apply | – |
| Refunds | Missing | Code blocks reductions below the paid amount | Everything |
| Partial payments / balances | Exists | `fee_voucher_balances` view | – |
| Payment allocation | Missing | One payment = one voucher; overpayment rejected | Spreading one amount over several vouchers |
| Duplicate-payment guard | Partial | Row lock + overpayment cap | Idempotency key; two identical partial payments both succeed today |
| Receipts | Partial | HTML print page | Receipt numbers, PDF, parent access. Gated by the `finance` feature, so Basic-plan institutes cannot open receipts at all (bug) |
| Parent fee history | Partial | Vouchers + PDF via `/me/fees` | Payment rows and receipts |
| Defaulters / class and campus reports | Partial | Overdue filter, institute-wide overview | Aging report, per class / per campus, export |
| Reconciliation | Missing | Per-collector totals only | Bank statement matching |
| Online payment (parents) | Missing | `PaymentCollectionPort` interface, no adapter | Provider, intents, webhooks, sandbox |
| Payroll | Missing | `staff_profiles.salary_minor` only | Everything |
| HR employee records | Partial | Designation, department, joining date, employee ID, custom fields | Contract, probation, emergency contacts, documents, employment status, exit / clearance |
| Leave | Missing | "leave" exists only as an attendance status | Types, entitlements, balances, applications, approvals |
| Appraisals | Missing | – | Everything |
| HR letters | Partial | Letters module: 5 built-in templates (1 for staff), custom templates, PDF, serials, revoke, audit | Appointment, verification, promotion, warning, leave approval, contract renewal |
| Admission CRM | Missing | Student creation (pending until paid via Student Store), username / email / admission-number uniqueness | Enquiries, pipeline, follow-ups, public form, documents, assessments, decisions, conversion, analytics, name + DOB + B-form dedup |
| Parent communication | Partial | In-app notices to staff, students, guardians or one class; manual in-app fee reminders; in-app absence alerts; DMs | Templates, campus targeting, scheduling, external channels, dispatcher, retries, opt-out, delivery reports |
| Timetable | Partial | Periods, breaks, rooms, manual grid editor, DB-enforced class / teacher / room clash rules, class / teacher / room views | Generator, teacher availability, weekly requirements, workload limits, versions, approval, publish. Bugs: working days are hardcoded to Mon-Sat, room capacity is never checked, clashes across campuses with different period times are not caught |
| Inventory and assets | Missing | Requisitions (request → review → approve → fulfil, no stock link). "Student Store" is buying student places, not goods | Everything |
| AI teacher suite | Missing | Manual question bank; Bedrock service | Lesson planner, worksheets, exam builder, saved generations. Exam paper builder exists only on unmerged branch `feat/fee-charges` (commit 3850024, migration number clashes) |
| Multi-campus / head office | Partial | Org → Institutes → Campuses; org console (counts, admins, payment details); campus-scoped roles | Cross-institute roll-ups, campus comparison, shared content library, franchise billing |
| Reporting | Partial | Dashboard summary, a few exports | Reports hub, scheduled reports |
| Mobile | Partial | 12 Flutter feature folders | Most new areas |

### 3.3 Classification (as the brief asks)

- **Existing and complete:** tenancy / RLS, permissions, audit, fee structures, late fees, partial payments, voucher PDF, staff directory, staff attendance, manual timetable and clash rules, question bank, in-app notifications, guardian multi-child views.
- **Existing but needs improvement:** fee concessions, receipts, parent fee history, defaulter and finance reports, duplicate-payment guard, HR profile fields, HR letters, communications, timetable, AI service, org console, exports, Table component, e2e harness.
- **Missing:** approvals engine, job queue, installments, refunds, allocation, reconciliation, online payments, payroll, leave, appraisals, exit workflow, admission CRM, external messaging, timetable generator, inventory and assets, AI teacher tools, org reports, franchise billing, reports hub.
- **Blocked by outside accounts:** live online payments (merchant account), SMS (provider account), WhatsApp (Meta business verification + approved templates), push (Firebase project), school-app email (sending domain for Resend).
- **Not appropriate as specified:** "AI performance scores" (appraisals stay human-scored; AI may only draft comments, labelled). "Guaranteed optimal timetable" (the generator finds a feasible timetable and scores it; it never claims to be optimal).

## 4. Shared design (applies to every stage)

### 4.1 Where code goes

New backend modules follow the existing layout (`domain/`, `application/`, `infrastructure/schema.ts`, `http/`):

| Module | Status | Holds |
|---|---|---|
| `platform/approvals` | new, Stage 1 | Approval policies, requests, actions, delegation |
| `platform/jobs` | new, Stage 1 | Durable job queue run by the existing `worker.ts` process |
| `fees`, `finance` | extended, Stage 2 | Concessions, installments, refunds, allocation, receipts, reconciliation, reports |
| `platform/payments` | extended, Stage 2 | Provider adapters behind the existing `PaymentCollectionPort` |
| `hr` | new, Stage 3 | Employment records, documents, exit, leave, appraisals (letters stay in `letters`) |
| `payroll` | new, Stage 4 | Salary components, profiles, loans, runs, payslips |
| `admissions` | new, Stage 5 | Enquiries, pipeline, applications, conversion |
| `communications` | extended, Stage 6 | Templates, campaigns, scheduler, dispatcher, channel adapters, preferences |
| `academics/timetable` | extended, Stage 7 | Constraints, generator, versions |
| `inventory` | new, Stage 8 | Items, stock movements, suppliers, POs, assets |
| `ai-tools` | new, Stage 9 | Lesson plans, worksheets, exam builder, saved generations (reuses `platform/ai`) |
| `organizations` | extended, Stage 10 | Org reports, comparison, shared library, franchise billing |
| `reports` | new, Stage 10 | Reports hub, scheduled reports (reuses each module's report queries) |

No new services or processes. The only long-running extra is the existing `worker` container.

### 4.2 Data rules

- Every new table has `institution_id` (`tenantCol`) with `enable_tenant_rls()`. Operational tables also get `campus_id` with the restrictive campus policy, the same as fees.
- **Money** is `integer` paisa per row. Run totals and report aggregates use `bigint`. Percentages are stored as **basis points** (`int`, 1250 = 12.50%). Rounding rule: half away from zero, applied once per line and never on totals. One shared helper `pct(amountMinor, bps)` gets unit tests for the rounding edge cases.
- **History is append-only** where it matters: payments, refunds, stock movements, payroll lines, approval actions. These use `REVOKE UPDATE, DELETE` as in 0008. Corrections are new reversing rows.
- **Locking:** a locked payroll run, a published timetable version and an issued receipt are immutable. A trigger rejects `UPDATE` once `locked_at` is set.
- **Idempotency:** every money-writing or message-sending POST takes a client-generated `idempotencyKey` (UUID made when the form opens). It is stored in a `unique (institution_id, idempotency_key)` column on the row it creates. A repeat returns the original row instead of creating another.
- Dates are `date` in the institute's calendar. Timestamps are `timestamptz`, shown in `Asia/Karachi` (the institute setting where one exists). Monthly periods are `YYYY-MM` text, as vouchers use today.
- Migrations take the next free number at build time (after `main` and any open PR that adds migrations), are checked with the CI drift step, and are never destructive: no column drops on existing data.

### 4.3 Approvals engine (Stage 1, used by Stages 2-10)

One engine instead of one per module.

- `approval_policies (institution_id, kind, steps jsonb, active)`. Each step is `{permission, minAmountMinor?}`. Example: a refund needs a `finance:manage` holder, and above PKR 50,000 also an `approvals:manage` holder (a step whose `minAmountMinor` the amount does not reach is skipped). A missing policy means the default policy that each kind declares in code.
- `approval_requests (id, institution_id, campus_id, kind, subject_id, summary, amount_minor, status pending|approved|rejected|cancelled, current_step, requested_by, created_at, decided_at)`, unique on `(kind, subject_id) where status = 'pending'`.
- `approval_actions` (append-only): `approve | reject | comment | delegate | escalate`, with actor, step and note.
- `approval_delegations (from_user, to_user, from_date, to_date)`.
- Rules: nobody approves their own request. Each step needs a different approver unless the policy allows otherwise. Rejection needs a reason. A decision locks the request row (`FOR UPDATE`) and calls the kind's registered handler (`onApproved` / `onRejected`) **in the same transaction**, so the subject can never be half-approved.
- Escalation: a daily job flags requests pending longer than the policy's `escalateAfterDays` and notifies the next permission holder.
- UI: **Approvals** page (my queue, my requests, history) plus **Approval Rules** settings. Each module shows the request status on its own page.
- Kinds wired by later stages: `fee_refund`, `fee_concession`, `fee_adjustment_high`, `payroll_run`, `salary_change`, `leave`, `admission_decision`, `timetable_publish`, `purchase_order`, `stock_write_off`. Existing requisitions keep their own flow (working, tested). They move onto the engine only in Stage 8, when they gain the PO link.

### 4.4 Job queue (Stage 1)

- `jobs (id, institution_id, kind, payload jsonb, run_at, status queued|running|done|failed|dead, attempts, max_attempts, last_error, idempotency_key unique, locked_until)`.
- Picked with `FOR UPDATE SKIP LOCKED`, following the existing webhook-worker pattern: a SECURITY DEFINER `jobs_due_institutions()`, then `withTenant` per institution. So every job runs with the right tenant context, and RLS still applies.
- Backoff 30 s → 2 m → 10 m → 1 h → 6 h. After `max_attempts` the job is `dead` and shows on an admin **Background Tasks** page with a retry button.
- Runs in the existing `worker` process. The in-API fallback is gated by an env flag, as `WEBHOOK_WORKER` is.
- First users: notification dispatch (Stage 6), scheduled messages, scheduled reports, fee reminders, leave accrual, approval escalation, timetable generation, low-stock alerts.

### 4.5 Permissions and plan features

New permission keys. Each goes into the code list, into role templates, and into a migration backfill:

| Key | Default roles |
|---|---|
| `approvals:manage` (edit rules) | Owner, Institute Admin |
| `hr:read`, `hr:manage` | Owner, Institute Admin, HR (new template) |
| `leave:approve` | Owner, Institute Admin, Campus Admin, HR |
| `appraisals:manage` | Owner, Institute Admin, HR |
| `payroll:read`, `payroll:manage`, `payroll:approve` | Owner, Accountant (`read` + `manage`), Owner (`approve`) |
| `admissions:read`, `admissions:manage` | Owner, Institute Admin, Campus Admin, Admission Officer (new template) |
| `comms:configure` | Owner, Institute Admin |
| `inventory:read`, `inventory:manage` | Owner, Institute Admin, Store Keeper (new template) |
| `ai:use` | Teachers and admins |
| `org:reports` | Super Admins (org level) |

Every staff member can apply for leave and see their own payslips and appraisals through `/me/*` routes. These need no permission and are scoped to self, the same way family views work now.

New plan feature keys: `hr`, `payroll`, `admissions`, `comms_channels`, `timetable_generator`, `inventory`, `ai_teacher`, `org_reports`, `franchise`. Which plan gets which is **decision D1**. Fee improvements in Stage 2 are ungated (the receipts bug fix included), because fees are core on every plan.

### 4.6 External providers

- One port per capability (`PaymentGateway`, `SmsSender`, `WhatsAppSender`, `EmailSender`, `PushSender`), with real adapters that make real HTTP calls.
- Provider credentials are stored per institution, encrypted with AES-256-GCM under a server key (`PROVIDER_SECRETS_KEY`, held in SSM in production). They are never returned to the browser; the settings page shows only "set" / "not set" and the last 4 characters.
- Webhooks: signature verified with the provider's scheme and compared in constant time. Each event is deduplicated through a `unique (provider, event_id)` table. Old events outside the provider's replay window are refused.
- A **sandbox** adapter exists for payments and messaging so the flows can be tested end to end. It is refused at boot when `NODE_ENV=production`, and every screen using it shows a SANDBOX banner.
- Delivery states are always `queued → sent → delivered | failed | unknown`. "Sent" means the provider accepted the message. "Delivered" means a delivery receipt arrived. Nothing is ever shown as delivered without that receipt.

### 4.7 UI rules

- Reuse `PageHead`, `Card`, `Stat`, `Pill`, `DataForm`, `ModalButton` and `globals.css`. No new UI library.
- Stage 1 upgrades `Table` once for everyone: server-side pagination (`?page&pageSize`), sortable columns, a filter row, an "Export" menu (CSV / XLSX via `buildXlsx`), and a skeleton while loading. New lists use it; old lists keep working unchanged.
- Every page has a title, one primary action, filters where the list can exceed 25 rows, a useful empty state, an error state with the API error message, and destructive actions behind a confirm. Status is always text plus colour, never colour alone.
- Menu: new groups **HR** and **Admissions**. **Finance** gains the Payroll section. **Admin** gains Inventory, Approvals and Background Tasks. Entries appear only when the plan feature and the permission are both present (`nav-config.ts` already supports this).
- Breakpoints checked at 375, 768 and 1280 px. Wide tables scroll inside their card, never the page.
- Accessibility: labels on every field, `<dialog>` focus trap (native), visible focus, `aria-live` for form errors and job progress, contrast at least 4.5:1.

### 4.8 Mobile (Flutter)

Per stage, the phone app gets the screens its phone users need:

- **Guardians and students:** receipts, payment history, Pay online, admission enquiry status, messages and preferences, timetable.
- **Staff:** apply for leave, my leave, my payslips, my appraisal, approvals queue (approve and reject on the phone), my timetable, my assets.
- **Teachers:** AI lesson planner and worksheet viewer.

Each gets a route in `lib/app/router.dart`, a feature folder, and tests with `fake_api.dart`. Heavy back-office work (running payroll, generating timetables, stock receipt, reconciliation) is web-only **if you approve D2**.

### 4.9 Documentation per stage

- User guide (CLAUDE.md steps 1-5).
- `docs/product/implementation-status.md`: one section per stage with Pass 1 / Pass 2 results, the commands, defects found and fixed, and known limitations.
- API: new error codes added to `docs/api-errors.md` and `platform/errors/error-codes.ts`.
- Setup: new env vars added to `.env.example` and `docs/architecture.md`, and provider setup steps in `docs/integrations/<provider>.md`.

## 5. The 10 stages

Ordered by dependency first, value second. Each stage is one branch (`feat/os-sN-<name>`) and one PR, stacked on the previous stage until that stage is merged. Effort is given in working sessions as an honest range, not a promise.

### Stage 1: Foundations (approvals, jobs, list kit, e2e harness)

**Why first:** Stages 2-10 all need approvals, background jobs, paginated tables and the UI test harness. Building them once avoids eight copies.

- **Backend:** `platform/approvals` (4.3), `platform/jobs` (4.4), shared idempotency helper, `pct()` rounding helper, pagination / sort / filter helper for list endpoints.
- **Web:** Approvals page (queue, my requests, history, detail with timeline), Approval Rules settings, Background Tasks page (failed and dead jobs, retry), upgraded `Table` (4.7).
- **Mobile:** Approvals queue with approve / reject.
- **Test tooling:** move the headless-Chrome harness from `/var/tmp/edura-e2e` into `tools/e2e/`. It gets a fresh-org seeding script, multi-role sign-in, viewport checks at 375 / 768 / 1280, a horizontal-overflow check, a console-error check, and a screenshot set per page. It is plain Python + CDP and adds no new npm dependency.
- **Guide:** Approvals, Approval Rules, Background Tasks.
- **Exit:** a sample kind (`demo`, test-only) goes through two-step approval, delegation, rejection and escalation. A job retries and goes dead as designed under forced failures.
- **Effort:** 2-3 sessions.

### Stage 2: Fees and collections (finish what exists, plus online payment)

- **Fee heads:** a `fee_heads` table (name, kind, taxable flag). Structures and voucher charges may reference a head. The existing `kind` enum stays for compatibility.
- **Standing concessions and scholarships:** `student_concessions (student, head or all, bps or fixed, from, to, reason, approval)`. Applied **automatically at voucher generation** as `fee_adjustments` rows, so the existing append-only trail stays the single source.
- **Sibling discount:** an institute rule (2nd child x bps, 3rd+ y bps), computed from `guardian_links` at generation and applied as a concession.
- **Installments:** split a voucher into N installment vouchers with due dates. Each has its own voucher number, and the parent voucher is marked split. Late fees apply per installment.
- **Refunds:** a `fee_refunds` table (append-only) that needs `fee_refund` approval. The balance view becomes gross + adjustments − payments + refunds. A refund records the method and reference only; Edura moves no money.
- **Allocation:** "Collect for student" spreads one amount over the oldest open vouchers first, in one transaction, under one `receipt_no`. Excess is refused; advance credit is out of scope (YAGNI, see section 9).
- **Duplicate guard:** `idempotency_key` on `fee_payments`, `fee_refunds` and `fee_adjustments`.
- **Large adjustments:** a reduction above the institute's threshold (set in Approval Rules; none by default, so today's behaviour is unchanged) goes through `fee_adjustment_high` approval instead of applying at once. New standing concessions go through `fee_concession`.
- **Receipts:** an institute receipt number sequence, a receipt PDF via pdfkit (same style as the voucher), and parents see payments and receipts via `/me/fees/:id/payments` and `/me/receipts/:no/pdf`. Receipts stop being gated by the `finance` feature (bug fix).
- **Reports:** defaulters with aging buckets (0-30 / 31-60 / 61-90 / 90+), filtered by class, campus and fee head, with export and a "Send reminder to these" action. Collection by class, by campus and by head. Day-book of collections.
- **Reconciliation:** upload a bank statement CSV (column mapping saved per institute). Lines are matched to payments by voucher number, then amount + date ± 2 days. The screen shows matched / unmatched / ambiguous, and a person confirms matches. Nothing auto-posts.
- **Online payments:** the `payment_intents` and `payment_events` tables, the webhook endpoint, and the sandbox adapter. A real provider adapter needs **decision D3**. Until a provider is configured, Pay online is hidden for that institute.
- **Pages:**
  - new: Fee Heads, Concessions & Scholarships, Installment Plans (wizard page), Refunds, Reconciliation (upload, match review), Defaulters, Finance Reports, Payment Gateway settings, parent Receipts
  - updated: Collect Fee, Student Fee Record, Fees (parent view), Finance Overview
- **Mobile:** parent payment history, receipts (PDF download), Pay online when configured.
- **Exit:**
  - Generating vouchers for a class applies concessions and sibling rules exactly as calculated by hand in the test.
  - A double-clicked payment produces one row.
  - A refund without approval is impossible.
  - Statement matching survives a 2,000-line file.
- **Effort:** 4-5 sessions.

### Stage 3: HR (employee records, exit, leave, appraisals, HR letters)

**Why before payroll:** payroll needs contracts, status, leave and attendance to calculate correctly.

- **Employment record:**
  - `hr_employment` (contract type, contract start and end, probation end, employment status active|probation|notice|exited, department, designation history, reporting manager)
  - `hr_emergency_contacts`
  - `hr_documents` (links to the existing `files` table; types CNIC, degree, contract, other; access via `hr:read` or self)
- **Exit workflow:** resignation or termination → notice period → a clearance checklist (library books, assets from Stage 8, fee dues of staff children, keys) → final settlement flag for payroll → archive (the existing archive path).
- **Leave:**
  - `leave_types` (paid / unpaid, annual entitlement, carry-forward cap, half-day allowed, needs document after N days)
  - `leave_balances` (per staff, per year, a ledger of accrual / used / adjusted rows; the balance is their sum)
  - `leave_applications` going through the `leave` approval
  - Approved leave marks `staff_attendance` as `leave` for those days, in the same transaction.
  - Overlapping and over-balance applications are refused.
  - Cancellation after approval returns the days.
  - Leave calendar and absence report.
- **Appraisals:** cycles (period, criteria with weights that must sum to 100%, reviewers), self-assessment and supervisor assessment with comments and evidence links, weighted score computed by the backend, cycle close locks it. History per staff. No AI scoring.
- **HR letters:** six new built-in templates in the existing letters module (appointment, employment verification, promotion, warning, leave approval, contract renewal) with new placeholders from employment and leave records. Preview, PDF, serial number and audit come from the existing module.
- **Pages:**
  - new: HR Dashboard, Employee profile tabs (Employment, Documents, Emergency, Leave, Appraisals), Leave Types, Leave Applications (manager queue), Leave Calendar, My Leave, Appraisal Cycles, Appraisal form page, Exit page with clearance
  - updated: Staff list and filters, Staff Attendance, Letter Templates
- **Mobile:** My Leave (apply, cancel, balance), leave approvals, my appraisal (self-assessment), my documents (view).
- **Exit:** two simultaneous applications cannot overspend a balance, approved leave appears in attendance, a teacher cannot read another staff member's documents, and an exited employee cannot sign in.
- **Effort:** 4 sessions.

### Stage 4: Payroll

- **Configuration:**
  - `salary_components` (earning|deduction; calculation fixed | bps of basic | bps of gross | per absent day | per late mark | per unpaid leave day | tax table | loan installment; taxable flag; order)
  - `salary_structures` (a named set of components)
  - `staff_salary_profiles` (staff, structure, basic, overrides, bank IBAN, effective_from; a history table). The existing `staff_profiles.salary_minor` is migrated in as the first profile, with basic = salary.
- **Tax:** `tax_tables` (slabs with fixed + bps over threshold, effective period). Empty by default: Edura never assumes a tax rate. The accountant enters the current slabs, and the guide says so.
- **Loans and advances:** `staff_loans` (principal, installments, start month) and a repayment schedule. Each payroll run adds the due installment as a deduction line. Early settlement and skipping a month each need approval.
- **Run lifecycle:**
  1. **draft:** the backend calculates everything from profiles, attendance, leave and loans, with a preview and per-line explanation ("3 unpaid leave days × PKR 1,612").
  2. **submitted:** goes through `payroll_run` approval.
  3. **approved → locked:** immutable from here.
  4. **paid:** payment is recorded per staff or in bulk with method and reference.
  - One run per campus per month, enforced by a unique index.
  - A correction is a separate **adjustment run** that references the original. The original never changes.
- **Posting:** marking a run paid creates one `ledger_entries` expense per run under "Salaries" (category fixed in code) with a link back, so Income & Expenses stays accurate.
- **Outputs:** payslip PDF (pdfkit), a bank transfer file (generic CSV: name, IBAN, amount, reference; bank-specific formats added when a bank's spec is supplied), a payroll register XLSX, and reports (monthly cost by department and campus, component totals, loans outstanding).
- **Visibility:** `payroll:read` sees amounts. Everyone else sees only their own payslips via `/me/payslips`. Salary fields are stripped from every other API response; there is a test for this.
- **Pages:** Payroll Dashboard, Salary Components, Salary Structures, Staff Salary Profiles, Loans & Advances, Run Payroll (wizard page), Run review and approval, Payroll History, Payslip viewer, Payroll Reports, Payroll Settings (tax tables, pay day, rounding display).
- **Mobile:** My Payslips (list, PDF), payroll approval in the Approvals queue.
- **Exit:**
  - A hand-calculated fixture of 12 staff (allowances, unpaid leave, a late rule, a loan, a tax slab) matches to the paisa.
  - A second run for the same month is refused.
  - A locked run cannot be edited through the API or SQL as `app_runtime`.
  - A teacher sees only their own payslip.
- **Effort:** 4-5 sessions.

### Stage 5: Admission CRM

- **Data:**
  - `admission_stages` (configurable, ordered; terminal flags approved / rejected / withdrawn / enrolled; default set from the brief)
  - `enquiries` (child name, DOB, B-form no., gender, desired class, campus, source, guardian name / phone / email, owner officer, stage, next follow-up)
  - `enquiry_activities` (note, call, visit, stage change, all append-only)
  - `enquiry_documents` (files)
  - `admission_assessments` (date, subject scores, result)
- **Public enquiry form:** `/{institute-code}/enquire` on the public site, behind the URL mask like the other public pages. Rate limited per IP, with a honeypot, and Cloudflare Turnstile when a site key is configured. Only enquiry fields are written; nothing becomes a user account.
- **Dedup:** on create, matching B-form, or guardian phone + child name + DOB, shows "possible duplicate", and staff can merge.
- **Decision:** approve or reject goes through `admission_decision` approval when the institute turns that on.
- **Conversion:** "Enrol" opens a pre-filled new-student page that calls the existing `insertStudent`, which reuses a guardian by email. So the student enters as `pending_payment`, as today, and goes through the Student Store quote. The enquiry is linked to the student and closed. One click cannot create a second student: unique `enquiries.student_id`, plus the idempotency key.
- **Campus scoping:** an officer sees only enquiries of the campuses in their role scope (campus RLS).
- **Pages:** Admissions Dashboard (by source, by campus, conversion rate, overdue follow-ups, officer performance, monthly trend), Enquiries list, Pipeline board (drag between stages, keyboard alternative), Enquiry detail, Follow-up calendar, Application review, Admission Settings (stages, sources, decision approval on / off), public Enquiry form.
- **Mobile:** a guardian with an account sees their child's application status. Officers get an enquiry list, follow-ups due today, and a call / WhatsApp deep link (`tel:` / `wa.me`, no API needed).
- **Exit:** enquiry → follow-up → assessment → approve → enrol creates exactly one student and one guardian (reused when the email matches). An officer at campus A cannot open a campus B enquiry by ID.
- **Effort:** 3-4 sessions.

### Stage 6: Communication hub

- **Templates:** `message_templates` (channel, name, body with `{placeholders}` checked against a known list, language).
- **Audience builder:** roles × campus × class / section × fee status (e.g. guardians with overdue fees) × individual picks. The recipient count is previewed before sending.
- **Campaigns:** `message_campaigns` (draft / scheduled / sending / done), `scheduled_at` run by the job queue. Per-recipient `notification_deliveries` rows (the existing table) carry the state machine `queued → sent → delivered | failed | unknown` and a retry count.
- **Dispatcher job:** batches per channel, provider rate limits, retries with backoff for retryable errors only, and an idempotency key per delivery so a retry never double-sends.
- **Channels:**
  - In-app: existing.
  - Email: Resend, already in the codebase. Needs a verified sending domain, blocked until Domain day.
  - SMS: an adapter for the provider chosen in **decision D4**.
  - WhatsApp: Meta Cloud API adapter with approved templates only; credentials needed.
  - Push: blocked (no Firebase project). In-app + SSE remains.
- **Preferences:** per guardian and per channel opt-out. Emergency notices bypass opt-out, are marked as such, and are audited.
- **Automations moved to the job queue:** fee reminders on a schedule (institute setting: N days before and after due), absence alert to guardians on the chosen channels, exam / result / holiday templates.
- **Pages:** Communication Dashboard, Compose (wizard page: audience → message → channels → schedule → confirm), Templates, Campaigns, Scheduled, Delivery Report (per campaign, per recipient, with retry failed), Provider Settings, Notification Preferences (in My Account, also for guardians).
- **Mobile:** notification preferences, message history; Compose stays web-only (D2).
- **Exit:**
  - With the sandbox adapter forced to fail 2 of 10 sends, those 2 retry, then show failed, and are never counted as delivered.
  - A scheduled campaign sends once even when two workers run.
  - Opted-out guardians are skipped, and the report says so.
- **Effort:** 4 sessions (live channels then need only credentials).

### Stage 7: Timetable generator

- **Inputs (new):**
  - `class_subjects.periods_per_week` and `needs_room_type`
  - `rooms.room_type` (classroom / lab / computer / hall)
  - `teacher_availability` (staff, day, period, unavailable / preferred)
  - `teacher_load_limits` (max per day, max per week, max consecutive)
  - `fixed_lessons` (pinned slots)
  - Uses the existing `working_days` setting.
- **Hard constraints:** no teacher, class or room double-booking (also across campuses, by actual clock time, which is a fix to today's period-ID check); teacher availability; room type and capacity ≥ class size; breaks; fixed lessons; working days.
- **Soft constraints (scored, weighted):** fewer teacher gaps, a subject spread across the week (not twice in one day unless allowed), preferred periods, consecutive-load limit, balanced daily load.
- **Engine:** TypeScript in the worker as a job, with no new dependency.
  1. Validate inputs. Impossible demand (e.g. a teacher with 40 required periods but 36 available) is reported before solving.
  2. Most-constrained-first construction with backtracking, under a time budget.
  3. Local search (swap moves) to improve the soft score.
  4. Output: placed lessons, unplaced lessons each with a reason ("Physics 9-A: no lab free when Mr X is available"), and a score breakdown.
  - The UI says "feasible timetable found, quality score N" and never "optimal".
- **Versions:** `timetable_versions` (draft / submitted / published / archived) with their own entries. The manual editor works on a draft with live revalidation. Publish goes through `timetable_publish` approval and copies the version into the live `timetable_entries` in one transaction. Old versions stay viewable.
- **Pages:** Timetable Dashboard, Scheduling Setup (requirements, availability, limits, room types), Generate (wizard page with progress via job status), Conflicts / unplaced viewer, Draft editor, Teacher / Class / Room views (existing, now per version), Publish & Versions.
- **Mobile:** students, guardians and teachers see the published timetable. Generation stays web-only (D2).
- **Exit:**
  - The seeded fixture (20 classes, 30 teachers, 12 rooms, 2 labs, 6 days × 8 periods) generates with zero hard-constraint violations, checked by an independent validator that shares no code with the solver.
  - An infeasible fixture reports the right reasons.
  - Publishing is atomic.
- **Effort:** 4-5 sessions.

### Stage 8: Inventory and assets

- **Data:**
  - `inventory_categories`
  - `inventory_items` (consumable / asset, unit, reorder level)
  - `stock_locations` (per campus: store, lab, …)
  - `stock_movements` (append-only: receipt / issue / transfer-out / transfer-in / adjustment / write-off, with quantity and unit cost)
  - `stock_levels` maintained in the same transaction with `CHECK (qty >= 0)` unless the institute allows negative stock
  - `suppliers`
  - `purchase_orders` + lines (from an approved requisition or standalone, `purchase_order` approval above a threshold)
  - `goods_receipts` (against PO lines; partial receipts)
  - `assets` (tag number from an institute sequence, item, serial, purchase date and cost, location, assignee, status in-store / assigned / under-maintenance / disposed)
  - `asset_assignments` (to staff, room or class, with return)
  - `asset_maintenance`
  - straight-line depreciation (useful life, salvage) computed for reports and never stored as truth
  - disposal through `stock_write_off` approval
- **Requisitions:** existing requisitions gain item lines and "Create PO", and move onto the approval engine. Existing rows keep working (status mapping in the migration).
- **QR labels:** printable label sheet (A4, tag + QR via the existing `qrcode` dependency). Scanning on the phone app opens the asset.
- **Alerts:** a daily job notifies `inventory:manage` holders of items at or below the reorder level.
- **Pages:** Inventory Dashboard, Item Catalog, Stock Levels, Receive Stock (wizard page), Issue / Transfer, Suppliers, Purchase Orders, Asset Register, Asset detail (assignment, maintenance, history), Labels, Inventory Reports (valuation, movements, low stock, depreciation), Inventory Settings.
- **Mobile:** scan an asset QR → view, assign or return; My Assets for staff; stock count entry.
- **Exit:**
  - 50 concurrent issues of an item with stock 10 leave exactly 10 issued and the rest refused.
  - A transfer is atomic (both rows or neither).
  - The exit clearance in Stage 3 now lists unreturned assets.
- **Effort:** 4 sessions.

### Stage 9: AI teacher suite

- **Service changes:**
  - per-feature output caps (generation up to about 3,000 tokens; Rahbar stays at 300)
  - a tenant column added to usage (`ai_usage_tenant` table, RLS on)
  - per-tenant monthly quota stored in the database instead of in memory
  - plan gate `ai_teacher`
  - a status for each generation (queued / running / done / failed); long runs go through the job queue
- **Privacy:** prompts carry only curriculum inputs (grade, subject, topic, objectives, language). No student names or records are ever sent. Free text typed by the teacher passes through a PII scrubber (phone, CNIC, email patterns) before sending, and there is a test for it.
- **Lesson planner:** inputs as in the brief → structured JSON output (validated against a schema; a malformed answer is retried once, then reported) → editable sections → save → print / PDF (browser print, as report cards do) → regenerate one section.
- **Worksheet generator:** question types MCQ / short / long / fill-in / matching / true-false, difficulty and marks distribution, answer key on a separate page. Questions can be saved into the existing `question_bank`.
- **Exam builder:**
  - Re-land the exam-paper builder from `feat/fee-charges` (commit 3850024, renumbered) per **decision D5**, then add:
    - pull from the question bank by topic, difficulty and marks
    - an "AI suggest questions" option
    - duplicate detection (trigram similarity over the bank, using the existing pg_trgm)
    - section and marks balancing
  - Confidentiality: drafts are visible only to the setter and `papers:review` holders.
- **Academic assistant:** topic explanation, revision plan, activity ideas, outcome mapping. Each is a generation type with its own prompt and the same saving and labelling.
- **Labelling:** every output carries "AI-generated draft, check before use". Nothing is published to students without a teacher's explicit action.
- **Pages:** AI Dashboard (usage, quota), Lesson Planner, Worksheet Generator, Exam Builder, Saved Generations, Template Library (institute-shared prompts and presets), AI Settings (quota, on / off per role), Usage Analytics.
- **Mobile:** Lesson Planner and Saved Generations (view, edit text, share).
- **Exit:**
  - Different inputs produce different, schema-valid outputs: the test asserts on topic terms, not exact text.
  - With the provider down or over budget, the user gets a clear message and no partial save.
  - Prompts in the test log contain no seeded student names.
  - Rate limits hold.
- **Blocked note:** real Bedrock tests need the key in local `.env` (memory: still waiting). Without it the stage verifies with a recorded-response adapter in tests only, and reports live AI as **partially verified**.
- **Effort:** 4 sessions.

### Stage 10: Head office, reports hub and final hardening

- **Org reports:** SECURITY DEFINER aggregate functions (`org_enrollment_summary`, `org_attendance_summary`, `org_fee_summary`, `org_staff_summary`, `org_results_summary`) that:
  - first check that the caller is an `organization_admin` of that org
  - return **aggregates only** per institute and campus, never rows
  - are tested cross-org
- **Pages:**
  - Organization Dashboard
  - Campus Comparison (side by side, chosen metrics and dates)
  - Organization Reports
  - Shared Library: `org_shared_items` holding letter templates, message templates, policy documents and course copies, with "Copy into institute" (a copy, so tenancy stays strict)
  - Org-level Settings (policy templates pushed as defaults)
- **Franchise billing (D6):** if wanted, `franchise_agreements` (institute, royalty rule: bps of collected fees and/or fixed per active student per month, billing day), monthly invoices computed from real collections, adjustments, payments recorded, outstanding and reports. No rates are assumed.
- **Reports hub:** one page listing every report from Stages 2-10 that the user may see. Common filters (date range in Asia/Karachi, campus, class). Export CSV / XLSX / PDF. **Scheduled reports** (job queue + email when email is live, otherwise in-app with the file attached).
- **Final hardening:**
  - Run the existing `security-audit` skill over everything new.
  - Performance pass: `EXPLAIN` on every new report query with 10× seed data, indexes where needed, and no N+1.
  - Accessibility sweep.
  - Global search gains the new lists.
  - Full regression of all 10 stages' e2e flows in one run.
- **Completion report** in the format of the brief, section 25.
- **Effort:** 4-5 sessions.

**Total:** roughly 37-43 working sessions. Each stage is a reviewable PR, so you can stop, reorder or drop any stage after any gate.

## 6. The stage gate: run after every stage

Nothing in the next stage starts until this gate is green and the stage report is written.

### Pass 1: implementation verification (as the author)

1. **Static:** `corepack pnpm run typecheck` (root), `biome check` on changed files, migration drift check (`drizzle-kit generate --name=ci_drift` leaves `database/` clean), `flutter analyze`.
2. **Backend integration tests (Vitest, real Postgres):** for every new endpoint:
   - create / read / update / archive
   - validation errors
   - list search, filter, sort and pagination
   - every status transition
   - every calculation against hand-worked fixtures
   - audit row written
   - `recordAudit` actions listed
3. **Web unit tests:** forms and table behaviour (`frontend/web/test`).
4. **Flutter tests:** each new screen against `fake_api.dart`.
5. **UI run (`tools/e2e`):** a fresh org for the stage, every new page visited as each relevant role (owner, admin, accountant / HR / officer as needed, teacher, guardian, student), at 375 / 768 / 1280 px.
   - Each page: loads, no console errors, no sideways overflow, primary action works.
   - Each form: submit, then confirm the change through the API, which proves persistence and not just the toast.
   - Empty states and loading states are exercised.
   - Screenshots are saved per page and role.
6. **Guide:** `build.py` builds and reports every feature located in the PDF. `export-assistant.py` regenerates without errors.
7. **Full suites:** `corepack pnpm test` (all workspaces) passes, so nothing old broke.

### Pass 2: independent adversarial verification (as a sceptical QA)

Done as separate work after Pass 1 is green. Its tests live in `backend/test/<stage>.adversarial.test.ts` and `tools/e2e/adversarial_<stage>.py`. Where useful, a fresh review agent is given **only the code and this spec**, not my conclusions, to write extra attacks.

| Attack | How it is checked |
|---|---|
| Cross-tenant | Institute B's token on every institute-A ID → 404, never data. Raw SQL as `app_runtime` with B's tenant sees zero rows. |
| Cross-campus | A campus-scoped user tries another campus's IDs and list filters. |
| Parent / staff IDOR | A guardian requests another family's receipt, payslip, enquiry or document by ID. |
| Privilege | A teacher calls admin endpoints directly (API, not just a hidden menu) → 403. The menu hides them too. |
| Duplicates | Same request twice in parallel (`Promise.all`) and double-click in the UI → one row. |
| Concurrency | Parallel approvals, parallel leave applications, parallel stock issues, two workers on one job. |
| Invalid transitions | Approve a rejected item, edit a locked run, pay a refunded voucher, publish an archived version. |
| Money | Rounding edge cases (odd paisa, 33.33%), max values, negative inputs, zero. Totals = sum of lines. |
| Time | Month ends, leap day, 23:30-00:30 PKT around a due date, DST-free assumptions stated. |
| Volume | 2,000 students / 300 staff seed; lists paginate; reports under 2 s locally. |
| Failure | Provider timeout, 500 and bad signature; DB error mid-transaction (nothing half-written); worker killed mid-job (job resumes). |
| Browser | Refresh mid-wizard, back button, expired session → sign-in, permission removed while signed in → next request refused. |
| Injection | XSS in every new free-text field rendered on web and in PDFs; SQL meta-characters in filters; CSV formula injection in exports (`=`, `+`, `-`, `@` prefixed). |

**Defect loop:** every defect is written into the stage report and fixed, its Pass 1 checks are re-run, Pass 2 is re-run, then the full suites are re-run. The stage is marked done only when both passes are green in the same final run.

### Stage report (appended to `docs/product/implementation-status.md`)

`Stage / Status (Complete & verified | Implemented with documented limitations | Partial | Blocked) / Built / New & updated pages / Migrations / Permissions & features / Pass 1 results (commands + counts) / Pass 2 results / Defects found & fixed / Limitations & blockers / Guide changes / Next`

## 7. Branches, worktrees and migrations

- Stage N: branch `feat/os-sN-<name>`, worktree `~/Eduverse-os-sN`. It is created from `origin/main`, or from stage N-1's branch while N-1 is unmerged (stacked).
- Commits, pushes and PRs follow decision D8. Only you merge.
- Migrations take the next free number at build time. If `main` moves (other PRs merge first), the stage migration is renumbered and the Drizzle snapshot rebuilt before the PR. This is the known 0050 / 0053 trap.
- The local stack for UI tests runs from the stage worktree (the `tools/e2e` `up.sh` on ports 5442 / 4010 / 3010), never from your main checkout and never against Neon or production.

## 8. Risks

| Risk | Mitigation |
|---|---|
| Scope is very large (37-43 sessions) | Ten independent gates; each stage ships value alone and can be dropped or reordered. |
| Stacked PRs drift while unmerged | Keep at most 2 stages unmerged; rebase at each gate. |
| `int4` paisa cap (PKR 21.47 M per value) | Fine for single vouchers and salaries. Run totals, reports and org roll-ups use `bigint`, and a test covers the boundary. |
| Payroll errors hurt real people | Hand-worked fixtures, a preview before submit, approval, locking, and corrections only by adjustment runs. |
| External providers unavailable | Real adapters + sandbox + "blocked" status; no fake success anywhere. |
| AI cost | Per-tenant DB quota, plan gate, cache, existing global budget. |
| Owner's uncommitted files (`pricing.ts`, `fees.service.ts`, `store-form.tsx` …) will conflict | Plan cards (`pricing.ts`) change in the stage that adds a plan feature. I check `git merge-file` against your working copy before each PR and tell you about any overlap. |

## 9. Deliberately left out (add when asked)

- Advance fee credit / wallet. Excess payment is refused, as today.
- Bank-specific transfer file formats. Generic CSV until a bank's format is provided.
- Biometric devices for staff attendance (face check-in already exists).
- A drag-and-drop report designer. The reports hub uses fixed, filterable reports.
- Payroll statutory filings (FBR, EOBI returns). Only the configurable deductions are built.

## 10. Decisions needed from you

Defaults are what I will do if you say "go with defaults".

| # | Decision | Default |
|---|---|---|
| D1 | Which plan gets which new module | **Basic:** fee improvements, approvals, leave. **Standard:** + HR, payroll, admissions, communication channels, timetable generator. **Enterprise:** + inventory, AI teacher suite, org reports, franchise billing. |
| D2 | Mobile parity for back-office screens | Phone users get their own views and approvals. Running payroll, generating timetables, reconciliation, stock receipt and message compose are web-only. |
| D3 | Online fee payment provider | Build the gateway layer + sandbox in Stage 2. I research JazzCash, Easypaisa, Safepay, PayFast and 1Link / Raast and write up merchant requirements; the real adapter is built for the one you hold an account with. |
| D4 | SMS provider | Same: adapter interface + sandbox; real adapter for the provider you pick; WhatsApp via Meta Cloud API. |
| D5 | Exam builder base | Re-land the exam-paper builder from `feat/fee-charges` (renumbered) and extend it. |
| D6 | Franchise billing | Build it in Stage 10 only if any customer runs franchises; otherwise skip. |
| D7 | UI testing method | The headless-Chrome harness signs in to **throwaway local test orgs only** (never your browser, never real data), as was done for PR #134. |
| D8 | Commits and PRs | I commit locally on the stage branch when its gate passes. I push and open the PR only when you say so. |
