# Stage 4: Payroll

**Status:** Implemented with documented limitations
**Branch:** `feat/os-s4-payroll` (restacked into one linear chain; the integrated tip is `feat/os-s10-head-office`)
**Migration:** `0062_os4_payroll.sql`

## Built
- Salary components and structures, versioned salary profiles with IBAN, income-tax tables, payroll settings, loans and advances with installment schedules.
- Payroll run: draft, preview, submit, approve and lock (through the approvals engine), pay with a bank file and register, adjustment runs to correct a locked run. A run, once locked, cannot be edited (database trigger).
- Payslips (PDF), My Payslips (web and Flutter), payroll reports with CSV/XLSX export; net pay is posted to the ledger as "Salaries" on final payment.
- Pure calculation engine with a hand-worked 12-person fixture; unpaid-leave deductions come from the HR contract.

## New pages
15 new web pages: `/payroll/components`, `/payroll/loans/[id]`, `/payroll/loans`, `/payroll/my/[id]`, `/payroll/my`, `/payroll`, `/payroll/profiles/[userId]`, `/payroll/profiles`, `/payroll/reports`, `/payroll/run`, `/payroll/runs/[id]`, `/payroll/runs/[id]/slips/[slipId]`, `/payroll/runs`, `/payroll/settings`, `/payroll/structures`

## Permissions and plan features
`payroll:read`, `payroll:manage`, `payroll:approve` (not in the administrator or campus admin templates; accountant gets read and manage); plan feature `payroll` (Standard and Enterprise).

## Size of the change
24 backend source files, 5 test files, 7 other web files, 3 Flutter files, 4 new error codes (git statistics of the stage's commits).

## Verification
See `docs/product/implementation-status.md` for the commands and counts run on the integrated tip (that is the evidence that counts). Per-stage results the stage agents reported before the restack are in the git history and are not repeated here.

## Limitations and blockers
- The bank file is generic CSV; no bank-specific format (spec section 9).
- No statutory filings (FBR, EOBI returns): only the configurable deductions and tax tables.
- Salary data is stripped from `/people/staff` unless the caller holds `payroll:read` or it is their own record.

## Guide changes
The user guide, the PDF, the in-app assistant manual and the search box features were regenerated for the whole chain in one pass (see implementation-status.md).
