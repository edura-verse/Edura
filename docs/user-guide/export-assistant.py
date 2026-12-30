"""Turns the user guide content in build.py into the assistant's knowledge base:
backend/src/modules/assistant/content/manual.ts. Run: python3 docs/user-guide/export-assistant.py
build.py is only read. Access per section is set in GATE below; owners hold every permission so they see all of it."""
import html, json, re, sys
from pathlib import Path

HERE = Path(__file__).parent
OUT = HERE.parent.parent / "backend/src/modules/assistant/content/manual.ts"
src = (HERE / "build.py").read_text().split("# ---------------------------------------------------------------- template")[0]
CAP = []  # every table() call in the guide: (head, rows)
g2 = {"__name__": "x", "__file__": str(HERE / "build.py"), "CAP": CAP}
src2 = src.replace("def table(head, rows, cls=\"\"):", "def table(head, rows, cls=\"\"):\n    CAP.append((head, rows))", 1)
exec(src2, g2)

def clean(s):
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", "", (s or "").replace("&rarr;", "→")))).strip()

# section -> gate. perm = staff permission, role = 'student' | 'guardian', None = anyone.
P = lambda p: {"perm": p}
R = lambda r: {"role": r}
GATE = {
 # 5. Owner and administrator: running the organization
 "5.2": P("settings:read"),  # Organization settings
 "5.3": P("settings:read"),  # Branding and your organization's web address
 "5.4": P("campuses:manage"),  # Campuses and campus administrators
 "5.5": P("settings:read"),  # Upgrade or change your plan
 "5.6": P("people:manage"),  # Enrol students and pay: Student Store and quotes
 "5.7": P("audit:read"),  # Audit log
 "5.8": P("billing:manage"),  # Organization: several schools, academies or colleges
 "5.9": P("billing:manage"),  # Where families pay: bank accounts and payment notes
 "5.10": P("settings:manage"),  # Campus location, Wi-Fi and hours
 "5.11": P("settings:manage"),  # Custom fields
 "5.12": P("integrations:manage"),  # Integrations: API keys
 "5.13": P("integrations:manage"),  # Integrations: reading data with the API
 "5.14": P("integrations:manage"),  # Integrations: webhooks
 # 6. People: students, staff and roles
 "6.1": P("people:manage"),  # Add teachers and staff
 "6.2": P("people:manage"),  # Add a student
 "6.3": P("people:manage"),  # Import many students or staff from a PDF or spreadsheet
 "6.4": P("people:manage"),  # Export, bulk archive and restore
 "6.5": P("people:read"),  # Student profile, family and notes
 "6.6": P("members:read"),  # Users and roles
 "6.7": P("roles:read"),  # Roles and permissions
 "6.8": P("people:read"),  # Staff attendance
 "6.9": P("people:manage"),  # Archive and restore accounts
 "6.10": P("people:read"),  # Alumni
 "6.12": P("faces:manage"),  # Face re-scan and face data
 "6.13": P("letters:issue"),  # Letters
 "6.14": P("letters:manage"),  # Letter templates
 "6.15": P("hr:read"),  # HR dashboard
 "6.16": P("hr:read"),  # Staff directory
 "6.17": P("hr:read"),  # A staff member's HR record
 "6.18": P("hr:manage"),  # Staff exit and clearance
 "6.19": P("hr:manage"),  # Leave types and balances
 "6.20": R("staff"),  # My Leave
 "6.21": P("leave:approve"),  # Leave applications
 "6.22": P("leave:approve"),  # Leave calendar and reports
 "6.23": P("appraisals:manage"),  # Appraisal cycles
 "6.24": R("staff"),  # My Appraisals
 "6.25": R("staff"),  # My HR record
 "6.26": P("billing:manage"),  # Contact changes (billing:manage is the Owner's alone)
 # 7. Academics
 "7.1": P("academics:read"),  # Academic periods (sessions and terms)
 "7.2": P("academics:read"),  # Sections, classes and rooms
 "7.3": P("academics:read"),  # Put students into classes
 "7.5": P("academics:manage"),  # Scheduling setup (for the Timetable Generator)
 "7.6": P("academics:manage"),  # Make a timetable automatically
 "7.7": P("academics:manage"),  # Check, approve and publish a timetable version
 "7.9": P("academics:manage"),  # Promotions
 "7.10": P("library:read"),  # Library
 "7.12": P("attendance:mark"),  # Phones on campus
 # 8. Finance and fees
 "8.1": P("finance:read"),  # Fee structures
 "8.2": P("fees:manage"),  # Generate fee vouchers
 "8.3": P("fees:manage"),  # Extra charges on a voucher
 "8.4": P("fees:manage"),  # Record a payment and print a receipt
 "8.5": P("finance:read"),  # Fee adjustments
 "8.6": P("fees:manage"),  # Late fees
 "8.7": P("comms:send"),  # Fee reminders
 "8.8": P("finance:read"),  # Fee collectors
 "8.9": P("finance:read"),  # Income and expenses
 "8.10": P("finance:read"),  # Financial overview
 "8.11": P("fees:read"),  # Student fee record
 "8.12": P("fees:read"),  # Fee voucher PDF
 "8.13": P("fees:read"),  # Fee heads
 "8.14": P("fees:read"),  # Concessions and scholarships
 "8.15": P("fees:manage"),  # Split a voucher into installments
 "8.16": P("finance:read"),  # Refunds and large reductions (approvals)
 "8.17": P("fees:manage"),  # Collect from a student
 "8.18": P("fees:read"),  # Receipts
 "8.19": P("finance:read"),  # Defaulters
 "8.20": P("finance:read"),  # Finance reports
 "8.21": P("finance:read"),  # Bank reconciliation
 "8.22": P("settings:manage"),  # Online payments
 # 9. Exams and results
 "9.1": P("results:read"),  # Report settings and grading scale
 "9.2": P("results:read"),  # Create an exam and enter marks
 "9.3": P("results:read"),  # Write an exam paper
 "9.4": P("papers:review"),  # Assign and review exam papers
 "9.5": P("results:read"),  # Review, approve and publish
 "9.6": P("results:read"),  # Broadsheet and gradebook
 "9.7": P("results:read"),  # Report cards
 "9.8": P("results:read"),  # Teacher remarks and comment bank
 "9.9": P("results:read"),  # Aptitude ratings
 "9.10": P("results:read"),  # Certificates
 "9.11": P("results:manage"),  # Certificate designs
 "9.12": P("results:read"),  # Class leaderboard
 "9.13": P("results:manage"),  # Schedule exams for many classes at once
 # 10. Teacher portal
 "10.1": P("attendance:read"),  # Mark class attendance
 "10.2": P("attendance:read"),  # Course attendance
 "10.3": P("academics:read"),  # Your timetable
 "10.4": P("courses:read"),  # Courses and enrolment
 "10.5": P("courses:read"),  # Build course content: chapters and lessons
 "10.6": P("assessments:read"),  # Create an online quiz
 "10.7": P("assessments:read"),  # Mark answers and publish quiz results
 "10.8": P("assessments:read"),  # Quiz analytics
 "10.9": P("assessments:read"),  # Assignments and marks-only records
 "10.10": P("assessments:read"),  # Pathways and certificates
 "10.11": P("assessments:read"),  # Course discussions
 "10.12": P("assessments:read"),  # Learning analytics, points and awards
 "10.13": P("meetings:host"),  # Live meetings: teach a class online
 "10.14": P("meetings:host"),  # The meeting whiteboard
 "10.15": P("meetings:host"),  # Record a meeting, with live subtitles
 # 11. Student portal
 "11.1": R("student"),  # Sign in as a student
 "11.2": R("student"),  # My learning
 "11.3": R("student"),  # Take a quiz
 "11.4": R("student"),  # Submit homework
 "11.5": R("student"),  # Revision
 "11.6": R("student"),  # My pathways and certificates
 "11.7": R("student"),  # Points, streaks, badges and leaderboard
 "11.8": R("student"),  # Play & Learn games
 "11.9": R("student"),  # Timetable, attendance, results and fees
 "11.10": R("student"),  # Discussions and messages
 "11.11": R("student"),  # Phone use in class hours
 "11.12": R("student"),  # My certificates
 "11.13": R("student"),  # My place in my class
 "11.14": R("student"),  # Join a live class
 "11.15": R("student"),  # Watch a class recording
 "11.16": R("student"),  # My exam dates
 # 12. Guardian portal
 "12.1": R("guardian"),  # Sign in as a guardian
 "12.2": R("guardian"),  # My children's progress
 "12.3": R("guardian"),  # Attendance and absence alerts
 "12.4": R("guardian"),  # Results and report cards
 "12.5": R("guardian"),  # Fees and receipts
 "12.6": R("guardian"),  # Homework, timetable and courses
 "12.7": R("guardian"),  # Message your child's teachers
 "12.8": R("guardian"),  # Your child's certificates and class place
 "12.9": R("guardian"),  # Your child's exam dates
 # 13. Communication and daily operations
 "13.3": P("comms:send"),  # Announcements
 "13.4": P("incidents:report"),  # Incidents
 "13.5": P("requisitions:request"),  # Requisitions (supply requests)
 "13.6": R("staff"),  # Approvals
 "13.7": P("approvals:manage"),  # Approval Rules
 "13.8": P("settings:manage"),  # Background Tasks
 "13.9": P("comms:send"),  # Compose a message (Communications hub)
 "13.10": P("comms:send"),  # Message templates
 "13.11": P("comms:send"),  # Campaigns and the delivery report
 "13.12": P("comms:send"),  # Scheduled messages
 "13.13": P("comms:configure"),  # Provider settings and automatic messages
 # 14. Payroll and salaries
 "14.1": P("payroll:read"),  # Payroll dashboard
 "14.2": P("payroll:read"),  # Salary components
 "14.3": P("payroll:read"),  # Salary structures
 "14.4": P("payroll:read"),  # Salary profiles and pay history
 "14.5": P("payroll:read"),  # Income tax tables and payroll settings
 "14.6": P("payroll:read"),  # Loans and advances
 "14.7": P("payroll:manage"),  # Run payroll for a month
 "14.8": P("payroll:approve"),  # Approve and lock a payroll run
 "14.9": P("payroll:manage"),  # Pay the staff: bank file and register
 "14.10": P("payroll:manage"),  # Correct a locked run: adjustment run
 "14.11": P("payroll:read"),  # Payslips
 "14.12": P("payroll:read"),  # Payroll reports
 "14.13": R("staff"),  # My payslips
 # 15. Admissions: from first enquiry to enrolment
 "15.1": P("admissions:read"),  # Admissions dashboard
 "15.2": P("admissions:read"),  # Enquiries list
 "15.3": P("admissions:manage"),  # Add an enquiry
 "15.4": P("admissions:read"),  # One enquiry: notes, calls, assessment and documents
 "15.5": P("admissions:read"),  # Pipeline board
 "15.6": P("admissions:read"),  # Follow-ups
 "15.7": P("admissions:manage"),  # Approve or reject, then enrol as a student
 "15.8": P("admissions:read"),  # Application Review
 "15.9": P("admissions:read"),  # Admission settings
 "15.10": P("admissions:read"),  # Public enquiry form
 "15.11": P("admissions:manage"),  # Possible duplicates and merging
 "15.12": R("guardian"),  # Application Status (guardians)
 # 16. Inventory and assets
 "16.1": P("inventory:read"),  # Item catalog and store places
 "16.2": P("inventory:read"),  # Stock levels and stock count
 "16.3": P("inventory:manage"),  # Receive, issue and transfer stock
 "16.4": P("inventory:read"),  # Suppliers and purchase orders
 "16.5": P("inventory:read"),  # Asset register, assign and return
 "16.6": P("inventory:read"),  # Asset labels and the phone app
 "16.7": P("inventory:manage"),  # Maintenance, write-offs and disposal
 "16.8": P("inventory:read"),  # Inventory reports
 "16.9": P("inventory:read"),  # Inventory settings
 "16.10": R("staff"),  # My Assets
 # 17. AI teacher tools
 "17.1": P("ai:use"),  # AI Dashboard
 "17.2": P("ai:use"),  # Lesson Planner
 "17.3": P("ai:use"),  # Worksheet Generator
 "17.4": P("ai:use"),  # Academic Assistant
 "17.5": P("ai:use"),  # Saved Generations
 "17.6": P("results:read"),  # Exam Builder: questions from the bank and from AI
 "17.7": P("ai:use"),  # Template Library
 "17.8": P("settings:manage"),  # AI Settings
 "17.9": P("settings:manage"),  # Usage Analytics
 # 18. Head office and reports
 "18.3": P("org:reports"),  # Organization Dashboard
 "18.4": P("org:reports"),  # Campus Comparison
 "18.5": P("org:reports"),  # Shared Library
 "18.6": P("org:reports"),  # Organization defaults
 "18.7": P("org:reports"),  # Franchise billing
}
entries, seen = [], set()
def add(id_, gate, asks, title, lines):
    if id_ in seen: raise SystemExit(f"duplicate {id_}")
    seen.add(id_)
    entries.append({"id": id_, **gate, "title": title, "asks": [a for a in dict.fromkeys(asks) if a], "lines": [l for l in lines if l]})

