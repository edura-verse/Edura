# Fee vouchers: numbers, Collect Fee, Student Fee Record, PDF, notifications

Owner request 2026-12-07; design agreed in chat, owner said "implement".

## Decisions
- **Voucher number**: `fee_vouchers.voucher_no`, an identity column starting at 100001, unique across
  Edura (vouchers are campus-scoped by RLS, so a per-school "max + 1" cannot see every campus).
  Existing vouchers are numbered by the migration. Never reused, never edited.
- **Collect Fee** (Finance, `fees:manage`): type the number, see the voucher, record the payment
  (existing payment rules), print the receipt. Record a payment stays on the voucher page.
- **Student Fee Record** (Finance, `fees:read`): search by roll number (owner's choice), name or
  admission number; a roll number is only unique per class and year, so every match is listed with
  its class. The record shows totals, vouchers, payments and adjustments.
- **School details** (Admin > Settings): logo (PNG/JPEG up to 500 KB, raw upload, kept in the
  database as bytea) and bank name, account title, account number, IBAN. Name, address, phone,
  email already existed.
- **PDF** (pdfkit, built on request, never stored): A4 landscape, three columns (Bank, Accounts,
  Student copy) with cut lines; logo and school details, voucher number, issue and due dates, student,
  guardian, class, roll and admission number, fee lines, total in figures and words (lakh/crore),
  late-fee rule, bank details, signature and stamp boxes. Staff: per voucher and for ticked
  vouchers (one page each). Students and guardians: their own vouchers only.
- **Notifications**: in-app to each student and their active guardians whenever vouchers are
  created (Create vouchers and fee-structure generation).
