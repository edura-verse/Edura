# Platform gaps: letters, history, free plan, custom fields, read aloud, API and webhooks (2026-12-08)

Owner request (2026-12-08), after comparing Edura's plans with a competitor's: close the gaps worth
closing, "in one go". Six features on one branch (`feat/platform-gaps`, worktree `~/Eduverse-platform`,
off `main`), mobile parts on `feat/flutter-app`.

## Decisions (owner, 2026-12-08)

- **Free plan**: free with no time limit for up to **50 students and 5 teachers**, Basic features, one campus.
- **Integrations this round**: **public API + webhooks**, Enterprise only. Not now: Google/Microsoft
  sign-in, field-level permissions, custom domains, SCIM, live AI voice, Studio/Canvas.
- **Plans**: letters, record history, custom fields and read aloud are on **every plan** (Free included).
- **Mobile**: the everyday parts go in the Flutter app (letters, read aloud, custom fields on profiles,
  history). Admin setup (API keys, webhooks, custom field setup, letter template editing, choosing the
  free plan at sign-up) stays website-only.

Already in Edura and not rebuilt: the Audit Log page (Admin → Audit Log) and certificates (any
certificate as a PDF, 50 designs) on `feat/certificates-leaderboard`. Letters are a separate module so
the two branches do not touch the same files.

## 1. Letters (leaving, character, fee and other school letters)

A **letter** is a one-page text document on the school's letterhead, as a PDF: School Leaving
Certificate, Character Certificate, Fee Clearance Certificate, Bonafide (currently studying)
Certificate, and for staff an Experience Letter. Different from certificates (decorated award designs).

**Templates.** Five built-in templates (keys `leaving`, `character`, `fee_clearance`, `bonafide`,
`experience`), defined in code. A school can add its own templates and edit copies of the built-in ones
("shared record templates"). A template has a title, who it is for (`student` | `staff`) and a body with
placeholders in `{{...}}`:

| Placeholder | Value |
|---|---|
| `{{name}}`, `{{father_name}}` | person's name; first linked guardian whose relationship is father (else first guardian) |
| `{{admission_no}}`, `{{class}}`, `{{date_of_birth}}`, `{{gender}}` | from the student record (class = current enrolment) |
| `{{employee_id}}`, `{{designation}}`, `{{joined_on}}` | from the staff profile |
| `{{fees_status}}` | "all fees are paid" or "PKR X is outstanding" (from fee vouchers) |
| `{{school}}`, `{{campus}}`, `{{today}}`, `{{serial}}` | school, campus, issue date, letter number |
| `{{custom.<key>}}` | a custom field (section 4) |
| `{{reason}}`, `{{conduct}}`, `{{leaving_date}}`, `{{note}}` | typed by the issuer when issuing (blank if not asked) |

An unknown placeholder is refused when the template is saved. The issuer sees the filled text and may
edit it before issuing.

**Issued letters** keep the final text (so later template edits never change an issued letter), a
yearly serial per school (`LTR-2026-0001`), who issued it and when; they can be revoked (kept, marked
revoked). PDF: pdfkit, letterhead = school logo, name, campus address, then title, body, date, serial
and a signature line, like the fee voucher PDF.

**Data (migration 0051, `letter_templates`, `letters`)**: `letter_templates` (campus-scoped; key unique
per institution, title, audience, body, archived_at, built-in rows are not stored: a school's edited copy
of a built-in template is a row with that key). `letters` (campus-scoped): `user_id`, `template_key`,
`title`, `body` (final text), `serial` (unique per institution), `issued_by`, `issued_at`,
`revoked_at`, `revoked_by`.

**Permissions**: new `letters:issue` (issue, list, download, revoke) and `letters:manage` (templates).
Migration gives both to Owner, administrator, campus_admin and principal roles (`letters:issue` only to
principal); new role templates include them. Teachers do not get them by default.

**API**: `GET /letters/templates`, `PUT /letters/templates/:key`, `POST /letters/templates` (custom),
`DELETE /letters/templates/:key` (archive custom / restore built-in), `POST /letters/preview`
(`{templateKey, userId, inputs}` → filled text), `POST /letters` (`{templateKey, userId, title, body}` →
`{id, serial}`), `GET /letters?userId=`, `GET /letters/:id/pdf`, `POST /letters/:id/revoke`,
`GET /letters/mine` (a student's or guardian's own non-revoked letters, PDF download too).

**Web**: Student and staff profile → **Letters** panel (Issue letter: pick template → fill the asked
inputs → edit text → Issue → PDF opens). People → **Letter templates** page (`letters:manage`). Family
page lists a child's letters.

## 2. Record history

The Audit Log already records many actions but the money and marks paths are missing and entries hold
no before/after values. Add:

- **Recorded with before → after** (in `meta.changes`: `{field: [before, after]}`): fee structure
  create/activate, voucher generation, fee adjustments, late fees, ledger entries and voids, exam marks
  saved (per student and subject, only the marks that changed), exam submit/approve/publish/return,
  grading bands, student and staff profile updates (changed fields only; passwords and secrets never).
- **Audit Log page**: filters by person, date range, area (Fees, Finance, Results, People, Sign-in,
  Settings, Other) and record; every action shown as a sentence ("Ayesha changed the late fee on voucher
  100015 from PKR 0 to PKR 200"); before → after shown in a Details column; "Load more" paging (cursor
  on `at,id`). Area = action prefix, mapped in one table in code.
- **History panel** on a student profile, a staff profile and a fee voucher: the same entries for that
  record (and, for a student, their vouchers and marks), for people with `audit:read`.
- API: `GET /audit` gains `actor`, `from`, `to`, `area`, `entityId`, `before` (cursor); `GET /audit/record/:type/:id`.

