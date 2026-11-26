# Subscription, Pricing and Billing Model

> **2026-11-23: three plans replace the single price.** Basic PKR 30/month + PKR 20 enrolment (main campus only), Standard PKR 40 + PKR 20 (main + 1 sub-campus), Enterprise PKR 50 + PKR 25 (unlimited campuses). 14-day trial on the chosen plan; self-service plan changes take effect at once, and the new price applies from the next 1st. Prices are per plan in `pricing_rules.plan_id`. The rules below (proration, billing on the 1st, immutable snapshots) apply to every plan with that plan's fees. Details: `docs/superpowers/specs/2026-11-23-pricing-plans-design.md`.

Status: **Pricing decided by the owner (2026-11-05). On 2026-11-06 the owner decided daily proration and billing on the 1st in advance (§4A, which overrides the proposals in §4 where they differ). Other §4 rules remain PROPOSED.** This is the single source of truth for pricing and billing rules; other documents link here instead of repeating them.

## 1. Decided pricing (all amounts in PKR)

| Charge                                | Initial value                                                | Nature                                          |
| ------------------------------------- | ------------------------------------------------------------ | ----------------------------------------------- |
| Enrollment fee                        | **PKR 20** per newly enrolled student                        | One-time, never recurring                       |
| Monthly student subscription          | **PKR 30** per billable student per month                    | Recurring                                       |
| Allowed range for the monthly rate    | **PKR 25 – 30** (min and max are themselves configurable)    | Guardrail checked on every pricing change       |
| **First month for a new student**     | **PKR 50 = PKR 20 enrollment + PKR 30 regular**              | Shown as two separate invoice lines             |
| Every following month                 | PKR 30                                                       | Regular line only                               |

> Interpretation note: the owner's text first said "PKR 50 enrollment" and then clarified "1st month 50 rupees of that newly enrolled student: 20 enrollment fees and 30 regular fees". This document follows the clarification (enrollment PKR 20; first-month total PKR 50). If PKR 50 was meant as the enrollment fee alone, only the configured value changes, not the design.

Worked examples (amounts are produced by the engine from configuration, never typed into code):

| Scenario                                         | Lines                                                                | Invoice total |
| ------------------------------------------------ | -------------------------------------------------------------------- | ------------: |
| Institution enrolls 100 students (first invoice) | Enrollment 100 × 20 = 2,000 · Monthly 100 × 30 = 3,000               |     PKR 5,000 |
| Next month, same 100 students                    | Monthly 100 × 30 = 3,000                                             |     PKR 3,000 |
| Month with 100 existing + 10 new students        | Monthly 110 × 30 = 3,300 · Enrollment 10 × 20 = 200                  |     PKR 3,500 |
| Rate lowered to 25 from next month, 100 students | Monthly 100 × 25 = 2,500 (earlier invoices unchanged)                |     PKR 2,500 |

## 2. Configurable pricing engine

Nothing in application code contains 20, 30, 25 or "PKR". Everything below is database data, editable by the platform owner through the platform-admin portal (M9), validated server-side.

| Setting (per pricing schedule)                              | Initial                  | Notes                                                                                   |
| ----------------------------------------------------------- | ------------------------ | --------------------------------------------------------------------------------------- |
| `currency`                                                  | `PKR`                    | ISO 4217; amounts stored as integer minor units (paisa)                                 |
| `enrollment_fee_minor`                                      | 2000                     | PKR 20.00                                                                               |
| `monthly_rate_minor`                                        | 3000                     | PKR 30.00; must be within `[min, max]`                                                  |
| `monthly_rate_min_minor` / `monthly_rate_max_minor`         | 2500 / 3000              | Changing the bounds is itself a recorded pricing change                                 |
| `effective_from` (date)                                     | rollout date             | Pricing never applies retroactively                                                     |
| `billing_frequency`                                         | `monthly`                | `quarterly` / `annual` reserved, not implemented                                        |
| `billing_cycle`                                             | calendar month           | Cycle anchor and invoice day are in `institution_billing_settings` (§5)                  |
| `student_counting_rule`                                     | `any_day` (proposed)     | See §4                                                                                  |

