# Pricing plans: Basic, Standard, Enterprise

Status: owner approved the design on 2026-11-23 ("apply") and it is built (uncommitted, branch `feat/play-and-learn`).

## Decisions (owner, 2026-11-23)

| | Basic | Standard | Enterprise |
|---|---|---|---|
| Per student a month | PKR 30 | PKR 40 | PKR 50 |
| One-time enrolment per new student | PKR 20 | PKR 20 | PKR 25 |
| Campuses | main only | main + 1 | unlimited |
| Free trial | 14 days | 14 days | 14 days |

- The trial runs on the plan picked on the Pricing page or at sign-up (default Basic). It was 30 days.
- Plan changes are self-service and immediate. Features and the campus limit change at once. The new price applies from the next 1st-of-month bill and to quotes made (or re-priced) from then on. Issued quotes keep their snapshot.
- Prices stay in the database (`pricing_rules`, now per plan, effective-dated). Nothing in code holds a price.
- A downgrade is refused while more campuses are active than the new plan allows (`PLAN_CAMPUS_LIMIT`). Features are locked, never deleted.

## What each plan adds (feature keys in `plans.features`)

- Basic: no keys. Students, guardians, staff, classes, subjects, periods, timetables, promotions and alumni, student attendance, homework, courses and lesson content, assignments with marks, exams and report cards, grading scale, fees, quotes, Student Store, announcements, messages, calendar, assistant, audit log, settings.
- Standard: `finance` (finance module + fee reminders), `report_cards` (gradebook, remarks, comment bank, aptitude skills and ratings), `staff_attendance`, `custom_roles` (POST /roles), `library`, `incidents`, `requisitions`.
- Enterprise: everything in Standard plus `learning` (learning, quizzes, pathways, discussions, guardian child progress), `literacy`, `games`.

## As built

- Migration `0039_m31_pricing_plans.sql`: old `standard` row → `basic`, old `pro` row → `enterprise`, new `standard`. Existing subscriptions keep their row, so Standard orgs become Basic and Pro orgs become Enterprise. `plans.position` orders the cards; `limits.max_campuses` (missing = unlimited).
- `BillingService`: `plans()` (public), `planOf()`, `start()` (sign-up), `overview()`, `changePlan()`; helpers `currentPlan`, `assertCampusRoom`, `activeCampuses`, `lockCampuses` (the advisory lock campus archive already used, now shared by create, restore and plan change).
- `@RequireFeature(key)` (`billing/http/require-feature.ts`): a controller-scoped guard that runs after the global AuthGuard and returns 403 `PLAN_FEATURE_NOT_INCLUDED`. It is on 10 whole controllers and 17 single routes.
- API: `GET /v1/billing/plans` (public), `GET /v1/billing` (settings:read), `POST /v1/billing/plan` (settings:manage). The old `change-request` route is gone, and `requested_plan_id` is left unused. `/v1/auth/me` returns `plan`. Sign-up accepts `planKey`. `pricing` is a reserved school code.
- Web: public `/pricing` (header + footer link, proxy PUBLIC/INFO/PAGES), plan picker on sign-up (`?plan=` survives a direct page load: the proxy keeps only a plan-shaped value), shared `app/plan-cards.tsx`, `/admin/subscription` rebuilt ("Upgrade Plan" in the Admin menu). Menu entries carry `feature`. `visible()` hides them, the staff check-in prompt needs `staff_attendance`, and the online-quiz panel on assignments needs `learning`. The Student Store estimate uses the plan's price.
- Tests: `backend/test/plans.test.ts` covers the public list, gating, campus limits on create, restore and downgrade, the quote price and the sign-up trial. Test schools default to Enterprise (`seedTenant`, opts.plan).

## Not done

- Plan card wording lives in `app/plan-cards.tsx` (ponytail note). Move it to the database if the owner wants to edit it without a release.
- No monthly billing run exists yet, so "applies from the next bill" is a promise for when invoicing is built.
- Trial expiry still has no effect (unchanged behaviour).

## Change 2026-11-26: no plan bypass, headcount limits

Owner asked that no school can reach a bigger plan without Edura's permission (later: after payment
verification), that a school states its students and teachers whenever it picks a plan, and that each
plan caps students and teachers.

| | Basic | Standard | Enterprise |
|---|---|---|---|
| Students (active + pending payment) | 180 | 450 | unlimited ("450+") |
| Teachers (active, Teacher role) | 15 | 35 | 150 |

Teacher numbers were Claude's default ("suitable numbers"); they live in `plans.limits` (migration
`0040_m32_plan_limits.sql`), so they change without a release.

- **Upgrades are requests.** `POST /v1/billing/plan` to a bigger plan sets `subscriptions.requested_plan_id`
  + `requested_headcount` and nothing else. Edura approves in the internal portal (`/plans` page,
  `POST /v1/portal/plan-requests/:institutionId/approve` with a payment reference, or `/decline` with a
  reason the school sees in its history). `DELETE /v1/billing/plan/request` withdraws it.
- **Downgrades stay immediate**, refused while campuses, students or teachers exceed the smaller plan.
- **Sign-up always starts the trial on Basic** (this replaces "trial on the plan picked"). A bigger plan
  picked at sign-up becomes a request. Sign-up refuses a headcount that does not fit the plan picked,
  before the organization is created.
- **Headcount** (`students`, `teachers`) is required on sign-up and on every plan change, and must fit
  the plan (`PLAN_STUDENT_LIMIT` / `PLAN_TEACHER_LIMIT`, 409).
- **Enforcement** (`assertHeadroom`, per-organization advisory lock): every new student
  (`PeopleService.insertStudent`, so single add, CSV import, quotes and seeds), every new teacher
  (`addTeacher`, granting the Teacher role), and re-activating a suspended/archived member. The old fixed
  `FREE_STAFF_CAP = 25` and `PEOPLE_STAFF_LIMIT_REACHED` are gone.
- `BillingService.start()` (put a school straight on a plan) is for fixtures and seeds only; no route
  calls it.
- Payment verification is manual (the portal approval). An automatic payment check can call the same
  approval later.
