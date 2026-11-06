# Public site, organization sign-up, people and paid student quotes

Status: **Draft for owner review** · Date: 2026-11-06 · Decisions by the owner in chat on 2026-11-06.

## 1. Goal

Anyone can open the public Edura site, see the features, and either **sign in** (four doors: Teachers, Students, Guardians, Administrators) or **sign up** an organization. The organization's administrator creates the accounts for teachers, students and guardians. Everyone sees only what their role allows. Students cost money: they are added through a cart, turned into a quote, paid outside the product, and released when the owner approves the quote.

## 2. Decisions (from the owner)

| # | Decision |
| - | -------- |
| D1 | Sign-up creates the organization and its administrator; both are **active immediately**. |
| D2 | Every user an administrator creates is a member of **that organization only**. |
| D3 | **Teachers and other staff are free** and active at once. |
| D4 | **Students are paid**: they sit in "pending payment" until a quote covering them is approved by the owner. |
| D5 | (Amended 2026-11-06: the first-month part is prorated by days, see `subscription-model.md` §4A; PKR 50 applies only to a student enrolled on the 1st.) Price: **PKR 50 per new student** (PKR 20 enrollment + PKR 30 first month), from `subscription-model.md` §1. Rule **B7 approved**; B1–B6 remain pending and are not needed by this slice. |
| D6 | Creating a student **requires guardian details** (name, **email and phone required**). The guardian account is linked to the student. |
| D7 | The administrator picks each student's **username**; students have no email. Students sign in with **school code + username + password**. Guardians and teachers sign in with email. |
| D8 | The quote screen shows the owner's **QR image and contact number**. The administrator pays and sends a screenshot to the owner outside the product (WhatsApp). The owner approves in a separate **platform account**; approval releases the students and their guardians. |
| D9 | The QR and contact number are entered by the owner in a platform settings screen. **Nothing is generated or faked.** Until set, the quote shows "payment details not available yet". |

ADR-0005 is revised to match (see that file).

## 3. Scope and build order

Four slices, each with its own plan and review. Later slices depend on earlier ones.

1. **Public site and sign-in chooser** (web only).
2. **Organization sign-up** (backend + web).
3. **People**: teachers, students, guardians, usernames, temporary passwords, forced password change.
4. **Cart, quote, platform account and approval.**

Out of scope: sending email or SMS, email verification, CAPTCHA, monthly invoicing, automatic payment detection, screenshot upload, the teaching modules (courses, attendance, results, fees) and their role dashboards, deactivating accounts, password self-reset.

## 4. Slice 1: public site and sign-in chooser

- `/` becomes public: hero, feature sections (courses, attendance, assessments and results, fees, guardians, security and per-school privacy), **Sign in** and **Sign up** buttons. Signed-in visitors see "Go to dashboard".
- The signed-in app moves from `/` to `/dashboard`; `/security` stays. All internal links and redirects are updated.
- `/login` shows four doors. Each opens the sign-in form for that door: Teacher, Guardian and Administrator use email + password (+ one-time code when required); Student uses school code + username + password.
- **The door does not decide the role.** All doors call the same backend sign-in; the account's membership and roles decide access. A teacher using the Administrator door gets teacher access.
- Visual style follows the current flat school palette and Lexend. No gradients.

## 5. Slice 2: organization sign-up

**Form:** organization name, type (school, college, academy, tuition center, institute, other), school code (letters, digits, hyphen; unique; suggested from the name), administrator name, email, password.

**Behaviour:** creates the institution (`active`), the four system roles (see §6), the administrator user and membership with the Owner role (MFA required, as today), then signs them in and sends them to set up two-step verification.

**Security design**
- The public API must not hold the broad platform database role. Sign-up calls a single `SECURITY DEFINER` database function owned by the migrator role, executable by the runtime role, that can only create one institution with its roles and first owner. No other cross-tenant capability is exposed.
- An email that already has an Edura account is rejected with `SIGNUP_EMAIL_UNAVAILABLE`. This reveals that the email exists; accepted until email verification exists, mitigated by rate limits. The existing "reuse the user if the email exists" behaviour of the seed path is **not** used for public sign-up.
- Strict per-IP rate limit on sign-up. Reserved school codes (`admin`, `platform`, `api`, `www`, and similar) are refused.
- **Free-staff cap:** until an organization has an approved quote, it can create at most **25** teacher/staff accounts (value stored in platform settings, owner-editable). Limits abuse by fake organizations.
- Administrator email is unverified for now (no email sending). Recorded as a known gap.

## 6. Slice 3: people

**Roles** seeded per institution: `owner` (existing), `teacher`, `student`, `guardian`. New permission keys: `people:read`, `people:manage`, `quotes:read`, `quotes:manage`. Teacher/student/guardian permissions start minimal (own profile only) and grow as modules arrive. Only `owner` gets MFA required.