for ci, ch in enumerate(g2["CHAPTERS"], 1):
    n = 0
    for it in ch["items"]:
        if it["kind"] == "feature":
            n += 1; sec = f"{ci}.{n}"
            title, what = clean(it["title"]), clean(it["what"])
            sentences = [s for s in re.split(r"(?<=[.!?]) ", what) if s]
            add(f"m{sec}", GATE.get(sec, {}), [title, clean(it["menu"]), *sentences],
                title, [f"Where: {clean(it['menu'])}", what, *[f"{i}. {clean(s)}" for i, s in enumerate(it["steps"], 1)],
                        clean(it["benefit"]), f"Tip: {clean(it['tip'])}" if it.get("tip") else ""])
        else:
            for m in re.finditer(r'<div class="qa"><b>(.*?)</b><p>(.*?)</p></div>', it["html"], re.S):
                q = clean(m.group(1)); add(f"faq{len(entries)}", {}, [q], q, [clean(m.group(2))])

# quick-reference rows the word match gets wrong
QR_GATE = {"Buy items for an approved request": "inventory:manage", "Count the stock": "inventory:manage", "Give equipment to a teacher": "inventory:manage", "See what equipment I hold": "requisitions:request", "Print asset labels": "inventory:read",  # os-s8
           "Record a class": "meetings:host", "Set homework": "homework:manage", "Reset someone's password": "people:manage", "Request supplies": "requisitions:request",
           "Announce a holiday": "academics:manage", "Build the timetable": "academics:manage", "Create a class": "academics:manage",
           "Start a new academic year": "academics:manage", "Promote all classes at year end": "academics:manage",
           "Hold a student back a year": "academics:manage", "See past students": "people:read",
           "Give students certificates": "results:enter", "Use our own certificate design": "results:manage",
           "See who leads a class": "results:read",
           "Teach a class online": "meetings:host",
           "Check who changed something": "audit:read", "Issue a leaving or character certificate": "letters:issue",
           "Change the wording of a letter": "letters:manage", "Add my own details to student or staff profiles": "settings:manage",
           "Connect another system with an API key": "integrations:manage",
           "Set the bank account or payment note on fee vouchers": "billing:manage", "Send a message to chosen families or staff": "comms:send", "Connect email, WhatsApp or SMS": "comms:configure",  # os-s6
           "Compare my campuses": "org:reports", "Send a policy or letter template to every institute": "org:reports", "Bill a franchise institute": "org:reports",  # os-s10
           "Get told when a student or payment is added": "integrations:manage",
           # os-s2, os-s4, os-s7, os-s9, os-s1
           "Split a voucher into installments": "fees:manage", "Give a student a scholarship or discount": "fees:read", "Refund a family": "finance:read",
           "Take one payment for several vouchers": "fees:manage", "See who has not paid": "finance:read", "Match the bank statement to payments": "finance:read",
           "Make the timetable automatically": "academics:manage", "Run payroll for the month": "payroll:manage",
           "Draft a lesson plan with AI": "ai:use", "Make a worksheet with an answer key": "ai:use", "Add questions to an exam paper": "results:read",
           "Limit or switch off the AI tools": "settings:manage", "Change who approves a kind of request": "approvals:manage",
           "Try a failed background task again": "settings:manage",
           # os-s3
           "Approve or reject leave": "leave:approve", "See who is on leave today": "leave:approve", "Run a staff appraisal": "appraisals:manage",
           "Record a contract or probation end": "hr:manage", "Let a staff member leave properly": "hr:manage",
           "Import a list of books": "library:manage", "Change my own name or sign-in email": "settings:manage",
           "Record an admission enquiry": "admissions:manage", "See whom to call today": "admissions:read", "Enrol an approved child": "admissions:manage"}