## 3. Free plan

- New plan row `free` (position 0, PKR 0 a month, PKR 0 enrolment, Basic features, limits:
  1 campus, 50 students, 5 teachers) in migration 0051.
- **Sign-up**: the pricing page and sign-up form offer Free. A school that picks Free starts on Free with
  status `active` (no trial). Picking Basic keeps today's 14-day trial. Bigger plans: as today (trial on
  Basic + upgrade request).
- **Limits**: the existing headcount checks (`assertHeadroom`) refuse the 51st student or 6th teacher,
  with a message pointing to Upgrade plan. Moving up from Free is an upgrade request approved in the
  Edura portal, as today; moving down to Free is instant if the school fits.
- **Ads**: Free shows the full-screen ad every 3 minutes, as Basic does (`ads/rules.ts`).
- Pricing page, plan cards, Upgrade Plan screen and the guide show four plans.

## 4. Custom fields

- Settings → **Custom fields** (`settings:manage`): fields for students or staff. Each has a label, a
  key (from the label, fixed once saved), type (`text`, `number`, `date`, `yes/no`, `choice` with
  options), required yes/no, order, archive. At most 30 fields per audience.
- Values in a `custom` jsonb column on `students` and `staff_profiles` (migration 0051), keyed by field
  key, validated against the field definitions on every write (unknown keys refused, types checked,
  required enforced on the profile form). Archived fields keep their values, hidden from forms.
- Shown and edited on the student / staff profile and the add-student / add-staff forms; usable in letters as `{{custom.<key>}}`.
- Table `custom_fields` (campus-agnostic: institution-wide).

## 5. Read aloud

- A **Read aloud** button (speaker icon) on Rahbar answers, lesson pages and announcements. Uses the
  browser's built-in speech (`speechSynthesis`), so it costs nothing and needs no server. Picks an
  Urdu voice for Urdu text and an English voice otherwise; hidden when the browser has no speech
  support. Press again to stop.
- Mobile: the same button on Rahbar answers using Android's text-to-speech (`flutter_tts`).

## 6. Public API and webhooks (Enterprise)

**API keys** (Admin → Integrations, new permission `integrations:manage`: Owner and Institute
Administrator only): label, read-only, shown once, stored as sha256 hash, prefix `edura_sk_`, last used
time, revoke. Max 10 active keys per organization. Every use is rate-limited (per key, 600 a minute)
and the key is refused once the school's plan is no longer Enterprise.

**Read endpoints** under `/v1/public/` (JSON, cursor paging `?after=&limit=` up to 200):
`students`, `staff`, `classes`, `attendance?date=`, `fee-vouchers?status=&from=&to=`, `payments?from=&to=`.
Each returns plain records (no passwords, CNICs, face data or notes). A key sees the whole organization
(every campus). Auth header `Authorization: Bearer edura_sk_...`. A short API page in the guide.

**Webhooks**: up to 5 endpoints per organization: `https://` URL, the events wanted, a signing secret
(shown once). Events: `student.created`, `student.updated`, `student.archived`, `attendance.marked`,
`fee_voucher.created`, `payment.recorded`. Written to a `webhook_deliveries` outbox in the same
transaction as the change; a worker in the backend sends them every 10 s (`FOR UPDATE SKIP LOCKED`),
POST with JSON `{id, event, at, data}` and header `Edura-Signature: t=<unix>,v1=<hmac-sha256(secret,
t + "." + body)>`, 5 s timeout, no redirects. Retries with backoff (1 min, 5 min, 30 min, 2 h, 12 h),
then failed. An endpoint with 20 failures in a row is switched off and the owner gets a notification.
**SSRF guard**: the URL's host is resolved and refused if any address is private, loopback, link-local,
multicast or reserved (IPv4 and IPv6), checked at save and before every send; port 443 only.
Admin → Integrations shows recent deliveries (status, response code) and a Send test event button.

Data (migration 0051): `api_keys`, `webhook_endpoints`, `webhook_deliveries` (tenant RLS like every
other tenant table; the worker reads deliveries per institution with the tenant set).

## Mobile (feat/flutter-app)

- **Student profile** screen (new; opened from the attendance register and Collect fee search):
  details + custom fields, **Letters** (list, download PDF, issue a letter for `letters:issue`), and
  **History** for `audit:read`.
- **Fee voucher** screen: History section for `audit:read`.
- **Guardian/student**: My letters list with PDF download.
- **Read aloud** on Rahbar answers (`flutter_tts`).
- Tests with the fake API for each new screen.

## User guide

New feature entries: Letters, Letter templates, Custom fields, Read aloud, Integrations (API keys,
webhooks), the free plan in the pricing/plan entries; Audit Log entry rewritten; GATE entries for the
new sections (`letters:issue`, `letters:manage`, `settings:manage`, `integrations:manage`, `audit:read`);
LINKS for the new pages. Rebuild the PDF and regenerate `manual.ts` and `features.ts`.

## Tests

Backend (vitest, embedded Postgres): letter placeholder filling and unknown-placeholder refusal, serial
numbering, revoke; audit before/after on adjustments and marks; audit filters and paging; free plan
sign-up and the 51st student refused; custom field validation (types, unknown key, required); API key
auth (hash, revoked, non-Enterprise refused, rate limit) and each endpoint's tenant isolation; webhook
signing, retry schedule, auto-disable, SSRF guard (private, IPv6, DNS that resolves to a private address).
Web: letter issue flow and custom fields form render; ads rule for Free.

## Migration

One migration `0051_m43_platform_gaps.sql`. Other open branches also use 0051 (certificates); whichever
merges second renumbers (see the drizzle `when` trap in project notes).
