# Student store, quotes and the internal portal

Status: decided by the owner on 2026-11-09. Supersedes the cart/quote/platform parts of
`2026-11-06-public-site-signup-people-quotes-design.md` §7 where they differ.

## Decisions

| # | Decision |
| - | -------- |
| Q1 | Schools buy student places through a **Student Store**: choose how many students, fill one enrolment form per student (more or fewer can be added before posting and afterwards), post a **quote**. The price follows the number of filled forms. |
| Q2 | Any administrator who may add students (`people:manage`) can post a quote for their campus. A quote posted by a non-owner goes to the **super admin (owner)** first; the owner forwards it to Edura or returns it with a reason. The owner's own quotes go straight to Edura. |
| Q3 | Student and guardian accounts are created when the quote is posted, as **pending payment** (same rules as Add student: usernames and emails are checked immediately). Approval in the internal portal activates them. Removing a student from a quote, or deleting the quote, deletes those pending accounts. |
| Q4 | A quote can be edited (students added or removed) or deleted until Edura approves it. Any edit re-prices it and sends it back through approval (to the owner, or straight to Edura when the owner edits). Approved quotes are locked. |
| Q5 | Price per student: PKR 20 enrolment + the monthly PKR 30 prorated by day for the rest of the month (`subscription-model.md` §4A), worked out on the day the quote is posted or last edited (Asia/Karachi). |
| Q6 | The **internal portal** is reached at a hidden web address (`PORTAL_PATH`, never linked). Only platform staff accounts can sign in: created by a server command (no sign-up), password + authenticator code, 8-hour sessions. |
| Q7 | The portal API is a **separate process** (`portal-main`, `127.0.0.1:4100`) and the only one holding the platform database role; the school-facing API still never does. The web app forwards the hidden path to it. Every portal action is written to `platform_audit_log`. |

## Statuses

`awaiting_owner` → (owner forwards) → `submitted` → (Edura approves) → `approved` (locked).
Owner or Edura can return a quote (`returned`, with a reason); editing it posts it again.

## Portal

Quotes list (filter by status) and detail; **Approve** (payment reference, note) activates the
students and their guardians; **Return** (reason); **Delete**. Settings: payment contact,
instructions and QR image, shown to schools on their quotes.
