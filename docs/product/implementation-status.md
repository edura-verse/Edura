# Implementation status: Edura School OS expansion (stages 1 to 10)

Spec: `docs/superpowers/specs/2026-12-13-school-os-expansion-design.md`. Per-stage reports: `docs/product/stage-reports/stage-N.md`.
Foundations contract for the stages: `docs/superpowers/specs/os-foundations-contracts.md`.

**Nothing here is merged or deployed.** The branch chain below is opened as one pull request (`feat/os-s10-head-office` into `main`), waiting for the owner.

## How it was built

Ten stage agents built the stages in parallel on separate branches. They were cut off before finishing (several sessions ended, and the owner then asked for the rest to be done in the main chat without more sub-agents). The stages were then restacked into **one linear chain** with the migration tool, one regenerated migration per stage, and the integration work (conflicts, typecheck, tests, guide, reports) was done on the tip:

| Stage | Branch (kept) | Migration |
|---|---|---|
| 1 Foundations | `feat/os-s1-foundations` | `0059_os1_foundations` |
| 2 Fees | `feat/os-s2-fees` | `0060_os2_fees` |
| 3 HR | `feat/os-s3-hr` | `0061_os3_hr` |
| 4 Payroll | `feat/os-s4-payroll` | `0062_os4_payroll` |
| 5 Admissions | `feat/os-s5-admissions` | `0063_os5_admissions` |
| 6 Communication hub | `feat/os-s6-comms` | `0064_os6_comms` |
| 7 Timetable generator | `feat/os-s7-timetable-gen` | `0065_os7_timetable_gen` |
| 8 Inventory | `feat/os-s8-inventory` | `0066_os8_inventory` |
| 9 AI teacher | `feat/os-s9-ai-teacher` | `0067_os9_ai_teacher` |
| 10 Head office | `feat/os-s10-head-office` (integrated tip) | `0068_os10_head_office` |

The pre-restack tip of every stage is kept on a `backup/feat-os-sN-*` branch. The migration numbering assumes nothing else reaches `main` first; if it does, renumber with `/var/tmp/edura-os/bin/stage_migrations.py` and rebuild the snapshots (the known 0050/0053 trap).

## Where each stage stands

| Stage | Status | Migration | New web pages | Tests added (files) |
|---|---|---|---|---|
| 1 Foundations | Implemented with documented limitations | 0059 | see report | 13 |
| 2 Fees | Implemented with documented limitations | 0060 | see report | 4 |
| 3 HR | Implemented with documented limitations | 0061 | see report | 7 |
| 4 Payroll | Implemented with documented limitations | 0062 | see report | 5 |
| 5 Admissions | Implemented with documented limitations | 0063 | see report | 5 |
| 6 Communication hub | Implemented with documented limitations | 0064 | see report | 8 |
| 7 Timetable generator | Implemented with documented limitations | 0065 | see report | 6 |
| 8 Inventory | Implemented with documented limitations | 0066 | see report | 5 |
| 9 AI teacher | **Partially verified** (no live Bedrock key) | 0067 | see report | 10 |
| 10 Head office | Part A implemented with documented limitations; **Part B (stretch) not done** | 0068 | see report | 6 |

"Implemented" here means: built, covered by tests that pass on the integrated tip, and opened in a real browser (menu pages as the owner and as the other roles). It does not mean a real payment, SMS, WhatsApp or email provider or the real AI model was ever contacted: none of them could be.

## Verification on the integrated tip (`feat/os-s10-head-office`)

All of these were run in the `~/Eduverse-os-s10` worktree, after the last code change they cover unless marked otherwise. Nothing was run against Neon, production or a real organization.

