# Attendance security Implementation Plan

> Executed natively (owner said "implement this" / "continue"). Steps use checkbox syntax.

**Goal:** Teacher face + location check-in (part A) and student phone alerts (part B).
**Spec:** `docs/superpowers/specs/2026-12-05-attendance-security-design.md`
**Architecture:** Pure helpers in `backend/src/modules/attendance/domain/`; face engine behind a
`FACE_ENGINE` token (`platform/faces/`: onnxruntime-node + jpeg-js, YuNet + SFace; a fake engine for
tests, chosen by env `FACE_ENGINE=fake`, refused in production). Migrations 0047 (A) and 0048 (B).

## Global constraints
- Worktree `~/Eduverse-attendance`, branch `feat/attendance-security`; never merge to main.
- Tests: `TMPDIR=/var/tmp/edura-test corepack pnpm exec vitest run` per package.
- Biome only on changed files. New tables: `enable_tenant_rls`. Data steps per institution with `app.tenant_id`.
- `faces:manage` excluded from administrator and campus_admin templates (Owner only).
- Next `Permissions-Policy` must allow `camera=(self)` and `geolocation=(self)`.
- Guide: build.py entries, GATE, LINKS, rebuild PDF, run export-assistant.py.

## Review focus
1. Org-level owner checks in (no active campus): `staff_attendance.campus_id` must be the matched campus.
2. Campus with no location set: plain check-in keeps working (rollout switch).
3. Failed attempt inside a transaction must still be stored (record outside the throwing tx).
4. Production without R2: check-in works, photo_key null.
5. Missing model files: clear 503 `FACE_ENGINE_UNAVAILABLE`, not a crash.

## Part A
- [ ] 1. Domain helpers + unit tests: `distanceM`, `insideCampus`, `networkMatches`, `lateness`, `poseOf`/`posesMatch`, `isPhoneUa`.
- [ ] 2. Migration 0047 + schema: campus location/hours columns, `staff_faces`, `check_in_attempts`, `staff_attendance` (`minutes_late`, `method`, `photo_key`, `evidence`), `faces:manage` + owner backfill; error codes + docs/api-errors.md.
- [ ] 3. Campus location API (`settings:manage`): `GET /campuses/locations`, `PATCH /campuses/:id/location`, `POST /campuses/:id/networks` (caller's address).
- [ ] 4. Face engine (`platform/faces/`): model fetch script (sha256 pinned), YuNet decode + NMS, 5-point alignment, SFace embedding; fake engine; Dockerfile + CI fetch; fixture pipeline test.
- [ ] 5. `FileStore.delete`.
- [ ] 6. Enrolment, Owner re-scan grant, delete face data, delete on archive.
- [ ] 7. Challenge + face check-in: location, face, liveness, lateness, evidence, attempts, third-failure notice, 10/h limit, 90-day photo cleanup, 1 MiB body route.
- [ ] 8. Records: month report minutes late + not checked in; day detail; photo endpoint.
- [ ] 9. Frontend: camera/location capture, enrol + check-in dialogs, campus location editor, staff page Owner buttons, report columns + day detail, error messages, headers.
- [ ] 10. Guide (part A).

## Part B
- [ ] 11. Migration 0048: `phone_alerts` plan feature, `phone_sightings`, `school_devices`.
- [ ] 12. Sightings (server touch from the auth guard, `POST /presence`), alert rule (pure, truth-table test), register hook, notifications.
- [ ] 13. `/phones` API: list by date, phone collected, school device.
- [ ] 14. Frontend: student presence ping, `/academics/phones`, student dashboard notice, nav.
- [ ] 15. Guide (part B), regenerate assistant + features.
- [ ] 16. Measure one check-in's verification time (2 s rule); full test run.
