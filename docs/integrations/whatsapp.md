# WhatsApp for the Communications hub

Status: **real adapter written, blocked on credentials.** `application/channels/whatsapp.ts` calls the Meta WhatsApp Cloud API. It has been tested only against a stubbed `fetch` (request shape, error mapping) and signature checks with fixed vectors. It has **not** sent a real message, because Edura has no Meta business account, phone number or approved template yet.

## What the owner must do (Meta side)

1. Create a Meta Business portfolio and verify the business.
2. In WhatsApp Manager add a sending phone number. Note its **Phone number ID** (not the number).
3. Create a System User and a permanent access token with the `whatsapp_business_messaging` permission.
4. Create **message templates** (category Utility for fee and absence notices) and wait for approval. Template names are lowercase letters, digits and underscores. Variables are `{{1}}`, `{{2}}`, ...: Edura fills variable *i* with the *i*-th placeholder of the template text.
5. In the App settings add a webhook: callback URL `https://<host>/v1/webhooks/comms/whatsapp/<institution id>`, a verify token of your choice, and subscribe to `messages` (status updates).

## What is entered in Edura (Communication, Provider Settings)

| Field | Where it is stored |
|---|---|
| Phone number ID | channel settings (plain) |
| API version (default `v21.0`) | channel settings |
| Access token | encrypted provider credential `access_token`, never shown again |
| App secret | encrypted credential `app_secret`: verifies `X-Hub-Signature-256` |
| Verify token | encrypted credential `verify_token`: answers Meta's GET handshake |

## Behaviour

- **Templates only.** Free text is allowed by WhatsApp only inside a 24-hour window after the person writes to you, and an institute writing first is always outside it. A WhatsApp send without an approved template is refused before it reaches the queue.
- Edura accepts a template as approved only when an owner or institute administrator sets its Meta approval to `approved`; changing the wording sends it back to review.
- **Not idempotent.** Meta takes no idempotency key. If a worker dies after calling Meta and before recording the result, the delivery becomes `unknown` and is **never re-sent automatically**. Retried automatically: HTTP 408/425/429/5xx and the Meta codes for rate limits and temporary service trouble (1, 2, 4, 17, 32, 613, 80007, 130429, 131000, 131016, 133004, 133016). Everything else (bad number, template problem, expired token, recipient blocked) is permanent.
- **Receipts.** `sent`, `delivered`, `read` and `failed` statuses arrive by webhook. "Delivered" is shown only after a verified receipt. Signatures are checked with HMAC-SHA256 in constant time, and a receipt older than 7 days is refused.
- Recipient numbers are stored sealed; they are opened only when sending and written as digits with country code (92...) for Pakistan.

## Not verified

Nothing in this file has been exercised against Meta's servers. Run the real check once credentials exist: send one template to your own number, confirm the `delivered` receipt arrives and the delivery report changes to Delivered.

## One-time codes (registration and first sign-in)

This is separate from the hub above: one sender for all of Edura, set on the server
(`backend/src/platform/whatsapp/codes.ts`). Edura makes, stores and checks every code itself.

`WHATSAPP_CODES` chooses the sender. Unset or `off`: numbers are saved but never checked.

| Value | Needs | Notes |
|---|---|---|
| `meta` | `WHATSAPP_CODE_PHONE_NUMBER_ID`, `WHATSAPP_CODE_ACCESS_TOKEN`, `WHATSAPP_CODE_TEMPLATE`, optional `WHATSAPP_CODE_TEMPLATE_LANG` (`en_US`) | Official and paid per message. The template must be an approved **Authentication** template with a copy-code button |
| `gateway` | `WHATSAPP_GATEWAY_URL`, `WHATSAPP_GATEWAY_KEY` | Free, unofficial, the number can be banned: `tools/whatsapp-gateway/README.md` |
| `log` | nothing | Development only: the code is printed by the API |

On AWS each variable is an SSM parameter named after it in lower case with dashes, under `/edura/`
(dev: `/edura-dev/`), read by `infra/aws/host/up.sh`. For example:

    aws ssm put-parameter --name /edura/whatsapp-codes --type String --value meta
    aws ssm put-parameter --name /edura/whatsapp-code-access-token --type SecureString --value '...'

The free gateway needs none of that on AWS: the server runs it, and `whatsapp.sh` there links the
number and sets the parameters (`tools/whatsapp-gateway/README.md`, "On the AWS server").

### Who gets codes

- **Registration:** the new owner confirms the email, then their number
  (`/signup/phone-code`, `/signup/phone-code/verify`).
- **First sign-in:** everyone else confirms the email, then the number
  (`/auth/contact-email/*`, `/auth/contact-phone/*`). The portal stays shut until both are done,
  apart from one 7-day "Do this later".

**With a sender set, the number is mandatory.** If the sender stops working (for example the gateway
number is banned), new users are stuck once their 7 days end and **new organizations cannot
register**. Set `WHATSAPP_CODES=off` until it is fixed: only the email is checked then.

`/signup/phone-code` is public, so it can send a message to any number. It is limited per number and
per caller's address.

A confirmed number also goes on the person's student, guardian or staff record at each institute, and
the email shows on the record from the account. The step itself is on only where the email step is
(`CONTACT_EMAIL_GATE`, and email set up in production).

### Values the office typed

An email or number typed by the office is locked: codes go only to it. The person asks for a change
(`/auth/contact-change`), and the Super Admin approves, corrects or declines it under **People →
Contact Changes** (`/people/contact-changes`).

### Not verified

No real message has been sent through either sender. With Meta, check the first real send: its guide
also mentions a "handshake" between the app and WhatsApp that this has not looked into.
