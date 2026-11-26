# Play & Learn: learning games from teacher documents

Date: 2026-11-22. Status: approved by the owner and built (uncommitted) on `feat/play-and-learn`. See section 13 for
where the build differs from this design.

## 1. What the owner asked for

- Learning games, mainly for **Playgroup to Class 4**, for any subject (English, Science, Maths, ...).
- A student opens **Play & Learn**, picks one of their **courses**, picks a **topic**, picks a **game**, and plays
  from **Level 1** upward until every level of the topic is done.
- At the end there is a **quiz**. Below **75%**, the games start again on the parts the student is weak in.
- The teacher supplies the material as **one PDF, Word or PowerPoint file per course**. Edura reads it:
  **main headings become topics, sub-headings become levels**.
- Questions are made by **rules, not AI** (owner decision 2026-11-22), and must be **very accurate**.

Owner decisions taken during design: content comes from teacher documents; rule-based extraction; one file per
course, split by headings; approach A (parse on server, store questions, play in browser, score on server); the
one new dependency `pdfjs-dist` is approved.

## 2. Principles

1. **Precision over volume.** A rule fires only when the document's structure makes the answer certain. Anything
   ambiguous is dropped, not guessed. A level with few questions is acceptable; a wrong question is not.
2. **Teacher approves before children see anything.** Extraction produces a draft. Nothing is visible to
   students until the teacher publishes the topic.
3. **The server keeps the answers.** The browser gets prompts and options only; solutions stay on the server and
   scoring happens there (same pattern as `literacy`).
4. **Practice, not marks.** Game plays and the topic quiz never write to `results` or report cards.
5. **No outside service.** No AI, no speech API: read-aloud uses the browser's built-in `speechSynthesis`.

## 3. From document to questions

### 3.1 Reading the file

Accepted: `.pdf`, `.docx`, `.pptx`, at most **20 MB**. The type is decided from the bytes, never the file name:
`%PDF-` for PDF; a zip containing `word/document.xml` (docx) or `ppt/presentation.xml` (pptx). Old binary
`.doc`/`.ppt` are refused with a message to "Save as .docx / .pptx" (Google Docs/Slides: Download as). Scanned
PDFs (no text layer) are refused with a clear message; OCR is out of scope.

Each reader produces the same **outline**:

```
Outline = Topic[]
Topic   = { title, levels: Level[] }
Level   = { title, blocks: Block[] }
Block   = Paragraph { runs: { text, bold }[] }
        | List      { ordered: boolean, lead: string | null, items: string[] }   // lead = line just before it
        | Table     { header: string[], rows: string[][] }
        | Image     { bytes, contentType }                                        // pptx only, see R8 in 3.2
```

| File | Topic (main heading) | Level (sub-heading) | Notes |
|---|---|---|---|
| docx | `Heading1` / `Title` style | `Heading2` style | Most reliable. Bold from `<w:b/>`, lists from `<w:numPr>` (ordered when the numbering format is not `bullet`), tables from `<w:tbl>`. Read with `fflate` (already a dependency) and targeted XML scanning; no XML parser with entity expansion, so no XXE. |
| pptx | A slide using a **Title** or **Section Header** layout with no body text | Every other slide's title | Slide body bullets become a `List` (ordered when numbered). Tables from `<a:tbl>`. Pictures as `Image`. |
| pdf | Text lines in the **largest** font size that is clearly bigger than body text | Lines in the **second** heading size | `pdfjs-dist` (approved new dependency) gives font size and font name (bold when the name contains Bold/Black/Heavy). Heading sizes are found by clustering line sizes: body size = most common size; heading sizes = sizes at least 15% bigger, used on fewer than 10% of lines, at most two levels. Lines starting with `•`, `-`, `*` or `1.` / `a)` form lists. PDF tables are not detected (too unreliable). |

Fallbacks: no sub-headings under a topic → the whole topic is one level named after it. No main headings at
all → one topic named after the file, and its headings become levels. The teacher fixes structure in preview.

**Safety limits** (uploads are untrusted even from teachers): 20 MB upload; zip entries checked by declared
and actual uncompressed size, total uncompressed at most 60 MB; at most 300 pages / 300 slides; extraction
stops at 5,000 blocks. `pdfjs-dist` runs with `isEvalSupported: false`, no font loading, no network. The original
file is **not stored**; only the outline-derived questions are kept (plus, when R2 is configured, the slide pictures used by R8, saved through the existing files module).

