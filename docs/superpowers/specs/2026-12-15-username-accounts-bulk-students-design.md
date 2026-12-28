# Username accounts for students and parents, email confirmed at first sign-in, and bulk students from a 4-column CSV

Date: 2026-12-15. Branch: `feat/bulk-students` (worktree `~/Eduverse-bulk-students`, from `origin/main` 7293f3e).

## 1. What the owner asked for and decided

Asked:

- A student and a parent can be created with no email: they sign in with a username and password.
- Students can be added in bulk from a CSV: column 1 student name, 2 class, 3 section, 4 campus. Upper and lower case count as the same.
- A sample file with 10 demo students can be downloaded, so people see what to upload.
- At first sign-in a student or parent must give an email and confirm it with a code emailed through Resend before using the portal.
- The bulk upload must be very fast, and may use Rahbar's model with the technique that keeps Rahbar's token use low.

Decided on 2026-12-15:

| Question | Decision |
|---|---|
| Parents in a bulk upload | Same as students: each student gets a parent login (username + temporary password, no email). |
| Can a family share one email? | Yes. The confirmed email is a contact address, not a sign-in email. |
| What the Section column means | Both: an Edura section (Primary) or a letter (A, read as class "Grade 5 A"). |
| Sample file | CSV. |
| Making 2,000 accounts fast | Temporary passwords use a fast keyed hash; the password the person chooses still uses argon2. |
| Part 1 (accounts, sign-in) and part 2 (bulk upload) | Approved as presented. |

What exists today (read on `origin/main`):

- Students already sign in with organization code + username + temporary password and have no email (`users.email` is null for them; `login_identifiers` holds the username).
- Parents must have an email: `studentForm.guardian.email` is required, a parent is found by email for siblings, and parents sign in by email. `guardians.phone` is `NOT NULL`.
- People → Students → Import (`people-tools.service.ts` `readImport` / `importStudents`, UI `students/import/importer.tsx`) reads a PDF or CSV with columns in any order, needs guardian name, email and phone, stops at 300 rows, adds students one by one (one transaction and two argon2 hashes each), and puts every student in the selected campus with no class.
- The server already refuses everything but the password change while `mustChangePassword` is true (`platform/authz/access.ts`, `AUTH_PASSWORD_CHANGE_REQUIRED`); the web redirects to `/change-password`; the Flutter app shows `/action`, which sends the person to the website.
- `OtpService` (issue/verify, 10 min, 5 tries, 3 per hour and 7 per day per address and per account) and `EmailPort` (Resend over `fetch`) exist.
- argon2id costs about 130 ms per hash on the dev machine (more on the server), with 2 lanes for bulk work: 2,000 students + 2,000 parents is about 4-5 minutes.
- Rahbar's low-token technique (`assistant/router.ts`): the local engine shortlists, the model only replies with an option number (`maxTokens: 8`), and the model is not asked when the engine is sure.

## 2. Accounts and sign-in

### 2.1 Data (migration 0069, expand-only)

- `users.contact_email text` (lowercase check, **not unique**: a family can share it) and `users.contact_email_verified_at timestamptz`.
- `guardians.phone` drops `NOT NULL` (a bulk-made parent has no phone yet). Readers that show the phone already handle a missing value or are fixed to.
- No change to `users.email`: it stays the unique sign-in email for staff and for parents who already have one.

### 2.2 Making accounts

- Add student form: the parent's email becomes optional. Parent name and phone stay as they are on the form. With an email, today's rule stays (same email = same parent, so siblings join up).
- Every new parent made without an email gets a username: the student's username + `.parent` (e.g. `amna.khan.parent`), cut so the whole name fits the 30-character username rule, with a number added if taken. It is shown with the student's username and temporary password, on screen and on the passwords sheet.
- A parent made by a bulk upload with no guardian name is named "Parent of *student name*". Siblings in such a file get one parent login each; they can be joined to one parent afterwards with the existing Family links.
- Students are made exactly as today (username, temporary password, `must_change_password`, waiting for payment approval).

### 2.3 Email confirmed at first sign-in

