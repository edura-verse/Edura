# Edura MCP: ask your own Edura data from any AI app

Date: 2026-11-30. Status: draft for owner review. Branch: `feat/edura-mcp` (from origin/main d2d2bdb).

## 1. Goal

Anyone with an Edura account can connect Edura to an AI app of their choice (Claude, VS Code Copilot,
Cursor, Gemini CLI, LM Studio, and later ChatGPT) through the Model Context Protocol (MCP), and ask
questions in their own words:

- a **student or parent** about their own timetable, attendance, marks, fees, homework, and how to use
  Edura ("where do I see my report card?"); when a feature is not on the school's plan the answer is
  "Library is on the Standard plan; ask your administrator to upgrade";
- a **teacher or admin** about whatever their Edura screens show them (class lists, attendance
  summaries, gradebooks, fee vouchers, ...);
- an **organization owner** (Enterprise) about every institute and campus in their organization;
- an **Edura platform super-admin** about what the internal portal shows (quotes, plan requests,
  AI usage, settings).

Success: a person can never see more through MCP than through their own Edura screens; a student
asking for another student's data gets the same refusal the screen gives; nothing in Edura can be
changed through MCP.

## 2. Owner decisions (2026-11-30)

| Question | Decision |
|---|---|
| Who is the "super user"? | **Both**: organization owner (own organization) and platform super-admin (portal) |
| How do people connect? | **Both**: personal keys first (phase 1), "Connect" button with OAuth sign-in second (phase 2) |
| School on/off switch? | **None**: any signed-in person may connect (the data-leaves-Edura risk was explained and accepted) |
| Ask or act? | **Ask only**: read-only |
| How tools get data | **Replay existing GET routes from an allowlist** (approach A) |

Standing rule kept: **MCP shows exactly what the person's own screens show**. A super-admin does not
get raw student records of every school, because the portal does not show them today.

## 3. Prerequisite outside the code: a stable public address

Production uses a Cloudflare *quick* tunnel (new random URL on every start) and the host powers off
210 minutes after each boot. An MCP address pasted into an AI app would break on every restart.
Before launch the owner needs a domain + named tunnel ("Domain day" in infra-architecture.md §12).
Phase 1 is built and tested locally without it; it is only usable by real schools after Domain day,
and only while the server is on.

## 4. Architecture

```
AI app ──HTTPS──> web host /api/mcp ──> API process  POST /v1/mcp  (MCP Streamable HTTP, stateless)
                                             │  resolve Bearer token -> connection (an `mcp` session)
                                             │  tool call -> allowlisted GET route
                                             └─ app.inject(GET /v1/...) with the connection's session
                                                  -> AuthGuard, permissions, MFA, plan features,
                                                     tenant + RLS, rate limits: all unchanged

AI app ──HTTPS──> web host /<PORTAL_PATH>/api/mcp ──> portal process POST /portal/mcp (staff keys)
```

- New module `backend/src/modules/mcp/`. The MCP protocol is hand-written (JSON-RPC 2.0 over one
  `POST`, stateless, JSON responses only: `initialize`, `ping`, `tools/list`, `tools/call`,
  `notifications/initialized`). The official `@modelcontextprotocol/sdk` 1.32 was rejected: 16 runtime
  packages (express, hono, cors, jose, ...) for five messages, on a server holding children's data.
- **No new access rules.** Each data tool names one existing GET route. The MCP layer runs that route
  in-process with `app.inject`, so the existing `AuthGuard`, `@RequirePermission`, `@RequireFeature`,
  RLS and rate limits decide the answer. Routes cannot drift from screens because they *are* the
  screens' routes.
- Writes are impossible twice over: the allowlist holds GET routes only (a unit test checks this), and
  `AuthGuard` refuses every non-GET request made with an `mcp` session.

## 5. Connections (sign-in)

### 5.1 An MCP connection is a session of kind `mcp`

Migration adds to `sessions`: `kind text not null default 'web'` (`web` | `mcp`), `label text`
(the name the person gave, e.g. "Claude on my laptop"). An `mcp` session:

- is bound to the **user** (not to one institute; see 5.3), copies `mfa_verified_at` from the session
  that created it, idle expiry 30 days, absolute expiry 90 days;
- token format `edura_mcp_<random>` (prefix lets secret scanners spot leaked keys), stored hashed like
  every session token, shown once;
- is accepted **only** by the MCP endpoint. `SessionResolver.resolve` refuses an `mcp` token presented
  as a browser cookie, and the MCP endpoint refuses `web` tokens;
- is removed with everything else by "sign out everywhere", password change, account deactivation,
  and by its own Remove button. At most 5 active per user.