### 3.2 Rules: blocks to items

Text is normalised first (whitespace collapsed, smart quotes and dashes unified). An item records the
`source_text` it came from so the teacher can check it in preview.

| Rule | Fires when | Produces |
|---|---|---|
| **R1 colon/dash definition** | A paragraph or list item of the form `Term: meaning` or `Term – meaning` / `Term - meaning`, where Term is 1-4 words, does not end in a stop word, and meaning is 2-30 words | `pair { term, meaning }` |
| **R2 "is/are" definition** | A sentence starting with a 1-4 word noun phrase that is **bold** or Capitalised, followed by `is` / `are` / `means` / `is called` / `are called`, then 3-25 words. "X is called Y" is turned round (term = Y). Sentences with `not`, `may`, `can be`, `sometimes`, `usually`, or a pronoun subject (it, this, they, he, she) are skipped | `pair { term, meaning }` |
| **R3 bold gap** | A sentence of 5-25 words with exactly **one** bold span of 1-3 words that is not a stop word and appears once in the sentence | `gap { before, answer, after }` |
| **R4 list group** | An unordered list of 2-12 items, each 1-5 words, whose lead line names the group (`Types of X:`, `Examples of X:`, `X:`, or the level title when the list is the level's only list) | `group { name, members[] }` |
| **R5 table** | A table with a header row and 2+ data rows. Columns with all-distinct short cells (1-6 words) give pairs (column 1 ↔ each other such column). A column with repeated values gives groups (value → column-1 cells) | `pair`s and/or `group`s |
| **R6 sequence** | An ordered list of 3-8 items, or an unordered list whose lead contains `steps`, `order`, `stages`, `life cycle` | `sequence { name, steps[] }` |
| **R7 spelling word** | A term from R1/R2/R5, or an item in a list led by `Key words` / `Vocabulary` / `Spellings`, that is one word of 3-10 Latin letters | `word { word, hint }` (hint = its meaning if known) |
| **R8 picture pair** | A pptx slide whose title is 1-3 words and which has exactly one picture. Only when file storage (R2) is configured; otherwise skipped and the preview says so | `picture { word, fileId }` |

Duplicates (same normalised term or sentence within a topic) are kept once. A term may appear in several items
(as a pair and a spelling word): that is intended.

**Language.** Rules R2, R3's stop words and R7 are English. Urdu-script documents still get headings, R1 (colon
definitions), R4, R5 and R6, and the read-aloud uses an Urdu voice if the device has one. Word Builder is not
offered for non-Latin words.

### 3.3 Accuracy check

A **golden set** of sample documents lives in the test fixtures: an English (nouns / opposites), a Science
(plants / animals), a Maths (shapes / numbers) and a General Knowledge file, in docx, pptx and pdf. For each, the
expected items are written by hand. The test fails if extraction produces **any item not in the expected list**
(precision must be 100% on the golden set) and prints recall. Any wrong item found later in real use becomes a
new golden case before the rule is fixed.

### 3.4 Wrong answers (distractors)

Multiple-choice options are drawn from the **same kind** of answer: other meanings for a meaning, other terms for
a term, other bold words for a gap. Same level first, then the rest of the topic. Options must differ from the
answer after normalisation. Fewer than 3 distractors available → that item is not used as multiple choice (it can
still appear in Memory Cards or Match It).

## 4. Games