- Who: every account that signs in with a username (has a `login_identifiers` row) and has no `contact_email_verified_at`. That is every student, existing ones included at their next sign-in, and every new username parent. Accounts that sign in with an email are not affected.
- Order: change the temporary password first, then confirm an email, then the portal opens.
- Server: the session carries `mustVerifyEmail`. `access.ts` throws `AUTH_EMAIL_VERIFICATION_REQUIRED` (new error code with its canonical code `FAILED_PRECONDITION`) for every handler not marked to allow it, the same way as the password step. Allowed: reading the session, sign-out, and the two endpoints below.
- `POST /auth/contact-email/send { email }`: issues a code with `OtpService.issue({ purpose: 'verify_contact_email', destination: email, userId })` and emails it with `EmailPort` ("Your Edura code is 123456. It works for 10 minutes."). Over the limit: `RATE_LIMITED` with the wait time, as today.
- `POST /auth/contact-email/confirm { email, code }`: `OtpService.verify`; on success sets `contact_email` and `contact_email_verified_at`, records an audit entry (`identity.contact_email_confirmed`), and the session stops carrying `mustVerifyEmail`.
- Web: a `/verify-email` page like `/change-password` (email field, Send code, code field, Confirm, Send again). `requireSession` redirects there.
- Flutter: the `/action` screen does this step in the app (email field, code field). The password step there still points to the website, as today.

**Changed 2026-12-26 (owner):** the step is a pop-up over the portal (`app/(app)/contact-prompt.tsx`;
`/verify-email` redirects to it; Flutter `features/auth/contact_step.dart`), Figma "edura" page 06,
O24–O38 and MO1–MO3.

- **Who.** Everyone except the Super Admin (Owner role), including staff who sign in by email. The
  Super Admin confirms email and number while registering.
- **What.** Both the email and the number are confirmed, each with its own code (email, then
  WhatsApp). Without a WhatsApp sender (`WHATSAPP_CODES`) only the email is checked and the number is
  saved unchecked. `/auth/me` keeps the names `mustVerifyEmail` and `canDeferEmail`.
- **Optional at creation.** Email is optional for new teachers, staff, campus administrators and
  institute administrators (they then get a username and sign in with the organization code). Student email and phone, and guardian email and phone, are
  optional. The spreadsheet staff import still requires an email.
- **Locked values.** What the office typed cannot be edited by the person. They ask for a change
  (`contact_change_requests`, one pending per field); the Super Admin approves, corrects or declines it
  under People → Contact Changes.
- **Limits.** Codes are counted per account and per purpose. One family email or number: 10 an hour,
  20 a day.

See `docs/integrations/whatsapp.md`.

### 2.4 Left out (add later)

Changing the confirmed email afterwards; "forgot password" by email for username accounts.

## 3. Temporary passwords with a fast keyed hash

- Only the temporary passwords made for new students and parents (`PeopleService.studentSecrets`, used by Add student and by the import) change. Every other password, and every password a person chooses, stays argon2id.
- Stored as `tmp$` + HMAC-SHA256 of the password, with a key from `SecretBox.derive('temp-password:v1')`. The password is 12 random characters (about 59 bits), made by `generateTempPassword`, so a keyed hash is as safe as argon2 against guessing without the server key, and it is never chosen by a person.
- Checking a password: a `tmp$` hash is compared with `timingSafeEqual`, and is accepted **only while `must_change_password` is true**; otherwise argon2 `verify` as today. Changing the password always writes argon2.
- Result: hashing 4,000 temporary passwords takes milliseconds, not minutes.

## 4. Bulk upload

### 4.1 The file

- The current reader (`import-file.ts`) stays: PDF or CSV, header row anywhere, columns in any order under the organization's own names.
- New student columns it recognises: Class, Section, Campus (names like "Class", "Grade", "Section", "Sec", "Campus", "Branch").
- The guardian columns become optional. When present they are used (name, phone, email); when absent each student gets a username parent (2.2).
- A CSV with no recognisable header row is read in the owner's fixed order: name, class, section, campus.
- Up to **2,000 rows** (was 300) and 5 MB.
- "Download a sample" gives `students-sample.csv`: header `Student name,Class,Section,Campus` and 10 demo students over 2 campuses, 2 sections and 4 classes.

### 4.2 Matching class, section and campus

Every comparison ignores case, extra spaces and `-_.`, and treats "Class N" as "Grade N". Each distinct value is resolved once, not once per row. Everything is loaded with one query per kind (campuses the admin may manage; sections and classes of the current year in those campuses).

1. Campus: a campus of the organization the admin may manage, by name. A blank cell means the campus the admin has selected; with none selected the row needs a campus.
2. Section and class: a section of that campus with that name, then the class with that name inside it. If there is no such section, the section is read as a letter: the class named "*class* *section*" (e.g. "Grade 5" + "A" = "Grade 5 A") anywhere in that campus.
3. Still unmatched: Rahbar's model picks by number, as in `assistant/router.ts`. One call per distinct unmatched value: the system text says to choose the one option the value means and to reply with the number only, or 0; the user text is the value as written and the numbered class names of that campus (`12. Grade 5 A (Primary)`); `maxTokens: 8`; through the existing `AiService.complete` (feature `import`, the organization as tenant). Up to 4 calls at a time. Campus names that don't match go the same way against the campus list. A reply that is not a listed number, no AI key, or an AI error leaves the value "Not matched".