| Check | Command | Result |
|---|---|---|
| Backend tests (embedded Postgres) | `cd backend && corepack pnpm exec vitest run` | 122 files pass, 1 skipped; 1502 tests pass, 3 skipped, 0 fail (842 s). An earlier full run failed one approvals test for a test-isolation reason, fixed (see below) |
| Backend typecheck | `cd backend && corepack pnpm exec tsc --noEmit` | Source files: clean. 15 errors, all in `test/timetable-filters.test.ts`, a file that comes from `main` and was not touched (pre-existing on `main`) |
| Migration drift | `drizzle-kit generate --name=ci_drift` | "No schema changes" (migrations 0059 to 0068 match the schema files) |
| Web unit tests | `cd frontend/web && corepack pnpm exec vitest run` | 34 files, 181 tests pass |
| Web typecheck | `corepack pnpm exec tsc --noEmit` | clean |
| Web production build | `next build --webpack` (with `NODE_ENV=production`) | passes (187 routes). The first attempt failed: see "Defects found" |
| Lint | `biome check` on every changed file | 0 errors (warnings remain, mostly in files that came from the stages) |
| Flutter | `flutter analyze --no-pub`; `flutter test --no-pub` | analyze: no issues. Tests: 82 of 83 pass. The one failure is a clock-dependent fixture (see "Not done") |
| UI smoke (headless Chrome, throwaway local organization, production web build) | `E2E_STAGE=10 python3 tools/e2e/ui_smoke.py <org>` | Owner: all 146 menu pages at 375 px and 1280 px: load, no console errors, no sideways scroll (875 of 876 on the first run; the one failure, Admissions at 1280 px, was fixed and re-checked). As the teacher (55 menu links), accountant (47), HR (29), student (28) and guardian (21): every link in their own menu opens cleanly at 1280 px, 561 of 561 checks. Staff-only pages (HR, payroll, inventory reports, admissions, fee heads, approval rules) are refused to the student, guardian and teacher (16 of 16 checks). Not run: phone-width pass for the non-owner roles, forms submitted through the UI (the API-level tests cover the writes) |
| User guide | `python3 docs/user-guide/build.py` then `export-assistant.py` | PDF rebuilt (204 features, 226 located); `manual.ts` (414 entries) and `features.ts` (183 features) regenerated |
| Assistant accuracy | `test/assistant` (121 tests) | pass; accuracy 37.0 % (370 of 1000) against a floor of 37 %. `main` is at 37.2 %, so there is no margin left |

The Chrome runs used a copy of the web app built in production mode with a local client-IP header (`CLIENT_IP_HEADER=x-local-test-ip`), because production mode refuses to start without an edge-proxy header. The harness gives every page load its own address in that header so the per-IP page limit (600 a minute) is not hit.

## Defects found and fixed at integration

These were not caught by the stage agents' own runs. Each has a test or a check that now covers it.

- **Webhook signatures**: an array-valued signature header was accepted by the shared verifier (`platform/webhooks/verify.ts`); it now refuses it.
- **Communication hub**: a dispatcher wake-up was dropped when sending in the same tick (`notify.ts`); a campaign could be created twice with the same idempotency key (race) and could use another organization's template (`campaigns.service.ts`).
- **Database errors as 500**: class-22 Postgres errors (bad number, bad date) came back as 500; they are now `VALIDATION_FAILED` (400) (`problem.ts`).
- **Admissions**: enquiry bodies accepted unknown fields; they are now strict.
- **AI teacher**: a generation job stayed `running` forever. Cause: the job runs at organization level and wrote a notification without a campus, which the table refuses. The job now passes the generation's campus.
- **HR campus scoping**: the staff directory, a profile and leave balances showed staff of other campuses to a campus-limited approver. All three now follow the campus the person is signed in to.
- **Head office (S10)**: the new organization tables had RLS but not FORCE RLS. Fixed in migration 0068; `rls-inventory` now accepts the organization policy name and still requires RLS to be on and forced.
- **Audit log**: 48 actions from stages 2 to 10 had no plain-language sentence (they would have shown as raw codes). All have one now.
- **Next.js build (not found by `tsc`)**: `finance/heads/page.tsx` exported a constant and `communications/campaigns/page.tsx` exported a component; a page file may export only the page. They are now a local constant and `campaigns/campaign-list.tsx`.
- **Admissions page**: the monthly trend text overflowed its grid column and made the page scroll sideways at 1280 px.
- **Flutter**: the side menu crashed (`null` check) for any person whose HR group mixed entries with and without a sub-heading (`My HR Record` had none). The AI Teacher screens used an icon (`info`) the icon set did not have, so they showed an error instead of the screen. The approvals reject sheet disposed its text controller while the sheet was still animating out. Three `curly_braces` lint hints from stage 1.
- **Stale statements**: the guide said notifications were "not sent yet", the "Fee payments" row did not mention that online payment only has a test provider, and the glossary term "Write-off" took over unrelated assistant questions (renamed "Stock write-off").
- **Stale tests** (code was right, test was out of date): `approvals: a decided request is never escalated…` failed in two full runs (a pass works at most 100 organizations, `jobs_due_institutions`, and the shared test database holds more than that; it now passes until its own job has run); admissions reject status 201; HR error codes (400, not 422); inventory write-off `APPROVAL_NOT_PENDING`; the foundations chain test asked as the chain's last approver; web HR nav count; web button-hint rules for the new fee buttons (hints added on web and in the app, Flutter `hints.dart` regenerated); Flutter tests for the new fees text, scrolling on small screens, rich text and a snackbar covering a button.
- **Test harness**: `tools/e2e/seed.py` used `hr` as a custom role key, which is a built-in role now (S3); `ui_smoke.py` now also signs in as the other roles.

