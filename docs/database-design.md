# Database Design

Status: **Draft for review.** PostgreSQL 18 (supported to 2030-11 per endoflife.date). Logical model only; column lists show the load-bearing columns, not every attribute. Physical DDL is produced per phase as SQL migrations.

## 1. Conventions

| Topic         | Rule                                                                                                                                                                                                                                                              |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tenant key    | Every tenant-owned table has `institution_id uuid NOT NULL` (the tenant). Named `institution_id` everywhere.                                                                                                                                                      |
| Primary key   | `id uuid` (UUIDv7). Tenant tables also `UNIQUE (institution_id, id)` so children can use composite FKs `(institution_id, parent_id) → parent(institution_id, id)`.                                                                                                |
| RLS           | `ENABLE` + `FORCE ROW LEVEL SECURITY`; policy `USING/WITH CHECK (institution_id = nullif(current_setting('app.tenant_id', true), '')::uuid)`. Roles: `app_migrator` (owner), `app_runtime` (NOBYPASSRLS), `app_platform` (explicit policies). No `PUBLIC` grants. |
| Index rule    | `institution_id` is the **leading** column of every index on tenant tables.                                                                                                                                                                                       |
| Audit columns | `created_at, updated_at timestamptz`, `created_by, updated_by` (membership id).                                                                                                                                                                                   |
| Money         | `amount_minor bigint` + `currency char(3)`.                                                                                                                                                                                                                       |
| Time          | `timestamptz` for instants; `date`/`time` + institution time zone for local semantics.                                                                                                                                                                            |
| Enums         | Text columns with `CHECK` (or lookup table when institution-configurable). Avoid native enums (hard to migrate).                                                                                                                                                  |
| Deletion      | `deleted_at` only on records with educational/legal value; retention job hard-deletes after policy.                                                                                                                                                               |
| Append-only   | `audit_log`, `subscription_events`, `fee_payments`, `payment_allocations`, `notification_deliveries` have UPDATE/DELETE revoked from `app_runtime` (corrections are new rows).                                                                                    |
| PII           | Sensitive columns (national ID, medical notes, discipline notes) encrypted at application level (envelope key); never in logs.                                                                                                                                    |
| Seeds         | Synthetic only.                                                                                                                                                                                                                                                   |

## 2. Table catalog

`G` = global (no tenant), `T` = tenant-owned (RLS). Phase: **M** MVP, **2** Phase 2, **3** Future.

### 2.1 Identity and access

| Table                   | Scope | Key columns / notes                                                                                                                                                      | Ph  |
| ----------------------- | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --- |
| `users`                 | G     | id, email (nullable, citext, unique when present), email_verified_at, display_name, locale, status. A minor may have no email.                                           | M   |
| `login_identifiers`     | G     | user_id, kind (`email`/`username`), value, institution_id nullable (username is unique **per institution**)                                                              | M   |
| `credentials`           | G     | user_id, password_hash (argon2id), password_changed_at, must_change                                                                                                      | M   |
| `mfa_factors`           | G     | user_id, type (`totp`), secret_enc, confirmed_at; `recovery_codes` (hashed, used_at)                                                                                     | M   |
| `sessions`              | G     | id, token_hash, user_id, membership_id nullable, platform_staff_id nullable, created/last_seen/idle_expires/absolute_expires, ip, user_agent, revoked_at, revoked_reason; **built:** active_campus_id nullable (chosen campus, NULL = default level) | M   |
| `platform_staff`        | G     | user_id, platform_role, mfa required, status. **Separate table → separate boundary.**                                                                                    | M   |
| `memberships`           | T     | institution_id, user_id, status (`invited/active/suspended/removed`), primary_campus_id, joined_at. UNIQUE (institution_id,user_id)                                      | M   |
| `roles`                 | T     | institution_id, key, name, is_system. System roles seeded per tenant.                                                                                                    | M   |
| `permissions`           | G     | key (e.g. `attendance:record`), description (catalog, code-owned)                                                                                                        | M   |
| `role_permissions`      | T     | role_id, permission_key                                                                                                                                                  | M   |
| `membership_roles`      | T     | membership_id, role_id, **built as** campus_id nullable (NULL = role applies org-wide; set = only in that campus)                                                       | M   |
| `invitations`           | T     | email, role_ids, token_hash, expires_at, accepted_at, invited_by                                                                                                         | M   |
| `audit_log`             | T     | actor_membership_id, actor_user_id, action, entity_type, entity_id, before/after (redacted), ip, request_id, at                                                          | M   |
| `platform_audit_log`    | G     | platform_staff_id, action, target_institution_id, reason, at                                                                                                             | M   |
| `support_access_grants` | T     | granted_by, platform_staff_id, expires_at, scope (`read`), revoked_at (institution-consented impersonation)                                                              | 2   |

