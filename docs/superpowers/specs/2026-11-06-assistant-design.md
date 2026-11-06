# Edura Assistant (no LLM): design

Status: approved by the owner in chat 2026-11-06 ("approach A", then "ok implement"). Sections 2 to 4 below were NOT individually reviewed; they are defaults, so correct them here.

## Goal

An in-app chat for administrators, teachers, students and guardians that
1. explains how to do things in Edura ("how do I add a student?"), and
2. answers questions about the person's own data, limited by role.

| Role | May ask about |
| ---- | ------------- |
| Administrator | everything in their organization |
| Teacher | students and results of the courses they teach, nothing else |
| Student | only their own record + announcements made to them |
| Guardian | the same, for their linked children |

Languages: English, Roman Urdu, Urdu script. No LLM and no external service: no student data leaves the server.

## 1. Request flow

`POST /assistant/ask { text }` (session only, per-user rate limit, audit row per question).

1. `normalize`: lowercase, strip Urdu diacritics, unify Urdu letter forms, Arabic/Urdu digits to ASCII.
2. `Knn` intent classifier: TF-IDF over char 2-4-grams and words; nearest training phrase per intent (cosine). Trained at startup from the phrases in `content/intents.ts`; training takes milliseconds, so there is no model file to go stale.
3. Role gate: each intent declares who may use it (`perm` for staff, `family` for students/guardians, `any`). If the best match overall is an intent the caller may not use, the answer is "that is not available to your role". Nothing is queried.
4. "How do I" questions: BM25 over the guides the caller may use (`content/guides.ts`), terms are char trigrams so spelling variants still match.
5. Data intents call the existing services with a scope built from the verified session (same as `/me/*` and the staff controllers). Teacher scope = `Scope{all:false}` (own courses only); admin = `all:true`; family = `ownedStudents`.
6. A name in the question ("Ali's attendance") is matched only against the people already in that caller's scope. No match means no filtering, never a wider lookup.
7. Answer = translated sentence + rows + optional link. Low confidence returns "did you mean" suggestions.

Access is enforced by the services/RLS, not by the classifier: a misclassification can only pick another intent the caller is already allowed to use.

## 2. Intent catalog (v1)

family: `my_attendance`, `my_results`, `my_fees`, `my_courses`, `my_timetable`.
staff by permission: `list_courses` (courses:read), `class_attendance` (attendance:read), `class_marks` (assessments:read), `fees_due` (fees:read), `students_overview` and `staff_overview` (people:read).
any: `announcements`, `greeting`, `capabilities`, `how_to`.

Out of v1: dates and period filters, finance/ledger, exam report cards, staff attendance, write actions.

## 3. Training and guides

- Training phrases live in code, ~6 per language per intent. More phrases (including any instruction data the owner supplies) are added to `content/intents.ts` and the held-out test then shows accuracy.
- We never train on student or organization records (cross-tenant leakage risk); live data comes from queries.
- Guides are written from the real navigation (`nav-config.ts`). A test checks every guide link points at an existing page.
- Names in Urdu script do not match names stored in Latin script (v1 limit).

## 4. UI

Floating "Ask Edura" button in the app shell opens a panel. Urdu answers render right-to-left. Suggestion chips come from the server.

## Security and privacy

Session required; per-user rate limit; question text is stored only for unanswered questions (first 200 chars) to improve training; no secrets or third-party keys exist.
