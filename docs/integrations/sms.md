# SMS for the Communications hub

Status: **blocked on a provider choice.** The hub has the SMS channel, the adapter interface and a sandbox adapter. No real SMS provider is wired, so on a live organization the SMS channel shows "Not ready". Nothing here claims an SMS has ever been delivered through a real provider.

Facts below were collected from public vendor pages on 2026-12-14. Vendor pages disagree with each other on several points; every such point is marked **to confirm** and must be settled with the provider in writing before launch.

## What Edura needs from a provider

| Need | Why |
|---|---|
| HTTP API (JSON or form), API key or token | `ChannelAdapter.send()` is one HTTPS call (`backend/src/modules/communications/application/channels/types.ts`) |
| An id returned per message | Matches the delivery receipt back to the delivery row (`providerRef`) |
| Delivery receipts (DLR) by webhook callback | Edura marks "Delivered" only on a receipt. Without DLR the best state is "Sent" and, after 6 hours, "Unknown" |
| An idempotency key, or a way to look a message up by our reference | A crashed worker must not send twice. A provider without one is treated as non-idempotent: after a crash the delivery becomes "Unknown" instead of being re-sent |
| Masked sender name (branded sender id) | Families recognise the institute's name |
| Urdu (Unicode) support | A Unicode SMS is 70 characters per part, a Latin one 160 |
| Rate limit we can read | `ratePerSecond` in the channel settings |

## Candidates (Pakistan)

| Provider | What the public pages say | To confirm |
|---|---|---|
| Local PTA-licensed bulk SMS gateways, for example [Brain Technologies](https://brain.net.pk/services/sms/sms-api-pakistan) | Sells an HTTP SMS API, says it is PTA certified, direct carrier routes and delivery reports matched to a transaction id | Licence, DLR callback format, price per SMS, masking approval time, Urdu support (vendor marketing only) |
| Notify92 (Symtera Technologies, listed on RapidAPI) | A bulk SMS platform for Pakistani companies | Everything: no API or DLR details were found |
| [Cequens](https://www.cequens.com/pk/products/sms-api) | HTTP messages endpoint with a sender name field | Pakistan routes, DLR callback, price |
| [sms.to](https://sms.to/sms-api/pakistan/) | Global gateway with a `sender_id` field and a `callback_url` option | Pakistan route quality, masking, price |
| [Infobip](https://www.infobip.com/docs/essentials/mena-registration/pakistan-letter-of-authorization-loa-guidelines.md) | Documents a Letter of Authorization step for Pakistani sender registration | LOA turnaround, price, DLR format |
| [Twilio](https://www.twilio.com/en-us/guidelines/pk/sms) | Says dynamic alphanumeric sender ids are not supported by all Pakistani operators and may be replaced by a random short code or generic id | Whether pre-registration is needed for Pakistan (sources disagree) |
| Direct operator business SMS (Jazz, Zong, Telenor, Ufone) | One source says registration with the PTA and each operator is needed | Whether a school can contract directly, minimums, API availability |

## Rules of the market that shape the design

- **Masked sender ids** need registration with the PTA and the operators (sources disagree on whether each operator requires pre-registration; Clickatell says yes, a vendor guide says no). Approval time is quoted as 3-5 business days by one vendor and 4-6 weeks by another: **to confirm**.
- **Do-Not-Call:** PTA runs a do-not-call register. Fee and attendance messages to guardians are service messages, but this is **to confirm with the provider**. Edura's own opt-out (Account, Notification preferences) is always honoured, except an audited Emergency send.
- **Cost:** every SMS part is billed. A long message is split; Urdu halves the characters per part.
- **Sender id restrictions** can differ per operator: the same message may arrive with a different sender on Ufone or Telenor. **To confirm.**

## Recommendation

Ask two or three PTA-licensed local gateways for: written DLR callback documentation, masking approval time, price per SMS part, and a test account. Prefer the one that (1) returns a message id per send, (2) calls back with a signed DLR, (3) supports an idempotency or client-reference field. Then:

1. Add `sms: { <provider>: { secrets: [...], required: [...], config } }` to `PROVIDERS` in `application/channels/registry.ts`.
2. Implement `ChannelAdapter` in `application/channels/<provider>.ts` (copy `resend.ts`; map the provider's temporary errors to `ProviderError{retryable: true}`).
3. Add the DLR parser to `application/receipts.ts` and its signature check.
4. Unit-test it with a stubbed `fetch` as `adapters.test.ts` does for Resend and Meta.
5. Mark the SMS row "working" only after one real message was delivered with a real receipt.

## Sandbox

`sms` with provider `sandbox` pretends to send and can be told to fail some recipients, so retry and failure handling can be demonstrated. It is refused when `NODE_ENV=production`, and every screen using it shows a SANDBOX banner.