### 2.2 Tenancy and platform

| Table                                         | Scope | Key columns / notes                                                                                                                                                           | Ph  |
| --------------------------------------------- | ----- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --- |
| `institutions`                                | G     | id, slug (unique), legal_name, type (`school/college/academy/…`), country, status (`pending/active/suspended/archived/deletion_scheduled`), data_plane (`shared`), created_at | M   |
| `institution_settings`                        | T     | one row: locale, timezone, currency, week_start, branding (logo_key, colors), academic_structure_labels (configurable naming), attendance policy defaults                     | M   |
| `campuses`                                    | T     | **built:** name, code (unique per institution), address, status (`active/archived`); every institution has "Main campus"; campus_id on campus-owned and org-default tables (spec `superpowers/specs/2026-11-07-multi-campus-design.md` §3) | M   |
| `communication_policies`                      | T     | timezone, windows jsonb (weekday → ranges), allowed_pairs jsonb, emergency_roles                                                                                              | M   |
| `reference: countries, currencies, timezones` | G     | static lookups                                                                                                                                                                | M   |
| `platform_announcements`                      | G     | audience, severity, starts/ends                                                                                                                                               | M   |
| `feature_flags`                               | G     | key, default, per-institution override table `institution_feature_overrides`                                                                                                  | M   |

### 2.3 Pricing, billing and subscriptions (platform → institution): rules in `subscription-model.md`

All global tables (no tenant RLS), written only through the platform role. Money is integer minor units + currency (initially PKR).

| Table | Scope | Notes | Ph |
| ----- | ----- | ----- | -- |
| `pricing_schedules` | G | append-only, effective-dated: currency, enrollment_fee_minor, monthly_rate_minor, monthly_rate_min_minor, monthly_rate_max_minor (CHECK rate within bounds), billing_frequency, student_counting_rule, effective_from, created_by, reason | M |
| `institution_pricing_overrides` | G | append-only: institution_id, monthly_rate_minor (within bounds), effective_from, reason, created_by | M |
| `institution_billing_settings` | G | institution_id, cycle, invoice_day, due_days, currency | M |
| `billing_adjustments` | G | institution_id, kind (`credit/discount_fixed/discount_percent`), scope, period or range, amount/percent, reason, approved_by | M |
| `student_billing_ledger` | G | institution_id + student_id **UNIQUE**, first_enrolled_on, enrollment_fee_minor (snapshot), enrollment_fee_line_id. Structural guarantee of one enrollment fee per student per institution | M |
| `billing_runs` | G | institution_id + period UNIQUE (idempotent), rule_version, status, generated_at, invoice_id | M |
| `billing_run_students` | G | run_id, student_id, reason (`active_any_day`, `new_enrollment`, …): evidence for every counted student | M |
| `saas_invoices` | G | number, institution_id, period, currency, status (`draft/issued/partially_paid/paid/overdue/void`), totals, due_date, issued_at | M |
| `saas_invoice_lines` | G | invoice_id, line_type (`ENROLLMENT_FEE/MONTHLY_SUBSCRIPTION/ADJUSTMENT/CREDIT`), quantity, unit_price_minor, currency, pricing_schedule_id, period, description. Price snapshot; immutable once issued | M |
| `saas_payment_records` | G | invoice_id, amount_minor, received_on, method_label (free text), reference, recorded_by. Append-only internal record, no collection workflow | M |
| `subscriptions` | G | institution_id (one non-terminal), status (lifecycle), grace_ends_at, cancel_effective_on | M |
| `subscription_events` | G | subscription_id, type, payload, at (append-only history) | M |
| `entitlements` / `entitlement_overrides` | G | feature flags and protective quotas (storage, upload size) per institution with platform defaults; not used for pricing | M |
| `webhook_inbox` | G | provider, event_id UNIQUE, payload, processed_at (idempotency); created only when a provider is approved | Future |

