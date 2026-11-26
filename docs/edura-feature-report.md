# Edura: Feature Report

**Date:** 2026-11-18 · **Branch:** `feat/pending-students-reminders-error-pages` · **Method:** read from the code (controllers, services, pages, migrations, docs). The app was not run for this report, so "built" means the code and screens exist, not that every flow was exercised today.

---

## 1. Summary

Edura is a multi-tenant school management SaaS for schools, colleges and academies in Pakistan. One organization can run several campuses; staff, students and guardians each see only their part. Students are billed per head (PKR) through a quote that the Edura owner approves in a separate internal portal.

| Measure | Value |
| --- | --- |
| Web pages (Next.js) | 76 |
| API controllers / routes (NestJS) | 29 / 209, plus 12 on the internal portal API |
| Database tables / migrations (PostgreSQL) | 73 / 27 (0000 to 0026) |
| Permissions in the catalogue | 36 |
| Backend / frontend code | about 12,000 lines (application + HTTP) / about 18,000 lines (TSX) |
| Sign-in doors | 5 (Teachers, Students, Guardians, Administrators, Super Admin or Owner) |
| Hosting design | AWS Sydney single host + Cloudflare Tunnel + Supabase Postgres (as code, in `infra/`) |

**Where it stands:** the MVP modules are built end to end (people, academics, attendance, courses, results, fees, finance, library, homework, campuses, quotes, assistant, internal portal). The gaps are mostly outbound delivery (email, SMS, WhatsApp, online payment), online tests, and automated tests (see section 6).

---

## 2. Who uses Edura

| Person | Signs in with | What they get |
| --- | --- | --- |
| Owner / Administrator | Email + password, two-step verification required | Everything in the organization, across all campuses |
| Vice administrator (Campus Administrator) | Email + password | Everything inside one campus; no campuses or organization settings |
| Teacher | Email + password | Their classes: attendance, homework, assessments, marks entry, timetable |
| Other staff (Principal, Accountant, Librarian, custom) | Email + password | Only the permissions their role holds |
| Student | School code + username + password | Own courses, timetable, attendance, published results, fees, homework |
| Guardian | Email + password | The same views for each linked child |
| Edura platform staff | Separate internal portal, email code + authenticator | Quote approval and payment settings |

The sign-in door only filters who may enter; access always comes from the account's roles, checked on the server.

---

## 3. Feature inventory

### 3.1 Public site and onboarding

| Feature | Detail |
| --- | --- |
| Home page and "How it works" | Four headline pillars (multi-campus, custom roles, organization control, finance), module groups, problem/solution copy, step-by-step guides |
| Organization sign-up | Self-serve; creates an active organization and its first administrator through one `SECURITY DEFINER` function; limited to 5 per IP per hour |
| Free trial | Every organization starts on a 30-day Standard trial; a banner shows days left and can be hidden for the day |
| Setup checklist (dashboard) | 7 steps for administrators: profile, sections, classes, subjects, academic session and term, staff, students |
| Error pages | Custom 404, 403, 401, 500 and 429 screens with a reference code |

### 3.2 Academics

| Feature | Detail |
| --- | --- |
| Academic years and terms | Create years and terms, mark one current; copy a year's structure forward; copy structure to other campuses |
| Sections, classes, rooms | Sections group classes (Nursery, Primary, Secondary); each year has its own classes; class names unique per section |
| Subjects | Per organization, assigned to classes; the Subjects page is for managers only |
| Class enrolment | Add, move and remove students in a class with roll numbers; list of students not yet in any class |
| Timetable | Periods (no overlaps within a day plan), a weekly grid per class, and views by class, teacher, room or student. The database enforces one class per slot. Assigning a lesson also assigns the course's teacher |
| Calendar | Holidays, exams, events and notices as drafts. Publishing notifies the audience per campus, and the notification opens the event |
| Promotions | Candidates shown with average result and attendance; promote or repeat; history and a promotion report |
| Homework | Staff set it per class; students submit; late work is kept and marked late; staff grade it; marked work is final |
| Library | Book catalogue, copy counts, loans to active students and staff, returns, fine = days late × a per-day rate set in settings (default PKR 5). The last copy is row-locked so two librarians cannot lend it twice |

### 3.3 Courses

| Feature | Detail |
| --- | --- |
| Courses | Create a course for a class, add it to more classes, copy it to other campuses |
| Enrolment | Add students from a searchable picker (class, section, gender, already-in-course); students already in the course show ticked. Unpaid (pending) students cannot be added |
| Teacher scope | Course ownership limits a teacher to their own courses |

