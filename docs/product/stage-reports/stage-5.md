# Stage 5: Admissions CRM

**Status:** Implemented with documented limitations
**Branch:** `feat/os-s5-admissions` (restacked into one linear chain; the integrated tip is `feat/os-s10-head-office`)
**Migration:** `0063_os5_admissions.sql`

## Built
- Enquiry pipeline (board with keyboard selection, list, follow-ups, dashboard), notes and calls, entrance-test results, documents stored in their own table, possible-duplicate detection and merge.
- Decision (approve or reject, rejection needs a reason) through the approvals engine, then enrol as a student in one transaction (idempotent).
- Public enquiry form at `/enquire/:code` (honeypot, optional Turnstile, per-IP rate limit, Pakistani mobile numbers, adds an enquiry never an account). Family view "Application Status".
- Phone and B-form numbers are sealed with blind-index hashes for duplicate checks.

## New pages
11 new web pages: `/admissions/enquiries/[id]/enrol`, `/admissions/enquiries/[id]`, `/admissions/enquiries/new`, `/admissions/enquiries`, `/admissions/follow-ups`, `/admissions/my`, `/admissions`, `/admissions/pipeline`, `/admissions/review`, `/admissions/settings`, `/enquire/[code]`

## Permissions and plan features
`admissions:read`, `admissions:manage` (Admission Officer template); plan feature `admissions` (Standard and Enterprise).

## Size of the change
24 backend source files, 5 test files, 13 other web files, 4 Flutter files, 3 new error codes (git statistics of the stage's commits).

## Verification
See `docs/product/implementation-status.md` for the commands and counts run on the integrated tip (that is the evidence that counts). Per-stage results the stage agents reported before the restack are in the git history and are not repeated here.

## Limitations and blockers
- The Table kit server mode is not adopted on the enquiry list (it has its own sort/page query).
- Calling and WhatsApp buttons open the person's own phone apps; nothing is sent from Edura.

## Guide changes
The user guide, the PDF, the in-app assistant manual and the search box features were regenerated for the whole chain in one pass (see implementation-status.md).