### 2.4 Academic structure

Configurable hierarchy so schools (Grade → Section), colleges (Program → Semester → Section) and academies (Course → Batch) all fit.

| Table                  | Scope | Notes                                                                                                                             | Ph  |
| ---------------------- | ----- | --------------------------------------------------------------------------------------------------------------------------------- | --- |
| `academic_years`       | T     | name, start/end, is_current                                                                                                       | M   |
| `terms`                | T     | academic_year_id, name, start/end                                                                                                 | M   |
| `programs`             | T     | optional top level (e.g. "Intermediate", "BSc CS"); kind label from settings                                                      | M   |
| `levels`               | T     | program_id nullable, name, ordinal (Grade 5 / Year 2 / Level B)                                                                   | M   |
| `sections`             | T     | academic_year_id, level_id, campus_id, name, capacity, homeroom_staff_id                                                          | M   |
| `subjects`             | T     | code, name, credit_hours nullable                                                                                                 | M   |
| `course_offerings`     | T     | subject_id, section_id, term_id, primary_staff_id, grading_scheme_id                                                              | M   |
| `offering_staff`       | T     | offering_id, staff_id, role (`primary/assistant`)                                                                                 | M   |
| `enrollments`          | T     | student_id, section_id, academic_year_id, status (`active/transferred/promoted/withdrawn`), from/to dates, UNIQUE active per year | M   |
| `offering_enrollments` | T     | offering_id, student_id (electives / college registration)                                                                        | M   |
| `periods`              | T     | campus_id, name, start_time, end_time (local)                                                                                     | M   |
| `timetable_slots`      | T     | offering_id, period_id, weekday, room, valid_from/to; DB exclusion constraints prevent teacher/room/section double-booking        | M   |
| `calendar_events`      | T     | kind (`holiday/exam/event/ptm`), starts/ends, all_day, campus scope                                                               | M   |
| `promotions`           | T     | batch record of promotion/transfer actions with undo window                                                                       | M   |

### 2.5 People

| Table                                             | Scope | Notes                                                                                                                                                                                              | Ph  |
| ------------------------------------------------- | ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --- |
| `students`                                        | T     | user_id nullable, student_no (unique per institution), names (given/family/preferred + script variants), dob, gender, nationality, status, admission_date, photo_key, medical_enc, national_id_enc | M   |
| `student_status_history`                          | T     | status, effective_date, reason                                                                                                                                                                     | M   |
| `guardians`                                       | T     | user_id nullable, names, phone, email, occupation, national_id_enc                                                                                                                                 | M   |
| `student_guardians`                               | T     | student_id, guardian_id, relationship, is_primary, has_custody, can_pickup, receives_financial, can_view_academics. **Only source of parent access.**                                              | M   |
| `guardian_consents`                               | T     | guardian_id, student_id, purpose (`data_processing/photo/sms/whatsapp/…`), granted, version, at, evidence                                                                                          | M   |
| `staff`                                           | T     | user_id, staff_no, names, qualifications summary, status, join/leave dates                                                                                                                         | M   |
| `staff_employment`                                | T     | staff_id, campus_id, designation, contract_type, from/to, workload_hours                                                                                                                           | M   |
| `staff_qualifications`                            | T     | degree, institution, year, file_id                                                                                                                                                                 | M   |
| `leave_types`, `leave_balances`, `leave_requests` | T     | request → approval chain, status, dates, decided_by                                                                                                                                                | M   |
| `admission_applications`                          | T     | applicant data jsonb (schema-versioned), status workflow, decided_by, converted_student_id                                                                                                         | M   |
| `documents`                                       | T     | owner_type/owner_id, kind, storage_key, mime, size, sha256, av_status (`pending/clean/infected`), visibility                                                                                       | M   |
| `discipline_records`                              | T     | student_id, incident, severity, notes_enc, visibility to guardians flag                                                                                                                            | 2   |
| `payroll_*`                                       | T     | salary structures, runs, payslips                                                                                                                                                                  | 3   |
| `alumni`                                          | T     | graduation record, contact consent                                                                                                                                                                 | 3   |

