# Email one-time codes: forgot password, email verification, second sign-in step

Status: **Draft for owner review** · Date: 2026-11-06 · Decisions by the owner in chat on 2026-11-06.

## 1. Goal

People can reset a forgotten password themselves with a one-time code sent by **email**, owners can use an email code as a second sign-in step beside TOTP, and the administrator's email is verified. Email is sent through **Resend**. (WhatsApp OTP was explored and dropped by the owner.)

## 2. Decisions (from the owner)

| # | Decision |
| - | -------- |
| D1 | OTP is delivered by **email via Resend**, not WhatsApp. No phone number is added to sign-up. |
| D2 | **Owner/administrator:** TOTP stays the first second-step; an **email code is the alternative** ("send a code to my email instead"). |
| D3 | **Forgot password** works for owners, teachers and guardians with an email code to their own email. |
| D4 | **Students have no email**: their forgot-password code goes to the **linked guardian's email**. |
| D5 | Guardians confirm their identity for a reset with the same email code. A code at every guardian sign-in is not built (could be an opt-in later). |

## 3. Sender

- One interface, `EmailPort.send({ to, subject, text, html })`, in `backend/src/platform/email/`. One adapter calls Resend over its REST API with the built-in `fetch` (`POST https://api.resend.com/emails`, `Authorization: Bearer <key>`). **No `resend` package** is added.
- Config in the backend environment only: `RESEND_API_KEY`, `MAIL_FROM`, `OTP_HMAC_SECRET`. Never in the frontend, code, docs or repository; `.env.example` holds fake values.
- Without a key, development and tests use a log-only adapter that prints the message. **Production refuses to start without a real sender**, so there is no fake path in production. The key is never logged.
- **Sender domain (open, owner action).** Resend's test sender `onboarding@resend.dev` delivers only to the Resend account owner's own address, so it cannot reach real users. Real delivery needs a domain the owner controls, verified in Resend with its SPF/DKIM DNS records, and `MAIL_FROM` set to an address on it. Until then everything works in development with the log adapter, and only the owner's own address receives real mail.
- The key was pasted into chat; it should be **rotated in Resend** once this is running.

## 4. Code rules

- 6 digits from a cryptographically secure source. The code is **never stored or logged in readable form**: the database holds only `HMAC-SHA256(code, OTP_HMAC_SECRET)` (a server-side secret in the backend environment, bound to the challenge id so a hash cannot be reused), compared in constant time. A hash is used instead of reversible encryption on purpose: the server never needs to read the code back, so there is nothing to decrypt or leak. The code exists in plain text only in the email itself, once. 10 minutes validity, **single use**, locked after **5 wrong attempts**, 60 seconds between resends.
- Table `otp_challenges` (global, auth module, same access pattern as `credentials` and `sessions`): id, user_id, purpose (`password_reset`, `email_verify`, `login_step`), code_hash, email snapshot, expires_at, attempts, consumed_at, created_at. Issuing a new code for the same user and purpose invalidates the old one.
- Limits on every send and verify endpoint: per IP, per account, per destination address (the existing rate-limit module). The destination is never taken from the request: always the address on file, so the endpoint cannot be used to email strangers.
- Every failure (unknown account, wrong or expired code, locked) returns the same generic error. Audit entries for sent, verified, reset.

## 5. Flows

**Forgot password** (`POST /v1/auth/password/forgot`, `POST /v1/auth/password/reset`, public, rate limited)
1. The user enters their email, or school code and username (students).
2. The response is always identical and says "if an account exists, a code was sent". No timing or text difference.
3. The code goes to the account's email; for a student, to the linked guardian's email (the guardian passes the code to the child). If a student has several guardians, the code goes to all of them.
4. Reset takes the identifier, code and new password (existing password policy). A wrong code counts toward the lock. Success sets the new password, clears `must_change_password`, **revokes all sessions** and writes an audit entry.

**Email verification** (`POST /v1/auth/email/verify/send`, `.../verify`, signed in)
A code to the account's own email marks `email_verified_at`. Sign-up still signs the administrator in immediately (D1 of the sign-up spec); the Security page and a dashboard banner prompt verification. This closes the "unverified administrator email" gap. New column `users.email_verified_at`.

**Owner sign-in second step**
When MFA is required, the screen offers the authenticator code (TOTP) or recovery code as today, plus **"Email me a code"** if the email is verified. A correct emailed code satisfies the MFA step. Teachers and others who do not require MFA are unaffected.

## 6. Errors (added to the catalog and `docs/api-errors.md`)

`OTP_INVALID` (one generic error for wrong, expired, used or locked), `OTP_RATE_LIMITED`, `EMAIL_NOT_VERIFIED` (only when choosing the email step without a verified address), `EMAIL_SEND_FAILED` (logged, and the public forgot-password response still looks identical).

## 7. Testing

- Code is stored hashed, expires, is single use, locks after 5 tries, resend cooldown and old-code invalidation hold.
- Forgot password: identical response for unknown and known accounts; student code goes to the guardian(s); success revokes every session; the old password stops working.
- The destination address cannot be set by the caller; limits hold per IP, account and address.
- Email verification sets `email_verified_at`; unverified owners are not offered the email step; a verified owner can pass MFA with an emailed code.
- Secrets hygiene (extends `security-hygiene.test.ts`): no Resend-style key (`re_` followed by 20+ characters) or other API key literal anywhere in the repository or the frontend; `.env.example` holds fake values only; `RESEND_API_KEY` and `OTP_HMAC_SECRET` are read only by the backend config module.
- Production start fails without a sender; the key and codes never appear in logs.
- Adapter test against a stubbed `fetch` (correct URL, header and body; failure handled).

## 8. Out of scope

WhatsApp or SMS delivery, a code at every guardian sign-in, HTML email templates beyond a plain branded message, bounce and complaint handling, email change flow.

## 9. Known gaps and risks

- An email code is weaker than TOTP if someone controls the email inbox. TOTP remains the primary step; the email option is the owner's chosen fallback.
- A student's reset depends on the guardian's email being correct. The administrator can still reset any account by hand (existing).
- Until a sending domain is verified, real mail reaches only the Resend account owner.