### 3.4 Attendance

| Feature | Detail |
| --- | --- |
| Class attendance | Present, late or absent per class per day; finalised days lock for teachers, administrators can correct (audited). Guardians are notified of new absences in-app |
| Subject (course) attendance | Per-course register and summaries |
| Teacher view | A teacher gets every class they teach, per course or whole day |
| Reports | Per-student attendance between two dates (monthly report) |
| Staff attendance | Check-in and check-out prompt when staff open Edura; administrators record absent, leave, late and corrections; monthly summary with hours worked |
| Family view | Students and guardians see their own record |

### 3.5 Assessments and results

| Feature | Detail |
| --- | --- |
| Assessments | Assignments and quizzes as records with marks; teacher enters results, then publishes. Students and guardians see only published results |
| Exams and marks | Exam per class, year and term; a marks sheet per subject; a mark or "absent" for every student before review |
| Approval workflow | draft → under review → approved → published, with return-to-draft. Teachers touch only classes they teach |
| Grading scale | Editable bands; must reach 0% so every mark gets a grade |
| Broadsheet and gradebook | Whole-class results per exam; every student's grade across exams |
| Report cards | Per student per exam with remarks, attendance and skill ratings |
| Teacher remarks, comment bank, aptitude ratings | Reusable comments (authors remove their own), custom skills with a maximum rating, ratings per term |
| Family view | "My Results" for students and guardians (published only) |

### 3.6 People