### 2.6 Attendance

| Table                                   | Scope | Notes                                                                                                                                                    | Ph  |
| --------------------------------------- | ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | --- |
| `attendance_policies`                   | T     | mode (`daily/period/both`), late threshold, excused rules, correction window, min %                                                                      | M   |
| `attendance_sessions`                   | T     | section_id, offering_id nullable, period_id nullable, local_date, taken_by, status (`open/submitted/verified`), UNIQUE (section, offering, period, date) | M   |
| `attendance_records`                    | T     | session_id, student_id, status (`present/absent/late/excused`), minutes_late, note, marked_at, client_uuid (offline idempotency)                         | M   |
| `attendance_corrections`                | T     | record_id, requested_by, proposed_status, reason, status, decided_by                                                                                     | M   |
| `staff_attendance`                      | T     | staff_id, local_date, check_in/out (`timestamptz`), source (`manual/biometric/geo`), late_minutes                                                        | M   |
| `biometric_devices`, `biometric_events` | T     | device registry; raw events                                                                                                                              | 2   |

### 2.7 Learning, assignments, assessments

| Table                                         | Scope | Notes                                                                                                                            | Ph  |
| --------------------------------------------- | ----- | -------------------------------------------------------------------------------------------------------------------------------- | --- |
| `course_modules`, `lessons`                   | T     | offering_id, ordinal, publish state                                                                                              | M   |
| `materials`                                   | T     | lesson_id, document_id, type (pdf/ppt/video/link), downloadable flag                                                             | M   |
| `progress_records`                            | T     | student_id, lesson_id, completed_at                                                                                              | 2   |
| `assignments`                                 | T     | offering_id, title, instructions, due_at, late_policy jsonb, max_marks, rubric_id, resubmission policy                           | M   |
| `assignment_attachments`                      | T     | assignment_id, document_id                                                                                                       | M   |
| `submissions`                                 | T     | assignment_id, student_id, attempt_no, submitted_at, is_late, status                                                             | M   |
| `submission_files`                            | T     | submission_id, document_id                                                                                                       | M   |
| `submission_grades`                           | T     | submission_id, marks, feedback, graded_by, published_at                                                                          | M   |
| `rubrics`, `rubric_criteria`, `rubric_levels` | T     | reusable rubrics                                                                                                                 | M   |
| `questions`                                   | T     | type (`mcq/multi/tf/short/long`), body (locale-aware), marks, difficulty, tags, owner staff, is_shared                           | M   |
| `question_options`                            | T     | question_id, body, is_correct                                                                                                    | M   |
| `assessments`                                 | T     | kind (`quiz/exam`), offering_id, window, duration_min, shuffle flags, negative_marking, pass_marks, status, results_published_at | M   |
| `assessment_questions`                        | T     | assessment_id, question_id, marks override, ordinal                                                                              | M   |
| `attempts`                                    | T     | assessment_id, student_id, started_at, deadline_at (server-set), submitted_at, status                                            | M   |
| `attempt_answers`                             | T     | attempt_id, question_id, response jsonb, auto_marks, manual_marks, graded_by                                                     | M   |
| `results`                                     | T     | assessment_id, student_id, total, grade, **status (`draft/approved/published`)**, approved_by, approved_at                       | M   |
| `recheck_requests`                            | T     | result_id, reason, status, decided_by                                                                                            | M   |
| `grading_schemes`, `grade_bands`              | T     | configurable letter/GPA mapping                                                                                                  | M   |
| `report_cards`, `transcripts`                 | T     | generated artifacts versioned with source snapshot                                                                               | M   |
| `certificates`                                | T     | template, serial (unique), issued_at, revoked_at                                                                                 | 2   |
| `proctoring_sessions`                         | T     | provider data                                                                                                                    | 3   |