## Not done, and blockers

- **No provider credentials exist for anything outside the platform.** Online payments (S2) run on the sandbox provider only. SMS, WhatsApp and email (S6) run on sandbox providers; a real provider needs an account, a sender and credentials, and WhatsApp needs a Meta Cloud API setup (see `docs/integrations/`). Nothing pretends otherwise: the screens say "test".
- **AI teacher (S9) is only partly verified.** There is no Bedrock key in this environment, so every AI test runs against the recorded-response stub. The real model, its answers and its cost have not been tried.
- **S10 Part B was not done**: other stages' reports inside the Reports hub, global search over the new modules, an `EXPLAIN` pass on the new list queries, an accessibility sweep and a security audit of the stages. The Head office, franchise and Reports hub core are built and tested (43 tests).
- **Pass-2 adversarial test files exist only for S1, S3, S5 and S6.** S2, S4, S7, S8, S9 and S10 have module and permission tests (every route has a permission test for inventory and the AI tools), but no separate hostile-input file.
- **The Flutter app has the screens people use on a phone** (spec D2): the approvals queue, my leave and leave approvals, my appraisals, my HR record, my payslips, fee receipts, admissions enquiries and follow-ups, application status (guardians), messages, AI Lesson Planner and Saved Generations, and inventory stock count, scan and my assets. The back-office screens (rules, payroll runs, reconciliation, timetable generator, head office, reports) are web-only by decision.
- **Smaller known items**: the concession form still asks for basis points in one field; the assistant accuracy has zero margin (37.0 % against the 37 % floor); one Flutter test (`administrator: sign in, live dashboard…`) fails because its fixtures are dated 2026-12-08 and the app prints a date instead of "x days ago" once an event is older than a couple of days, so it fails on any later day (the same lines are in the base commit `a9a831f`); `test/timetable-filters.test.ts` on `main` has 15 type errors.
- **Migration numbers** (0059 to 0068) assume nothing else reaches `main` first. If something does, renumber with `/var/tmp/edura-os/bin/stage_migrations.py` and rebuild the snapshots, as before (the 0050/0053 trap).
- **The owner's uncommitted files in `~/Eduverse` were not touched.** Everything happened in the `~/Eduverse-os-s10` worktree.

## What the owner needs to decide or do

1. Review and merge the chain (one PR, or ten stacked PRs, `feat/os-s1-foundations` to `feat/os-s10-head-office`). Merging is the owner's call; this is one PR (`feat/os-s10-head-office`), the ten stage branches stay local.
2. Choose and sign up for the real providers (payments, SMS, WhatsApp, email) when wanted; then each stage's sandbox provider is replaced by one adapter.
3. Put a Bedrock key in the local `.env` to try the AI Teacher against the real model before it is switched on.
4. Decide whether the S10 Part B items (global search, `EXPLAIN` pass, accessibility sweep, security audit) are wanted before launch.
