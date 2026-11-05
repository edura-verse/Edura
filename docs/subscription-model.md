# Subscription and Billing Model

Status: **Draft for review.** Plan names, limits and prices are **placeholders, not commercial decisions**. The engine is designed so they are data, not code.

## 1. Two separate money flows (do not conflate)

| Flow                  | Who pays whom          | Module          | MVP approach                                                                                                                                                   |
| --------------------- | ---------------------- | --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **SaaS subscription** | Institution → Platform | `subscriptions` | Plans + entitlements + lifecycle fully built. Collection via provider port; **MVP default = manual invoicing** (platform staff records bank/transfer payment). |
| **Fee collection**    | Guardian → Institution | `fees`          | Vouchers + manual payment recording in MVP; online provider adapters in Phase 2 (institution's own merchant account; platform does not hold the funds).        |

**Decided (owner, 2026-11-05): manual bank-QR / bank-transfer payments for both flows.** SaaS invoices show Edura's bank account and QR; the institution owner submits proof; platform staff verify and record (see PRD §0). Trial requires no card. Currency PKR for Pakistani institutions.

**Why manual first:** Stripe's global availability list (stripe.com/global, checked 2026-11-05) does **not** include Pakistan, so a Pakistan-incorporated platform may not be able to use Stripe directly. Merchant-of-record services (Paddle, Lemon Squeezy, Polar) are candidates, but their payout eligibility for Pakistani bank accounts must be confirmed with each provider; sources conflicted. This is an open business decision (see PRD, Q3). Because billing sits behind a `BillingProvider` port, the engine does not change when the provider does.

## 2. Plan structure (illustrative)

| Entitlement                                                          | Trial    | Basic    | Standard            | Professional     | Enterprise |
| -------------------------------------------------------------------- | -------- | -------- | ------------------- | ---------------- | ---------- |
| `limit.active_students`                                              | 100      | e.g. 300 | e.g. 1,500          | e.g. 5,000       | custom     |
| `limit.staff`                                                        | 10       | e.g. 30  | e.g. 150            | e.g. 500         | custom     |
| `limit.campuses`                                                     | 1        | 1        | e.g. 3              | e.g. 10          | custom     |
| `limit.storage_gb`                                                   | 2        | e.g. 10  | e.g. 50             | e.g. 250         | custom     |
| `meter.sms`                                                          | none     | add-on   | allowance           | larger allowance | custom     |
| `feature.analytics`                                                  | basic    | basic    | advanced            | advanced         | full       |
| `feature.branding`                                                   | standard | standard | custom logo/colours | custom domain    | full       |
| `feature.live_classes`, `feature.custom_roles`, `feature.api_access` | off      | off      | selectable          | on               | on         |

Billing intervals: monthly, annual (discounted), custom contract. Pricing metric options (decision needed): per active student per month, tiered flat bands, or hybrid (base + per-student above allowance). The data model supports all three (`plans`, `plan_entitlements`, `usage_records`).

Tables: `plans`, `plan_entitlements(kind: flag|limit|metered, enforcement: hard|soft)`, `entitlement_overrides` (negotiated deals), `subscriptions`, `subscription_events`, `usage_records`, `saas_invoices(+lines)`, `saas_payments`, `webhook_inbox` (see `database-design.md` §2.3).

## 3. Lifecycle

```mermaid
stateDiagram-v2
  [*] --> pending_approval: institution registers
  pending_approval --> trialing: platform approves
  pending_approval --> rejected
  trialing --> active: first payment / plan chosen
  trialing --> expired: trial ends unpaid
  active --> past_due: renewal payment fails
  past_due --> active: payment succeeds
  past_due --> suspended: grace period ends
  expired --> suspended: after trial grace
  suspended --> active: payment / reactivation
  active --> cancelled: cancel at period end
  suspended --> cancelled: retention window passes w/o payment
  cancelled --> deletion_scheduled: retention policy window ends
  deletion_scheduled --> active: reactivation before deletion date
  deletion_scheduled --> [*]: data deleted (audited)
```

| State                                           | Access                                                                                                                                                                                                                                                         | Data                                                                           |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| trialing                                        | Full (Trial entitlements)                                                                                                                                                                                                                                      | Kept                                                                           |
| active                                          | Per plan                                                                                                                                                                                                                                                       | Kept                                                                           |
| past_due (grace, default 14 days, configurable) | Full + banner to owner/admins                                                                                                                                                                                                                                  | Kept                                                                           |
| expired / suspended                             | **Read-only for institution admins and data export**; teachers/students/guardians see a notice; no messaging/notifications sent except billing notices; **attendance entry remains allowed for N days (default 7)** so classrooms are not disrupted by billing | Kept                                                                           |
| cancelled                                       | Admin export only                                                                                                                                                                                                                                              | Kept for the retention window                                                  |
| deletion_scheduled                              | None (except reactivation/export)                                                                                                                                                                                                                              | Deleted at the scheduled date after export offer and notices at −30/−7/−1 days |

Retention window: platform default 90 days after suspension/cancellation, configurable per plan/contract, **never silent**: owner receives notices by email, export is available throughout, deletion is audited and irreversible only after the final notice. Backups age out by the backup retention schedule (documented in `cloud.md`).

## 4. Rules

- **Entitlement check** is a single function `entitlements.check(institution, key, intent)` called at write paths (e.g. enrolling a student calls `limit.active_students`). Hard limits reject with a typed error; soft limits allow and flag for upsell/overage. Reads are never blocked by limits.
- **Upgrade**: effective immediately, prorated charge for the remainder of the period (or at next invoice per provider capability).
- **Downgrade**: effective at period end. If current usage exceeds the new plan's limits, the downgrade is allowed but **new additions are blocked** until under the limit; existing data is never deleted or hidden because of a downgrade. Feature flags turned off keep their data readable.
- **Trial**: default 30 days (configurable), no card required (manual payments, Q3), reminders at −7/−2 days.
- **Usage metering**: `active_students` counted by daily snapshot (a student is active if enrolment status = active on that date; billing uses max or P95 for the period, decision needed); SMS/WhatsApp counted per delivery event; storage by nightly rollup. Metering failures never block product use.
- **Provider webhooks**: signature-verified, stored in `webhook_inbox` (unique event id) and processed idempotently; unknown events are ignored but logged; out-of-order events resolved by event timestamp/version.
- **Invoices**: sequential platform numbering, currency per contract, tax fields (VAT/GST) populated by provider (merchant of record) or by us for manual invoices; PDF stored in object storage.
- **History**: every transition appends `subscription_events` (who/why/when); platform audit records manual overrides.
- **Platform admin controls**: approve/reject/suspend institutions, extend trial, grant entitlement overrides, issue credit, manually record payment, view usage vs limits and MRR/churn.

## 5. Acceptance criteria (subscriptions)

1. A trial expires on schedule and moves the institution to read-only without data loss.
2. Payment failure enters `past_due`, sends configured notices, and suspends only after the grace period.
3. Hard-limit breach (e.g. 301st student on a 300 plan) is rejected server-side with a typed error; lowering the plan below current usage blocks additions but deletes nothing.
4. Upgrade proration and downgrade-at-period-end produce the expected invoice lines (golden-file tests).
5. Duplicate or replayed provider webhooks do not duplicate payments or transitions.
6. Entitlement overrides take precedence and expire on time.
7. Suspended-institution data remains retrievable by the owner export until the deletion date; deletion produces an audit record and removes all tenant objects, rows and cache/storage keys (verified by test).
8. One tenant's usage or limit changes never affect another tenant.