**Data (tenant tables with RLS, composite tenant keys like existing tables)**
- `login_identifiers` (institution_id, user_id, username, unique per institution, case-insensitive).
- `students` (institution_id, id, user_id, status `pending_payment | active`, display fields).
- `guardians` (institution_id, user_id, phone) and `guardian_links` (institution_id, guardian_id, student_id, relationship).
- `credentials.must_change_password` (boolean).
- `memberships.status` gains `pending_payment` for students and their guardians; those memberships cannot sign in until released.

**Flows**
- **Teacher/staff:** administrator enters name and email; Edura generates a temporary password shown **once**; the person must change it at first sign-in. Counts against the free-staff cap until the first approved quote.
- **Student:** administrator enters name, username and guardian name, email, phone. If a guardian with that email already exists in this organization, the student is linked to them; otherwise a guardian account (temporary password, shown once) is created. The student is created `pending_payment` and added to the cart (§7). Phone is validated as a plausible Pakistani mobile number.
- **Reset password:** administrator can generate a new temporary password for any member; sessions of that user are revoked.
- **Forced password change:** a session flagged `password_change_required` can only call change-password and sign-out; all other routes return `PASSWORD_CHANGE_REQUIRED`. The web app redirects to the change-password page.

**Sign-in** (`POST /v1/auth/login`): accepts `{email, password, code?}` or `{school, username, password}`. All failures return the same `AUTH_INVALID_CREDENTIALS`, with a dummy password hash on unknown users so timing does not reveal existence. Rate limits per IP and per school+username. A `pending_payment` student or guardian gets the same generic failure (no leak of the pending state).

**Administrator screens:** People list (filter by role), Add teacher, Add student (with guardian), Reset password, one-time credentials display with a print view.

## 7. Slice 4: cart, quote, platform account and approval

**Pricing:** read from a minimal global `price_config` table (effective-dated, platform role only): enrollment 2000 minor units, monthly 3000 (PKR 20 and 30, integer minor units, ISO currency PKR). Quotes snapshot the values; later price changes never alter submitted quotes. This is the first slice of the engine in `subscription-model.md` §2.

**Organization side**
- `quotes` (institution_id, number, status `draft | submitted | approved | rejected | cancelled`, totals, price snapshot, created_by, timestamps) and `quote_lines` (quote_id, student_id, enrollment and first-month amounts).
- A **draft quote is the cart**: adding a student adds a line. The administrator reviews the cart and clicks **Create quote**, which snapshots prices, assigns a number and makes the quote **immutable** (enforced in the database: only status transitions allowed).
- The submitted quote page shows total, lines, the owner's QR image and contact number (from platform settings), and the status. Rejected: the administrator can open a new quote with the same students.

**Platform side (separate from school accounts)**
- A separate Nest entry point (`platform-main`) on its own port, local only, using the platform database role. Separate `platform_staff` table with password and mandatory TOTP; never the same users as school accounts.
- Web area `/platform` (own sign-in): quotes list and detail, **Approve** (enter payment reference and note) or **Reject** (reason), and a settings page for the QR image (PNG/JPEG, size-limited, stored as a platform asset), contact number and free-staff cap.
- **Approve** runs in one transaction and is idempotent: marks the quote approved, activates the listed students and their linked guardians' memberships, inserts `student_billing_ledger` rows (unique per student; guarantees the enrollment fee is never charged twice), appends an internal payment record (staff-recorded, append-only, per `subscription-model.md` §6), and writes tenant and platform audit entries.

## 8. Errors (added to the error catalog and `docs/api-errors.md`)

`SIGNUP_EMAIL_UNAVAILABLE`, `SIGNUP_CODE_UNAVAILABLE`, `USERNAME_TAKEN`, `GUARDIAN_DETAILS_REQUIRED`, `STAFF_CAP_REACHED`, `PASSWORD_CHANGE_REQUIRED`, `QUOTE_EMPTY`, `QUOTE_NOT_EDITABLE`, `PAYMENT_DETAILS_NOT_CONFIGURED` (informational on the quote screen, not blocking creation).

## 9. Testing

- Cross-organization isolation for every new table (RLS tests in the existing style).
- Sign-up creates exactly one institution with roles and owner; duplicate email/code rejected; the public runtime role cannot call anything else cross-tenant.
- Permissions: teacher/student/guardian cannot reach people or quotes endpoints; administrator cannot reach platform endpoints.
- Pending students and guardians cannot sign in; they can after approval; the failure message is identical to a wrong password.
- Student sign-in by school code + username; uniform failures and timing path.
- Forced password change blocks all other routes.
- Submitted quote cannot be modified; approve is idempotent; approving twice does not duplicate ledger or payment rows; a student never gets a second enrollment charge.
- Free-staff cap enforced and lifted after the first approved quote.
- Web: sign-in doors, redirects after the `/dashboard` move, one-time credential display.

## 10. Known gaps and risks

- No email or SMS: temporary passwords are handed over by the administrator. Guardians' "updates and results" depend on notification work in a later milestone.
- Unverified administrator email; sign-up reveals whether an email exists.
- No CAPTCHA (would need a Cloudflare account); rate limits and the staff cap are the only abuse controls.
- Payment is manual and trust-based until a verified method exists; screenshot is outside the product.
- Billing rules B1–B6 remain pending; monthly invoicing is designed later.
