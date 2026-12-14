# Stage 2: Fees: heads, concessions, installments, refunds, receipts, reconciliation, online payments

**Status:** Implemented with documented limitations
**Branch:** `feat/os-s2-fees` (restacked into one linear chain; the integrated tip is `feat/os-s10-head-office`)
**Migration:** `0060_os2_fees.sql`

## Built
- Fee heads, standing concessions and scholarships (ended, never deleted), a sibling discount rule, an approval threshold for large reductions.
- Split a voucher into installments (child vouchers plus a balancing adjustment on the parent); refunds and large reductions go through the approvals engine (`fee_refund`, `fee_concession`, `fee_adjustment_high`).
- Numbered receipts for every payment (backfilled for old payments), one payment across several vouchers (allocation), Collect from a student page, Defaulters, Finance reports.
- Bank statement upload and line-by-line reconciliation (2,000-line statement tested).
- Payment gateway layer (`platform/payments`) with a sandbox provider and a checkout page; webhook `POST /v1/payments/webhooks/:provider/:institutionId` with signature check and de-duplication; intents are idempotent.
- Parent side: pay a voucher online, download receipts. Flutter: a receipts screen (the fees screen links to it).

## New pages
16 new web pages: `/fees/[id]/installments`, `/fees/[id]/refund`, `/fees/pay/[intentId]`, `/fees/receipts/[no]`, `/fees/receipts`, `/finance/collect/[studentId]`, `/finance/concessions`, `/finance/defaulters`, `/finance/gateway`, `/finance/heads`, `/finance/reconciliation/[id]`, `/finance/reconciliation/lines/[lineId]`, `/finance/reconciliation/new`, `/finance/reconciliation`, `/finance/refunds`, `/finance/reports`

## Permissions and plan features
No new permission keys (uses `fees:*`, `finance:read`, `settings:manage`).

## Size of the change
35 backend source files, 4 test files, 15 other web files, 3 Flutter files, 2 new error codes (git statistics of the stage's commits).

## Verification
See `docs/product/implementation-status.md` for the commands and counts run on the integrated tip (that is the evidence that counts). Per-stage results the stage agents reported before the restack are in the git history and are not repeated here.

## Limitations and blockers
- **No real payment provider is connected (D3).** Only the sandbox provider works and the page says so; a real provider needs a merchant account and credentials (see `docs/integrations/payments.md`).
- Percentage fields on the concession form are typed in basis points in the first version of the page (a wording clean-up is still open).
- Excess payment is still refused (no advance credit / wallet, by the spec).

## Guide changes
The user guide, the PDF, the in-app assistant manual and the search box features were regenerated for the whole chain in one pass (see implementation-status.md).