| Game | Uses | Offered on a level when it has |
|---|---|---|
| 🃏 Memory Cards: flip two cards, find matching pairs | pair, picture | 4 or more pairs |
| 🔗 Match It: put each term with its meaning | pair | 4 or more pairs |
| ⭐ Quiz Show: pick the right answer, collect stars | pair (asked both ways), gap | 5 or more usable questions |
| ✅ True or False | pair (false = a term with another pair's meaning) | 4 or more pairs |
| ✏️ Fill the Gap: put the missing word in the sentence | gap | 3 or more gaps |
| 🧺 Sort the Baskets: put each item in its group | group | 2 or more groups with 2 or more members each |
| 🔢 Put in Order | sequence | 1 or more sequences |
| 🔤 Word Builder: arrange scrambled letter tiles | word | 3 or more words |

One play is up to **10 rounds**, drawn with a server seed from the level's published items. The server builds
the rounds, keeps the solutions in the play row, and sends only what is needed to draw the game. Scoring reuses
the quiz scoring in `quizzes/application/question-types.ts` where the shapes match (`mcq`, `true_false`,
`matching`, `categorize`, `ordering`, `fill_blank`); Word Builder and Memory Cards score as "rounds right out of
rounds". Memory Cards counts a round as right when the pair is found within a set number of flips (pairs × 2 + 2).

**Child-friendly by default:** a 🔊 read-aloud button on every prompt and option (`speechSynthesis`); large tap
targets; every drag also works as tap-then-tap; no timers; stars and a short cheer on a right answer; on a wrong
answer, the right answer is shown before moving on. Works on a phone screen.

## 5. Levels, the quiz and the 75% loop

```
Level 1 ─► Level 2 ─► ... ─► Level N ─► Final quiz ─┬─ ≥ 75% ─► Topic mastered ✓
   ▲                                                 │
   └──── weak levels must be cleared again ◄── < 75%─┘
```

- **Unlocking.** Level 1 is open. A level is **cleared** when the student finishes any one game on it with
  **75% or more**; that opens the next level. Cleared levels stay open for replay. Each level shows stars from the
  best play: ★ 50%+, ★★ 75%+, ★★★ 100%.
- **Final quiz** opens when every level is cleared. It is built by the server at start: from each level,
  `clamp(ceil(15 / N), 2, 5)` questions drawn at random (at most 20 in total), as multiple choice, true/false or
  fill-the-gap, one at a time, no going back. A level with too few usable questions contributes what it has.
- **Result.** Score = right / total. **75% or more** → topic **mastered**: points awarded once through the existing
  `award()` in `learning/application/events.ts` (kind `game_topic`, ref = topic id) and today's activity is
  recorded (streaks). **Below 75%** → each level scoring below 75% *within the quiz* is marked **needs
  practice**. Those levels must each be cleared again (a game at 75%+ after the quiz); then the quiz opens again
  with a fresh draw over the whole topic. Attempts are unlimited.
- The result screen names the weak levels in plain words ("Let's practise *Farm animals* and *Wild animals*
  again!") with a button straight to the first one.
- Every play and quiz answer also feeds the existing per-skill mastery (`skill_stats`, skill = level title, with
  the course id), so the existing analytics show game practice too.

## 6. Teacher side

Who: anyone who can manage assessments for the course (`assessments:manage` plus course access). No new
permission keys.

1. **Upload.** Course page → **Games** tab → *Upload course file*. Edura reads it immediately (usually a few
   seconds) and shows the preview.
2. **Preview and fix.** The detected outline: Topic → Levels → items, with a count per level and a warning on
   levels that support no game yet. The teacher can rename, reorder, merge or split topics and levels, move items
   between levels, edit or delete any item (with its source sentence shown beside it), and **add an item by
   hand** using small forms for each kind (pair, gap, group, sequence, word). This is how a teacher fills a thin
   level.
3. **Publish** per topic. Only published topics appear to students. Editing a published topic is allowed;
   removing a level or item is soft (archived), so existing student progress stays valid.
4. **Re-upload** adds the new file's topics as new drafts; the teacher archives the old ones if replacing them.
5. **Progress.** Per topic, a table of the course's students: levels cleared / N, quiz attempts, best and latest
   quiz %, mastered or needs practice (with the weak levels named).

## 7. Student side

Navigation item **Play & Learn** (students; teachers get a preview of their own courses).

1. **Courses**: cards for the student's enrolled courses that have at least one published topic.
2. **Topics**: each with progress (levels cleared x / N), a ✓ when mastered, a 🔁 when it needs practice.
3. **Level map**: levels as a path with stars and locks, and the quiz at the end.
4. **Pick a game**: only the games the level supports.
5. **Play**, then a result screen (stars, right answers, *Play again* / *Next level*).
6. **Quiz**, then the result: mastered, or the weak levels to practise.

There is no hard age gate: any course whose teacher publishes topics gets Play & Learn. The design targets
Playgroup to Class 4.

## 8. Data

One migration (`0037_m29_games.sql`). Every table carries `institution_id` and `campus_id` with the same RLS
policies and tenant foreign keys as other module tables.

| Table | Purpose / key columns |
|---|---|
| `game_topics` | `course_id`, `title`, `position`, `status` (`draft` / `published` / `archived`), `source_name`, `created_by` |
| `game_levels` | `topic_id`, `title`, `position`, `archived` |
| `game_items` | `level_id`, `kind` (`pair` `gap` `group` `sequence` `word` `picture`), `body` jsonb (validated by zod per kind), `source_text`, `origin` (`extracted` / `manual`), `position`, `archived` |
| `game_plays` | `student_user_id`, `level_id`, `game`, `seed`, `rounds` jsonb (with solutions, never sent), `answers` jsonb, `score`, `total`, `started_at`, `completed_at` |
| `game_level_progress` | PK (`student_user_id`, `level_id`): `best_percent`, `cleared_at`, `needs_practice` |
| `game_quiz_attempts` | `student_user_id`, `topic_id`, `questions` jsonb (with solutions), `answers` jsonb, `score`, `total`, `per_level` jsonb, `passed`, `started_at`, `completed_at` |

## 9. Backend shape

New module `backend/src/modules/games/`, following the existing layout:

- `application/extract/docx.ts`, `pptx.ts`, `pdf.ts`: file → `Outline`. `detect.ts`: bytes → kind.
- `application/rules.ts`: `Outline` → items (pure functions, the bulk of the tests).
- `application/rounds.ts`: items → game rounds and quiz questions, distractors, scoring.
- `application/games.service.ts`: teacher authoring + student play/quiz; transactions; calls `award()`.
- `http/games.controller.ts`; `infrastructure/schema.ts`.

API (all under `/v1`, behind the normal session and rate limits):

| Who | Endpoints |
|---|---|
| Teacher | `POST /courses/:id/game-sources` (upload) · `GET /courses/:id/game-topics` · `PATCH`/`DELETE` topic, level, item · `POST` item · `POST /game-topics/:id/publish` · `GET /game-topics/:id/progress` |
| Student | `GET /me/play` (courses) · `GET /me/play/courses/:id` (topics) · `GET /me/play/topics/:id` (level map) · `POST /me/play/levels/:id/plays` (start; returns rounds without answers) · `POST /me/play/plays/:id/answers` (submit; returns score, the right answers, unlocks) · `POST /me/play/topics/:id/quiz` · `POST /me/play/quiz/:id/answers` |

Student checks on every call: the student is enrolled in the course, the topic is published, the level is
unlocked (or the quiz is open), and a play or attempt belongs to the caller. A play can be submitted once.

## 10. Testing

- **Unit:** each reader on small fixture files (docx/pptx built in the test with `fflate`; a few small real PDFs
  checked in); every rule, including the "must not fire" cases (pronoun subjects, hedged sentences, two bold
  spans, long terms); distractor selection; round building and scoring; unlock and needs-practice logic.
- **Golden set:** section 3.3, 100% precision required.
- **Integration (embedded PostgreSQL):** upload → draft → edit → publish → student plays → clears levels → fails
  quiz → weak levels marked → clears them → passes quiz → points awarded once. Plus: another tenant cannot see
  the topics; an unenrolled student is refused; answers are never in a start response; a play cannot be
  submitted twice; a locked level cannot be started.
- **Web (vitest):** each game component's interaction and the tap-to-place path. No browser sign-in e2e (owner
  rule).

## 11. Build order

Each slice is shown to the owner before the next.

1. **Readers and rules** with the golden set (no screens yet; the owner can try real school files via a local
   script that prints the outline and items).
2. **Teacher**: migration, upload, preview / edit / add item, publish.
3. **Student**: Play & Learn screens, level map, the 8 games, scoring and unlocking.
4. **Quiz and the 75% loop**, points / mastery hooks, teacher progress table.

Branch: a new `feat/play-and-learn`. It uses `award()` and `skill_stats` from the learning platform (PR #37, not
merged yet), so it starts from `feat/learning-platform`; if #37 is merged first it is rebased onto `main`.

## 12. Out of scope

AI generation; OCR of scanned PDFs; `.doc` / `.ppt`; PDF tables; guardian view of game progress; game
leaderboards; uploaded audio; timers and competitive modes. Any of these can be a later change.

## 13. As built (2026-11-22)

All four slices were built in one go (owner: "implement it"). Code: `backend/src/modules/games/`, migration
`0037_m29_games.sql`, web `app/(app)/play/` (students) and `app/(app)/courses/[id]/games/` (teachers). Tests:
golden set + rule and round unit tests, an end-to-end API test of the whole loop, and web tests of the player.

Where the build differs from the design above, and why:

- **No picture pairs (R8) yet.** They need R2 storage, which is not configured. Slide pictures are ignored. Add when
  the R2 key is in place.
- **The document Title style is ignored** (it names the file, not a topic). Heading levels are relative: the largest
  heading level used is a topic and the next is a level, so files that start at Heading 2 work too.
- **A list becomes a sequence only when its name says so** ("Steps…", "Life cycle…", "Stages…", "Process…",
  "Method…", "How to…", "in the right order"). Numbering alone is not enough, because numbered lists are often just
  lists. Stricter than section 3.2 R6, for precision.
- **A list is named after its level heading only when it comes first under that heading**, not merely when it is the
  level's only list. A list after an unrelated sentence gets no group.
- **Group members are short names**: entries of more than one word containing a verb ("Plants need water") or
  starting with a pronoun are not members. A colon line of short names ("Fruits: apple, mango and banana") is a group.
- **Quiz Show and the topic quiz also ask group and sequence questions** ("Which one belongs to “Farm animals”?",
  "In “Life cycle”, what comes after “egg”?"), so a level of lists can still be measured by the quiz.
- **One table `game_plays` holds both game plays and topic-quiz attempts** (game `quiz_final`, no level), instead of
  a separate `game_quiz_attempts` table. Each round is answered and marked one at a time on the server.
- **Memory Cards sends the card pairs to the browser** so cards flip back instantly; the flips are replayed and
  checked on the server at the end. A child with developer tools could clear a Memory level this way, but the topic
  quiz (the mastery gate) is fully server-marked. Marked with a `ponytail:` comment.
- **Memory scoring**: one miss per pair is free (cards start hidden, so some misses are luck); each extra miss
  lowers the score.
- **Teachers do not play a preview game**; they see every question with its source sentence and which games each
  level supports.
- **`pdfjs-dist` 5 dropped the `isEvalSupported` option** (it no longer uses eval). The reader turns off font
  loading, worker fetches and XFA.
- **PDF bullets drawn with Symbol / Wingdings glyphs** (private-use characters, as Word and LibreOffice write them)
  are recognised, and a marker in its own run ("1." then "seed") is stripped.
- **Uploads go up to 20 MB**: the API's raw-bytes parser was raised from 8 MB (the files module keeps its own 8 MB
  cap) and Next's proxy body limit (`proxyClientMaxBodySize`) was set to 20 MB.