Rules:

1. **Append-only history.** A pricing change inserts a new `pricing_schedules` row (`effective_from`, `created_by`, `reason`, `created_at`); rows are never updated or deleted. The active schedule for a date is the latest row with `effective_from <= date`. A change also writes a platform audit record.
2. **Validation at write time.** Monthly rate must be inside the bounds of the same row; bounds and fees must be non-negative integers; `effective_from` must not be in the past (default: first day of the next billing cycle).
3. **Optional per-institution override** (`institution_pricing_overrides`: rate within the bounds, effective-dated, reason, append-only) for negotiated or discounted institutions.
4. **Adjustments and discounts** (`billing_adjustments`): fixed credit or percentage, scope (institution, period, line type), reason, approver; appear as their own invoice lines.
5. **Price resolution.** Monthly rate = override else schedule in effect on the **first day of the billed month**. Enrollment fee = schedule in effect on the **student's enrollment date**, captured on the student's billing record at enrollment.
6. **Historical invoices are immutable.** Each invoice line stores a snapshot: `line_type`, `quantity`, `unit_price_minor`, `currency`, `pricing_schedule_id`, `period`, description. Later price changes never touch issued invoices; corrections are credit notes or adjustment lines on a new invoice.
7. **Enrollment and subscription charges are separate line types** (`ENROLLMENT_FEE`, `MONTHLY_SUBSCRIPTION`, plus `ADJUSTMENT`, `CREDIT`), always visible as separate lines, even in the first month.

### Tables (global scope, no tenant RLS; platform role only)

`pricing_schedules`, `institution_pricing_overrides`, `institution_billing_settings`, `billing_adjustments`, `student_billing_ledger`, `billing_runs`, `billing_run_students`, `saas_invoices`, `saas_invoice_lines`, `saas_payment_records`, `subscriptions`, `subscription_events`, `entitlements` (+ overrides). Column-level detail lives in `database-design.md` §2.3.

## 3. Student billing data model (auditable history)

- **`student_billing_ledger`**: one row per `(institution_id, student_id)`, unique. Holds `first_enrolled_on`, `enrollment_fee_minor` (snapshot), `enrollment_fee_line_id` once billed. The unique key makes it structurally impossible to charge the enrollment fee twice for one student at one institution (class, section, campus and academic-year changes never touch this row).
- **Status periods** are derived from the existing `student_status_history` and `enrollments` tables (`active`, `inactive`, `suspended`, `withdrawn`, with dates); nothing billing-specific is hand-edited.
- **`billing_runs`** (one per institution per period, unique, idempotent) and **`billing_run_students`** (one row per student counted, with the reason, e.g. `active_any_day`, `new_enrollment`, and the rule version) are the evidence behind every invoice. Re-running a period cannot duplicate an invoice.
- Staff cannot edit counted students; corrections happen by fixing the underlying student status (with audit) and issuing a credit or a supplementary invoice.

## 4A. Decided 2026-11-06: daily proration, monthly on the 1st in advance

1. **Every 1st of the month** the organization is charged the full monthly rate (PKR 30) for each student who is `active` that day, **in advance** for the month starting. Pending-payment, archived and deleted students are not charged.
2. **New enrollment mid-month:** the organization pays, on the quote at enrollment, the **enrollment fee in full** (PKR 20) plus the monthly rate for the **remaining days of that month, counting the enrollment day**: `monthly_rate × (days_in_month − day_of_enrollment + 1) ÷ days_in_month`, rounded to the nearest paisa. Enrolled on the 15th of a 30-day month: 16 days = PKR 16, so PKR 20 + 16 = **PKR 36**. Enrolled on the 1st: full month, PKR 50.
3. A student charged this way for the current month is **not charged again** by that month's 1st run; they join the next 1st run.
4. **Archived students:** not charged from the next 1st. No refund for the month already charged. **Unarchive counts as a new enrollment**: PKR 20 again plus the remaining days of that month (rule 2). This overrides scenario 8 for the archive case.
5. **Deleted students** are not charged from the next 1st. No refund.
6. The enrollment fee is therefore once per **enrollment period** (first enrollment, and each unarchive), not once per student ever. `student_billing_ledger` is unique per student per enrollment period.
7. The daily rate follows the monthly rate in force on the 1st of the billed month (§2 rule 5), so it is never typed into code.

