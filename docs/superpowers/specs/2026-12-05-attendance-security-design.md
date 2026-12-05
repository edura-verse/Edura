# Attendance security: teacher face check-in and student phone alerts

Date: 2026-12-05. Designed with the owner in chat; owner delegated the open choices ("find the best
solution by yourself as per production and cost"). Branch `feat/attendance-security` (off `main`).

## Owner decisions

- Two parts, built in this order: **A. Teacher check-in** (face + location + lateness + records),
  then **B. Student phone alerts**.
- Distribution is **APK only, no Play Store** (owner, 2026-12-05): Play Store policies do not limit
  this design. Edura has no Android app yet; this spec covers the server and the website, which a
  later APK reuses unchanged. Tracking while Edura is closed (background geofencing) belongs to that
  APK project, not this spec.
- Server hours will be extended for production; the 3.5 h auto-off is not a design constraint.
- A failed check-in (face or location) is **refused** with the reason. Three failures in a day tell
  the administrators once. Administrators can still record a day by hand (exists today).
- Faces are matched **on Edura's own server** with open models: YuNet face detector (MIT) and SFace
  face recogniser (Apache-2.0) from OpenCV Zoo, run by `onnxruntime-node` (the API image is
  `node:24-slim`, glibc, arm64 supported). $0 per check and faces never leave Edura.
  Fallback rule: if one check-in cannot be verified in under 2 s on the arm64 server, switch to
  AWS Rekognition CompareFaces (about $1 per 1,000 checks).
- A teacher's face is enrolled once and **locked**. Only the **Owner (Super Admin)** can grant a
  re-scan; each grant allows exactly one.
- Phone alerts go to the **class teacher** and **administrators** (in-app; other channels when a
  provider exists).
- Phone alerts are a plan feature `phone_alerts`, on the same plans as `staff_attendance`.

## Shared: campus location and hours

New columns on `campuses` (every school has at least one campus):

| Column | Meaning |
| --- | --- |
| `lat`, `lng` (double), `radius_m` (int, default 150, 50–1000) | School boundary |
| `wifi_ips` (text[]) | School network addresses: IPv4 exact, IPv6 as /64 (`ipKey` from `platform/http/rate-limit.ts`) |
| `require_wifi` (bool, default false) | Teachers may only check in on school Wi-Fi |
| `staff_arrive_by` (time), `late_grace_min` (int, default 0) | After `arrive_by + grace` a check-in is late |
| `school_starts`, `school_ends` (time) | School hours for phone alerts |

- Edited on `/admin/campuses` by holders of `settings:manage`: "Use my current location" fills
  lat/lng (browser location); "Add this network" stores the caller's current address.
- School day = institution `working_days`, not a calendar event of category `holiday`, in the
  institution timezone.
- "Inside the school" = distance to the campus point ≤ `radius_m + accuracy`, and the reading's
  accuracy ≤ 100 m. Any campus of the institution counts; the matched campus is recorded.
- **Rollout switch:** face check-in is enforced for a campus once its location is set. Until then
  the current plain check-in keeps working and the staff-attendance page tells administrators to
  set the location.

## A. Teacher check-in

### Face enrolment (first sign-in)

- Applies to everyone who can use staff check-in today (`assertStaff`).
- The existing `AttendancePrompt` (opens on every page load) shows "Set up face check-in" while the
  person has no face on file. It explains what is stored (a face template, i.e. numbers, plus one
  reference photo, used only for check-in) and asks for consent. "Later" is allowed; check-in stays
  blocked until enrolment is done. Everything else in Edura keeps working.
- Three guided captures: look straight, turn slightly left, turn slightly right. Server: exactly one
  face per frame, face box ≥ 120 px, detector score ≥ 0.9, the three frames match each other.
  Template = normalised mean of the three SFace embeddings (128 floats).
- Table `staff_faces`: institution_id, user_id (PK with institution), template real[128],
  photo_key (front frame in R2), consent_at, enrolled_at, rescans_allowed int default 0.
  Tenant RLS; the template is never sent to any browser.
- **Re-scan:** the Owner presses "Allow one face re-scan" on the staff member's page
  (`rescans_allowed + 1`, audited `staff_face.rescan_granted`). The staff member then sees
  "Re-scan my face"; re-enrolling replaces the template and photo and sets it back to 0
  (audited `staff_face.rescanned`). New permission `faces:manage`, given to the Owner role only
  (like `campuses:manage`, including the backfill for existing owners).
- **Deletion:** face row and photos are deleted when the person's membership ends, or when the Owner
  presses "Delete face data" (audited). After that the person is recorded by hand.

### Daily check-in

1. `GET /staff-attendance/challenge` returns a one-time challenge (60 s) with the three poses in a
   **random order**, e.g. right, front, left. A pre-recorded video cannot know the order.
2. The check-in dialog asks for location and camera together (each explained once before the
   browser's own prompt), guides the poses in that order and captures one JPEG (640 px wide) per pose.
3. `POST /staff-attendance/check-in` with the challenge id, three frames and the location
   (`{lat, lng, accuracy}` or none). The server checks, in order:
   - challenge valid, unused, belongs to the caller;
   - **location:** the request comes from a school network address, or (unless `require_wifi`) the
     location is inside a campus boundary;
   - **face:** one face per frame, each matches the template (SFace cosine ≥ 0.363, OpenCV's
     published value, one constant tuned with real check-ins);
   - **live:** head turn per frame (nose offset from the eye midpoint relative to eye distance,
     from YuNet's landmarks) follows the challenge order. Three identical frames (a photo held up)
     fail.
4. Success: `staff_attendance` row with status `present`, or `late` when after
   `staff_arrive_by + late_grace_min`. New columns: `minutes_late`, `method` (`face` | `manual`),
   `campus_id` = matched campus, `photo_key` (front frame), `evidence` jsonb
   (`wifi`, `distance_m`, `accuracy_m`, `face_score`, `ip_city_km`).
5. Refusal: a clear message per reason (new error codes `FACE_NOT_ENROLLED`, `FACE_NOT_FOUND`,
   `FACE_NOT_MATCHED`, `LIVENESS_FAILED`, `LOCATION_OUTSIDE_SCHOOL`, `LOCATION_TOO_IMPRECISE`,
   `SCHOOL_WIFI_REQUIRED`). Each failed attempt is stored (`check_in_attempts`: user, time,
   reason, front-frame photo_key) so administrators can see attempts with someone else's photo.
   The third failure of a day notifies `staffattendance:manage` holders once.
6. Rate limit: 10 check-in attempts per person per hour (face matching costs CPU).
7. Check-out is unchanged. A day recorded as leave still skips the prompt.

### Anti-cheating summary

| Cheat | Answer |
| --- | --- |
| Photo or screen held to the camera | Head-turn challenge in random order |
| Recorded video | Random order per attempt, 60 s expiry |
| Fake-GPS app | School network address cannot be faked by a GPS app; optional `require_wifi`; IP city vs GPS distance stored as `ip_city_km` (Cloudflare visitor-location headers, when the domain is live) and shown as a warning above 150 km |
| Checking in from home anyway | Selfie with every check-in and every failed attempt, visible to administrators |

### Records

- Staff-attendance month report gains **minutes late** (sum) and **not checked in** (school days up
  to today with no record). No nightly job; computed when the report is read.
- Day detail for administrators: time, status, method, selfie, Wi-Fi / distance, warnings.
- Staff see their own month, as today.
- Photos (check-ins and failed attempts) are kept 90 days: expired rows and their R2 objects are
  deleted at check-in time (no scheduler exists). `FileStore` gains `delete(key)`.

## B. Student phone alerts

### Signals (school hours on a school day, students only)

1. **Server activity (cannot be blocked by the page).** The existing session touch (once a minute,
   `sessions.service.ts`) records a sighting when the member is a student, the time is within the
   school hours of the student's class campus, and the user agent is a phone or tablet.
2. **Page ping.** While Edura is open and visible on a student's phone in school hours, the page
   sends `POST /presence` on load and every 5 minutes: a random device id (local storage), touch
   capability and pointer type (catches phones in "desktop site" mode), and the location or
   `denied` / `unavailable`. The browser asks for location the first time, after a one-line
   explanation.
3. **School network** from the request address, as for teachers.

Stored per student per day (`phone_sightings`): first/last seen, count, session ids, device id,
on school Wi-Fi, inside/outside, distance and accuracy. **Raw coordinates are not stored.**
Rows older than 90 days are deleted when new ones are written. Laptops and desktops are ignored.

### Alert rule

A student gets **one alert per day** when Edura was used from a phone or tablet in school hours and
either:
- the student is marked **present or late** today in the class register, or
- there is inside-school evidence (school Wi-Fi, or location inside the boundary).

Checked when a sighting arrives and again when the register is marked, so the order does not matter.
Evidence shown on the alert: "On school Wi-Fi", "Location inside school", "Location outside school
while marked present (fake location or left school)", "Location refused", "No location".
Fake GPS does not help a student: a marked-present student is alerted whatever the location says.

Recipients: the class teacher (`classes.class_teacher_user_id` of the student's current class) and
`academics:manage` holders, via `notifyUsers` (kind `phone_alert`, link to the page below). Later
sightings that day update the same alert without new notifications.

### Phones in school page

- `/academics/phones`: administrators see the whole school, class teachers their own class.
  Today by default, with a date picker. Student, class, first/last seen, evidence, status.
- **Phone collected:** closes the alert (audited).
- **School device:** stores the device id in `school_devices`; sessions whose page reports that
  device are ignored from then on. Server-only sightings wait one activity cycle (about 2 minutes)
  for the page's device report before alerting, so a school tablet does not alert first.
- Students see a notice on their dashboard: "Your school is notified when Edura is used on a phone
  during school hours."

## Plan gating and roles

- Part A: existing feature `staff_attendance`. Part B: new feature `phone_alerts` (migration adds it
  to the plans that have `staff_attendance`).
- `faces:manage` (new, Owner only). Campus settings: `settings:manage`. Phone alerts page:
  `academics:manage` or class teacher of the class.

## Migrations

One migration per part, at the next free number at build time (main is at 0046; the
`feat/live-meetings` worktree also needs new numbers). Data steps that touch every institution set
`app.tenant_id` per institution (RLS trap). New tables get tenant RLS like their neighbours.

## User guide (CLAUDE.md rule, in the same change)

`build.py` entries: campus location and hours; face check-in setup; checking in with face;
Owner face re-scan and deletion; staff attendance report (late minutes, not checked in);
Phones in school page; the student notice. `GATE` entries for the Owner-only and administrator
sections, `LINKS` for the new pages, then rebuild the PDF and run `export-assistant.py`.

## Testing

- Unit: boundary distance and accuracy rule; lateness in the institution timezone; IPv4 / IPv6 /64
  network match; challenge order vs head-turn; phone/tablet classification (user agent + touch);
  alert rule truth table (present/absent/unmarked × Wi-Fi/inside/outside/refused/none).
- Face pipeline with licensed fixture photos: same person matches, different person does not,
  three identical frames fail liveness, no face is refused.
- Integration (existing DB tests): enrolment lock and one-time re-scan; check-in present/late and
  each refusal; third-failure alert once; sighting then register and register then sighting both
  alert once; school device suppresses alerts.
- Measure one check-in's verification time; apply the 2 s fallback rule above.

## Known limits

- Software sees only phones that use Edura. A student who never opens it is invisible.
- Without the APK, a phone is only noticed while Edura is open.
- The head-turn check stops photos and recorded videos, not a live deepfake.
- Teachers on mobile data with a faked GPS pass the location check unless the campus requires
  school Wi-Fi; the selfie and the IP-city warning remain.
- School internet addresses can change (dynamic IPs) or be shared by many customers (carrier NAT);
  administrators re-add the address when it changes.
- APK distribution: Google is rolling out Android developer verification worldwide from 2027;
  check its rules before releasing the APK (APK project, not this spec).