### 2.8 Fees (institution → guardian)

| Table                                   | Scope | Notes                                                                                                                                                                                                                                                                                             | Ph  |
| --------------------------------------- | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --- |
| `fee_categories`                        | T     | admission/tuition/exam/transport/hostel/custom                                                                                                                                                                                                                                                    | M   |
| `fee_structures`, `fee_structure_items` | T     | per level/program/campus, schedule (monthly/term/annual), amount_minor, currency                                                                                                                                                                                                                  | M   |
| `student_fee_assignments`               | T     | student_id, structure_id, overrides, from/to                                                                                                                                                                                                                                                      | M   |
| `discounts`                             | T     | kind (`scholarship/sibling/waiver`), rule, cap, approval                                                                                                                                                                                                                                          | M   |
| `fee_invoices` (vouchers)               | T     | number (gapless per institution/year sequence), student_id, guardian_id, due_date, status (`issued/partial/paid/void/overdue`), totals                                                                                                                                                            | M   |
| `fee_invoice_lines`                     | T     | category, description, amount_minor, discount, fine                                                                                                                                                                                                                                               | M   |
| `late_fee_rules`                        | T     | grace days, fixed/percent, cap                                                                                                                                                                                                                                                                    | M   |
| `fee_payments`                          | T     | invoice/guardian, amount_minor, method_label (free text now), provider and provider_ref (null until a method is approved), received_at, recorded_by, idempotency_key UNIQUE, status                                                                                                                                                 | M   |
| `payment_allocations`                   | T     | payment_id, invoice_id, amount_minor                                                                                                                                                                                                                                                              | M   |
| `refunds`                               | T     | payment_id, amount, reason, approved_by, status                                                                                                                                                                                                                                                   | M   |
| `payment_provider_configs`              | T     | provider, mode, credentials **reference** (secret store key, not the secret), enabled                                                                                                                                                                                                             | Future |
| `institution_bank_accounts`, `payment_submissions`, `saas_payment_submissions` | T/G | **Future, not designed in detail until the owner approves a payment method** (would hold the official QR/instructions, payer references and proof, verification state). They plug in through `PaymentCollectionPort` without changing invoices or payment records | Future |

### 2.9 Communication and notifications

| Table                                        | Scope          | Notes                                                                                                       | Ph  |
| -------------------------------------------- | -------------- | ----------------------------------------------------------------------------------------------------------- | --- |
| `announcements`, `announcement_audiences`    | T              | author, body i18n, audience (campus/level/section/role/all), publish window, emergency flag                 | M   |
| `conversations`, `conversation_participants` | T              | kind (`direct/group/course`), policy_key, created_by                                                        | M   |
| `messages`                                   | T              | conversation_id, sender_membership_id, body, sent_at, sent_in_window bool, emergency flag, moderation_state | M   |
| `message_attachments`                        | T              | message_id, document_id                                                                                     | M   |
| `message_reads`                              | T              | message_id, membership_id, read_at                                                                          | M   |
| `message_reports`, `user_blocks`             | T              | reporter, reason, status, moderator                                                                         | M   |
| `notification_templates`                     | T / G defaults | event_key, channel, locale, subject, body, version                                                          | M   |
| `notification_rules`                         | T              | event_key, channels, recipients rule, enabled                                                               | M   |
| `notification_preferences`                   | T              | membership/guardian, channel, event class, quiet hours                                                      | M   |
| `notification_deliveries`                    | T              | event_id, recipient, channel, status, attempts, provider_ref, error, queued/sent/delivered/failed_at        | M   |
| `push_tokens`                                | T              | membership_id, platform, token_hash/enc                                                                     | 2   |
| `meetings` (parent-teacher)                  | T              | staff_id, guardian_id, student_id, slot, status                                                             | 2   |

### 2.10 Later phases (outline only)

`live_sessions`, `live_session_participants`, `recordings` (2) · `library_items, library_copies, loans, fines` (3) · `transport_routes, stops, vehicles, student_transport` (3) · `hostels, rooms, allocations` (3) · `inventory_items, stock_moves` (3) · `ai_requests` (3, with tenant opt-in and teacher approval gate).

