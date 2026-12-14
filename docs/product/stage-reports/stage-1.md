# Stage 1: Foundations (approvals, background jobs, secrets, webhooks, Table kit, e2e harness)

**Status:** Implemented with documented limitations
**Branch:** `feat/os-s1-foundations` (restacked into one linear chain; the integrated tip is `feat/os-s10-head-office`)
**Migration:** `0059_os1_foundations.sql`

## Built
- Approvals engine: one set of rules per kind of request (steps by permission, optional amount thresholds, escalation after N days), delegations between staff, "nobody decides their own request", request detail visible only to people in the chain. Other stages plug in with `registerApprovalKind` (`modules/<name>/register.ts`, auto-loaded by the API and the worker).
- Background job queue (`platform/jobs`): idempotency key unique across every status, claim with `FOR UPDATE SKIP LOCKED`, leases, retry with back-off, dead-letter state, `runDueJobs`. A Background Tasks page for administrators.
- Provider secrets (encrypted at rest, never returned by the API) and webhook helpers (`verifyHmac`, replay window, de-duplication table `provider_webhook_events`).
- Helpers other stages use: `pct()` basis-point maths, `once()` idempotency, list-query parsing, CSV/XLSX export (formula-escaped), the Table kit in server mode (sort, filter, page through URL parameters).
- Headless-Chrome harness in `tools/e2e` (throwaway local organizations only; never the owner's browser, never Neon/production).
- Contracts document `docs/superpowers/specs/os-foundations-contracts.md` for the other stages.

## New pages
6 new web pages: `/admin/approval-rules/[kind]`, `/admin/approval-rules`, `/admin/background-tasks`, `/approvals/[id]`, `/approvals/delegations`, `/approvals`

## Permissions and plan features
`approvals:manage` (owner and institute admin). Approvals and Background Tasks are on every plan.

## Size of the change
31 backend source files, 13 test files, 11 other web files, 3 Flutter files, 8 new error codes (git statistics of the stage's commits).

## Verification
See `docs/product/implementation-status.md` for the commands and counts run on the integrated tip (that is the evidence that counts). Per-stage results the stage agents reported before the restack are in the git history and are not repeated here.

## Limitations and blockers
- The demo approval kind only exists when `NODE_ENV=test` or `EDURA_DEMO_APPROVALS=on` (refused in production).
- The stage was cut off by a coordinator take-over: its last commits are labelled `wip(os-s1)` and were never run through the stage's own Pass 2 by the stage agent. The integrated checks in the implementation status are the evidence that counts.
- Flutter: Approvals queue only (list, detail, approve, reject, withdraw); Approval Rules and Background Tasks are web-only (D2).

## Guide changes
The user guide, the PDF, the in-app assistant manual and the search box features were regenerated for the whole chain in one pass (see implementation-status.md).