QR_STAFF = {"Send one message to a whole class", "Apply for leave", "Rate myself in an appraisal", "See my own HR documents", "See my payslip"}  # os-s3: any staff member
QR_OPEN = {"Stop email, WhatsApp or SMS messages to me"}  # os-s6: everyone signed in
WORDS = lambda x: set(re.findall(r"[a-z]{3,}", x.lower())) - {"the", "and", "new", "add", "set", "see", "open"}
def best_gate(text):
    best, gate = 0, {"role": "staff"}
    for e in entries:
        if not e["id"].startswith("m") or not ("perm" in e):
            continue
        a, b = WORDS(text), WORDS(e["title"] + " " + e["lines"][0])
        score = len(a & b) / (len(a | b) or 1)
        if score > best: best, gate = score, {"perm": e["perm"]}
    return gate if best >= 0.15 else {"role": "staff"}

for head, rows in CAP:
    if head[0] == "Word":  # glossary
        for w, d in rows:
            w, d = clean(w), clean(d)
            add(f"gl-{re.sub(r'[^a-z]+', '-', w.lower())}", {}, [f"what is {w}", f"{w} meaning", f"explain {w}", w], w, [d])
    elif head[0] == "I want to...":  # quick reference: (task, path, who)
        for t, path, who in rows:
            t, path, who = clean(t), clean(path), clean(who)
            w = who.lower()  # a family-only task is gated by portal; a staff task inherits the gate of the feature it points at
            fam = "family" if "student" in w and "guardian" in w else w if w in ("student", "guardian") else None
            gate = {} if t in QR_OPEN else {"role": fam} if fam else {"role": "staff"} if t in QR_STAFF else {"perm": QR_GATE[t]} if t in QR_GATE else best_gate(path + " " + t)
            add(f"qr-{len(entries)}", gate, [t, f"how do I {t.lower()}"], t, [f"Go to: {path}", f"Usually done by: {who}"])
    elif head[0] == "Type":  # quiz question types: (type, student does, marked by)
        add("gl-question-types", {"perm": "assessments:read"}, ["question types", "what types of questions can a quiz have", "quiz question types", "kinds of quiz questions"],
            "Quiz question types", [f"{clean(t)}: the student {clean(d)}. Marked by {clean(m)}." for t, d, m in rows])
    elif head[0] == "Placeholder":  # letter template placeholders: (placeholder, what Edura puts there)
        add("gl-letter-placeholders", {"perm": "letters:manage"}, ["letter template placeholders", "what placeholders can I use in a letter", "letter placeholders", "what can I write in a letter template"],
            "Letter template placeholders", [f"{clean(p)}: {clean(w)}" for p, w in rows])
    elif head[0] == "Address":  # public API lists: (address, what it returns, filters)
        add("gl-public-api", {"perm": "integrations:manage"}, ["API addresses", "which lists does the Edura API have", "what can the public API return", "API endpoints"],
            "Public API addresses", [f"{clean(a)}: {clean(w)}. Filters: {clean(f)}." for a, w, f in rows])
    elif head[0] == "Topic":  # good to know
        for t, d in rows:
            t, d = clean(t), clean(d); add(f"gk-{len(entries)}", {}, [t], t, [d])

