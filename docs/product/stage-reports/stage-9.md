# Stage 9: AI teacher tools and exam builder

**Status:** Partially verified (no live Bedrock key)
**Branch:** `feat/os-s9-ai-teacher` (restacked into one linear chain; the integrated tip is `feat/os-s10-head-office`)
**Migration:** `0067_os9_ai_teacher.sql`

## Built
- Lesson Planner, Worksheet Generator, Academic Assistant (explanations, revision plans, activities, outcome maps), Saved Generations, Template Library, AI Settings (per-organization quota, roles) and Usage Analytics.
- Long kinds run as a platform job (`ai.generate`, one attempt; "Try again" makes a new job so the quota is not counted twice). Short kinds answer at once and leave no row on failure. Names and phone, CNIC and e-mail patterns are scrubbed before text leaves.
- Exam builder (re-landed exam papers, D5): pull from the question bank, AI suggestions, duplicate detection (pg_trgm), marks balance, printable paper.
- Every AI output carries the label "AI-generated draft, check before use".

## New pages
14 new web pages: `/ai/assistant`, `/ai/generations/[id]`, `/ai/generations/[id]/print`, `/ai/generations`, `/ai/lesson-planner`, `/ai`, `/ai/settings`, `/ai/templates`, `/ai/usage`, `/ai/worksheet`, `/results/papers/[examId]/[subjectId]/add`, `/results/papers/[examId]/[subjectId]`, `/results/papers/[examId]/[subjectId]/print`, `/results/papers`

## Permissions and plan features
`ai:use` (teachers), `papers:review`; plan feature `ai_teacher` (Enterprise); a monthly quota in the database per organization.

## Size of the change
30 backend source files, 10 test files, 18 other web files, 4 Flutter files, 3 new error codes (git statistics of the stage's commits).

## Verification
See `docs/product/implementation-status.md` for the commands and counts run on the integrated tip (that is the evidence that counts). Per-stage results the stage agents reported before the restack are in the git history and are not repeated here.

## Limitations and blockers
- **Verified only against a recorded-response `fetch` stub.** The real Bedrock key (SSM `/edura/bedrock-api-key`) was not available in this environment, so output quality, latency and cost were not measured.
- Flutter has the Lesson Planner and Saved Generations only; the rest is web-only (D2).

## Guide changes
The user guide, the PDF, the in-app assistant manual and the search box features were regenerated for the whole chain in one pass (see implementation-status.md).
