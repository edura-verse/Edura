# Learning engine: gap matrix, design and build order

Date: 2026-11-18 · Branch: `feat/learning-engine` · Status: **Slices 0 to 8 built and tested; Slice 9 (Quran) skipped by the owner's decision**

Reference product: the feature list in the owner's brief (the Ilmiya feature report itself was not supplied, and nothing was read from Ilmiya's code). Everything below is designed and built independently from that list. Statuses come from the Edura code, not from the earlier feature report.

## 1. Gap matrix (checked against the repository)

| Area | Edura today (verified) | Class | Plan |
| --- | --- | --- | --- |
| A. Family grouping | Siblings share one guardian row (reused by email); no family entity, no guardian labels | Partial | Slice 6: guardian relationship label + family view |
| A. Student notes / history | `teacher_remarks` per report card only; no free student notes | Missing, free | Slice 6 |
| A. Randomizer, groups | None | Missing, free | Slice 6 |
| A. CSV import, XLSX export | Only ledger CSV export; no import; no spreadsheet library | Missing, free (needs one open-source dependency) | Slice 6 |
| A. Bulk archive/restore | Archive and restore exist per person only | Partial | Slice 6 |
| A. View as student | None | Missing, free | Slice 6 |
| B. Course content (chapters, lessons, components) | **`courses` and `enrollments` are the only course tables**; no lessons, chapters or materials | Missing, free | Slice 3 |
| B. Course library, copy, pathways, certificates | Courses copy to other campuses only | Missing, free | Slice 3 |
| C. Online quizzes | `assessments` (kind quiz/test) + marks entry + publish; **no way to attempt a quiz** | Missing, free | **Slice 1 (this session)** |
| C. Question types needing uploads (image, audio, drawing on image) | No file storage exists (no upload route, no storage client) | Blocked on a storage decision | Slice 2 after storage |
| D. Gamification | None | Missing, free | Slice 4 |
| E. Mastery, spaced repetition | None | Missing, free | Slice 4 (needs Slice 1 data) |
| F. Academic analytics | Broadsheet and gradebook only; no charts library | Partial | Quiz analytics in Slice 1; the rest in Slice 5 |
| G. Discussions, direct messages | Announcements, notifications, inbox only; no real-time transport | Missing, free (polling) | Slice 7 |
| H. Quran | None; no licensed dataset in the repo | Blocked on content licence | Slice 9, content import only |
| I. Early literacy | None | Missing, free | Slice 8 |
| J. Authoring tools | Homework with link attachments only | Partial | Question bank in Slice 1; templates and rich lessons in Slice 3 |
| K/L. Student and parent home | Dashboard, `/me/*` views for attendance, fees, results, courses | Partial | Grows with each slice |
| Existing, reuse | Tenancy, RLS, campus scope, roles, courses/enrolments, assessments/results/publish, notifications, audit, guardians' `/me` scope | Reused | Not rebuilt |
| Excluded (paid or external) | Hosted LLMs, paid TTS/STT, SMS/WhatsApp/email delivery, paid analytics, paid content | Excluded | Not built; no fake versions |

## 2. Build order

| Slice | Content | Depends on |
| --- | --- | --- |
| 0 | Test infrastructure restored (vitest + embedded PostgreSQL 18), CI test step, RLS inventory test | none |
| 1 | Question bank and quiz engine with 11 question types, attempts, auto and manual marking, publish integration, analytics, student and teacher screens | 0 |
| 2 | File storage adapter (local disk, S3-compatible optional), then image, audio, PDF and drawing questions | 1, owner decision on storage |
| 3 | Structured course content, library, duplication, pathways, certificates | 1 |
| 4 | Learning progress, mastery rules, spaced repetition, gamification | 1, 3 |
| 5 | Student, teacher, parent and organization analytics | 1, 4 |
| 6 | People tools (families, notes, randomizer, import, export, bulk, view-as) | 0 |
| 7 | Discussions and direct messages | 0 |
| 8 | Early literacy | 1, 4 |
| 9 | Quran module (import of approved content only) | 4 |

