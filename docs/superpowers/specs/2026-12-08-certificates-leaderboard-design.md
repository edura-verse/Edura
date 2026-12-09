# Certificates and class leaderboard (2026-12-08)

Owner request: schools upload their own certificate or pick from at least 50 ready templates; certificates
are downloadable; a leaderboard per class ranks students on attendance, quizzes, tests, exams, homework
and behaviour. Every new feature also goes in the Flutter app.

## Decisions (owner, 2026-12-08)

- Staff issue **any** certificate (not only pathway completion).
- Own design = upload a blank background (PNG/JPG); Edura prints the text on top at positions the admin
  drags into place.
- Certificates are **real PDFs** (pdfkit, like fee vouchers): one renderer for preview, download, bulk
  and mobile.
- Leaderboard weights are set by the school; staff see the whole class with the breakdown, students and
  guardians see the top 10 and their own rank; a term picker (current term by default, or the whole year);
  "Issue certificates to top 3" from the leaderboard.

## Data (migration 0051)

- `certificate_designs` (campus-scoped): name, `file_id` (background, from the Files module),
  orientation (`landscape`|`portrait`), `fields` jsonb, `archived_at`.
  `fields` = `{ name, title, body, date, serial, signature }`, each `{ x, y, size, color }` (x, y = % of the
  page, the text is centred on that point) or `null` (not printed). `name` is required.
- `certificates` (campus-scoped): student, `class_id` (nullable), `kind`
  (`merit|attendance|sports|completion|position|participation|custom`), `title`, `body`, `template_key` xor
  `design_id`, `issued_on`, `serial` (unique), `issued_by`, `revoked_at`, `revoked_by`.
- `institution_settings.leaderboard_weights` jsonb (default exams 30, tests 20, quizzes 15, attendance 15,
  homework 10, behaviour 10) and `certificate_template` text (default `classic-navy`, used for pathway
  certificates).

## Templates

50 = 10 layouts × 5 palettes, key `<layout>-<palette>`. Layouts: classic, ornate, ribbon, band, minimal,
seal, diploma, stars, sports, geometric. Palettes: navy, emerald, maroon, gold, slate. Drawn in code
(pdfkit vectors, standard fonts) with the school logo when set. Thumbnails: a script renders each with a
sample name to `frontend/web/public/certificate-templates/<key>.png`; mobile loads them from the site.

## API

Who: **issuers** = `results:enter` (teachers: only students of classes they teach, i.e. class teacher or a
class-subject teacher) or `results:manage` (any student in the campus). **Design/settings managers** =
`results:manage`.

| Method | Path | Who | Notes |
|---|---|---|---|
| GET | `/certificates/templates` | issuers | `[{key,name,layout,palette,orientation}]` |
| GET | `/certificates/templates/:key/pdf` | issuers | sample PDF |
| GET | `/certificates/designs` | issuers | active designs |
| POST | `/certificates/designs` | managers | `{name,fileId,orientation,fields}` → `{id}` |
| PATCH | `/certificates/designs/:id` | managers | same fields, all optional |
| DELETE | `/certificates/designs/:id` | managers | archives; issued certificates keep printing |
| POST | `/certificates/designs/preview` | managers | `{fileId,orientation,fields}` → sample PDF |
| GET | `/certificates/settings` / PUT | issuers / managers | `{defaultTemplate}` |
| POST | `/certificates` | issuers | `{kind, templateKey?\|designId?, body?, issuedOn?, classId?, items:[{studentUserId,title}]}` (≤500) → `{ids}` |
| GET | `/certificates?classId=&studentId=` | issuers | list, newest first, revoked included (flagged) |
| GET | `/certificates/mine?studentId=` | student / guardian | own (or linked child's) certificates, revoked hidden |
| GET | `/certificates/:id/pdf` | owner student, their guardians, issuers in scope | `attachment` PDF |
| POST | `/certificates/pdf` | issuers | `{ids}` → one PDF, a page each |
| POST | `/certificates/:id/revoke` | issuers in scope | 204 |
| GET | `/pathways/certificates/:id/pdf` | as the pathway certificate page | school default template |

| Method | Path | Who | Notes |
|---|---|---|---|
| GET | `/results/leaderboard/classes` | `results:read` | classes this person may rank |
| GET | `/results/leaderboard?classId=&termId=` | `results:read` (teachers: own classes) | `termId` omitted = current term; `year` = current session |
| GET | `/results/leaderboard/mine?studentId=&termId=` | student / guardian | top 10 + own row |
| GET / PUT | `/results/leaderboard/weights` | `results:read` / `results:manage` | six integers 0–100, at least one > 0 |

Staff response: `{ class:{id,name}, period:{termId|null,name,from,to}, terms:[{id,name}], weights,
parts:[used part keys], rows:[{rank,userId,name,score,parts:{exams,tests,quizzes,attendance,homework,behaviour}}] }`
(a part is `null` when the class has no data for it). Student response: `{ class, period, terms,
top:[{rank,name,score,you}], you:{rank,score,of}|null }`.

## Scoring (per class, per period [from, to])

Students = `class_enrolments` with status `enrolled`. Each part is 0–100:

- **exams**: published `exams` of the class in the term (session for `year`): Σ marks ÷ Σ max over its
  papers (absent = 0), plus published course assessments of kind `exam`; average of the two sources.
- **tests / quizzes**: published assessments of kind `test` / `quiz` in the class's courses, dated
  `coalesce(due_on, created_at)` in the period: average of marks ÷ total.
- **attendance**: `class_attendance` in the period: (present + late) ÷ (days marked − leave).
- **homework**: homework of the class due in the period: submitted ÷ set.
- **behaviour**: aptitude ratings for the term(s): average rating ÷ max (100 if not rated), minus 5 per
  `resolved`/`closed` incident about the student in the period, clamped 0–100.

A part with no data for the whole class is left out and the other weights scale up. A student with no data
in a part that is in use scores 0 there. Score = Σ(weight × part) ÷ Σ weights used, one decimal. Equal scores
share a rank (1, 1, 3). Computed on request (class-sized); ponytail: cache if a campus-wide board is wanted.

## Website

- **Results → Certificates** (issuers): list with filters, **Issue certificates** (kind, template picker
  with thumbnails or a design, class → tick students or one student, title, wording, date), Download,
  Download selected, Revoke.
- **Results → Certificate designs** (managers): upload, drag fields onto the background, Preview PDF,
  default template for pathway certificates.
- **Results → Class Leaderboard** (staff): class + term picker, table with breakdown, **Issue certificates
  to top 3** (opens Issue prefilled with "1st/2nd/3rd Position").
- **Settings**: leaderboard weights (on the leaderboard page for managers).
- Students/guardians: **My Certificates** list with Download; Leaderboard gets a **My class** tab.
- Pathway certificate page gets **Download PDF**.

## Mobile (Flutter, branch feat/flutter-app)

Same screens: My certificates (download/open), My class leaderboard; staff Class leaderboard with term
picker and Issue to top 3, Certificates list + Issue + Revoke + Download; managers: weights and designs
(upload an image, drag fields, preview PDF).

## Not included

Public "verify a certificate" page; pathway certificates in My Certificates (they stay in My Pathways).
