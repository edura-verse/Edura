# Product Requirements

Status: **Draft v2, owner decisions incorporated (2026-11-05).** Product name: **Edura**. Repository: `education-platform` (private). The local workspace folder is still named `Eduverse`.

## 0. Owner decisions

| #   | Decision                                                                                                                                         |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Q1  | Product name **Edura**                                                                                                                           |
| Q2  | Launch market **Pakistan**; institution types **schools, colleges, academies**                                                                   |
| Q3  | Payments are **manual via bank QR / bank transfer** for now, for both SaaS subscriptions and student fees. No payment-gateway integration in MVP |
| Q4  | **Solo developer** (the owner), AI-assisted                                                                                                      |
| Q6  | **Private repository**, proprietary licence ("All rights reserved")                                                                              |

### Pakistan defaults (country profile, not hard-coded in core)

A seeded `PK` country profile supplies defaults that every institution can override: locale `en` + `ur` (RTL), time zone `Asia/Karachi`, currency `PKR`, working week Mon–Sat with configurable half/short days, academic year start (April or August, configurable), phone format `+92`, grading presets (percentage/letter bands; board-style and Cambridge-style presets as editable templates), national ID field labelled CNIC/B-Form (optional, encrypted). Other countries later add their own profiles without touching core logic.

### Manual bank-QR payment flow (MVP, replaces gateway integration)

1. Institution configures its bank accounts and uploads/enters its **Raast / bank QR** and account details (stored per institution; shown on vouchers and invoices). Pakistan's SBP issued a unified QR standard (EMVCo-based) for Raast P2M in 2022 [SBP/press coverage]; Edura only **displays** the institution's QR, it does not generate or process payments.
2. Guardian pays outside Edura (banking app, Raast, bank transfer, cash at branch) and **submits proof** (transaction ID/reference, amount, date, optional screenshot) against a voucher.
3. Finance officer **verifies** against the bank statement and accepts or rejects; acceptance creates an append-only payment + allocation, issues the receipt, and notifies the guardian. Rejection keeps the submission and reason.
4. The same flow applies for the platform's own subscription invoices: institution owner submits proof, platform staff verifies and records the payment.
5. Safeguards: duplicate transaction-reference detection per institution, amount mismatch flagged, proof files scanned like all uploads, every decision audited, bulk reconciliation via CSV bank-statement import is Phase 2.

## 1. Vision and scope

A subscription-based, multi-tenant Education Management SaaS where schools, colleges, academies, tuition/coaching centres, training institutes and online institutions run academics, administration, finance and communication in one place, with strict isolation between institutions.

**Success for the MVP**: 2–3 pilot institutions run a full term (attendance, courses, assignments/assessments, results, fee vouchers, parent access) without spreadsheets, with zero cross-tenant incidents.

**Non-goals (MVP)**: building video conferencing; payroll; hostel/transport/library/inventory; native mobile apps; AI features; marketplace/integrations platform; claiming legal compliance in any jurisdiction.

## 2. Personas and portals

| Persona                                             | Portal              | Core jobs                                                               |
| --------------------------------------------------- | ------------------- | ----------------------------------------------------------------------- |
| Platform owner/staff                                | `platform-admin`    | Approve institutions, manage plans/entitlements, billing, health, audit |
| Institution owner/admin, registrar, finance officer | `web` (institution) | Structure, people, admissions, fees, reports, settings                  |
| Teacher                                             | `web` (teacher)     | Timetable, attendance, assignments, assessments, grading, messages      |
| Student                                             | `web` (student)     | Courses, timetable, assignments, attempts, results, attendance          |
| Guardian                                            | `web` (parent)      | Children overview, attendance, results, fees, announcements, messages   |

## 3. Feature matrix and phasing

**Phase key:** **MVP** = required for first pilot term · **MVP-late** = last MVP milestone, may slip to 2 without blocking pilot · **P2** = Phase 2 · **F** = Future expansion.