In-process calls: the MCP handler calls `app.inject` with the token plus an internal header holding a
per-process random secret; `AuthGuard` resolves `mcp` sessions only when that secret matches, so an
`mcp` key cannot be used against the REST API directly.

### 5.2 Phase 1: personal keys

New screen **Profile -> Connected AI apps** (everyone signed in):

- "Connect an AI app": give it a name, confirm with your password (and two-step code if your account
  uses it), read a short notice: *"Answers to your questions, including school records you can see,
  will be sent to the AI company you choose and handled under its privacy terms."* The key is shown
  once with ready-to-paste setup for each supported app (6).
- List of connections: name, created, last used, expires, Remove.
- Routes: `GET/POST /v1/ai-connections`, `DELETE /v1/ai-connections/:id` (session routes, MFA checked,
  creation rate-limited, audit-logged).

### 5.3 Organization owners: one connection, every institute

An organization owner has a real Owner membership in every institute of the organization. Every data
tool takes an optional `school` argument (institute code). The resolver builds the auth context for
the user's membership in that institute (same membership lookup as `/auth/switch`, without revoking
anything), at organization level when the membership may use it, so all campuses are covered.
Without `school` the tool uses the user's default institute. A `school` the user has no membership in
is refused like any other request. Tool `list_my_schools` lists the institutes the user belongs to.

### 5.4 Phase 2: "Connect" button (OAuth 2.1)

Needed for Claude on the web and phone, and ChatGPT, which do not accept pasted keys. Edura becomes an
OAuth authorization server for its own MCP endpoint: protected-resource and authorization-server
metadata (`/.well-known/...` on the site root), dynamic client registration (rate-limited), authorize
with PKCE S256 only, a consent page in the web app that uses the person's normal Edura sign-in
(including two-step verification), access tokens that are short-lived `mcp` sessions, rotating refresh
tokens. OAuth connections appear in the same "Connected AI apps" list. Phase 2 gets its own
implementation plan after phase 1 ships.

## 6. Which free AI apps work

| App | Free? | Phase | Notes |
|---|---|---|---|
| Claude (web, desktop, mobile) | Free plan: **1** custom connector | 2 | Custom connectors need OAuth; Claude Desktop can use a key in phase 1 through `npx mcp-remote <url> --header "Authorization:Bearer <key>"` |
| VS Code + GitHub Copilot Free | yes | 1 | `.vscode/mcp.json`, type `http`, `headers` |
| Cursor | free tier | 1 | `mcp.json` with `headers` |
| Gemini CLI | yes | 1 | `settings.json` `httpUrl` + `headers` |
| LM Studio | yes | 1 | Runs the model on the person's own computer: **no school data leaves it**. Recommended to privacy-minded schools |
| ChatGPT | **not on Free** (developer mode is paid plans) | 2 | |

