# Online fee payments: provider requirements (decision D3)

Status of Stage 2 (2026-12-14): the payment flow, the `PaymentGateway` adapter port, the signed webhook
endpoint, the intent and event tables and a **sandbox** adapter are built and tested. **No real provider
adapter exists.** Each one needs a merchant account (and its test credentials) that Edura does not have, so every
row below is **blocked on credentials**. Pay online stays hidden for an institute until a provider is
configured and switched on for it.

How a real provider plugs in: implement `PaymentGateway` (`createCheckout`, `readWebhook`) in
`backend/src/platform/payments/`, register it in `gateways.ts`, flip `built` to true. The route, the
duplicate-event guard, the "amount received must equal amount asked" check, the receipt and the audit
trail are already shared. The provider's callback address for an institute is shown on the Payment Gateway
settings page: `/v1/payments/webhooks/<provider>/<institutionId>`.

Everything here comes from public pages only (vendor pages, news, open-source plugin docs). Official
integration guides for most Pakistani providers are given out after sign-up, so details are
**unverified** until we hold an account and its PDF. Nothing was signed up for, and no credentials were used.

## Summary

| Provider | What it is | Public status | What we need before building |
|---|---|---|---|
| JazzCash | Mobile wallet and cards, hosted checkout page, HMAC-SHA256 secure hash | Guide is gated behind a merchant account (unverified) | Verified business merchant account, then Merchant ID, Password, Hash key, sandbox and live URLs |
| Easypaisa | Wallet, cards and bank accounts, online payment gateway product | Sign-up steps are public, API guide is not (the copies on the web are unofficial) | Approved merchant application, then store ID, hash key and the integration guide from their integration team |
| Safepay | Card and wallet checkout, REST API, signed webhooks, sandbox | Developer docs are partly public | A sandbox account (self-service, unverified) and a production account after verification |
| PayFast (APPS) | Cards and wallets, hosted checkout and iframe, holds an SBP licence | Guide is circulated as a PDF, current version unverified | Registered business, Pakistani business bank account, then Merchant ID and secured key |
| 1LINK / Raast | Bank-to-bank instant payment: dynamic QR, Request to Pay | Product pages only; merchants join through a bank or 1LINK, not directly | A bank or 1LINK merchant agreement that enables Raast P2M for the institute |

## Per provider

### JazzCash
- Merchant registers with JazzCash and receives a Merchant ID, a password, a hash key and the sandbox and production URLs (reported by several third-party plugin pages; unverified).
- Payer enters card or wallet details on JazzCash's hosted page, so Edura never handles card data.
- Requests and responses carry a secure hash (HMAC-SHA256 with the hash key). Notifications (IPN) need a public HTTPS address.
- Reported: the integration PDF is given only after onboarding, and sandbox access is handed out during onboarding. Sources disagree on whether a self-service sandbox exists.
- Unverified: exact field names, hosted checkout path, refund API, settlement time.

### Easypaisa
- Official page (easypaisa.com.pk, online payment gateway): online application with documents on a portal, KYC and due diligence, integration, then go-live. The applicant needs a live website or mobile app.
- Integration support is by their merchant integration team; plugins exist for common shop software.
- Third-party plugin pages mention a store ID and a hash key from the merchant portal. Unverified.
- Easypaisa has other products (till, QR, payment link, disbursement). The online payment gateway is the right one for hosted checkout; confirm at onboarding.
- Unverified: document checklist, signature scheme for notifications, sandbox terms.

### Safepay
- Webhooks go to an HTTPS endpoint (TLS 1.2 or 1.3) set in the merchant dashboard; answering 200 acknowledges, otherwise they are retried. Test webhooks can be sent from the sandbox dashboard.
- Flow: create a payment token, then a checkout link. Sandbox API host is separate from production.
- Unverified: the signature scheme for webhooks (public mirrors of the docs are not confirmed official), onboarding documents, fees, settlement.

### PayFast (APPS)
- Reported prerequisites: a registered business, a Pakistani business bank account, and platform security (SSL, PCI-DSS expectations). Documents vary by entity type: sole proprietors give a CNIC, business registration and an account maintenance certificate; others give registration papers, NTN, utility bills; NGOs and NPOs more (audited accounts for three years). All from unofficial copies of their partner guide; unverified.
- After sign-up the merchant gets a Merchant ID and a secured key, used to obtain an access token for each payment request. Hosted checkout and iframe flows exist.
- APPS reports having an SBP licence as a payment gateway (news reports, 2021).
- Unverified: current version of the guide, webhook (IPN) format.

### 1LINK / Raast
- Raast is the State Bank's instant payment system. Merchants take payments by dynamic or static QR, or by a Request to Pay (now or later) sent to the payer's Raast alias or IBAN. Settlement is reported as next day.
- Merchants are onboarded by their bank or 1LINK (the 1GO product page lists the options); the State Bank's own onboarding is for banks, wallets and fintechs, not merchants.
- Because it is bank-to-bank, Edura's job would be: create a Request to Pay or QR per intent, and receive the bank's payment notification. The notification format depends on the bank or 1LINK API.
- Unverified: all API details, KYC documents, fees.

## What the institute (the merchant) will have to do

Whichever provider the organization picks, the merchant is the organization (or institute), not Edura:
business registration papers, a business bank account, the owner's CNIC and NTN, a website address, and
sign-up with the provider. The provider then issues credentials. A Super Admin stores them in Edura
(encrypted, never shown again), then switches Pay online on for the institute. Edura never holds the money.

## Not decided here

Fees and who pays them, settlement timing, refund-through-provider (today a refund is recorded in Edura only
and the money is returned at the provider by hand), and chargeback handling. These depend on the provider
chosen and are answered by its agreement, not by public pages.

## Sources (public, retrieved 2026-12-14)

- Safepay webhooks (docs mirror): https://safepay-docs.netlify.app/developers/webhooks/overview
- Safepay Node SDK: https://www.npmjs.com/package/@sfpy/node-sdk
- JazzCash open-source plugin docs: https://github.com/zfhassaan/jazzcash
- Easypaisa online payment gateway page: https://easypaisa.com.pk/?p=16718
- PayFast by APPS, SBP licence report: https://propakistani.pk/2021/05/25/payfast-becomes-first-pakistani-payment-gateway-to-get-commercial-license-from-sbp/
- PayFast unofficial copy of partner guide: https://www.scribd.com/document/890936512/Partner-Guide-PayFast
- 1LINK 1GO: https://1link.net.pk/products-services/1go
- Bank Alfalah Raast P2M: https://bankalfalah.com/business-banking/retail-payment-solution/raast-p2m-qr/
- State Bank of Pakistan, Join Raast: https://www.sbp.org.pk/raast/join-raast