body = "\n".join("  " + json.dumps(e, ensure_ascii=False) + "," for e in entries)
OUT.write_text(f"""// GENERATED from docs/user-guide/build.py by docs/user-guide/export-assistant.py. Do not edit by hand:
// change the guide, then run the script. `perm`/`role` decide who may be answered from an entry
// (owners hold every permission, so they get all of it; no gate = anyone signed in).
import type {{ Permission }} from '../../../platform/authz/permissions.js';

export interface Manual {{
  id: string;
  perm?: Permission;
  role?: 'student' | 'guardian' | 'family' | 'staff';
  title: string;
  /** Sample questions the search matches against (never the long answer text). */
  asks: string[];
  lines: string[];
}}

export const MANUAL: Manual[] = [
{body}
];
""")
# The search box's Features group: each guide feature that opens somewhere, with its menu path.
FEATURES_OUT = HERE.parent.parent / "frontend/web/app/(app)/features.ts"
LINKS = g2["LINKS"]
features, titles = [], set()
for ci, ch in enumerate(g2["CHAPTERS"], 1):
    n = 0
    for it in ch["items"]:
        if it["kind"] != "feature":
            continue
        n += 1; sec = f"{ci}.{n}"; title = clean(it["title"]); titles.add(title)
        if title in LINKS:
            what = clean(it["what"])
            features.append({"title": title, "path": clean(it["menu"]), "href": LINKS[title], **GATE.get(sec, {}),
                             "about": re.split(r"(?<=[.!?]) ", what)[0]})
stale = set(LINKS) - titles
if stale: raise SystemExit(f"LINKS names features that are not in the guide: {sorted(stale)}")
FEATURES_OUT.write_text(f"""// GENERATED from docs/user-guide/build.py (LINKS) by docs/user-guide/export-assistant.py. Do not
// edit by hand. The search box lists a feature only when its page is in the person's menu and they
// hold `perm` / have `role` (the same gates Rahbar uses).
export interface Feature {{
  title: string;
  /** How to get there through the menus, as the user guide says it. */
  path: string;
  href: string;
  perm?: string;
  role?: 'student' | 'guardian' | 'staff';
  /** The guide's first sentence about it, so searching what it does finds it too. */
  about: string;
}}

export const FEATURES: Feature[] = [
""" + "\n".join("  " + json.dumps(f, ensure_ascii=False) + "," for f in features) + "\n];\n")

import subprocess
for out in (OUT, FEATURES_OUT):
    subprocess.run(["npx", "biome", "format", "--write", str(out)], cwd=HERE.parent.parent, capture_output=True)  # repo style
print(len(entries), "entries ->", OUT)
print(len(features), "features ->", FEATURES_OUT)