## 3. Slice 1 design

### 3.1 Reuse, not a second system
A quiz **is an assessment** (`assessments.kind` of `quiz` or `test`). The existing course ownership check, enrolments, `results` rows, the publish step and the guardian `/me/results` view all keep working. The quiz adds its own settings, questions and attempts around that row.

- Students may attempt only if enrolled in the assessment's course (and, when the teacher picked specific students, listed in `quiz_assignees`). Anyone else gets "not found".
- Marks reach `results` only when the teacher publishes. Publishing is refused while any answer still needs teacher marking (`QUIZ_PENDING_REVIEW`).
- Students see a score only after publish (the owner's standing rule: teacher approval before marks are published).

### 3.2 Tables (all tenant RLS + restrictive campus policy, composite tenant foreign keys)

| Table | Purpose |
| --- | --- |
| `quizzes` | One per assessment: status (draft, live, closed), opens/closes, duration, attempt limit, shuffle flags, scoring policy (highest, latest, first), show-answers flag, instructions |
| `quiz_questions` | Snapshot of each question in the quiz: type, prompt, `body` JSON, integer points, explanation, optional parent (passage) |
| `quiz_assignees` | Optional list of selected students |
| `quiz_attempts` | One row per attempt: status (in_progress, submitted, graded), seed, start, due time, submit reason (student or timeout), score, pending manual count. Partial unique index allows one in-progress attempt per student per quiz |
| `quiz_answers` | One per question per attempt: answer JSON, points, auto-marked flag, teacher feedback |
| `question_bank` | Reusable questions per campus; copied into quizzes (a snapshot, so later edits never change past quizzes) |

### 3.3 Question types
One registry in `question-types.ts`; each type defines its authoring schema, answer schema, a student-safe view (solutions removed), and a marking function. Adding a type means adding one entry.

| Type | Student does | Marking |
| --- | --- | --- |
| `mcq` | picks one option | automatic |
| `multi` | picks several | automatic, partial credit (right picks minus wrong picks) |
| `true_false` | picks true or false | automatic |
| `short_answer` | types text | automatic against accepted answers (trimmed, case-insensitive by default); teacher can override |
| `fill_blank` | fills each blank | automatic, per blank |
| `numeric` | types a number | automatic within a tolerance |
| `long_answer` | writes text | teacher |
| `matching` | pairs left with right items | automatic, per pair |
| `ordering` | arranges items | automatic, per position |
| `categorize` | assigns items to buckets (selection controls; also covers "bucket sorting") | automatic, per item |
| `passage` | reads a text; child questions sit under it (covers reading comprehension) | container, no points |

Not built in this slice, and not claimed: image-based, audio-based, drawing and annotation questions (they need file storage, Slice 2) and drag gestures (categorize and ordering use accessible controls).

### 3.4 Attempt rules (all decided on the server clock)
- Start: quiz live, now within opens/closes, attempts left. Starting while one is in progress resumes it. Two simultaneous starts cannot create two attempts (unique index).
- Autosave: answers validated per type; accepted until the due time plus a 5 s grace. Later saves are refused.
- Submit is idempotent. Time running out, or the window closing, submits automatically with whatever was saved (reason `timeout`). Abandoned attempts are finalized the next time anyone reads them.
- Marking runs at submit. Teacher marks and feedback override any auto mark until results are published.
- Option order, matching order and question order are shuffled per attempt from a stored seed (reproducible, never trusted from the client).
- Solutions are never sent to students before publish; after publish only if "show answers" is on.

### 3.5 Permissions and access
No new permission keys. Teacher routes use `assessments:manage` / `assessments:read` plus the existing course-ownership check. Student routes are session-only and require the student role; they act only on the caller's own attempts. Guardians see published results through the existing `/me/results`.

### 3.6 Analytics (real data only)
Per quiz: attempts, completion, average, median, highest, lowest, score distribution, per-question correct rate and skipped count, and for multiple choice the count chosen per option (distractor analysis). Consumed by the teacher analytics page.

## 4. Testing approach and what is verified

`pnpm test` runs vitest against a real PostgreSQL 18 as the runtime role (embedded locally, a service container in CI, now restored in `ci.yml`). On this branch: 64 tests in 3 files.

- `test/rls-inventory.test.ts`: every table with `institution_id` has forced RLS and a tenant policy; every table with `campus_id` has a restrictive campus policy. New tables are checked automatically.
- `question-types.test.ts` (31): the marking rule of every type, validation, solution secrecy, shuffle stability.
- `test/quizzes.test.ts` (30): the full teacher, student and guardian flow; timing, interruption, duplicate start and submit; access control for student, guardian, other teacher, other organization and no session; database-level tenant and campus isolation on all six tables; analytics; the question bank; timestamp format for the countdown.
- Three security rules were mutation-tested (leaking the solution to students, dropping the own-attempt check, publishing before marking): each made the suite fail, then was restored.

Not covered: the web screens have no automated tests (no frontend test dependency exists). They are covered by typecheck and `next build` only, and were not exercised in a browser.

## 5. Final status (2026-11-19)

| Slice | Built | Notes and deliberate limits |
| --- | --- | --- |
| 0 Tests | vitest + PostgreSQL 18 (backend), vitest + jsdom + Testing Library (web), CI steps | Browser end-to-end tests were not added: the owner asked that the app not be signed in to in a browser; the HTTP-level tests run every workflow against a real database |
| 1 Quizzes | 11 question types, attempts, marking, analytics, question bank | Sorting and ordering use select boxes and buttons, not drag gestures |
| 2 Files | Cloudflare R2 through its S3 API (own SigV4 signer, verified against AWS's published examples), local folder in development, magic-byte type checks, size caps, per-organization quota; image and audio on any question; drawing questions | The R2 path is tested against a local S3-compatible server, **not against real R2** (no credentials here). Production answers uploads with `STORAGE_NOT_CONFIGURED` until the owner adds the key (see `infra-architecture.md`) |
| 3 Content | Chapters, sections, lessons, components (text, image, audio, PDF, link, quiz), publish and schedule rules at every level, campus library with copy, pathways with assignment, progress, grade and printable certificates | **No public library** (it would break tenant isolation; needs an owner decision). Quizzes are not copied between courses. Excel course import not built |
| 4 Learning | Points ledger (idempotent), streaks in the school's time zone, daily goal, configurable badges, trophy levels, mastery rules, SM-2 spaced repetition and revision, leaderboards (campus, class, course, lesson, assessment), teacher awards | **No coins**: they would need a purpose (a shop) the owner has not defined, and a balance with nothing to spend on would mislead |
| 5 Analytics | Course dashboard, campus overview, guardian summaries, student learning home | Computed from recorded data; charts are plain bars (no charting library) |
| 6 People | Families (relationship labels, siblings), private student notes, CSV import with a dry run, XLSX export (verified in LibreOffice), bulk archive and restore, classroom randomizer and group maker, view as student | Notes are limited to staff who manage people |
| 7 Communication | Course discussion with replies, reactions and accepted answers, unread counts, direct messages with server-side who-may-write-to-whom rules and participant-only database policies | Updates arrive by polling every 8 to 20 seconds, not live push |
| 8 Early literacy | Letters, phonics, vocabulary, reading, counting, number words and number facts at three levels, assigned by teachers, marked and rewarded on the server | English content only; pictures are emoji; rewards are capped at three sessions in 24 hours |
| 9 Quran | **Not built** (skipped by the owner) | |

New permissions: none. Authoring uses `assessments:manage`; reading uses `assessments:read` plus course ownership; badges use `settings:manage`; people tools use `people:read` and `people:manage`.