Section 4 below is the earlier proposal. Where it says no proration, arrears, or first-month PKR 50 flat, 4A wins.

## 4. Student billing rules: PROPOSED, awaiting owner approval

Research basis: per-student pricing is the norm in school software; "active" is normally defined by enrollment status rather than the number of records, and students archived or inactive drop out of the next cycle; mid-cycle treatment varies by vendor and is not standardised (vendor pages: [Capterra](https://www.capterra.com/resources/school-management-software-cost/), [Thinkwave](https://blog.thinkwave.com/?p=710), [CounselMore](https://helpdesk.counselmore.com/can-i-turn-student-records-off-and-on); vendor-authored, indicative only). With a rate of PKR 25–30, precision is worth less than predictability, so the proposal is **simple whole-month billing with no proration** in v1.

**Counting rule `any_day` (proposed default):** a student is *billable for a calendar month* if they have any day in that month with status `active` or `suspended`. Billing runs on the 1st of the following month for the month just closed.

| # | Scenario | Proposed rule | Enrollment fee (PKR 20)? |
| - | -------- | ------------- | ------------------------ |
| 1 | **Newly enrolled student** (first ever enrollment at this institution on Edura) | Billable from the month of enrollment, full month, no proration. First invoice shows `ENROLLMENT_FEE` and `MONTHLY_SUBSCRIPTION` as separate lines (PKR 20 + PKR 30). | Yes, once |
| 2 | **Previously enrolled student** (already has a ledger row) | Billed monthly like any active student. | Never again |
| 3 | **Active student** | Billable for every month with at least one active day. | n/a |
| 4 | **Withdrawn student** | Billable for the month of withdrawal (they were active on at least one day), not for later months. No refund of months already invoiced (v1). | n/a |
| 5 | **Suspended student** (disciplinary/administrative; record kept) | **Billable** (seat and records are retained). Configurable if you prefer otherwise. | n/a |
| 6 | **Transfer between campuses of the same institution** | No fee, no change; one student, billed once under the institution (campus recorded for reporting only). Class, section and academic-year promotions are equally free. | No |
| 7 | **Temporarily inactive enrollment** (approved leave, long absence) | **Not billable** for months with no active/suspended day; billable again from the month they return. Returning is not a new enrollment. | No |
| 8 | **Re-admission after withdrawal** | Reactivates the same student record (same ledger row). Default: no new fee, ever. Alternative: charge again if the gap exceeds N months. | No (default) |
| 9 | **Transfer to a different institution** | Different customer: the student is a new enrollment at the new institution (fee applies there). Students are not shared across institutions. | Yes (at new institution) |
| 10 | **Existing students imported at onboarding** | Each counts as newly enrolled on Edura (PKR 20 once each). | Yes, once |
| 11 | **Duplicate student records** | Duplicate-detection warning at creation (same name + date of birth + guardian); the platform never merges records automatically. | Only if truly new |
| 12 | **Mid-month enrollment** | Full month charged, no proration (v1). | Yes |

**Decisions needed from you (defaults shown):**

1. Counting rule: `any_day` (default) vs a snapshot on the first or last day of the month vs daily proration. Snapshot rules can be gamed (enroll or withdraw around the snapshot); proration adds complexity. Nothing but `any_day` is built until you choose.
2. Suspended students billable? (default: yes)
3. Re-admission: never charge again (default) or charge again after N months?
4. Onboarding import counts as new enrollments? (default: yes)
5. Invoice in arrears on the 1st for the closed month (default) or in advance? Due days (default 10)?
6. Free trial or free first month for a new institution? (default: none; the engine supports it as an adjustment if you want it)

## 5. Invoice generation rules (`institution_billing_settings`, platform-configurable)

| Setting          | Default                              |
| ---------------- | ------------------------------------ |
| Cycle            | Calendar month                       |
| Invoice day      | 1st of the billed month (in advance, decided 2026-11-06) |
| Due days         | 10                                   |
| Currency         | PKR                                  |
| Numbering        | Sequential platform sequence per year, gapless within a run |
| Statuses         | `draft` → `issued` → `partially_paid` / `paid` / `overdue` / `void` (status changes come from recorded payments; there is no collection step at this stage) |
| Corrections      | Credit note or adjustment line on the next invoice; issued invoices are immutable |
| PDF              | Generated and stored; shows each line type separately |

## 6. Payments: collection is deferred

Out of scope until the owner supplies and approves a method after the application is stable: payment QR codes, any payment provider, collection workflows, payer proof upload, credentials. **No QR code, bank or provider is assumed or requested now.**

In scope now (internal records only):

- Platform staff **record** a payment received against a SaaS invoice (amount, date, free-text method label, reference, who recorded it). Records are append-only; invoice status is derived from them; receipts and payment history are viewable.
- Institution finance staff do the same for guardian fee vouchers (`fees` module).

The payment boundary is `PaymentCollectionPort` (ADR-0005, interface in `backend/src/platform/payments/payment-collection.port.ts`). It defines how instructions, evidence, verification and notifications would plug in later (QR display, payment instructions, reference recording, proof upload, admin verification, confirmation, status update, history). No adapter exists, and none is registered in dependency injection, so there is nothing fake to reach in production.

## 7. Subscription lifecycle and suspension

Pricing is per student, so there are no plan tiers or student limits. What remains of "plans" is **entitlements**: per-institution feature flags (for example analytics level, custom branding, live classes) with platform defaults and overrides, plus protective infrastructure quotas (storage, upload size) that exist to protect the platform, not to bill.

```mermaid
stateDiagram-v2
  [*] --> pending_approval: institution registers
  pending_approval --> active: platform approves
  pending_approval --> rejected
  active --> past_due: invoice unpaid past due date
  past_due --> active: payment recorded
  past_due --> suspended: grace period ends
  suspended --> active: payment recorded / reactivation
  active --> cancelled: owner cancels (effective end of month)
  suspended --> cancelled: retention window passes without payment
  cancelled --> deletion_scheduled: retention policy window ends
  deletion_scheduled --> active: reactivation before deletion date
  deletion_scheduled --> [*]: data deleted (audited)
```

| State              | Access                                                                                          | Data                    |
| ------------------ | ----------------------------------------------------------------------------------------------- | ----------------------- |
| active             | Full                                                                                            | Kept                    |
| past_due (grace, default 14 days) | Full + banner to owners/admins                                                    | Kept                    |
| suspended          | Read-only for institution admins and data export; attendance entry stays allowed for 7 days so classrooms are not disrupted | Kept |
| cancelled          | Admin export only                                                                               | Kept for retention window |
| deletion_scheduled | Reactivation or export only                                                                     | Deleted at the scheduled date after notices at −30/−7/−1 days |

Retention window default 90 days after suspension or cancellation, configurable; never silent; export available throughout; deletion is audited. Expiry never destroys data silently.

## 8. Acceptance criteria

1. All prices are PKR; the initial configuration is enrollment 2000, monthly 3000, bounds 2500–3000 (minor units). No price constant exists in application code (checked by a test that scans source for them).
2. A new student's first invoice has separate `ENROLLMENT_FEE` (PKR 20) and `MONTHLY_SUBSCRIPTION` (PKR 30) lines totalling PKR 50; later invoices contain only the monthly line. The 100-student example produces PKR 5,000 then PKR 3,000.
3. A pricing change inserts a new effective-dated row, is rejected if the rate is outside the bounds or effective in the past, and is visible in the pricing history with who and why.
4. Issued invoices keep their original `unit_price_minor` after any later price, bounds or override change (golden-file test).
5. The enrollment fee is billed once per student per institution; class, section, campus and year changes, withdrawal-and-return, and re-runs of a billing period never create a second fee or a second invoice.
6. Each scenario in §4, once approved, has a test fixture with the expected counted students and totals.
7. `billing_run_students` explains every student counted in every invoice.
8. A suspended or cancelled institution keeps its data until the audited deletion date.
9. One institution's billing data is invisible to others; platform pricing changes affect only periods after `effective_from`.
