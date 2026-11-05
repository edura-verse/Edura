# ADR-0005: Provider ports for billing and fee payments; manual flows first

Status: **Accepted for MVP** (owner chose manual bank-QR payments, 2026-11-05) · Date: 2026-11-05

## Context

Stripe's published availability list does not include Pakistan (stripe.com/global, checked 2026-11-05). Merchant-of-record payout eligibility for Pakistani accounts is unconfirmed. Institutions in different countries need different local gateways. The product must not contain fake integrations in production paths.

## Decision

- Two ports: `BillingProvider` (platform → institution subscriptions) and `FeePaymentProvider` (guardian → institution, using the **institution's own merchant account**; the platform never holds fee funds).
- MVP ships the **real manual flows**: invoice/voucher issuance showing the institution's bank account and QR (display only), guardian-submitted payment proof, finance-officer verification, then an append-only payment. Same for platform invoices. No external payment call, no QR generation or processing.
- Provider adapters arrive per market in Phase 2 after Q2/Q3 are answered; each adapter must pass the shared contract tests (signed webhook verification, idempotency, replay protection).
- Money is integer minor units + ISO 4217 currency; payments and allocations are append-only.
- No card data is stored; hosted checkout/tokens only.

## Consequences

Early customers are invoiced manually, which limits self-serve growth but removes a gating dependency. The engine (plans, entitlements, lifecycle, usage) is provider-independent.
