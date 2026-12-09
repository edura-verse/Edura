# Payment details per organization, institute and campus (2026-12-09)

Owner request: the Super Admin sets where fees are paid. One universal entry for the whole
organization, or a different one per institute or campus. Each voucher prints the entry that
applies to its campus. Some schools take fees by hand, so an entry can be a note instead of a bank.

## Decisions (owner, 2026-12-09)

- Named list + assignment: the Super Admin keeps a list of payment entries in Admin -> Organization,
  one marked default, and points any institute or campus at another entry.
- Bank details leave Admin -> Settings (Super Admin only). Existing bank details are copied into the
  list and assigned to their institute, so no voucher changes on upgrade. The logo stays in Settings.
- Bank entries add branch name and branch code to bank, account title, account number and IBAN.
- Note entries ("Pay in cash at the school office...") replace the bank box on the voucher.

## Data (migration 0054)

`org_payment_details`: id, organization_id (default `current_org_id()`), kind (`bank` | `note`),
label, bank_name, branch_name, branch_code, account_title, account_no, iban, note, is_default,
created_at, updated_at.

- Checks: a bank entry has a bank name and an account number or IBAN; a note entry has its text.
- At most one default per organization (partial unique index). The first entry becomes the default;
  the default cannot be deleted while other entries exist (make another the default first).
- RLS like `organization_admins`: `organization_id = current_org_id()` for app_runtime.
- `institution_settings.payment_detail_id` and `campuses.payment_detail_id`, nullable, FK with
  `on delete set null` (a deleted entry sends its places back to the default).
- Data step per institution (tenant set, see 0017): settings with an account number or IBAN become
  a bank entry labelled with the school name, assigned to that institute, default if the
  organization has none. Then the four `bank_*` columns are dropped.

## Lookup

Per voucher: its campus's entry, else its institute's entry, else the organization default, else
nothing (no payment box, as today with no bank).

## API (Super Admin only, `billing:manage` + organization_admins check, audited)

- `GET /org` also returns `paymentDetails` and, per institute, its entry and its campuses' entries.
- `POST /org/payment-details`, `PATCH /org/payment-details/:id`, `DELETE /org/payment-details/:id`,
  `POST /org/payment-details/:id/default`.
- `PUT /org/institutes/:id/payment-detail` `{ campusId?, detailId | null }`: null means "use the
  default" (institute) or "use the institute's" (campus).
- `GET /settings` drops the four bank fields and returns `hasPaymentDetails`.

## Voucher PDF

- Bank entry: bank name, branch (name and code), account title, account number, IBAN in the header.
- Note entry: a "How to pay" block with the note replaces the bank lines; the first copy is the
  "Office Copy" and the stamp box reads "Received By (Stamp & Sign)".
- Nothing set: no bank lines; notes say to pay at the school office.

## Screens

- Admin -> Organization: "Where families pay" card (list, add bank / add note, edit, delete,
  make default) and a "Which entry each place uses" card (institute and campus dropdowns).
- Admin -> Settings -> On fee vouchers: logo only, with a pointer to Admin -> Organization.
- Fees -> new voucher warning asks for payment details instead of bank details.

## Out of scope

Flutter setup screens (vouchers come from the server PDF, so the app already prints the right
entry). Online payment.
