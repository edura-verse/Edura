# Delete student, student groups with group fees, voucher sheets, timetable

Status: **Draft for owner review** · Date: 2026-11-06 · Decisions by the owner in chat on 2026-11-06.

## 1. Goal

An administrator can permanently delete a student, put students into groups (classes) that carry their own fee, generate and send fee vouchers per group, and publish a weekly timetable.

## 2. Decisions (from the owner)

| # | Decision |
| - | -------- |
| D1 | An administrator has **two ways to remove a student: Archive or Delete permanently.** Either way the student stops counting towards what the organization is charged. |
| D1a | **Archive** keeps all records. The student cannot sign in and is hidden from lists and billing. **Unarchiving is charged again as a new enrollment**: PKR 20 enrollment + the remaining days of the current month at PKR 1 a day (`subscription-model.md` §4A; PKR 50 only if done on the 1st): the student goes back to pending payment and is released only when a quote covering them is approved. |
| D1b | **Delete** is permanent and erases the student's records (section 3). |
| D1c | Only the **administrator (owner) portal** can archive, unarchive or delete. Teachers, students and guardians have no such control (no `people:manage`). |
| D2 | A student belongs to **one group** (e.g. "Class 1"). A group has a monthly fee. |
| D3 | Vouchers reach guardians by a **printable/PDF sheet and a WhatsApp link**. No email or SMS. |
| D4 | The quote flow (cart, quote, owner approval, delete or cancel of a quote) is **not in this spec**. It is slice 4 of `2026-11-06-public-site-signup-people-quotes-design.md` and gets its own spec after this one. |

## 3. Delete student (permanent)

`DELETE /v1/people/students/:membershipId`, permission `people:manage`.

Removes the student's account entirely: membership and role, username, guardian link, enrollments, attendance, results, fee vouchers **and their payment records**, sessions, credentials, the user row. The username becomes free. A guardian is removed too only when no other student is linked to them (siblings keep the guardian).

**Conflict with an existing control, and how it is resolved.** Payment records are append-only: the migration `REVOKE`s `UPDATE, DELETE` on `fee_payments` from the runtime role. Permanent delete needs those rows gone. The runtime role keeps that restriction. Deletion runs through one `SECURITY DEFINER` database function owned by the migrator role (the same pattern as organization sign-up). It takes one institution and one student, checks both, deletes that student's rows in dependency order and nothing else. No other path can delete a payment.

**Audit.** Before deleting, the function writes one audit entry that survives the delete: student name, username, number of vouchers and payments, total billed and total paid (minor units). This is the only trace of the money that was recorded.

**Rules**
- Only a student membership can be deleted, within the caller's own institution. Owners, teachers and guardians cannot be deleted through this route.
- Atomic: one transaction, all or nothing.
- Web: a confirm dialog states what will be erased, including the payments and total paid if any. The administrator types nothing, but must confirm explicitly.

## 3a. Archive and unarchive student

`POST /v1/people/students/:membershipId/archive` and `/unarchive`, permission `people:manage` (owner only today; teacher role does not hold it, and a test pins that).

- **Archive:** the membership status becomes `archived` (added to the `memberships_status_valid` check). Sessions are revoked, sign-in fails with the same generic `AUTH_INVALID_CREDENTIALS` as any non-active account, the student leaves the active list and `fees` billing (`create` already bills only active students), attendance sheets and enrollments lists. Vouchers, payments, attendance and results are kept untouched. The username stays reserved. The student's guardian is left as is (they may have other children).
- **Unarchive:** only from `archived`. The status becomes `pending_payment`, exactly like a newly added student, so they still cannot sign in. They are then charged again by the quote flow as a new enrollment (PKR 20 + prorated remaining days, §4A of the subscription model), and the owner's approval of that quote sets them `active`.
- Students page: an **Archived** filter (default view hides them), an Archive button with confirm, and Unarchive that explains the new-enrollment charge. Delete remains available on archived and active students.
- Audit entries `people.student_archived` and `people.student_unarchived`.

**Dependency on the quote flow (spec slice 4, built later).** Until it exists, an unarchived student sits in `pending_payment` and nothing can release them except the dev activation script. The quote spec must therefore change two rules: (a) the "enrollment fee never charged twice" ledger is unique per student **per enrollment period**, not per student ever, so a re-enrollment is charged again; (b) the quote amount is PKR 20 + prorated days, not a flat PKR 50; (c) the cart picks up every `pending_payment` student, including unarchived ones.

