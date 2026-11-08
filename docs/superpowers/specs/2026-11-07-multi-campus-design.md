# Multiple campuses: levels, vice administrators, organization view, student transfer

Status: **Approved by the owner 2026-11-07; Slices 1 and 2 built** · Date: 2026-11-07 · Decisions by the owner in chat on 2026-11-07. Clarifications made while planning Slice 1 are folded in below (§3.3, §4.2, §4.3, §7).

## 1. Goal

An organization can run several campuses. The organization's administrator (super admin) creates campuses and appoints a vice administrator for each. A vice administrator runs everything inside their own campus and sees nothing outside it. The super admin can work inside any campus or step out to the organization level, where they see people, activity, fees, income, expenses and profit for the whole organization. Students can be transferred between campuses with their history.

Campus isolation is enforced by the database, the same way organization isolation is today: a vice administrator cannot reach another campus's data even with a hand-crafted request. Organization isolation (A never sees B) is unchanged; campuses live inside one organization.

## 2. Decisions (from the owner)

| # | Decision |
| - | -------- |
| D1 | A **student belongs to exactly one campus** at a time and can be transferred. **Teachers, staff and guardians can span campuses** (a teacher may work at two campuses; a guardian sees each child in that child's campus). |
| D2 | **Organization sets defaults, a campus may override**: academic years and terms, grading scale, subjects, fee structures, timetable periods (and the other "org default" tables in §3.2). Campus overrides are visible only in that campus. |
| D3 | **Approach A**: a `campus_id` column plus a database-enforced campus rule (row-level security), not application filtering and not one tenant per campus. |
| D4 | **Levels**: the super admin can be at organization level or inside any campus and switch freely. A vice administrator lives in their campus and gets other campuses only when the super admin grants them. |
| D5 | A vice administrator has **the same powers as the main administrator inside their campus**: create students, teachers, guardians, custom roles and fee vouchers. |
| D6 | **Student transfer moves the student and their history to the new campus.** History is delivered as a complete read-only copy in the new campus, because the original marks and attendance belong to the old campus's shared exams and class registers (see §6). |
| D7 | **Fees on transfer: money already collected stays with the old campus; whatever is still owed is collected by the new campus.** |
| D8 | Students are **billed once per organization** (unchanged, `subscription-model.md` rule 6): a transfer never creates a new enrollment charge. |
| D9 | Sign-in is unchanged: students use the organization's school code and a username unique across the organization. |

## 3. Data model

### 3.1 New tables (all tenant-scoped, RLS like every tenant table)

| Table | Columns | Notes |
| ----- | ------- | ----- |
| `campuses` | id, institution_id, name, code (unique per institution), address, status (`active`/`archived`), created_at | Archived campuses keep their data; nothing new can be created in them. |
| `staff_campuses` | institution_id, user_id, campus_id | Which campuses a teacher or staff member works at. PK (institution_id, user_id, campus_id). |
| `student_transfers` | id, institution_id, student_user_id, from_campus_id, to_campus_id, by_user_id, reason, at | Append-only (`UPDATE, DELETE` revoked). Org level only (no campus rule) so both sides' administrators and the super admin can see the trail. |
| `student_history_records` | id, institution_id, campus_id, student_user_id, transfer_id, from_campus_name, snapshot jsonb, created_at | The read-only history copy delivered to the new campus (§6.3). Append-only. |

Existing organizations: the migration creates one campus named **"Main campus"** per institution and assigns every existing row to it. A single-campus organization sees no difference.

### 3.2 Every tenant table is classified

| Group | `campus_id` | Tables |
| ----- | ----------- | ------ |
| **Campus-owned** | `NOT NULL` | students, classes, sections, class_subjects, class_enrolments, rooms, courses, enrollments, attendance, class_attendance, class_attendance_days, staff_attendance, assessments, exams, exam_papers, exam_marks, results, teacher_remarks, aptitude_ratings, homework, homework_submissions, fee_vouchers, fee_payments, fee_adjustments, incidents, requisitions, books, book_loans, promotions, timetable_entries, notifications, notification_deliveries, student_history_records |
| **Org default, campus override** | nullable: `NULL` = shared by all campuses, set = that campus only | academic_sessions, terms, grade_bands, subjects, fee_structures, timetable_periods, comment_bank, aptitude_skills, calendar_events, announcements, roles, ledger_entries (an org-level entry is e.g. a head-office expense), audit_log (stamped where the action happened; `NULL` = organization-level action, readable from every campus) |
| **Org only** | none | institution_settings, subscriptions, subscription_events, memberships, login_identifiers, guardians, guardian_links, staff_profiles, role_permissions, membership_roles (carries its own scope column, §4.1), campuses, staff_campuses, student_transfers |

Every `campus_id` has a composite foreign key `(institution_id, campus_id) → campuses (institution_id, id)`, so no row can point at another organization's campus.

**Uniqueness that was per institution becomes per campus where a campus may define its own copy**, e.g. class names, room names, admission numbers. Usernames stay unique per organization (D9).

### 3.3 Automatic campus stamping

The `campus_id` column default is the session's active campus: `nullif(current_setting('app.campus_id', true), '')::uuid`. Every existing insert path is stamped without code changes. At organization level there is no active campus, so inserting a campus-owned row without an explicit `campus_id` fails (`NOT NULL`): fail closed. Org-default rows inserted inside a campus become that campus's override; inserted at organization level they are shared defaults.

## 4. Levels, permissions and the database rule

### 4.1 Scoped roles

`membership_roles` gains `campus_id` (nullable):

- `NULL`: the role applies across the whole organization (the super admin's Owner role, and any org-wide staff role).
- set: the role applies only inside that campus. A vice administrator holds the **Campus Administrator** role scoped to their campus. Granting them a second campus is a second scoped assignment.

New permission **`campuses:manage`**: create, rename and archive campuses, appoint vice administrators, grant campus access. Owner only by default.

New role template **Campus Administrator** (`campus_admin`): every permission except `campuses:manage`, `settings:manage` (organization settings) and subscription/billing. It includes `people:manage`, `roles:manage`, `fees:manage`, `finance:manage`, so D5 holds.

Custom roles created inside a campus get `roles.campus_id` = that campus: visible and assignable only in that campus. The existing no-escalation rule still applies (nobody grants a permission they do not hold).

### 4.2 Session level

`sessions` gains `active_campus_id` (nullable; `NULL` = the member's default level, see below).

On every request the session resolver computes, from the membership's role assignments:

- **allowed campuses**: all active campuses of the organization if the member holds any org-wide role; otherwise the campuses of their scoped roles (and, for staff, `staff_campuses`; for students, their own campus; for guardians, their linked children's campuses). Student and guardian role assignments are unscoped but never count as org-wide. Inside a campus, staff lists and every per-member action (suspend, archive, reset password, profile, roles, login history) cover only members in scope there: org-wide staff, staff with a role scoped to this campus, and this campus's students and guardians (`memberInScope`); anyone else is reported as not found. Family routes (`/v1/me/*`) read across the children's campuses, filtered to the caller's own or linked students.
- **may use organization level**: only with an org-wide role **and** when the organization has 2+ active campuses (a single-campus organization sees no difference).
- **effective permissions**: inside campus X = org-wide roles + roles scoped to X; at organization level = org-wide roles only.

If the stored `active_campus_id` is no longer allowed (access removed, campus archived), the session silently falls back to the member's default level (organization level when allowed, else their first campus). A member left with no campus keeps a valid session, but every module route answers `CAMPUS_NOT_SELECTED` (403).

`POST /v1/auth/scope { campusId: uuid | null }` switches level. The backend checks the target against the allowed set, issues a new session token and revokes the old one (same pattern as `POST /auth/switch`). `GET /v1/auth/me` returns `campus: {id, name} | null`, `campuses: [{id, name}]`, `orgLevel: boolean` and `canOrgLevel: boolean`. Choosing organization level when not allowed, or a campus outside the allowed set, answers `CAMPUS_NOT_ALLOWED` (403).

Sign-in lands: super admin at organization level when the organization has 2+ campuses, otherwise inside its campus; a student in their campus; a guardian in their first child's campus; staff in their first allowed campus. Migration 0011 scoped every existing non-owner staff role assignment to Main campus.

### 4.3 The database rule

Inside a campus a session sees exactly one campus (even the super admin), so `Db.withTenant` sets two more transaction-local settings next to `app.tenant_id`, from the required `campus` scope (`{ campusId }` or `ALL_CAMPUSES`):

- `app.campus_id`: the active campus, empty at organization level.
- `app.org_level`: `on` only at organization level.

`ALL_CAMPUSES` is used only at organization level and in a pinned list of trusted internal reads (`security-hygiene.test.ts`).

Migration 0012's `enable_campus_rls(tbl, org_default)` adds **RESTRICTIVE** policies `TO app_runtime` (they must pass in addition to `tenant_isolation`; the audited platform role and the migrator are unaffected). With `here` = `campus_id = app.campus_id` and `org` = `app.org_level = 'on'`:

- campus-owned (`campus_all`), all commands: `org OR here`
- org-default read (`campus_read`): `campus_id IS NULL OR org OR here`
- org-default insert/update/delete (`campus_insert`, `campus_update`, `campus_delete`): `org OR here`

Missing settings mean no campus rows (fail closed), as with `app.tenant_id` today. A vice administrator can read org defaults but cannot change them; they can add or change their own campus overrides.

### 4.4 Web

- Top bar: a campus switcher, "Whole organization / North Campus / City Campus". A member with a single allowed campus sees the campus name without a menu.
- `/admin/campuses` (permission `campuses:manage`): list, create, rename, archive; appoint a vice administrator (existing staff member or new account) and grant extra campuses.
- Add-student and add-staff forms at organization level show a campus picker; inside a campus the campus is implied. Staff can be given several campuses.
- Organization-level lists (students, staff, vouchers, payments, income/expenses) show a **Campus** column and filter.

## 5. Organization dashboard

Shown to members at organization level (org-wide `people:read` / `finance:read`).

- **One card per campus**: students, staff, today's attendance rate, this month's fees billed, collected and outstanding, other income, expenses and **net (fees collected + other income − expenses)**, the same formula as the existing finance summary (`netPositionMinor`; fee payments are not posted to the ledger, so nothing is counted twice).
- **Organization total**: the sum of the campuses plus org-level ledger entries (e.g. head-office expenses). Transfer adjustments (§6.2) are netted out so a transferred balance is never counted as billed twice.
- **Activity**: the organization's audit log with the campus of each entry.
- Clicking a campus card switches into that campus.

Inside a campus, the existing dashboard is unchanged and shows that campus only.

## 6. Student transfer

### 6.1 Who and how

"Move to another campus" on the student page. Allowed for a member holding `people:manage` in **both** the source and target campus (the super admin always qualifies; a vice administrator of one campus alone does not). Form: target campus, optional target class, reason. `POST /v1/people/students/:userId/transfer`. Everything below runs in **one transaction**; on any failure nothing changes.

### 6.2 What happens

1. `students.campus_id` is set to the target campus. Guardian links and the username are org-level and do not change.
2. The student's current class enrolment in the old campus ends with status `transferred`. If a target class was chosen, the student is enrolled there.
3. **Fees (D7).** Payments and adjustments are append-only and are never rewritten. For every voucher of the student with an outstanding balance:
   - in the old campus, a `campus_transfer` fee adjustment closes the outstanding balance (the old campus's collected money stays in its books, its outstanding becomes zero);
   - in the new campus, a new voucher is issued for exactly that outstanding amount, same period and due date, with `transferred_from_voucher_id` pointing at the original.
   Fully paid vouchers are untouched.
4. **History copy (D6).** A `student_history_records` row is written in the new campus with a frozen snapshot of everything up to now: attendance by date and course/class, marks and grades per exam with exam and subject names, published report cards and results, teacher remarks and aptitude ratings, homework and grades, incidents, the fee history summary. The new campus sees it read-only on the student page ("History from North Campus, transferred 2026-11-07").
5. `student_transfers` row appended; audit entries `student.transferred_out` (old campus) and `student.transferred_in` (new campus).
6. The student's sessions are revoked; their next sign-in lands in the new campus.

The old campus's class registers, exam broadsheets and books remain intact: the student appears there as a past member, by name, on records dated before the transfer. Open **library loans** stay with the old campus (the books are its property); the form warns if any are open. Transferring back is another transfer with a new history copy.

### 6.3 Why a copy

Marks hang off the old campus's exams (`exam_marks → exams`) and attendance hangs off its courses and class registers, which other students share. Moving those rows would leave the new campus holding marks for exams it cannot see and would remove the student from the old campus's registers. A snapshot gives the new campus the full history while both campuses' records stay correct.

## 7. Migration (Slice 1 built `0011_m8_campuses.sql` and `0012_m8_campus_rls.sql`)

Built in Slice 1: steps 2, 3, 4 (except `transferred_from_voucher_id` and `campus_transfer`, Slice 4), 6, and `campuses` from step 1. Deferred to Slice 2 (only reachable once a second campus can be created in the product): `staff_campuses` (step 1 and 7), the Campus Administrator template, campus-scoped custom roles, `membership_roles` uniqueness per campus and step 5 (per-campus uniqueness of class, room and role names, admission numbers, current academic session). Deferred to Slice 4: `student_transfers`, `student_history_records`.

Original plan:

1. Create `campuses`, `staff_campuses`, `student_transfers`, `student_history_records`; RLS on all four; append-only revokes on the two history tables.
2. Insert "Main campus" for every institution.
3. Add `campus_id` to every table in §3.2; backfill campus-owned rows (and existing custom roles stay org-wide: `NULL`) with the institution's Main campus; then `SET NOT NULL` on the campus-owned group; add the composite foreign keys and the column default (§3.3).
4. `membership_roles.campus_id`, `sessions.active_campus_id`, `fee_vouchers.transferred_from_voucher_id`, adjustment kind `campus_transfer`.
5. Rebuild per-institution unique constraints that become per-campus (§3.2).
6. `enable_campus_rls` and its application to every classified table.
7. Teachers and staff get a `staff_campuses` row for Main campus.

The migration runs as the migrator (table owner), so the append-only revokes on payments and adjustments do not block the backfill.

### 7.1 Slice 2 as built (2026-11-08, migration `0016_m10_campus_management.sql`)

- `/admin/campuses` and `GET/POST/PATCH /v1/campuses`, `POST /v1/campuses/:id/{archive,restore}`, `POST/DELETE /v1/campuses/:id/administrators` (permission `campuses:manage`, granted to every Owner role). An organization always keeps one active campus.
- **Campus Administrator** template (`campus_admin`): everything except `campuses:manage` and `settings:manage`.
- **Template roles are organization-wide** (campus `NULL`), created at organization scope whichever campus the actor is in; the migration moves existing template roles to `NULL`. Custom roles created inside a campus stay that campus's own (Slice 1 stamping).
- `membership_roles` primary key replaced by `UNIQUE NULLS NOT DISTINCT (membership_id, role_id, campus_id)`: the same role can be held org-wide or in several campuses.
- **Deviation: no `staff_campuses` table.** A staff member's campuses are exactly the campuses of their scoped role assignments (§4.2 already derives access from them); giving someone a second campus is a second scoped assignment. Fewer moving parts, one source of truth.
- Step 5 done: per-campus uniqueness for sections, classes, rooms, books (ISBN) and admission numbers; org-default tables (sessions, subjects, periods, grade bands, aptitude skills) are unique per `(institution, campus)` with `NULL` counted once; one current session and term per campus.
- Add-staff, add-teacher and add-student accept `campusId` (picker at organization level); inside a campus it is implied, and a student at organization level without a campus answers `CAMPUS_NOT_SELECTED`.
- Residual: if both an organization default and a campus override are marked current, a campus sees two current sessions; single-campus organizations (which create everything inside Main campus) never hit this.

## 8. Testing

All in the existing suites, against real PostgreSQL as the real runtime role:

- **Inventory**: every table with `institution_id` is classified campus-owned, org-default or org-only in the test; an unclassified table fails CI (extends the existing RLS inventory test).
- **Generic campus isolation** for every campus-owned table: with rows in campuses A1 and A2 of organization A, a session inside A1 sees zero A2 rows and cannot update, delete or insert into A2; organization level sees both; organization B sees none of either.
- **Org defaults**: readable in every campus; writable only at organization level; a campus override is invisible in other campuses.
- **Levels**: a vice administrator cannot switch to another campus or to organization level (`TENANT`/`AUTHZ` error codes), cannot edit org defaults, and their custom roles cannot be assigned outside their campus or exceed their permissions; access removal falls the session back or signs it out.
- **Stamping**: inserts inside a campus are stamped; a campus-owned insert at organization level without a campus fails.
- **Transfer**: the fee split (old campus outstanding zero, collected unchanged; new campus voucher equals the old outstanding), the history snapshot content, the old campus's registers unchanged, sessions revoked, permission required in both campuses.
- **Dashboard**: organization totals equal the sum of campuses plus org-level entries, with transfer adjustments netted out.
- Route sweep and public-route pin stay green; new routes declare access.

## 9. Build order

Each slice is tested and shown to the owner before the next.

1. **Foundation**: migration, the campus rule, session level, `POST /auth/scope`, `/auth/me` additions, the switcher. Riskiest first.
2. **Campuses and vice administrators**: `/admin/campuses`, Campus Administrator template, scoped role assignment, campus-scoped custom roles, campus pickers in add forms, `staff_campuses`.
3. **Organization view**: dashboard rollup, Campus column and filter on org-level lists, campus on audit entries.
4. **Student transfer**.

## 10. Out of scope

Per-campus branding or school codes; billing per campus (the organization is billed, D8); a teacher transfer workflow (an administrator edits the teacher's campuses); per-campus subscription limits.

## 11. Security notes

- Organization isolation is untouched: the campus rule is RESTRICTIVE and only ever narrows what `tenant_isolation` allows.
- Campus scope comes from the verified session and role assignments, never from a client value; `POST /auth/scope` is validated server-side and rotates the token.
- `app.campus_id` and `app.org_level` can be set by any SQL running as the runtime role, exactly like `app.tenant_id` (existing residual risk, `docs/security-audit.md`); the single `withTenant` boundary remains the only place that sets it.
- Contact data encryption (`SecretBox.sealPii`) is bound to institution and person, not campus, so a transfer needs no re-encryption.
