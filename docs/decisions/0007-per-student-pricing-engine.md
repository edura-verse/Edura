# ADR-0007: Configurable per-student pricing engine in PKR

Status: Accepted (pricing); billing-rule details **awaiting owner approval** · Date: 2026-11-05

## Context
Owner decisions: PKR currency; PKR 20 one-time enrollment fee per newly enrolled student; PKR 30 monthly per billable student, configurable within PKR 25–30; first month for a new student totals PKR 50 (20 + 30); owner can change rates anytime; history recorded; old invoices keep their prices. The earlier tiered plan table (Basic/Standard/Professional, student limits) conflicts and is removed.

## Decision
Pricing is data, not code: an append-only, effective-dated `pricing_schedules` table with bounds validation, optional per-institution overrides, adjustments, and immutable invoice-line price snapshots. Students are billed from an auditable ledger (`student_billing_ledger`, `billing_runs`, `billing_run_students`) whose unique keys make a second enrollment fee or a duplicate invoice impossible. Plans shrink to entitlements (feature flags and protective quotas). All rules, examples and open decisions live in `docs/subscription-model.md`; this ADR does not repeat them.

## Alternatives rejected
- Tiered plans with student limits: conflicts with per-student pricing.
- Constants or environment variables for prices: not changeable by the owner at runtime and no history.
- Mutable price rows with invoices computed on demand: would rewrite history.

## Consequences
No billing code is written until the student billing rules (§4 of the subscription model) are approved. Update 2026-11-06: the owner chose daily proration for a mid-month enrollment and billing on the 1st in advance (`subscription-model.md` §4A), so proration is in v1.
