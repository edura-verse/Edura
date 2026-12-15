# Stage 7: Timetable generator

**Status:** Implemented with documented limitations
**Branch:** `feat/os-s7-timetable-gen` (restacked into one linear chain; the integrated tip is `feat/os-s10-head-office`)
**Migration:** `0065_os7_timetable_gen.sql`

## Built
- Scheduling setup: periods per week per class and subject, room types, teacher availability and load limits, fixed lessons.
- A solver (construction with restarts, repair and local search) with an independent validator that imports only types; reports each lesson it could not place with a reason. Generation runs on the job queue with progress.
- Versions: draft, check, submit for approval, publish atomically (a failure in the middle leaves the live timetable as it was), archive the old version (still viewable).
- Three bugs in the existing manual timetable fixed with regression tests: the web grid showed Monday to Saturday only whatever the working days; a room's capacity was never compared with the class size; a teacher could be double-booked in two campuses at the same clock time (database trigger).

## New pages
5 new web pages: `/academics/timetable/generator/[id]/edit`, `/academics/timetable/generator/[id]`, `/academics/timetable/generator/new`, `/academics/timetable/generator`, `/academics/timetable/generator/setup`

## Permissions and plan features
No new permission keys (`academics:manage`); plan feature `timetable_generator` (Standard and Enterprise). The manual editor stays on every plan.

## Size of the change
24 backend source files, 6 test files, 9 other web files, 3 Flutter files, 2 new error codes (git statistics of the stage's commits).

## Verification
See `docs/product/implementation-status.md` for the commands and counts run on the integrated tip (that is the evidence that counts). Per-stage results the stage agents reported before the restack are in the git history and are not repeated here.

## Limitations and blockers
- The solver is heuristic: a complete timetable is not guaranteed for tight inputs; unplaced lessons are listed with reasons.
- No Flutter generator screens (D2: back-office). The Flutter timetable screen got the same working-days fix as the web grid, and shows the live timetable of a published version.

## Guide changes
The user guide, the PDF, the in-app assistant manual and the search box features were regenerated for the whole chain in one pass (see implementation-status.md).
