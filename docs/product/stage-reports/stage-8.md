# Stage 8: Inventory and assets

**Status:** Implemented with documented limitations
**Branch:** `feat/os-s8-inventory` (restacked into one linear chain; the integrated tip is `feat/os-s10-head-office`)
**Migration:** `0066_os8_inventory.sql`

## Built
- Item catalog and store locations, stock as an append-only movement ledger (receive, issue, transfer, count), suppliers, purchase orders with goods received, depreciation, alerts.
- Asset register with tags and labels, assign and take back, maintenance, write-offs and disposal through the approvals engine, a clearance provider for staff exit, My Assets.
- Requisitions rewired to lines, a detail page and "Create purchase order".
- Flutter: scan an asset tag (type or paste), My Assets, stock count.

## New pages
21 new web pages: `/inventory/assets/[id]`, `/inventory/assets/new`, `/inventory/assets`, `/inventory/assets/tag/[tag]`, `/inventory/items/[id]`, `/inventory/items`, `/inventory/labels`, `/inventory/move`, `/inventory/my-assets`, `/inventory`, `/inventory/purchase-orders/[id]`, `/inventory/purchase-orders/new`, `/inventory/purchase-orders`, `/inventory/receive`, `/inventory/reports`, `/inventory/settings`, `/inventory/stock/count`, `/inventory/stock`, `/inventory/suppliers`, `/inventory/write-offs`, `/requisitions/[id]`

## Permissions and plan features
`inventory:read`, `inventory:manage` (Store Keeper template); plan feature `inventory` (Enterprise).

## Size of the change
35 backend source files, 5 test files, 11 other web files, 4 Flutter files, 3 new error codes (git statistics of the stage's commits).

## Verification
See `docs/product/implementation-status.md` for the commands and counts run on the integrated tip (that is the evidence that counts). Per-stage results the stage agents reported before the restack are in the git history and are not repeated here.

## Limitations and blockers
- Asset labels print as a page; a phone camera scanner is not built (the Flutter scan screen takes a typed or pasted tag).
- Disposal never deletes: history stays.

## Guide changes
The user guide, the PDF, the in-app assistant manual and the search box features were regenerated for the whole chain in one pass (see implementation-status.md).