## 3. Core entity relationships

```mermaid
erDiagram
  institutions ||--o{ campuses : has
  institutions ||--o{ memberships : has
  users ||--o{ memberships : "belongs via"
  memberships ||--o{ membership_roles : has
  roles ||--o{ membership_roles : grants
  institutions ||--o{ academic_years : has
  academic_years ||--o{ sections : has
  levels ||--o{ sections : classifies
  sections ||--o{ course_offerings : teaches
  subjects ||--o{ course_offerings : "offered as"
  staff ||--o{ offering_staff : teaches
  course_offerings ||--o{ offering_staff : has
  students ||--o{ enrollments : "enrolled in"
  sections ||--o{ enrollments : contains
  students ||--o{ student_guardians : "linked to"
  guardians ||--o{ student_guardians : "responsible for"
  sections ||--o{ attendance_sessions : records
  attendance_sessions ||--o{ attendance_records : has
  students ||--o{ attendance_records : "marked in"
  course_offerings ||--o{ assignments : has
  assignments ||--o{ submissions : receives
  course_offerings ||--o{ assessments : has
  assessments ||--o{ attempts : has
  attempts ||--o{ attempt_answers : has
  assessments ||--o{ results : produces
  students ||--o{ fee_invoices : billed
  fee_invoices ||--o{ fee_invoice_lines : contains
  fee_payments ||--o{ payment_allocations : "allocated to"
  fee_invoices ||--o{ payment_allocations : "settled by"
  institutions ||--|| subscriptions : "subscribes"
  institutions ||--o{ saas_invoices : "billed by platform"
  saas_invoices ||--o{ saas_invoice_lines : contains
  pricing_schedules ||--o{ saas_invoice_lines : "prices (snapshot)"
  students ||--|| student_billing_ledger : "enrollment fee once"
```

## 4. Key constraints worth encoding in the database

1. `student_guardians`: at most one `is_primary` per student (partial unique index).
2. `enrollments`: one active enrollment per student per academic year (partial unique index).
3. `timetable_slots`: exclusion constraints on (staff, weekday, time range), (room, …), (section, …) per validity range.
4. `attendance_sessions`: unique (section_id, offering_id, period_id, local_date); records unique (session_id, student_id); a record's student must be enrolled in the session's section (checked by composite FK/trigger).
5. `fee_invoices.number` unique per institution, generated from a per-institution counter in the same transaction (gapless requirement varies by country; configurable).
6. `payment_allocations` sum ≤ payment amount and ≤ invoice outstanding (enforced in service + deferred constraint trigger).
7. `results.status` transitions `draft → approved → published` only; `published` requires `approved_by` of a user holding `results:approve` (service + CHECK `published_at IS NULL OR approved_by IS NOT NULL`). **No code path publishes machine-generated marks without approval.**
8. `subscriptions`: one non-terminal subscription per institution (partial unique index).
9. Composite tenant FKs on every tenant→tenant reference.
10. `pricing_schedules`: CHECK `monthly_rate_minor BETWEEN monthly_rate_min_minor AND monthly_rate_max_minor`; rows are insert-only (UPDATE/DELETE revoked).
11. `student_billing_ledger`: UNIQUE `(institution_id, student_id)` so a second enrollment fee cannot be created; `billing_runs`: UNIQUE `(institution_id, period)` so an invoice cannot be generated twice; `saas_invoice_lines` are immutable once the invoice is issued.

## 5. Migration approach

- SQL-first migrations in `database/migrations`, applied by a single migrator process (never by app start in production), forward-only with expand/contract for destructive changes.
- Drizzle schema in `backend/src/db` mirrors the tables for typed queries; a CI check ensures schema and migrations agree.
- A **table inventory test** (see `architecture.md` §9) enumerates `information_schema` and fails when a tenant table lacks RLS/FORCE/policy.
- Partitioning is not used at MVP. Candidates later: `audit_log`, `notification_deliveries`, `attendance_records` by month or by hash of `institution_id`.