- **Points**: passing a topic quiz gives 20 points once per topic (`POINTS.gameTopicMastered`).
- **Real-file check**: a sample science file written by LibreOffice (in `backend/test/games/fixtures/`) is part of the
  golden set as .docx and .pdf. Both give every expected item and no wrong ones; the PDF drops the table, as
  designed. PowerPoint was tested only with generated files (no real-PowerPoint sample yet).


### 13.1 Access and classes (owner request, 2026-11-22, approved and built)

- **New permission `games:manage`** (Roles & Permissions) for every teacher-side games screen and action, instead of
  `assessments:manage`. The Teacher role has it by default; Owners, School Administrators and Campus Administrators
  (vice admins) have it too. Migration `0038_m30_games_access.sql` adds it to those existing roles, per organization
  with the tenant set. To limit games to chosen teachers, the super admin removes it from the Teacher role and gives
  a custom role (e.g. "Game maker") to those teachers. Teachers still work only on the courses they teach;
  `courses:manage` holders work on every course.
- **The super admin picks the classes** that have Play & Learn, per campus, on the Play & Learn page
  (`settings:manage`; `GET`/`PUT /games/classes`, table `game_class_names`). Picked by class name, so a pick covers
  every section and carries over to next year's classes. Nothing picked = every class. A course of a class that is
  not picked is hidden from students, and its teachers cannot upload or publish (`GAMES_CLASS_NOT_ENABLED`).