| Feature | Detail |
| --- | --- |
| Students | Admission number, birth date, class and roll number, contacts. Guardian email and phone are required, and the guardian is linked automatically. Students log in by school code + username chosen by the admin, with a temporary password and forced change at first sign-in |
| Guardians | Linked to children; see only their linked children |
| Staff | Employment details (employee ID generated automatically), subjects taught, any role. Staff are free and active at once; adding teachers stops at a free cap of 25 |
| Users and roles | Assign roles, scope a member to campuses, suspend or reactivate, view a member's login history |
| Roles and permissions | Custom roles from 36 permissions; cannot grant what you do not hold. One-click templates: School Administrator, Campus Administrator, Principal, Accountant, Librarian |
| Archive and restore | Leavers are archived (sessions revoked in that organization only) and can be restored; nothing is hard-deleted |
| Password reset | Administrator resets (refused for another organization's accounts and for unpaid students) |
| Student Store and quotes | See section 3.8 |

### 3.7 Finance and fees

| Feature | Detail |
| --- | --- |
| Fee structures | Charges for a class, one student or everyone; monthly, annual, admission, exam, transport |
| Voucher generation | Bulk-generate per period and due date; only for the class's current academic year; only active students are billed |
| Vouchers and payments | One voucher per student; payments are append-only and the voucher is locked so concurrent payments cannot exceed what is owed |
| Receipts | Printable receipt per payment |
| Adjustments | Scholarships, discounts, waivers and manual charges with a reason and authoriser; a reduction cannot take a voucher below what was paid |
| Late fees | Apply a late fee to every overdue, unpaid voucher not yet charged |
| Fee collectors | Who recorded how much, by person and method |
| Income and expenses ledger | The school's own books; entries are voided with a reason, never deleted; CSV export with spreadsheet-formula neutralisation |
| Financial overview | Fees collected, outstanding and spent, on one screen |
| Fee reminders | One in-app reminder per overdue voucher per day |
| Family view | Students and guardians see their vouchers and balances |

### 3.8 Student billing: quotes, store and internal portal

| Feature | Detail |
| --- | --- |
| Pricing | PKR 20 enrolment + PKR 30 monthly, prorated by day for the first month (full month = PKR 50). Plan prices live in the database with effective dates |
| Pending students | Students added by an admin start as `pending_payment`: no sign-in, no password reset, no courses, no billing |
| Student Store | Choose how many students, fill one enrolment form each, and post a quote; add to a quote that is not yet approved |
| Quotes | Tick pending students to create a quote; forward to Edura; sent back with a reason; delete an unapproved quote |
| Payment reminder | On sign-in, owners and campus admins see unpaid students on quotes older than 24 h, with Edura's payment QR and a WhatsApp contact button |
| Internal portal | Separate API process on loopback, hidden URL, its own login (email + one-time code, authenticator on first use), quote list and detail, approve with payment reference (students and guardians become active; approving twice is a no-op), send back, delete, payment settings (QR image and contact) |
| Subscription page | Current plan, trial, pricing, active vs pending students, event history, and a plan-change request (nothing changes until the owner approves; no payment taken) |

### 3.9 Administration

| Feature | Detail |
| --- | --- |
| Organization settings | Name, address, phone, email, brand colour, time zone, currency, language, school days, passing percentage, library fine rate |
| Campuses | Create, rename, archive, restore; appoint and remove vice administrators |
| Campus switch | Top-bar switch between one campus and "Whole organization" |
| Audit log | Append-only, read-only; campus-scoped inside a campus |
| Incidents | Report (behaviour, safety, bullying and others), assign a reviewer, status flow, resolution required to resolve or close |
| Requisitions | Staff request supplies (stationery, equipment, furniture, maintenance, books, IT, events, other): draft → submitted → under review → approved or rejected → fulfilled, with history |
| Announcements | Notice, class message, event or exam message to staff, students and guardians, optionally one class; message history shows reach and delivery state per channel |

### 3.10 Shared tools

| Feature | Detail |
| --- | --- |
| Dashboard | Figures from the database inside the caller's tenant and campus (including the count of pending students), plus the setup checklist for new organizations |
| Global search | One search box across students, staff, classes, subjects, courses, fee vouchers, library books and app pages, built on the existing list endpoints and re-checked by permission |
| Notifications | Bell with unread count, toasts, inbox page, deep links |
| Ask Edura | In-app help chat for every role. By default no LLM and no external AI service; with `AI_PROVIDER=bedrock` a small Amazon Bedrock model chooses among the answers the engine shortlists for that role (it sees the question and option titles only, never school records). Character n-gram TF-IDF kNN intents plus BM25 guides in English, Roman Urdu and Urdu script; 16 intents (my attendance, results, fees, timetable, fees due, class and organization overviews, greeting, off-topic) and 21 how-to guides; never trained on tenant data; 30 questions per minute per person |
| Account | Profile, roles, sign-in and security, sign out everywhere, change password |
| Student picker | Shared searchable student chooser (in progress, uncommitted) |

---

## 4. Cross-cutting design

### 4.1 Multi-tenancy and multi-campus
- Every tenant table has forced row-level security; the tenant comes from the verified session, never from the client.
- Campus isolation inside an organization is a second, restrictive RLS layer. Records stamp the active campus; at organization level a campus-owned insert fails closed.
- `POST /auth/scope` decides server-side which campuses a person may enter. Staff outside a campus appear as "not found".

### 4.2 Security
- argon2id passwords (46 MiB), opaque hashed revocable sessions, TOTP MFA with HMAC-stored recovery codes, session rotation on MFA enrolment.
- Every route must declare an access level or the app refuses to start; unknown routes are denied.
- Layered rate limits: per IP, per user, per tenant, per user writes, tighter on login, MFA, sign-up and the assistant.
- Contact data (phones, addresses) encrypted at rest with AES-256-GCM bound to tenant and person; one-time codes stored only as HMAC.
- Real client IP is forwarded from the Cloudflare header; the API trusts `X-Forwarded-For` only from listed proxies.
- Secrets live only in backend environment variables. The frontend holds none.
- URL mask: the address bar shows only the domain (plus organization code).
- Security headers, 256 KiB body limit, 30 s timeout, TLS to the database required in production.

### 4.3 Notifications
In-app notifications are delivered. Email, SMS and WhatsApp are recorded honestly as `not_configured` because no provider is wired up; nothing is ever reported as delivered when it was not.

### 4.4 Infrastructure (as code)
- One AWS Sydney ARM host with no inbound ports; Cloudflare Tunnel in; AWS SSM for shell access.
- Supabase PostgreSQL; releases via GitHub Actions → ECR → SSM.
- The host switches itself off 3.5 hours after each start and a schedule starts it on working days.
- CI runs lint, typecheck, a migrations-match-schema check, build and a production dependency audit.

---

## 5. Permission catalogue (36)

`roles:read/manage` · `members:read/manage` · `audit:read` · `people:read/manage` · `courses:read/manage` · `attendance:read/mark` · `assessments:read/manage` · `fees:read/manage` · `academics:read/manage` · `homework:manage` · `library:read/manage` · `results:read/enter/approve/publish/manage` · `finance:read/manage` · `comms:send` · `requisitions:request/review` · `incidents:manage/report` · `settings:read/manage` · `staffattendance:manage` · `campuses:manage`

Teacher default: courses, attendance, assessments, academics (read), homework, library (read), results read and enter, comms, requisitions request, incidents report.

---

## 6. Gaps, mismatches and things worth knowing

These came up while reading the code. Items 1 to 3 matter most.

| # | Finding | Detail |
| --- | --- | --- |
| 1 | **Automated tests: restored only on branch `feat/learning-engine`** | Commit `33d6acf` removed the suite on `main`, so `main` has no tests and CI runs none. The branch restores the vitest + PostgreSQL 18 harness and the CI step with 64 tests (RLS inventory, question types, quizzes). The older suites that `docs/security-audit.md` cites are not restored |
| 2 | **Pro plan is not enforced** | Plans `standard` and `pro` exist, and Pro lists `online_tests` and `training`. `BillingService.require()` is never called by any other module, so no feature is gated. There is also no online test-taking flow |
| 3 | **Online quizzes: built on branch `feat/learning-engine`** | On `main`, "quizzes" are marks entry only. The branch adds a real quiz engine (11 question types, attempts, automatic and manual marking, analytics) |
| 4 | **No outbound delivery** | Email, SMS and WhatsApp channels have no adapter. The one-time-code service has no sender. Only the internal portal sends email (via Resend, needs `RESEND_API_KEY`; printed to the console in development) |
| 5 | **No online fee or subscription payment** | By design (no provider chosen). Payments are recorded by staff; quotes are paid by WhatsApp screenshot and approved by the owner |
| 6 | **Two pages have no menu link** | `/communications` (send announcements, fee reminders) and `/requisitions` are not in `nav-config.ts`. Only `/communications/inbox` is linked, from the bell. Both work by URL; check whether this is intended |
| 7 | **Urdu UI is partial** | Settings offers "Urdu (partial)", but the app shell is `lang="en"` with no RTL layout. Only Ask Edura understands Urdu |
| 8 | **Names and emails are plaintext** | Needed for search, sort and sign-in lookup. Blind-index encryption was deferred (security-audit findings 15 and 22) |
| 9 | **Student transfer between campuses** | The owner asked for transfer with history copied and fees split; I found promotion between classes but no campus transfer flow |
| 10 | **Docs are behind the code** | `README.md` says "the web app is a placeholder", and `docs/product-requirements.md` and `docs/roadmap.md` predate campuses, quotes, the portal and the store. A refresh would help |
| 11 | **Not in the build** | Messaging between users, import/export CSV/XLSX, document uploads, SMS/WhatsApp, passkeys, offline attendance, transcripts, rechecks (all Phase 2 or later in the roadmap) |

---

## 7. Source map

| Area | Backend | Frontend |
| --- | --- | --- |
| Identity, MFA | `modules/identity`, `platform/authz` | `login/`, `(app)/security`, `(app)/account` |
| Tenancy, campuses | `modules/tenancy` | `(app)/admin/campuses`, `campus-switch.tsx` |
| People | `modules/people`, `modules/me` | `(app)/students`, `(app)/staff`, `(app)/people` |
| Academics | `modules/academics`, `homework`, `library` | `(app)/academics/*` |
| Attendance | `modules/attendance` | `(app)/attendance`, `(app)/academics/attendance` |
| Courses, assessments | `modules/courses`, `assessments` | `(app)/courses`, `(app)/assessments` |
| Results | `modules/results` | `(app)/results/*` |
| Fees, finance | `modules/fees`, `finance` | `(app)/fees`, `(app)/finance/*` |
| Quotes, billing, portal | `modules/quotes`, `billing`, `portal`, `portal-main.ts` | `(app)/store`, `(app)/quotes`, `(app)/admin/subscription`, `[portal]/` |
| Communications | `modules/communications` | `(app)/communications`, `notification-toasts.tsx` |
| Incidents, requisitions | `modules/incidents`, `requisitions` | `(app)/admin/incidents`, `(app)/requisitions` |
| Assistant | `modules/assistant` | `(app)/assistant.tsx` |
| Dashboard | `modules/dashboard` | `(app)/dashboard` |
| Audit | `platform/audit` | `(app)/admin/audit` |
| Infra, CI | `infra/`, `.github/workflows/` | n/a |

---

## 8. Added on branch `feat/learning-engine` (not on `main`)

Online quizzes with 12 question types, a question bank and analytics; file storage on Cloudflare R2 with image, audio and drawing questions; course chapters, sections and lessons with a campus library; pathways with progress, grades and printable certificates; points, streaks, badges, trophies, mastery and spaced-repetition revision; leaderboards; course, campus and guardian analytics; student families and private notes; CSV import and Excel export; bulk archive; discussions and direct messages; an early-literacy module. Details and limits: `docs/superpowers/specs/2026-11-18-learning-engine-design.md`.
