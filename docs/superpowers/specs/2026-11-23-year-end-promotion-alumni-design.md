# Year-end promotion and Alumni

Owner request 2026-11-23, design approved the same day ("yes apply").

## What the owner asked for

1. When an academic year ends, students move up to the next class in the next year automatically.
2. Students in the last class become **Alumni**, shown on an Alumni page labelled with their last academic year.
3. Administrators (and the organization owner) can also promote all classes of a year at once.
4. An administrator can stop any student from being promoted. That student repeats the same class in
   the new year, alongside the students newly promoted into it.

## Decisions

| Question | Decision |
|---|---|
| How Edura knows the next class | Fixed ladder of levels: PG, Nursery, KG, Grade 1 ... Grade 12. A class picks its level when created; promotion is level + 1. |
| Last class | The highest level the campus has in that year (a school that stops at Grade 10 graduates Grade 10). |
| Parallel classes | Here sections are year groups (Primary, Secondary), so the target is matched by the name after the level ("Grade 8 A" -> "Grade 9 A"), then by section, then the only class of that level. Ambiguous = left for a manual decision. |
| When it runs | Lazily: the first authenticated request after the current year's end date (institution time zone), if a later year exists for the same campus scope. No scheduler (the host is off most nights). |
| No next year yet | Nothing moves; administrators see a banner on Promotions and the dashboard. |
| Alumni account | Membership status `alumni`: not billed (billing counts `active` only), dropped from class lists, can still sign in read-only to see their own records; guardians keep read-only access. |
| Who can run / hold back | `academics:manage` (School Administrator, Campus Administrator, Owner, Principal). |
| Alumni page | `people:read`. |

## Data

- `classes.level smallint null` (0 PG, 1 Nursery, 2 KG, 3..14 Grade 1..12), check 0..14. Backfilled from
  names that match (PG/Play Group, Nursery, KG/Kindergarten/Prep, Grade|Class N), per institution
  (FORCE RLS: the migration sets `app.tenant_id` per institution). Copied with the class structure.
- `class_enrolments.hold_back boolean default false` and `hold_note text`.
- `promotions.action` adds `graduated`.
- `memberships.status` adds `alumni`.

## Rollover (one routine, two triggers)

`rollover(fromYear)` in `PromotionsService`, one transaction, advisory lock per institution:

1. Next year = the earliest year of the same campus scope that starts after `fromYear`. None: refuse.
2. If the next year has no classes, copy the structure (teachers not carried).
3. For every `enrolled` enrolment of an active, unarchived student whose class has a level:
   held back -> same level (`repeated`); top level of its campus -> `graduated`
   (enrolment `completed`, membership `alumni`); otherwise level + 1 (`promoted`).
4. Students with no level on their class, no target class, or a full target class are left
   untouched and reported; the per-class Promotions screen still handles them.
5. The next year becomes current (when `fromYear` was current).

Runs twice = no change (only `enrolled` rows move). Triggers: `POST /promotions/rollover` (button,
after `GET /promotions/rollover/preview`), and the lazy check (at most every 15 minutes per institution per
process; decided by = the organization owner; note "Automatic year-end promotion").

## Read-only alumni

Sign-in and session checks accept `active` and `alumni`. For an alumni session every write is refused
(`AUTHZ_PERMISSION_DENIED`) except account routes (`/auth/*`), the assistant and marking
notifications read. `/me/*` merges alumni students (self, or a guardian's children) into the
caller's students.

## Not done (owner's uncommitted file)

`PeopleService.listStudents` shows alumni in the Students list with status "alumni", and
`ownedStudents` there filters `active`; neither was edited because `people.service.ts` holds the
owner's uncommitted work.

## Tests

`backend/test/promotion-rollover.test.ts`: promote, hold back joins the promoted, top class graduates,
unresolved reported, idempotent, lazy trigger, alumni read-only sign-in and not billed.

## As built (2026-11-23)

- Migration `0034_m26_promotion_alumni.sql` (columns, checks, per-institution level backfill).
- Backend: `PromotionsService` (`hold`, `preview`, `rollover`, `autoRollover`, `endedYears`, `alumni`,
  `ownedAlumni`), `RolloverInterceptor` (APP_INTERCEPTOR), read-only alumni in `AuthGuard`,
  `SessionsService`, `TenancyService.listActiveMemberships`; `enrolInTx` now stamps the class's
  campus (it failed at organization level before). Class create: name optional when a level is given.
- Web: Level on class create/edit and a Level column; Promotions page "Promote all classes" card,
  ended-year banner, Hold back column; People -> Alumni; dashboard banner for `academics:manage`.
- Tests: `backend/test/promotion-rollover.test.ts` (8 tests incl. the backfill regex).
