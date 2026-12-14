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
 "5.2": P("settings:read"), "5.3": P("settings:read"), "5.4": P("campuses:manage"), "5.5": P("settings:read"), "5.6": P("people:manage"), "5.7": P("audit:read"), "5.8": P("billing:manage"), "5.9": P("billing:manage"),
 "5.10": P("settings:manage"), "5.11": P("settings:manage"), "5.12": P("integrations:manage"), "5.13": P("integrations:manage"), "5.14": P("integrations:manage"),
 "6.1": P("people:manage"), "6.2": P("people:manage"), "6.3": P("people:manage"), "6.4": P("people:manage"), "6.5": P("people:read"),
 "6.6": P("members:read"), "6.7": P("roles:read"), "6.8": P("people:read"), "6.9": P("people:manage"), "6.10": P("people:read"), "6.12": P("faces:manage"), "6.13": P("letters:issue"), "6.14": P("letters:manage"),
 "7.1": P("academics:read"), "7.2": P("academics:read"), "7.3": P("academics:read"), "7.4": P("academics:manage"), "7.7": P("academics:manage"), "7.8": P("library:read"), "7.10": P("attendance:mark"),
 "8.1": P("finance:read"), "8.2": P("fees:manage"), "8.3": P("fees:manage"), "8.4": P("fees:manage"), "8.5": P("finance:read"), "8.6": P("fees:manage"),
 "8.7": P("comms:send"), "8.8": P("finance:read"), "8.9": P("finance:read"), "8.10": P("finance:read"), "8.11": P("fees:read"), "8.12": P("fees:read"),
 "9.1": P("results:read"), "9.2": P("results:read"), "9.3": P("results:read"), "9.4": P("papers:review"), "9.5": P("results:read"), "9.6": P("results:read"), "9.7": P("results:read"),
 "9.8": P("results:read"), "9.9": P("results:read"), "9.10": P("results:read"), "9.11": P("results:manage"), "9.12": P("results:read"),
 "10.1": P("attendance:read"), "10.2": P("attendance:read"), "10.3": P("academics:read"), "10.4": P("courses:read"), "10.5": P("courses:read"),
 **{f"10.{i}": P("assessments:read") for i in range(6, 14)},
 "10.14": P("meetings:host"), "10.15": P("meetings:host"), "10.16": P("meetings:host"),
 **{f"11.{i}": R("student") for i in range(1, 17)},
 **{f"12.{i}": R("guardian") for i in range(1, 9)},
 "13.3": P("comms:send"), "13.4": P("incidents:report"), "13.5": P("requisitions:request"),
 "13.7": P("approvals:manage"), "13.8": P("settings:manage"),  # os-s1 (13.6 Approvals: any staff, ungated)
 # os-s3: HR (My Leave, My Appraisals, My HR record are for any staff: no gate)
 "6.15": P("hr:read"), "6.16": P("hr:read"), "6.17": P("hr:read"), "6.18": P("hr:manage"), "6.19": P("hr:manage"),
 "6.21": P("leave:approve"), "6.22": P("leave:approve"), "6.23": P("appraisals:manage"),
 # os-s5: Admissions chapter ("Admissions: from first enquiry to enrolment")
 "14.1": P("admissions:read"), "14.2": P("admissions:read"), "14.3": P("admissions:manage"), "14.4": P("admissions:read"), "14.5": P("admissions:read"), "14.6": P("admissions:read"),
 "14.7": P("admissions:manage"), "14.8": P("admissions:read"), "14.9": P("admissions:read"), "14.10": P("admissions:read"), "14.11": P("admissions:manage"), "14.12": R("guardian"),
 # os-s6: Communications hub (13.6 Compose, 13.7 Message templates, 13.8 Campaigns and the delivery report, 13.9 Scheduled messages, 13.10 Provider settings, 13.11 Notification preferences = everyone)
 "13.6": P("comms:send"), "13.7": P("comms:send"), "13.8": P("comms:send"), "13.9": P("comms:send"), "13.10": P("comms:configure"),
#RENUMBER  # os-s8 (chapter 14, Inventory and assets): 14.1 Item catalog, 14.2 Stock levels and count, 14.3 Receive/issue/transfer,
#RENUMBER  # 14.4 Suppliers and purchase orders, 14.5 Asset register, 14.6 Asset labels, 14.7 Maintenance and write-offs,
#RENUMBER  # 14.8 Inventory reports, 14.9 Inventory settings, 14.10 My Assets
#RENUMBER  "14.1": P("inventory:read"), "14.2": P("inventory:read"), "14.3": P("inventory:manage"), "14.4": P("inventory:read"),
#RENUMBER  "14.5": P("inventory:read"), "14.6": P("inventory:read"), "14.7": P("inventory:manage"), "14.8": P("inventory:read"),
#RENUMBER  "14.9": P("inventory:read"), "14.10": P("requisitions:request"),
#RENUMBER  # os-s9: chapter 14 "AI teacher tools" (14.6 Exam Builder is not plan-gated)
#RENUMBER  **{f"14.{i}": P("ai:use") for i in (1, 2, 3, 4, 5, 7)}, "14.6": P("results:read"), "14.8": P("settings:manage"), "14.9": P("settings:manage"),
#RENUMBER  # os-s10, chapter "Head office and reports": Reports and Scheduled reports (14.1, 14.2) are open to anyone who has the menu entry
#RENUMBER  "14.3": P("org:reports"), "14.4": P("org:reports"), "14.5": P("org:reports"), "14.6": P("org:reports"), "14.7": P("org:reports"), "14.8": P("settings:read"),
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
           # os-s3
           "Approve or reject leave": "leave:approve", "See who is on leave today": "leave:approve", "Run a staff appraisal": "appraisals:manage",
           "Record a contract or probation end": "hr:manage", "Let a staff member leave properly": "hr:manage",
           "Record an admission enquiry": "admissions:manage", "See whom to call today": "admissions:read", "Enrol an approved child": "admissions:manage"}
QR_STAFF = {"Apply for leave", "Rate myself in an appraisal", "See my own HR documents"}  # os-s3: any staff member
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
  role?: 'student' | 'guardian';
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
