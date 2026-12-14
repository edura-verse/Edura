# Stage 3: HR: employment records, leave, appraisals, letters, staff exit

**Status:** Implemented with documented limitations
**Branch:** `feat/os-s3-hr` (restacked into one linear chain; the integrated tip is `feat/os-s10-head-office`)
**Migration:** `0061_os3_hr.sql`

## Built
- Employment record per staff member (contract, probation, reporting manager, designation history), emergency contacts, HR documents, exit with clearance items and a final-settlement flag, rehire.
- Leave: leave types (standard set in one click), entitlements and carry-forward in a ledger, applications with half days, working-day maths (institute working days minus holidays), approval through the approvals engine, balances, leave calendar, report.
- Appraisal cycles with criteria, self-review and reviewer steps, locked after the cycle closes.
- Six built-in HR letter templates through the existing Letters module. `modules/hr/public.ts` is the contract used by payroll and inventory (employment status, leave days in a period, clearance providers).
- Staff directory and "My HR" (my leave, my appraisals). Flutter: leave and appraisals screens.

## New pages
17 new web pages: `/appraisals/[id]`, `/appraisals`, `/appraisals/review/[id]`, `/hr/appraisals/[cycleId]`, `/hr/appraisals/new`, `/hr/appraisals`, `/hr/leave/calendar`, `/hr/leave`, `/hr/leave/report`, `/hr/leave/types`, `/hr/my`, `/hr`, `/hr/staff/[userId]/exit`, `/hr/staff/[userId]`, `/hr/staff`, `/leave/new`, `/leave`

## Permissions and plan features
`hr:read`, `hr:manage`, `leave:approve`, `appraisals:manage` (plus the HR Manager role template); plan feature `hr` (Standard and Enterprise); leave and approvals themselves are on every plan.

## Size of the change
23 backend source files, 7 test files, 11 other web files, 7 Flutter files, 10 new error codes (git statistics of the stage's commits).

## Verification
See `docs/product/implementation-status.md` for the commands and counts run on the integrated tip (that is the evidence that counts). Per-stage results the stage agents reported before the restack are in the git history and are not repeated here.

## Limitations and blockers
- Campus scoping: HR reads (directory, profile, balances) now only show staff whose role applies at the campus the person is signed in to (organization level sees all). This was added at integration; before it, a campus-limited approver could read another campus's balances.
- The S3 stage branch tip on its own still carries a duplicate `staff` navigation flag; fixed from S4 onward (commit "drop duplicate staff nav flag").

## Guide changes
The user guide, the PDF, the in-app assistant manual and the search box features were regenerated for the whole chain in one pass (see implementation-status.md).