| #                          | Feature                                                                                                             | Phase    | Notes                              |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------- | -------- | ---------------------------------- |
| **Platform**               |                                                                                                                     |          |                                    |
| 1                          | Institution registration, approval, suspension                                                                      | MVP      |                                    |
| 2                          | Plans, entitlements, subscription lifecycle, invoices (manual collection)                                           | MVP      | provider adapter P2                |
| 3                          | Usage limits and consumption view                                                                                   | MVP      |                                    |
| 4                          | Platform announcements                                                                                              | MVP      |                                    |
| 5                          | System health, audit review                                                                                         | MVP      | basic; advanced P2                 |
| 6                          | Platform revenue analytics                                                                                          | P2       | MRR/churn basics MVP               |
| 7                          | Support tooling (consented tenant view-as)                                                                          | P2       |                                    |
| **Identity and tenancy**   |                                                                                                                     |          |                                    |
| 8                          | Login, sessions, MFA (TOTP), recovery, revocation                                                                   | MVP      |                                    |
| 9                          | Multi-institution membership per user, invitations                                                                  | MVP      |                                    |
| 10                         | Roles, permissions, custom roles                                                                                    | MVP      | custom roles gated by plan         |
| 11                         | Passkeys, SSO (Google/Microsoft/SAML)                                                                               | P2       |                                    |
| **Institution admin**      |                                                                                                                     |          |                                    |
| 12                         | Profile, branding, locale/time zone/currency                                                                        | MVP      |                                    |
| 13                         | Multiple campuses                                                                                                   | MVP      |                                    |
| 14                         | Academic years/terms, levels, sections, subjects, configurable labels                                               | MVP      |                                    |
| 15                         | Academic calendar and holidays                                                                                      | MVP      |                                    |
| 16                         | Timetable (periods, slots, conflict detection)                                                                      | MVP      | auto-generation F                  |
| 17                         | Admissions: online application, review, enrol                                                                       | MVP-lite | rich workflows P2                  |
| 18                         | Promotion, transfer, withdrawal                                                                                     | MVP      |                                    |
| 19                         | Institution announcements                                                                                           | MVP      |                                    |
| 20                         | Reports (core operational)                                                                                          | MVP      | advanced analytics P2              |
| **Students and guardians** |                                                                                                                     |          |                                    |
| 21                         | Student profile, identifiers, history                                                                               | MVP      |                                    |
| 22                         | Guardian profiles, linking, multi-child accounts                                                                    | MVP      |                                    |
| 23                         | Consent records                                                                                                     | MVP      |                                    |
| 24                         | CSV/Excel import and export                                                                                         | MVP      |                                    |
| 25                         | Documents and certificates (upload, issue)                                                                          | MVP-lite | designer templates P2              |
| 26                         | Discipline records                                                                                                  | P2       |                                    |
| **Staff**                  |                                                                                                                     |          |                                    |
| 27                         | Staff/teacher profiles, employment, qualifications                                                                  | MVP      |                                    |
| 28                         | Teacher-course/section allocation, workload                                                                         | MVP      |                                    |
| 29                         | Staff attendance (check-in/out), late tracking                                                                      | MVP      | biometric P2                       |
| 30                         | Leave application and approval                                                                                      | MVP      |                                    |
| 31                         | Performance reporting                                                                                               | P2       |                                    |
| 32                         | Payroll                                                                                                             | F        |                                    |
| **Attendance**             |                                                                                                                     |          |                                    |
| 33                         | Daily and subject-wise student attendance, statuses, reports, policies                                              | MVP      |                                    |
| 34                         | Correction requests and verification                                                                                | MVP      |                                    |
| 35                         | Parent notifications for absence                                                                                    | MVP      |                                    |
| 36                         | Offline capture (PWA queue)                                                                                         | P2       |                                    |
| 37                         | Biometric device integration                                                                                        | P2       |                                    |
| **Learning**               |                                                                                                                     |          |                                    |
| 38                         | Courses, modules, lessons, materials (PDF/slides/video link/uploads)                                                | MVP      |                                    |
| 39                         | Student progress tracking                                                                                           | P2       | basic completion MVP-late          |
| 40                         | Assignments: instructions, attachments, deadlines, late policy, submissions, feedback, manual grading, resubmission | MVP      |                                    |
| 41                         | Rubrics                                                                                                             | MVP-late |                                    |
| 42                         | Plagiarism-check integration                                                                                        | F        |                                    |
| 43                         | Recorded lectures hosting                                                                                           | P2       | link-based MVP                     |
| **Assessments**            |                                                                                                                     |          |                                    |
| 44                         | Question bank (MCQ, multi-select, T/F, short, long)                                                                 | MVP      |                                    |
| 45                         | Quizzes/exams: timers, randomisation, negative marking, passing marks                                               | MVP      |                                    |
| 46                         | Auto + manual grading, approval, publish                                                                            | MVP      | **teacher approval gate**          |
| 47                         | Result cards, transcripts, recheck requests                                                                         | MVP      |                                    |
| 48                         | Proctoring integrations                                                                                             | F        |                                    |
| **Fees**                   |                                                                                                                     |          |                                    |
| 49                         | Fee structures, categories, student assignment, discounts/scholarships                                              | MVP      |                                    |
| 50                         | Vouchers (single + bulk), schedules, late fines, partial payments, receipts, balances, refunds, reports             | MVP      |                                    |
| 51                         | Manual/offline payment recording                                                                                    | MVP      |                                    |
| 52                         | Online payment adapters (first: per pilot country)                                                                  | P2       |                                    |
| 53                         | Fee reminders                                                                                                       | MVP      | via notifications                  |
| **Parent portal**          |                                                                                                                     |          |                                    |
| 54                         | Children overview, attendance, results, assignments, timetable, vouchers, history, announcements                    | MVP      |                                    |
| 55                         | Parent-teacher meetings                                                                                             | P2       |                                    |
| 56                         | Emergency alerts                                                                                                    | MVP-late |                                    |
| 57                         | Progress reports                                                                                                    | MVP-late |                                    |
| **Communication**          |                                                                                                                     |          |                                    |
| 58                         | In-app notifications, email                                                                                         | MVP      |                                    |
| 59                         | Notification templates, preferences, consent, delivery log, retries                                                 | MVP      |                                    |
| 60                         | Direct/group/course messaging with attachments, read receipts, report/block                                         | MVP-late |                                    |
| 61                         | Communication windows (time zone, days, holidays, role pairs, emergency exceptions)                                 | MVP-late | server-enforced                    |
| 62                         | SMS channel                                                                                                         | P2       | PTA/carrier registration lead time |
| 63                         | WhatsApp channel                                                                                                    | P2       |                                    |
| 64                         | Push notifications (web push)                                                                                       | P2       | native F                           |
| **Live classes**           |                                                                                                                     |          |                                    |
| 65                         | Scheduled sessions with provider links (Meet/Zoom/Teams), reminders, attendance import                              | P2       |                                    |
| 66                         | Embedded self-hosted/LiveKit/BBB                                                                                    | F        |                                    |
| **Additional modules**     |                                                                                                                     |          |                                    |
| 67                         | School calendar and events                                                                                          | MVP      | part of #15                        |
| 68                         | ID card generation                                                                                                  | P2       |                                    |
| 69                         | Library                                                                                                             | F        |                                    |
| 70                         | Transport and routes                                                                                                | F        |                                    |
| 71                         | Hostel                                                                                                              | F        |                                    |
| 72                         | Inventory                                                                                                           | F        |                                    |
| 73                         | Alumni                                                                                                              | F        |                                    |
| 74                         | AI-assisted reports / academic assistance                                                                           | F        | opt-in, human-approved             |
| 75                         | Mobile apps (iOS/Android)                                                                                           | F        | PWA first                          |
| 76                         | Public API / webhooks for institutions                                                                              | F        |                                    |
| **Cross-cutting**          |                                                                                                                     |          |                                    |
| 77                         | i18n: English, Urdu, Arabic, RTL                                                                                    | MVP      |                                    |
| 78                         | WCAG 2.2 AA practices                                                                                               | MVP      |                                    |
| 79                         | Data export and deletion workflows                                                                                  | MVP      |                                    |
| 80                         | Audit logging (tenant + platform)                                                                                   | MVP      |                                    |

