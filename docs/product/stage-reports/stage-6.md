# Stage 6: Communication hub

**Status:** Implemented with documented limitations
**Branch:** `feat/os-s6-comms` (restacked into one linear chain; the integrated tip is `feat/os-s10-head-office`)
**Migration:** `0064_os6_comms.sql`

## Built
- Templates with placeholder validation, audience builder (roles, campus, class, fee status, picked people) with live recipient count and per-channel reach, campaigns (draft, send now, schedule, cancel, retry failed) with a per-person delivery report.
- Delivery state machine `queued -> sent -> delivered | failed | unknown`; "delivered" only from a provider receipt. Dispatcher on the job queue with leases and per-delivery idempotency keys.
- Preferences (opt-out per outside channel), audited emergency bypass, daily automations (fee reminders, absence alerts).
- Adapters: sandbox (refused in production), Resend email, Meta WhatsApp Cloud API (templates only), SMS interface plus provider comparison in `docs/integrations/sms.md`. Delivery-receipt webhooks with signature, replay window and de-duplication.

## New pages
6 new web pages: `/communications/campaigns/[id]`, `/communications/campaigns`, `/communications/compose`, `/communications/providers`, `/communications/scheduled`, `/communications/templates`

## Permissions and plan features
`comms:configure`; plan feature `comms_channels` (Standard and Enterprise). The simple in-app page stays on Basic.

## Size of the change
36 backend source files, 8 test files, 10 other web files, 5 Flutter files, 3 new error codes (git statistics of the stage's commits).

## Verification
See `docs/product/implementation-status.md` for the commands and counts run on the integrated tip (that is the evidence that counts). Per-stage results the stage agents reported before the restack are in the git history and are not repeated here.

## Limitations and blockers
- **No provider credentials exist** (no Resend domain, no Meta business account, no SMS provider chosen): the real adapters are exercised only against stubbed `fetch`; everything else runs on the sandbox, which carries a SANDBOX banner.
- Push notifications to phones are not built.
- Compose is web-only (D2); Flutter has notification preferences and the Emergency pill in message history.

## Guide changes
The user guide, the PDF, the in-app assistant manual and the search box features were regenerated for the whole chain in one pass (see implementation-status.md).
