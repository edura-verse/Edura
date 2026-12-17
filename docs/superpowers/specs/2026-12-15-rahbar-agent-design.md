# Rahbar agent: answers from records and confirmed actions, with Gemini

Owner request (2026-12-15): Rahbar should be able to create students and take other actions in Edura, and get smarter by using Gemini.

## Owner decisions

These were made on 2026-12-15.

| Question | Decision |
|---|---|
| What may Gemini see? | Records, with people coded. It sees the same data as the MCP tools, after the MCP privacy layer: people become `P-…` codes, and tools marked `panel` or `totals` send only summaries. Edura puts the names back before the person sees the answer. |
| How do changes happen? | Through a confirm card. The model only proposes. The person checks the values, edits them if needed and presses Confirm. Nothing changes until then. |
| How much in the first release? | About 20 common actions (15 shipped, see below). Anything else is answered with a link to its screen. |
| Where? | A new worktree, `feat/rahbar-agent`, from main. |

This replaces the 2026-11-23 rule that the model sees no school records. The rule that it never writes data still holds.

## Flow

1. `POST /assistant/ask` takes `{text, earlier}`. `earlier` holds the person's own last 4 questions. Rahbar's earlier answers are never sent, because they contain real names.
2. If AI is on, `RahbarAgent.answer` (`backend/src/modules/assistant/agent.ts`) runs a loop of up to 5 model calls. Each call must return one JSON object:
   - `{"tool", "args"}`: one of the MCP read tools, run by `SchoolTools.forRequest(token, auth, ip, web = true)`. That replays the GET route with the person's own browser session, without the MCP gate header, and the privacy policy is applied before the model sees the result.
   - `{"action", "values"}`: the reply becomes a card (`Reply.kind = 'action'`). Person codes turn back into user IDs. Choice fields are filled from GET routes read with the person's session; those choices go to the person and never to the model.
   - `{"answer", "link"}`: codes are swapped for names and the answer is shown.
3. Anything else falls back to the existing engine, unchanged. That covers a reply that is not JSON, AI being off, a limit being reached, a provider failure, or running out of steps.
4. `POST /assistant/act` takes `{action, values}` and runs the action's own route in-process as the person. AuthGuard, permission, plan feature, campus, write rate limits and the route's zod validation all apply, exactly as on the screen. The route's own error code is passed back. Selected response values, such as temporary passwords and receipt numbers, are shown once.

## Actions (`actions.ts`)

The first release has 15 actions:

- add student
- add teacher
- add staff member
- edit a student's profile
- create class
- create course
- set homework
- collect a fee
- create a fee voucher
- send an announcement
- send a message
- add an admission enquiry
- apply for leave
- decide on leave

`permission` and `staff` only hide actions from people who could not use them; the route still decides. A test checks that every action route and every choice-list route exists.

Left out on purpose:

- **Deletes.**
- **Marking attendance.** It needs one row per student; the card links to the register instead.
- **Exams and remarks.** They need a session, a term and a list of papers.
- **Enrolling students in a class.** It needs a list of students.

## Safety

- The model cannot write anything. Every write is a click by a person on a card that shows exactly what will be sent.
- That also neutralises prompt injection from record text.
- There is no signed card token: the person could send the same request from the screen, and `/act` runs it with their own session.
- Rate limits: the assistant limiter on `/ask` and `/act`, then the normal per-user write limits.
- Audit: `assistant.asked` records `ai: 'agent'` and the proposed action. Reads are logged as `assistant.tool_called`. The write itself is audited by its route.

## Not done (later)

- More actions.
- Multi-select fields, such as several students for one voucher.
- A server-side conversation memory, so the model could see its own earlier coded answers.