## 4. Groups and group fees

New tenant table `student_groups` (institution_id, id, name unique per institution, `monthly_fee_minor`, created_at), RLS like the other tenant tables. `students.group_id` is nullable with a composite foreign key to `(institution_id, id)`. Deleting a group is allowed only when it has no students.

- API: `GET/POST /v1/groups`, `PATCH /v1/groups/:id` (rename, fee), `DELETE /v1/groups/:id`, and `PUT /v1/groups/:id/students` (assign a list of students; moves them out of any previous group). Permissions: `groups:read` (people:read holders), `groups:manage` (people:manage holders).
- Web: **Groups** page (create, rename, set fee, see members) and a group column and bulk "move to group" on Students.

## 5. Vouchers by group

`POST /v1/fees/vouchers` accepts a third target, `groupId`, beside `studentUserIds` and `allActive` (exactly one of the three). It bills every **active** student in that group, one voucher each, at the group's monthly fee unless `amountPkr` overrides it. A group with no active students returns `STUDENT_NOT_ACTIVE`. The voucher stores the amount as today; changing the group fee later never changes issued vouchers.

## 6. Voucher sheet and WhatsApp

- `/fees/print?ids=…` renders one voucher per page (school name, voucher number, student, group, title, amount, due date) using print CSS. Save as PDF comes from the browser. No server-side PDF library.
- Each voucher has a **WhatsApp** button opening `https://wa.me/<guardian phone digits>?text=<prefilled message>`. The phone is the guardian number already stored (`+92…`). The message contains no login details. Nothing is sent by the server.
- After a group batch the page offers "Print all" and a per-student send list.

## 7. Timetable

New tenant table `timetable_slots` (institution_id, id, course_id, weekday 1–7, starts_at, ends_at, room), composite foreign key to `courses`, `ends_at > starts_at` enforced by a check constraint.

- A slot's teacher is the course's teacher. **Clash rule:** creating or moving a slot is refused with `TIMETABLE_CLASH` when the same teacher already has an overlapping slot on that weekday.
- API: `GET /v1/timetable` (own view), `POST /v1/timetable`, `PATCH /v1/timetable/:id`, `DELETE /v1/timetable/:id`. Writes need `courses:manage`. Reads: managers see all, teachers their own courses, students and guardians the courses their students are enrolled in.
- Web: **Timetable** page as a weekly grid (Mon–Sun by time), with an add/edit form for managers.

## 8. Errors (added to the catalog and `docs/api-errors.md`)

`TIMETABLE_CLASH`, `GROUP_NOT_EMPTY`, `GROUP_NAME_TAKEN`. Student delete on a non-student returns the existing `AUTHZ_PERMISSION_DENIED`; an unknown id returns `RESOURCE_NOT_FOUND`.

## 9. Testing

- Archive: blocks sign-in and revokes sessions; hides the student from lists, voucher creation and attendance; keeps vouchers and payments; unarchive sets `pending_payment` (still cannot sign in); a teacher, student or guardian calling archive, unarchive or delete is refused; cross-institution ids are not found.
- Delete: a student with no history is removed fully; a student with vouchers and payments is also removed fully, and the audit entry holds the right counts and totals; a sibling's guardian survives; deleting across institutions is impossible (RLS); the runtime role still cannot delete a payment directly.
- Groups: isolation between institutions; assign moves a student; group delete refused when not empty; group voucher uses the group fee, honours the override, skips non-active students.
- Timetable: isolation; clash detected for the same teacher and not for different teachers; end-before-start rejected; role visibility (teacher, student, guardian).
- Web: confirm dialog wording for delete; print page renders one voucher per page; WhatsApp link format.

## 10. Known gaps and risks

- Until the quote flow ships, unarchive cannot complete (see 3a).
- Permanent delete destroys financial records for that student. The audit entry keeps totals only, not each payment. Accepted by the owner (D1).
- WhatsApp sending is manual (one click per guardian). Real messaging needs a provider and is a later decision.
- One group per student. Multiple groups per student would need a join table.
- No recurring auto-billing per group, no drag-and-drop timetable editor.