The model sees only the class, section and campus text and the organization's class or campus names: never student names or other personal details.

### 4.3 Review before saving

- The read step returns the rows plus one entry per distinct value: what the file says, what it became, and how (`exact`, `letter`, `ai`, `none`).
- The page shows a summary ("2,000 rows: 1,990 ready, 10 need a class") and a table of the distinct values with a dropdown of that campus's classes. AI guesses are highlighted to be checked. Changing a dropdown changes every row with that value.
- "Already added?": a student with the same name (case ignored) already in that class (enrolled, or waiting with that class) or twice in the file for the same class is flagged and skipped unless ticked. Same names are common, so this is a warning, not an error.
- A class that would go over its capacity is flagged.

### 4.4 Adding

- `POST /student-tools/import/students` takes rows that carry `classId` (and optional guardian details) and checks them again on the server (class in a campus the admin may manage, plan headroom for the whole file, usernames free).
- One transaction for every ready row: all are added or none. Inside it, a few multi-row inserts (users, credentials, memberships, login identifiers, students with placement class and roll number, guardians, guardian links, audit entries, `student.created` events). Roll numbers continue from the highest in each class, using the same rule as `academics.service.ts` (enrolled students and students waiting with that class).
- Students wait for payment approval, as today.
- The answer is the passwords sheet. The page downloads it as `new-student-passwords.csv` with columns: student name, class, username, temporary password, parent username, parent temporary password. It is shown once: passwords are not stored readably.
- Permission `people:manage`, as today; the per-request rate limit in `access.ts` applies, as it does to every signed-in request.

### 4.5 Rahbar in chat

Rahbar keeps answering "how do I add students in bulk" from the guide text, which is updated. It does not create students: Rahbar is read-only by design.

## 5. Flutter app

- `/action` gets the email + code step (2.3).
- The app has no import screen today, so bulk upload stays on the website.

## 6. User guide (CLAUDE.md rule)

- `docs/user-guide/build.py`: update Add student (parent email optional, parent username), Import students (4-column CSV, sample, matching, review, 2,000 rows, passwords sheet), signing in for students and parents (new: confirm your email), and the FAQ and quick-reference lines that mention them.
- `GATE` in `export-assistant.py` re-checked for renumbered sections; `LINKS` for any new page (`/verify-email` is not a feature link).
- Rebuild the PDF and run `export-assistant.py`; update Rahbar accuracy cases that point at the import answer if its id moves.

## 7. Tests

- Reader: header-less 4-column CSV; mixed case; the old guardian-column file still reads.
- Matching: exact, case and spaces, "Class 5" = "Grade 5", section as group, section as letter, AI picks a number, AI replies 0 or text, AI off; distinct values resolved once (one AI call for many rows).
- Temporary hash: accepted while `must_change_password`, refused after; argon2 written on change.
- Sign-in gate: blocked until the code is confirmed, after the password step; a wrong code 5 times; the per-hour limit; a family address used on two accounts.
- Import: 2,000 rows added in one transaction in seconds; one bad row in the add step adds nothing; duplicate and capacity flags; roll numbers continue; parent usernames are unique.
- Flutter: the `/action` screen in email mode.

## 7a. Found while planning (2026-12-15)

- Resend is wired only into the separate portal process today; the main API and the servers have no key. The plan adds `RESEND_API_KEY` / `MAIL_FROM` the way the Gemini key is wired (GitHub secret → Terraform → SSM → `up.sh`). The email step switches itself off in production until the key is set (`contactEmailGateOn`), so nobody is locked out before email works.
- The Guardians sign-in door only takes an email. Its field becomes "Email or username"; without an "@" the organization code field appears (web and app).
- The single Add student form is the Student Store form (`store/store-form.tsx`); its guardian email becomes optional there.

## 8. Rollout

- Migration 0069 is expand-only (new nullable columns, a dropped `NOT NULL`). Other open branches may also want 0069: renumber at merge.
- Resend only emails people other than the Resend account owner once the sending domain is verified and `MAIL_FROM` is on it. Until then, username accounts cannot get past the email step in production. The domain must be verified before this ships.
- The AI step is optional: without a Gemini key, unmatched values are picked by hand.
- The owner merges; nothing goes to `main` from here.