## 4. Non-functional requirements

| Area          | Requirement                                                                                                                                       |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Isolation     | Zero cross-tenant reads/writes; permanent isolation tests pass in CI on every change                                                              |
| Availability  | Target 99.5% at pilot (single region, single app node) rising to 99.9% at growth; defined in `cloud.md`                                           |
| Performance   | p95 API < 400 ms for common reads; attendance submit for a 40-student section < 1 s; bulk voucher generation 2,000 students < 2 min (background)  |
| Scalability   | Pilot 5 institutions / 5k students; design to 500 institutions / 250k students without redesign                                                   |
| Security      | OWASP ASVS L2 target; see `security.md`                                                                                                           |
| Privacy       | Minimisation, consent, export/delete workflows; no legal-compliance claims without assessment                                                     |
| Accessibility | WCAG 2.2 AA practices; axe in E2E                                                                                                                 |
| i18n          | en/ur/ar, RTL, localised dates/time zones/currencies, per-locale templates                                                                        |
| Browser       | Latest two versions of Chrome, Edge, Firefox, Safari; mobile browsers; low-bandwidth friendly (budget: initial portal JS ≤ 200 KB gzipped target) |
| Data          | RPO ≤ 15 min (WAL archiving), RTO ≤ 4 h at pilot; restore-tested quarterly                                                                        |

## 5. Acceptance criteria (MVP features)

Each criterion becomes a permanent automated test. "Cross-tenant rejected" always means: acting as a user of institution B against institution A's resource returns 403/404 and leaks no existence information.

### Identity and tenancy

1. A user can hold memberships in several institutions; the active tenant is chosen from verified memberships only.
2. Switching institution issues a new session context; the old one cannot access the new tenant's data.
3. Revoked session / removed membership is denied on the next request.
4. A client-supplied tenant id differing from the session's tenant is rejected.
5. Platform staff cannot log in on institution origins and vice versa; platform cross-tenant reads create audit records.
6. MFA enforced for admin roles; recovery codes single-use.
7. A custom role cannot grant a permission its creator does not hold.

### Academic structure and timetable

