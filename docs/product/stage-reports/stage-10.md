# Stage 10: Head office: organization reports, shared library, defaults, franchise billing, reports hub

**Status:** Part A implemented with documented limitations; Part B (stretch) not done
**Branch:** `feat/os-s10-head-office` (restacked into one linear chain; the integrated tip is `feat/os-s10-head-office`)
**Migration:** `0068_os10_head_office.sql`

## Built
- Organization dashboard and campus comparison (enrollment, attendance, fees, staff, results) from definer functions that set the tenant per institute.
- Shared library: publish a course or document to the organization's institutes; copies are independent. Organization defaults saved once and pushed (copied) to chosen institutes. Policies page.
- Franchise billing: agreements (royalty basis points and/or per-student fee), invoices per period (void only before a payment), adjustments and payments are append-only, one active agreement per institute.
- Reports hub: a registry of fixed, filterable reports (8 institute reports plus organization and franchise reports), CSV/XLSX/PDF export with formula escaping, scheduled reports on the job queue (`reports.run_due`), runs kept 30 days.
- Organization tables are row-level-secured by `org_super_admin` (only a Super Admin of the same organization), now also FORCE-d.

## New pages
15 new web pages: `/admin/organization/comparison`, `/admin/organization/dashboard`, `/admin/organization/franchise/invoices/[id]`, `/admin/organization/franchise/issue`, `/admin/organization/franchise/new`, `/admin/organization/franchise`, `/admin/organization/library/[id]`, `/admin/organization/library/new`, `/admin/organization/library`, `/admin/organization/settings`, `/admin/policies`, `/reports/[key]`, `/reports`, `/reports/scheduled/new`, `/reports/scheduled`

## Permissions and plan features
`org:reports` (owner roles only); plan features `org_reports` and `franchise` (Enterprise).

## Size of the change
24 backend source files, 6 test files, 8 other web files, 0 Flutter files, 2 new error codes (git statistics of the stage's commits).

## Verification
See `docs/product/implementation-status.md` for the commands and counts run on the integrated tip (that is the evidence that counts). Per-stage results the stage agents reported before the restack are in the git history and are not repeated here.

## Limitations and blockers
- **Part B was not done:** other stages' reports are not yet registered in the hub, no global-search additions, no EXPLAIN performance pass, no accessibility sweep, no full security audit run.
- No Flutter screens for head office (spec 4.8 lists none).
- Franchise invoices have no payment provider: payments are recorded by the Super Admin.

## Guide changes
The user guide, the PDF, the in-app assistant manual and the search box features were regenerated for the whole chain in one pass (see implementation-status.md).