Sources: [Claude custom connectors](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp),
[ChatGPT developer mode](https://help.openai.com/en/articles/12584461-developer-mode-and-mcp-connectors).
Free-plan limits change; recheck when writing the setup texts.

## 7. Tools (school endpoint)

Tool descriptions say who the tool is for, so the AI picks well. `tools/list` is computed per request:
a tool whose route needs a permission the person lacks is **not listed**; a tool blocked only by the
school's plan **is listed**, so the AI can relay the upgrade message.

**Built-in**
- `whoami`: name, role(s), school, campus/organization level, plan, which features the plan includes
  and which it does not (with the plan that adds each).
- `search_guide(query)` / `read_guide(section)`: the user guide from `assistant/content/manual.ts`,
  filtered by the same per-section gate Rahbar uses, so a student never gets admin-only sections.
- `list_my_schools`: institutes the user belongs to (5.3).

**Allowlisted routes (initial list; each tool = one GET route, arguments = its query/path params)**

| Who | Tools -> routes |
|---|---|
| Everyone | `my_dashboard` /dashboard, `my_timetable` /me/timetable, `my_attendance` /me/attendance + /me/class-attendance, `my_results` /me/results + /me/exam-results, `my_fees` /me/fees, `my_courses` /me/courses, `my_children` /me/students, `my_homework` /homework/mine, `my_quizzes` /quizzes/mine, `my_learning` /learning/me, `notifications` /communications/notifications, `calendar` /calendar, `message_threads` /messages/threads |
| Staff (by permission) | `list_students` /people/students, `list_staff` /people/staff, `class_detail` /academics/classes/:id, `attendance_summary` /attendance/summary, `class_attendance_report` /class-attendance/report, `staff_attendance` /staff-attendance, `exams` /results/exams, `gradebook` /results/gradebook, `broadsheet` /results/exams/:id/broadsheet, `report_card` /results/exams/:id/report-card/:studentUserId, `courses` /courses, `fee_vouchers` /fees/vouchers, `finance_overview` /finance/overview, `finance_ledger` /finance/ledger, `library_loans` /library/loans, `incidents` /incidents, `requisitions` /requisitions, `members` /members, `campuses` /campuses, `organization` /org, `alumni` /promotions/alumni, `learning_analytics` /learning/analytics/overview |

**Never allowlisted:** exports and file downloads (`*export*`, `/files/:id`), the message stream (SSE),
`/auth/*` except `me`, sign-in history (`/members/:userId/logins`), private student notes and family
details (`/student-tools/...`), quiz banks and answer keys. Also left out: opening one conversation (`/messages/threads/:id`), because it marks the
conversation read, which is a write (found in review 2026-11-30). Adding a route later is a one-line
allowlist entry plus a test.

**Results.** JSON from the route, capped at 50 rows / 30,000 characters with a "showing 50 of N,
narrow your question" note, plus a link to the matching Edura screen.

**Refusals mapped to plain words** (from the route's error code):
- `AUTHZ_PERMISSION_DENIED` -> "Not available for your role. Ask your school administrator."
- `PLAN_FEATURE_NOT_INCLUDED` -> "<Feature> is on the <plan> plan; your school is on <plan>. Ask your
  administrator to upgrade."
- `AUTH_MFA_VERIFICATION_REQUIRED` -> "Reconnect this AI app after signing in with two-step verification."
- `RATE_LIMITED` -> "Too many questions; try again in N seconds."
- unauthenticated / revoked / expired -> MCP 401, so the AI app asks the person to reconnect.

Text written by other people (messages, incident notes) is returned as data, never as instructions;
since nothing can be changed, a prompt-injection attempt in such text has no write path.

## 8. Portal endpoint (platform super-admins)

Runs inside the portal process (`portal-main.ts`), which alone holds the platform database role, at
`POST /portal/mcp`, reached through the hidden `PORTAL_PATH`. Same pattern, own pieces:

- **Staff keys** only (no OAuth): created on a new portal page "AI apps" after the portal's emailed-code
  sign-in; kind `mcp` on the portal's own staff-session table; 30-day idle / 90-day absolute.
- Tools = the portal's GET routes: `quotes`, `quote` (:id), `plan_requests`, `ai_usage`, `settings`.
- A school key is refused by the portal endpoint and a staff key by the school endpoint.
- Not included: cross-school student records (no portal screen shows them). If the owner wants a
  "schools overview" for super-admins, it becomes a portal screen first, then a tool.

## 9. Limits and logging

- New per-connection limiter: 30 tool calls a minute; the existing per-user and per-tenant limiters
  still apply through `app.inject`.
- Every tool call writes an audit row: connection id, user, school, tool name, outcome. No data, no
  question text.
- The `mcp` endpoint's request body is capped (MCP JSON-RPC only, 64 KB).

## 10. User guide (CLAUDE.md rule)

New guide entry "Connect an AI app to Edura" (what it is, the privacy notice, setup per app, removing a
connection, what you can ask, "not available on your plan" answers). No `GATE` entry: everyone signed in.
Rebuild PDF and regenerate `manual.ts` in the same change; re-check renumbered sections in `GATE` and
the positional `qr-`/`gk-` ids in `accuracy.cases.ts`. The portal page is internal: no guide entry.

## 11. Testing

- Unit: every allowlist entry is a GET route that exists and declares access; no export/file/auth route
  is allowlisted; error-code-to-message mapping.
- Integration (real DB, MCP SDK client against the test server):
  - student: `my_results` works, `list_students` is not listed and is refused if called by name;
  - teacher sees own classes only; guardian sees own children only;
  - Basic-plan school: `library_loans` returns the upgrade message;
  - organization owner: `school` argument reaches each own institute, a foreign institute is refused;
  - revoked, expired, deactivated-user keys -> 401; password change removes keys;
  - `mcp` token as a browser cookie -> refused; `web` cookie token as a Bearer -> refused;
  - no route can be written through MCP (forced POST via inject is refused);
  - portal key on school endpoint and school key on portal endpoint -> refused.
- Manual: VS Code Copilot Free and LM Studio against a local server.

## 12. Phases

1. **Phase 1 (this spec's first plan):** `sessions.kind/label` migration, resolver + `AuthGuard` changes,
   MCP module + allowlist + built-in tools, Connected AI apps screen + routes, portal endpoint + staff
   keys + portal page, guide entry, tests.
2. **Phase 2 (own plan):** OAuth 2.1 authorization server + consent page, so Claude web/mobile and
   ChatGPT can connect with a button.
3. **Launch (owner):** Domain day (stable URL), then announce.

## 13. Out of scope

Actions/writes of any kind; a per-school or per-role on/off switch (owner declined); cross-school
student records for super-admins; Rahbar changes (Rahbar keeps working as today).
