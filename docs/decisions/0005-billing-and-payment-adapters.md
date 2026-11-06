# ADR-0005: Payment collection is deferred behind `PaymentCollectionPort`

Status: **Accepted, revised 2026-11-05; amended 2026-11-06 (see Amendment)** (supersedes the earlier manual bank-QR flow) · Date: 2026-11-05

## Context
The owner will supply the real payment method (including any QR code) only after the application is stable and production-ready. Until then no QR, bank, payment provider, credentials or live collection workflow may be built, requested, simulated or assumed. Stripe is not available for Pakistan-based accounts (stripe.com/global, checked 2026-11-05), so the eventual method is open.

## Decision
- **Now:** invoices (platform → institution) and fee vouchers (institution → guardian) exist, and staff can **record payments received** (append-only internal records, receipts, history). Invoice and voucher status derive from those records. There is no collection step.
- **Boundary:** `PaymentCollectionPort` (`backend/src/platform/payments/payment-collection.port.ts`) is an interface only. It covers: showing payment instructions or an official QR supplied by the owner, recording payer references, optional proof upload, admin verification, confirmation, invoice status update and history. No adapter exists and none is registered in dependency injection, so no fake path can reach production.
- **Later (after owner approval):** an adapter implements the port and feeds the same payment-record and status code, so neither the finance nor the subscription module is restructured. Adapters must pass shared contract tests (idempotency, replay protection, signed notifications where a provider pushes them).
- Money is integer minor units + ISO 4217 currency; payments and allocations are append-only; no card data is ever stored.

## Alternatives rejected
- Building a bank-QR proof-and-verify flow now: contradicts the owner's decision to defer.
- Placeholder QR or mock provider: forbidden (nothing fake in production paths).

## Consequences
Collecting money is manual and outside the product until the owner approves a method. Pricing, invoicing and billing history are fully testable without any payment integration.

## Amendment 2026-11-06 (owner decision): manual quote flow for new students
The owner brought forward one narrow piece. Organizations add students through a cart, create a numbered quote (PKR 50 per new student), see the **owner-supplied QR image and contact number**, pay outside the product, and send a screenshot to the owner; the owner approves the quote in a separate platform account, which releases the students and records an internal payment (reference typed by the owner). Design: `docs/superpowers/specs/2026-11-06-public-site-signup-people-quotes-design.md`.

Unchanged: no payment provider, bank integration, automatic detection or proof upload; **no QR is ever generated or placeholder-faked** (the owner uploads the real image; until then the quote says payment details are unavailable); `PaymentCollectionPort` stays an interface with no adapter. This flow is a manual, trust-based process, not a collection integration.