1. Admin can define levels/sections for a school (Grade→Section) and for a college (Program→Semester→Section) using the same model.
2. Teacher, room and section double-booking in the timetable is rejected.
3. Promotion creates new enrolments, preserves history, and is reversible within the undo window.
4. Cross-tenant rejected.

### Students and guardians

1. Import of a CSV with errors reports per-row errors and imports nothing partially unless "skip invalid" is chosen.
2. A guardian sees only linked children; unlinking removes access immediately.
3. Student number is unique per institution; duplicates across institutions are allowed.
4. Export includes only the exporter's institution; sensitive fields require the dedicated permission.
5. Cross-tenant rejected.

### Attendance

1. Authorised teachers can record attendance for assigned sections/offerings.
2. Teachers cannot modify attendance for unassigned classes.
3. Students cannot change their own attendance.
4. Guardians can view attendance only of linked children.
5. Attendance percentage excludes excused and holiday days per policy and matches golden examples.
6. Absence notifications reach configured recipients respecting consent and preferences; no notification to unlinked guardians.
7. Corrections require a request and verification; original record kept.
8. Dates use the institution's time zone (a record taken at 23:30 UTC in UTC+5 lands on the correct local date).
9. Cross-tenant rejected.

### Courses and assignments

1. Teachers manage only their offerings; students see only enrolled offerings.
2. Late submissions follow the policy (accept-flagged / penalty / reject); deadlines use institution time.
3. Resubmission respects limits; every attempt retained.
4. Uploaded files are scanned and unavailable until clean; disallowed types rejected by content.
5. A student cannot read another student's submission; guardians see only their child's.
6. Cross-tenant rejected.

### Assessments and results

1. Question types auto-grade correctly including negative marking and multi-select partial rules.
2. Attempt time limit is enforced by the server clock; late answers rejected.
3. Randomisation is per-attempt and reproducible for review.
4. Results are `draft` until approved by an authorised teacher/controller; **nothing is auto-published**; unapproved results are invisible to students/guardians.
5. Manual re-grade and recheck keep full history.
6. Transcripts/report cards reflect only published results.
7. Cross-tenant rejected.

### Fees

1. Structures assign to students by level/campus/overrides; discounts/scholarships apply with caps and approval.
2. Bulk voucher generation is idempotent (re-run does not duplicate).
3. Partial payments allocate correctly; balances and late fines match golden examples; amounts are integer minor units, multi-currency safe.
4. Payments are append-only; refunds reference the original payment and require permission.
5. Guardians see only linked children's vouchers; receipts downloadable.
6. No card data stored; payment adapters (when added) verify signed webhooks and are idempotent.
7. A guardian can submit payment proof only for a voucher of a linked child; the submission does not change the voucher balance until a finance officer accepts it.
8. Accepting a submission creates exactly one payment + allocations (idempotent on double-click/replay) and a receipt; rejecting keeps the submission and reason and notifies the guardian.
9. A reused transaction reference within the institution is flagged before acceptance; an amount different from the voucher outstanding requires explicit confirmation.
10. Bank/QR details shown on a voucher come only from the issuing institution's settings.
11. Cross-tenant rejected.

### Notifications and messaging

1. Each event reaches only resolved recipients, in their locale, via allowed channels; consent and quiet hours respected; emergency bypass audited.
2. Failed deliveries retry with backoff and surface in the delivery log.
3. A message outside the configured window (institution time zone, weekdays, holidays) is rejected by the backend for non-exempt roles; emergency exception works only for permitted roles.
4. Disallowed role pairs cannot start conversations; blocked users cannot message.
5. Cross-tenant rejected, including WebSocket room joins.

### Subscriptions and platform admin

See `subscription-model.md` §5, plus: platform staff approve/suspend institutions with audit; suspended institution login behaviour matches the lifecycle table.

## 6. Open questions for the product owner (needed before Stage 3)

Answered: Q1–Q4, Q6 (see §0). Q7 is resolved as a naming fix (product is Edura). Still open:

| #   | Question                                                                                                                                             | Why it matters           |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| Q5  | Hosting region: Singapore (closer to Pakistan, pricier, less included traffic) vs EU (cheapest)? Default: measure latency from Pakistan, then decide | DB region, latency       |
| Q7b | Rename the local folder `Eduverse` to `education-platform` or `edura`? Default: leave it, since the repo root name is irrelevant to GitHub           | Avoids churn             |
| Q8  | Pricing metric (per student, bands, hybrid) and PKR price points? Default: decide after 2–3 pilot conversations                                      | Plan modelling           |
| Q9  | Domain name (e.g. `edura.pk` / `.com`)?                                                                                                              | Tenant subdomains, email |
| Q10 | Legal entity / bank account that receives subscription payments, and the bank QR to show on invoices                                                 | Invoice template         |
