# Inbox: messaging rules, message a role, and super-admin review

Owner request 2026-11-25. Design approved in chat the same day ("do it what is best"). Branch
`feat/inbox` from `main`.

## 1. What the owner asked for

- An Inbox icon in the top bar, right of the notification bell.
- Who may message whom:
  - super admin: any member, or a whole role;
  - admin: every role in their campus, and the super admin;
  - teacher: the admin of their campus, their students and those students' guardians;
  - student / guardian: only the teachers of their own (or their child's) courses.
- Every chat is kept. The super admin can filter and read anyone's chats.
- Ask Edura search over chats: **deferred**. Owner: "keep chat record, we will use LLM later".
  Ask Edura stays rule-based for now; the records and the review search are what a later LLM
  feature reads.
- Owner decisions: show a notice that chats are kept and may be reviewed; old chats the new rules
  forbid stay readable but become read-only; build on a new branch from `main`.

## 2. Who counts as what

Worked out from permissions and role scopes, so custom roles behave sensibly:

| Term | Meaning |
|---|---|
| Super admin | holds `settings:manage` (the Owner by default) |
| Admin | holds `people:manage`; their campuses are the `membership_roles.campus_id` of those roles (NULL = every campus) |
| Staff campus | campus of any non-student/guardian role (NULL = every campus) |
| Student campus | `students.campus_id`; a guardian's campuses are their children's |

The Owner's role is organization-wide, so the Owner is also an admin of every campus. A teacher can
therefore message the Owner, which a one-campus school with no separate administrator needs.

## 3. Rules

**Start a chat** (`may(me, them)`):
- super admin: anyone in the organization;
- admin: any super admin, and anyone with a campus in common with their admin campuses;
- any staff: any admin of one of their staff campuses; students enrolled in a course they teach;
  guardians of those students (so "other staff" such as an accountant reach only their admins);
- student: the teachers of their courses; guardian: the teachers of their children's courses.

**Reply** in an existing chat: allowed when either person may start it with the other
(`may(a,b) or may(b,a)`). A student can answer the Owner but cannot start that chat.

**Old chats** that neither direction allows (for example teacher to teacher, which the old rules
allowed) stay readable; the chat says so and has no message box. The server refuses a send.

All three uses (the check, the "New message" picker, and messaging a role) are built from one SQL
predicate, so they cannot disagree.

## 4. Message a whole role

Super admin: any role, optionally one campus. Admin: a role, inside one of their campuses (default:
all of them). The server picks active members of the role in those campuses that `may` allows,
writes the message into a separate private 1:1 chat with each (creating it if needed) and sends one
notification each, in one transaction. Replies stay private.

## 5. Inbox icon and notice

- Chat icon right of the bell with the unread message count (`GET /messages/unread`), refreshed on
  every navigation; it opens `/messages`.
- The Messages page and every chat show: "Messages are kept and may be reviewed by your school's
  administration."

## 6. Records and review

- Messages cannot be edited or deleted: `UPDATE`/`DELETE` on `dm_messages` and `dm_threads` are
  revoked from the application role, so not even a bug can change the record.
- The participant-only database rule stays for writing. Reading is widened only inside a request
  where the server has set `app.dm_review = on`, which only the review endpoints do, after the
  `settings:manage` check.
- **Messages → Review chats** (`/messages/review`, `settings:manage`): every conversation in the
  organization, filtered by person (name), role, campus, date range and words in a message. Opening
  one shows the whole chat read-only and does not mark it read for its participants.
- Every review search (with its filters) and every chat opened is written to the audit log
  (`messages.review.search`, `messages.review.open`).

## 7. Delivery

- Migration `0035_m27_inbox_review.sql`. Local `feat/play-and-learn` already has an uncommitted
  `0035`/`0036`/`0037`; whichever merges second renumbers.
- Tests in `backend/test/messages.test.ts`: rule pairs allowed and refused (including campus admin
  on a second campus), reply-only, read-only old chats, role messages reach exactly the right people,
  review refused to admins and teachers, review audited, database: review mode reads but still
  cannot write, nobody can update or delete a message.

## 8. User guide entries (to add to `docs/user-guide/build.py` when the guide reaches `main`)

The guide source is not on `main` yet, so the entries are kept here.

**Messages: who you can write to.** Open Messages from the chat icon at the top right (next to the
bell) or from People → Messages. The red number is how many messages you have not read. Use New
message to choose someone. You only see the people you may write to:
- the super admin (Owner) can write to anyone;
- an administrator can write to everyone in their campus and to the Owner;
- a teacher can write to their campus administrator, their students and their students' parents;
- students and parents can write to the teachers of their courses.
Anyone can reply to a message they receive. Messages cannot be edited or deleted. They are kept and
may be reviewed by the school's administration.

**Message everyone with a role.** Owner and administrators: in New message choose "Everyone with a
role", pick the role (and campus), write the message and send. Each person gets it as their own
private chat, so replies come back only to you.

**A chat you can no longer write in.** If the rules no longer allow two people to write to each other
(for example a student left the course), the chat stays readable but has no message box.

**Review chats (Owner).** Messages → Review chats lists every conversation in the organization.
Filter by name, role, campus, dates or words in a message, then open a chat to read it. Opening a
chat does not mark it read for the people in it. Every search and every chat you open is recorded in
the audit log.

Quick reference: "Review other people's chats" → Owner only (`settings:manage`).
GATE: the Review chats section → `settings:manage`.
