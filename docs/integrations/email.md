# Email for the Communications hub

Status: **real adapter written, blocked on a verified sending domain.** `application/channels/resend.ts` sends through [Resend](https://resend.com/docs/api-reference/emails/send-email). Tested only against a stubbed `fetch`; no real email has been sent, because Edura has no verified sending domain and no Resend account key yet.

## What the owner must do

1. Create a Resend account and add the domain Edura will send from (for example the product domain, or the institute's own).
2. Add the DNS records Resend lists (SPF and DKIM; add DMARC). Wait until the domain shows **Verified**.
3. Create an API key (sending access only).
4. In Resend add a webhook to `https://<host>/v1/webhooks/comms/email/<institution id>` for `email.delivered`, `email.bounced`, `email.complained`, `email.delivery_delayed`; copy its signing secret.
5. In Edura, Communication, Provider Settings, Email: enter **From** (for example `Hope Academy <noreply@yourdomain>`; the domain must be the verified one), the API key and the webhook signing secret, then switch the channel on.

## Behaviour

- Idempotent: every send carries an `Idempotency-Key` (a hash of the delivery), so a retry after a crash returns the first answer and cannot send twice.
- Retried automatically: 408/425/429/5xx and network timeouts, with 30 s, 2 min, 10 min, 1 h, 6 h backoff, up to 5 attempts. Other 4xx answers (invalid address, unverified domain) fail at once with the provider's message.
- Receipts: webhooks are Svix-signed (`svix-id`, `svix-timestamp`, `svix-signature`, 5-minute tolerance). Only `email.delivered` produces "Delivered". A bounce or complaint marks the delivery Failed. Without a receipt for 24 hours a Sent message becomes Unknown.
- The address comes from the person's account (`users.email`). People without an email are counted as "no contact" in the audience preview and the delivery report.

## Not verified

Run once credentials exist: send to your own address, confirm the delivery webhook flips the report to Delivered, then send to a known-bad address and confirm Failed with the provider's reason.
