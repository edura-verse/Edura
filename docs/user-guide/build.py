"""Builds the Edura user guide PDF: content below -> HTML -> headless Chrome -> PDF.
Two passes: the second fills the contents-page numbers found in the first PDF.
Run: python3 docs/user-guide/build.py   (needs google-chrome and pdftotext)"""
import html, re, subprocess, sys
from pathlib import Path

HERE = Path(__file__).parent
OUT_HTML, OUT_PDF = HERE / "edura-user-guide.html", HERE / "Edura-User-Guide.pdf"
E = html.escape


def F(title, menu, who, what, steps, benefit, tip=None):
    return dict(kind="feature", title=title, menu=menu, who=who, what=what, steps=steps,
                benefit=benefit, tip=tip)


def RAW(h):
    return dict(kind="raw", html=h)


def table(head, rows, cls=""):
    th = "".join(f"<th>{E(h)}</th>" for h in head)
    tr = "".join("<tr>" + "".join(f"<td>{c}</td>" for c in r) + "</tr>" for r in rows)
    return f'<table class="{cls}"><thead><tr>{th}</tr></thead><tbody>{tr}</tbody></table>'


def note(text, kind="note", label="Good to know"):
    return f'<div class="box {kind}"><b>{label}</b><p>{text}</p></div>'


# ---------------------------------------------------------------- content
CHAPTERS = []


def chapter(title, intro, items):
    CHAPTERS.append(dict(title=title, intro=intro, items=items))


chapter("Welcome to Edura", "", [
    RAW("""
<p class="lead">Edura is one online system that runs your whole school, college or academy: students,
teachers, classes, attendance, homework, online quizzes, exams, report cards, fees and messages. It works in
any web browser on a computer, tablet or phone. There is nothing to install and no server to buy.</p>
<h3 class="plain">What Edura replaces</h3>
""" + table(["The old way", "The Edura way"], [
        ["Attendance written in a register, then copied into a sheet", "The teacher marks it once; it is in every report straight away"],
        ["Marks sit in notebooks until result cards are typed", "Teachers enter marks, the office checks them, and families see them when they are published"],
        ["The office phones families all day about fees", "Edura makes vouchers, records every payment and shows the balance to the family"],
        ["Notices, homework and complaints mixed in WhatsApp groups", "Each person signs in and sees only what is about them"],
        ["Spreadsheets on a shared laptop that anyone can open", "Everyone has their own sign-in, and Edura keeps a record of who did what"],
        ["Old school software that needs a server and an IT person", "Runs in the browser; registering takes about two minutes"],
    ], "compare") + """
<h3 class="plain">The main benefits</h3>
<div class="cards">
 <div class="card"><b>Saves time</b><span>Teachers mark, enter and publish in one place. No copying from paper to computer.</span></div>
 <div class="card"><b>Families stay informed</b><span>Guardians see attendance, results and fees for each child without calling the school.</span></div>
 <div class="card"><b>Fees under control</b><span>Every voucher, payment, discount and late fee is recorded and cannot be secretly changed.</span></div>
 <div class="card"><b>Many campuses, one system</b><span>Run every branch from one account and switch between them from the top bar.</span></div>
 <div class="card"><b>Right access for each person</b><span>Every person sees only what their role allows. You decide the roles.</span></div>
 <div class="card"><b>Safe and private</b><span>Your school's data is kept apart from every other school's data, and the system records every important change.</span></div>
</div>
<h3 class="plain">How to read this guide</h3>
<p>Chapters 1 to 4 are for everyone. Chapters 5 to 9 are for owners and administrators. Chapter 10 is for
teachers, chapter 11 for students and chapter 12 for guardians. Chapter 14 is a quick "How do I...?" list.
Each feature is explained in the same way:</p>
<div class="legend">
 <div><span class="tag t-what">What it does</span> what the feature is for, in plain words</div>
 <div><span class="tag t-how">How to do it</span> numbered steps to follow on screen</div>
 <div><span class="tag t-why">Why it helps</span> the benefit for your school</div>
</div>
<p>Each feature also shows a <b>Menu</b> line telling you where to find it. For example, <i>People &rarr; Staff</i>
means: open the <b>People</b> menu at the top of the screen, then choose <b>Staff</b>.</p>
""" + note("You only see the menus your role allows. If a menu in this guide is missing for you, your "
           "administrator has not given your role that permission. Ask them, or see 6.7 (Roles and permissions).")),
])

chapter("The portals: who uses Edura", "", [
    RAW("""
<p class="lead">Edura has five sign-in doors, called portals. Each kind of person uses their own door and sees
their own part of the school.</p>
""" + table(["Portal", "Who uses it", "Signs in with", "What they can do"], [
        ["<b>Super Admin or Owner</b>", "The person who registered the school", "Email, password and a two-step code", "Everything, across all campuses: campuses, administrators, plan and billing, settings"],
        ["<b>Administrators</b>", "Principal, office staff, accountant, librarian, campus administrator", "Email and password (plus two-step code if required)", "Run the school or one campus day to day. Exactly what depends on the role given to them"],
        ["<b>Teachers</b>", "Teaching staff", "Email and password", "Their classes: attendance, courses, quizzes, homework, marks, timetable"],
        ["<b>Students</b>", "Enrolled students", "School code, username and password", "Their own lessons, quizzes, homework, timetable, attendance, results and fees"],
        ["<b>Guardians</b>", "Parents and guardians", "Email and password", "The same things for each of their children, plus messages with teachers"],
    ], "portals tight") + """
<h3 class="plain">How access really works</h3>
<p>The door only checks that the right kind of person is coming in. What a person can see and do comes from the
<b>roles</b> on their account, and Edura checks those roles every time, on its own servers. So a teacher who is
also the exam coordinator can be given an extra role, and the extra menus appear for them.</p>
<h3 class="plain">The six main menus</h3>
""" + table(["Menu", "What is inside", "Who usually sees it"], [
        ["<b>Dashboard</b>", "Your home page with key numbers and shortcuts", "Everyone"],
        ["<b>Academics</b>", "Classes, subjects, calendar, timetables, attendance, homework, library, courses, pathways, discussions", "Staff by role; families see their own"],
        ["<b>Results</b>", "Exams, gradebook, report cards, quizzes, learning analytics; for families: My Results, My Learning, Child Progress", "Staff by role; families see their own"],
        ["<b>People</b>", "Students, staff, messages, Student Store, quotes, users and roles", "Administrators; Messages for everyone"],
        ["<b>Finance</b>", "Fees, fee structures, adjustments, collectors, financial overview, income and expenses", "Accounts staff and administrators; families see their own fees"],
        ["<b>Admin</b>", "Settings, campuses, Upgrade Plan, incidents, audit log", "Owner and administrators; incidents for staff who may report"],
    ], "tight")),
])

chapter("Getting started", "Signing in, keeping your account safe and finding your way around.", [
    F("Register your organization", "Edura website &rarr; Sign up", "The school owner (once)",
      "Creates your school's private space in Edura and makes you its owner. Every new organization starts with a free 14-day trial on Basic. If you pick Standard or Enterprise, Edura moves you to it once your payment is confirmed.",
      ["Open the Edura website. To compare plans first, choose <b>Pricing</b> in the top bar and press the button on the plan you want; otherwise choose <b>Sign up</b>.",
       "Choose a short <b>school code</b> (for example <i>greenfield</i>). Students will type this code when they sign in, so keep it simple.",
       "Enter your organization's name, pick your <b>plan</b> (Basic if you are not sure), and enter <b>how many students and teachers</b> you have. The numbers must fit the plan: Basic is for up to 180 students and 15 teachers, Standard up to 450 students and 35 teachers, Enterprise any number of students and up to 150 teachers. Then enter your name, your email and a strong password.",
       "Submit the form. You are now the owner and are taken to your dashboard.",
       "Set up two-step verification when Edura asks you (see 3.4)."],
      "No paperwork, no card and no installation. You can start setting up the same day.",
      "A banner at the top shows how many trial days are left. You can hide it for the day. If Edura says the email or school code cannot be used, try another school code, or sign in if you already have an Edura account."),
    F("Sign in", "Edura website &rarr; Sign in &rarr; choose your portal", "Everyone",
      "Lets each person into their own part of Edura.",
      ["Open the Edura website and choose <b>Sign in</b>.",
       "Pick your door: <b>Teachers</b>, <b>Students</b>, <b>Guardians</b>, <b>Administrators</b> or <b>Super Admin or Owner</b>.",
       "Staff and guardians: type your email and password.",
       "Students: type the school code, your username and your password.",
       "If two-step verification is on for your account, type the 6-digit code from your authenticator app."],
      "Every person has their own sign-in, so nobody needs to share a password and every action is recorded against the right person.",
      "Too many wrong tries in a short time are blocked for a while to stop password guessing. Wait a few minutes and try again."),
    F("First sign-in and changing your password", "Account &rarr; Change password", "Everyone",
      "New staff, students and guardians receive a temporary password from the school. Edura asks them to choose their own password the first time they sign in.",
      ["Sign in with the temporary password you were given.",
       "Edura opens the <b>Change password</b> page. Type the temporary password, then your new password twice.",
       "Save. Use the new password from now on.",
       "To change it later, open your name at the top right, choose <b>Account</b>, then <b>Change password</b>."],
      "Only the person themselves knows their final password, not the office.",
      "Forgot your password? Ask your school administrator to reset it. They will give you a new temporary password."),
    F("Two-step verification", "Account &rarr; Security", "Required for owners and administrators; available to all",
      "Adds a second check at sign-in: a 6-digit code from an app on your phone. Even if someone learns your password, they cannot get in without your phone.",
      ["Install a free authenticator app on your phone (for example Google Authenticator or Microsoft Authenticator).",
       "In Edura, open <b>Security</b> from your account menu and start setup.",
       "Scan the QR code shown on screen with the app.",
       "Type the 6-digit code the app shows to confirm.",
       "<b>Save your recovery codes</b> somewhere safe (print them or keep them in a locked place). Each one works once if you lose your phone."],
      "Protects the accounts that can see and change the most data in your school.",
      "Lost your phone? Sign in with one of your recovery codes, then set up two-step verification again on the new phone."),
    F("Your account page", "Your name (top right) &rarr; Account", "Everyone",
      "Shows your profile, your roles, your recent sign-ins and your security settings.",
      ["Open <b>Account</b> from the menu under your name.",
       "Check your details and the roles you hold.",
       "Look at recent sign-ins. If you see one you do not recognise, change your password.",
       "Use <b>Sign out everywhere</b> if you signed in on a shared or lost device."],
      "You stay in control of your own account and can spot misuse early."),
    F("Finding your way around", "Top bar", "Everyone",
      "The top bar holds the main menus, a search box, the notifications bell, the campus switch and your account menu.",
      ["<b>Menus:</b> open Dashboard, Academics, Results, People, Finance or Admin to reach every page.",
       "<b>Search:</b> type a name or word to find students, staff, classes, subjects, courses, fee vouchers, library books or pages. You only find what you are allowed to see.",
       "<b>Bell:</b> shows new notifications with a count. Click one to open the related page. <b>Mark all as read</b> clears the count.",
       "<b>Campus switch</b> (schools with more than one campus): choose one campus, or <b>Whole organization</b> to see everything you are allowed to see. Switching does not extend your sign-in: you sign in again 24 hours after you first signed in."],
      "Everything is two clicks away, and search saves you from scrolling through long lists."),
    F("Rahbar (help chat)", "Rahbar button on every page", "Everyone",
      "Rahbar (\"guide\") is the built-in help chat. It answers simple questions and explains how to do common tasks. It understands English, Roman Urdu and Urdu.",
      ["Click <b>Rahbar</b> in the bottom-right corner of any page.",
       "Type a question, for example <i>\"meri attendance\"</i>, <i>\"how do I add a student\"</i> or <i>\"fees due\"</i>.",
       "Read the answer or follow the steps it gives."],
      "Quick answers without waiting for the office. Students can ask about their own attendance, results, fees and timetable.",
      "To understand a question asked in different words, Rahbar may send the words you typed to Edura's AI provider (Amazon Web Services), which only picks the matching help topic. Your school's records are never sent, and every answer comes from Edura itself. At very busy times Rahbar answers from its built-in knowledge instead."),
    F("Ads and your plan", "Any menu page", "Everyone at schools on Basic or Standard",
      "Schools on the Basic and Standard plans see a sponsored ad now and then, which keeps those plans affordable. The ad fills the screen when you open a page from the menu, before the page itself. On Basic it shows at most once every 3 minutes; on Standard at most once every 7.5 minutes (60% fewer). Enterprise schools see no ads, and nobody sees ads during the free trial.",
      ["Click a page in the menu, for example <b>Academics &rarr; Timetables</b>.",
       "If an ad is due, a full-screen page marked <b>Advertisement</b> appears first.",
       "Not interested? Press <b>Skip</b> in the top-right corner (or the Esc key). Your page opens straight away.",
       "Interested? Tap anywhere else on the ad. The sponsor's website opens in a new tab, and your Edura page opens in the tab you were using."],
      "Basic and Standard stay low-priced, and skipping an ad always takes one tap.",
      "Ads never appear in front of quizzes, fee payments or the Upgrade Plan page. To remove ads for your whole school, move to Enterprise under Admin &rarr; Upgrade Plan."),
    F("Connect an AI app to Edura", "Your name (top right) &rarr; Account &rarr; Connected AI apps", "Everyone",
      "Ask an AI app such as Claude, VS Code (GitHub Copilot), Cursor, Gemini CLI or LM Studio about your Edura data in your own words, for example <i>\"What is my attendance this month?\"</i> or <i>\"Which fees are still due?\"</i>. The AI app sees only what you can see in Edura and cannot change anything. Staff get what their own screens show; students and guardians get their own records and help using Edura.",
      ["Open <b>Account</b> and choose <b>Manage</b> next to <b>Connected AI apps</b>.",
       "Read the note, give the connection a name (for example <i>Claude on my laptop</i>), enter your password (and the 6-digit code from your authenticator app if you use two-step verification), then choose <b>Connect an AI app</b>.",
       "Copy the key now: it is shown only once. Open the setup for your app and paste it where the page says.",
       "Ask your question in the AI app. If a feature is not on your school's plan, the answer says which plan includes it; ask your administrator to upgrade.",
       "The AI app never gets people's names, phone numbers, emails or addresses. It sees each person as a code such as <i>P-3F9A1C07B2</i>, with their marks, attendance or fees exact, so it can still compare and rank. To see who a code is, open the link at the end of the answer: Edura shows the names to you, signed in, on <b>Who are these codes?</b>. Codes change every day and differ for each AI app.",
       "Some answers are totals only: student and staff lists, members, alumni, incidents, notifications and messages give counts, not the people or the text. Open the screen in Edura for the details."],
      "Answers in plain words from your own data, in the AI app you already use, without giving it the power to change anything.",
      "Your questions and the coded records that answer them go to the AI company you choose and are handled under its privacy terms. Names, contact details and written remarks stay in Edura. LM Studio runs the AI on your own computer, so nothing leaves it. A connection lasts 90 days and you can have up to 5. Remove one under Connected AI apps at any time; changing your password, turning on two-step verification or signing out everywhere removes all of them."),
])

chapter("Set up your school in 10 steps", "A checklist for a new organization. The dashboard shows a setup checklist that ticks itself off as you go.", [
    RAW(table(["Step", "What to do", "Where", "See"], [
        ["1", "Fill in your school details: name, address, colour, time zone, school days, passing percentage", "Admin &rarr; Settings", "5.2"],
        ["2", "Add your campuses (only if you have more than one branch)", "Admin &rarr; Campuses", "5.3"],
        ["3", "Create the academic session (year) and its terms, and mark the current one", "Academics &rarr; Academic Periods", "7.1"],
        ["4", "Create sections (e.g. Primary, Secondary), then classes and rooms", "Academics &rarr; Classes &amp; Year Groups", "7.2"],
        ["5", "Create subjects and assign them to classes", "Academics &rarr; Subjects", "7.4"],
        ["6", "Add teachers and other staff", "People &rarr; Staff", "6.1"],
        ["7", "Give staff the right roles (Principal, Accountant, Librarian, or your own)", "People &rarr; Roles &amp; Permissions", "6.7"],
        ["8", "Enrol students with their guardians and send the quote to Edura", "People &rarr; Student Store", "5.5"],
        ["9", "Build the timetable and create courses for each class", "Academics &rarr; Timetables, Courses", "7.5, 10.4"],
        ["10", "Set up fee structures and generate the first fee vouchers", "Finance &rarr; Fee Structures, Fees", "8.1, 8.2"],
    ], "steps tight") + """
<h3 class="plain">A normal school day in Edura</h3>
""" + table(["When", "Who", "What happens in Edura"], [
        ["Arrival", "Staff", "Open Edura and tap <b>Check in</b> for staff attendance"],
        ["First period", "Class teachers", "Mark class attendance; guardians of absent students get a notification"],
        ["During lessons", "Teachers and students", "Students open lessons, take quizzes and submit homework; teachers set homework and share lessons"],
        ["Fee desk", "Accounts office", "Record payments against vouchers and print receipts"],
        ["Library", "Librarian", "Lend and return books; late fines are worked out automatically"],
        ["After school", "Teachers", "Mark homework, enter marks, reply to messages"],
        ["Evening", "Guardians", "See the day's attendance, homework, results and fees for each child"],
        ["Leaving", "Staff", "Tap <b>Check out</b>; hours worked are added to the monthly summary"],
    ], "tight")),
])

chapter("Owner and administrator: running the organization", "For the owner and administrators. These pages control the whole school.", [
    F("Dashboard", "Dashboard", "Everyone (each sees their own version)",
      "Your home page. Administrators see live numbers such as active students, classes, staff and students waiting for payment, plus the setup checklist and shortcuts. Teachers, students and guardians see what matters to them.",
      ["Open <b>Dashboard</b> from the top menu.",
       "Read the figures. They come straight from your data and only cover the campus you have selected.",
       "Use the setup checklist (new schools) or the shortcuts, such as <b>Enrol new students</b>, to jump to a task."],
      "A quick picture of the school every morning, without building any report."),
    F("Organization settings", "Admin &rarr; Settings", "Owner, administrators with settings permission",
      "Your school's basic details and rules that the rest of Edura uses.",
      ["Open <b>Admin &rarr; Settings</b>.",
       "Fill in name, address, phone and email (these appear on receipts and reports).",
       "Pick your brand colour, time zone, currency and language.",
       "Tick your school days, set the <b>passing percentage</b> and the <b>library fine per late day</b>.",
       "Save."],
      "Set once, used everywhere: on receipts, report cards, calendars and fine calculations."),
    F("Campuses and campus administrators", "Admin &rarr; Campuses", "Owner",
      "Lets one organization run several branches. Each campus keeps its own classes, students, staff and fees, and you can still see all of them together. Basic has the main campus only, Standard adds one sub-campus, and Enterprise has no limit.",
      ["Open <b>Admin &rarr; Campuses</b> and choose <b>New campus</b>.",
       "Give it a name and save.",
       "Appoint a <b>vice administrator</b> (campus administrator). They can run everything inside that campus, but not other campuses or organization settings.",
       "Switch campus from the top bar to work inside one campus, or choose <b>Whole organization</b>.",
       "To close a branch, choose <b>Archive campus</b>. You can bring it back later with <b>Restore campus</b>.",
       "If Edura says your plan allows fewer campuses, archive a campus or upgrade under <b>Admin &rarr; Upgrade Plan</b>."],
      "Each branch manager gets full control of their own campus, while the owner keeps the full picture.",
      "You can copy academic years, classes and courses from one campus to others instead of typing them again."),
    F("Upgrade or change your plan", "Admin &rarr; Upgrade Plan", "Owner, administrators",
      "Shows your current plan, trial days left, how many students and teachers you have against your plan's limits, the estimated monthly charge and the history of plan changes, with the three plans side by side: Basic (PKR 30 per student a month + PKR 20 one-time enrolment, up to 180 students and 15 teachers, one campus), Standard (PKR 40 + PKR 20, up to 450 students and 35 teachers, adds finance, gradebook and remarks, staff attendance, custom roles, library, incidents, requisitions and one sub-campus) and Enterprise (PKR 50 + PKR 25, any number of students and up to 150 teachers, adds the learning platform, Early Literacy, Play &amp; Learn, Live Meetings, unlimited campuses and several institutes in one organization). Only Super Admins can change the plan; one plan and one bill cover every institute of the organization.",
      ["Open <b>Admin &rarr; Upgrade Plan</b>.",
       "Press <b>Ask for ...</b> (a bigger plan) or <b>Switch to ...</b> (a smaller plan) on the one you want.",
       "Enter how many students and teachers you have. The numbers must fit the plan you picked.",
       "A bigger plan is a <b>request</b>: a <b>Waiting for Edura</b> box appears and you stay on your current plan. Pay as Edura asks; once your payment is confirmed you move to the new plan and its features open. You can withdraw the request until then. If Edura declines it, the reason appears in the history.",
       "A smaller plan happens straight away: features it does not include lock at once. It is refused while you have more campuses, students or teachers than it allows, so archive the extra ones first.",
       "The new per-student price applies from your next bill on the 1st and to new quotes."],
      "Pay only for what your school uses and move up when you grow. Teachers and staff are free, up to your plan's teacher limit.",
      "Moving to a smaller plan never deletes anything: locked features keep their data and come back if you upgrade again."),
    F("Enrol students and pay: Student Store and quotes", "People &rarr; Student Store, People &rarr; Quotes", "Owner, administrators with people permission",
      "Edura is paid per student. New students first wait for payment: they cannot sign in yet. You group them into a <b>quote</b>, pay Edura, and Edura approves the quote. The students and their guardians then become active at once.",
      ["Open <b>People &rarr; Student Store</b>.",
       "Choose how many students you are enrolling, then fill one short form for each (student details and guardian details).",
       "Post the quote. You can add more students to it until it is approved.",
       "Or: add students one by one (see 6.2), then open <b>People &rarr; Quotes</b>, tick the waiting students and create a quote.",
       "Forward the quote to Edura and pay using the payment QR code and WhatsApp contact shown on screen.",
       "When Edura approves the quote, the students and guardians can sign in. If Edura sends a quote back, it shows the reason; fix it and forward again."],
      "You only pay for students who are actually enrolled, and you can see exactly what each quote covers.",
      "If students on a quote stay unpaid for more than 24 hours, owners and campus administrators see a reminder when they sign in."),
    F("Audit log", "Admin &rarr; Audit Log", "Owner, administrators with audit permission",
      "A permanent record of important actions: who did what, and when. Nobody can edit or delete it.",
      ["Open <b>Admin &rarr; Audit Log</b>.",
       "Search or scroll to find an action, for example a changed mark or an attendance correction."],
      "Builds trust and settles questions quickly, because every important change can be traced to a person."),
    F("Organization: several schools or colleges", "Admin &rarr; Organization", "Super Admin (Enterprise for more than one institute)",
      "Groups several institutes (schools, colleges, academies) under one organization. Each institute has its own campuses, staff, students, settings and its own <b>institute administrator</b>. The <b>Super Admin</b> runs the whole organization: they are Owner of every institute, manage the plan and pay one bill for all institutes. Every school starts as an organization with one institute; adding more needs the Enterprise plan.",
      ["Open <b>Admin &rarr; Organization</b>.",
       "Under <b>Add an institute</b>, enter its name, type and a new school code, and press <b>Add institute</b>. You become its Owner straight away.",
       "On the institute's card, appoint an <b>institute administrator</b> with their name and email. A new email gets an account with a temporary password, shown once. They can run everything in that institute (campuses, people, roles, settings) except the plan and payments, and must turn on two-step verification.",
       "Use the <b>institute menu</b> at the top (next to the campus menu) to move between institutes.",
       "Under <b>Super Admins</b>, make another staff member a Super Admin, or remove one. The organization always keeps at least one.",
       "Rename the organization at the bottom of the page."],
      "One group, one login and one bill, while each school or college keeps its own data and its own administrator.",
      "Plan limits (students, teachers) count every institute together, and moving below Enterprise is refused while you have more than one institute."),
])

chapter("People: students, staff and roles", "Adding people, giving them access and keeping records tidy.", [
    F("Add teachers and staff", "People &rarr; Staff &rarr; Add teacher", "Owner, administrators",
      "Creates an account for a member of staff. Staff accounts are free and active straight away. Edura gives each one an employee ID automatically.",
      ["Open <b>People &rarr; Staff</b> and choose <b>Add teacher</b> (or add another kind of staff).",
       "Enter name, email, job details and the subjects they teach.",
       "Choose their role, for example Teacher, Principal or Accountant.",
       "Save. Edura shows a <b>temporary password once</b>. Write it down or share it privately with the staff member.",
       "They sign in through the Teachers or Administrators door and choose their own password."],
      "New staff can start working the same day, with only the access their job needs.",
      "Your plan sets how many teachers you can have: 15 on Basic, 35 on Standard, 150 on Enterprise. Archived teachers do not count. If Edura says your plan allows fewer teachers, archive teachers who have left or ask for a bigger plan under Admin &rarr; Upgrade Plan."),
    F("Add a student", "People &rarr; Students", "Owner, administrators",
      "Creates a student record, the student's sign-in and a linked guardian account.",
      ["Open <b>People &rarr; Students</b> and add a new student.",
       "Enter name, admission number, date of birth, class and roll number.",
       "Choose the student's <b>username</b> (they sign in with school code + username).",
       "Enter the guardian's name, email and mobile number (required). If that guardian already has a child at the school, Edura links them to the same guardian.",
       "Save. Temporary passwords for the student and guardian are shown <b>once</b>. Keep them to hand out.",
       "The student waits for payment. Add them to a quote (see 5.5) so they become active."],
      "One form creates the student, the guardian and the family link, with no double typing.",
      "Waiting (unpaid) students cannot sign in, be added to courses or be billed for fees until their quote is approved. Your plan sets how many students you can have (180 on Basic, 450 on Standard, no limit on Enterprise); waiting students count, archived students do not."),
    F("Import many students or staff from a PDF or spreadsheet", "People &rarr; Students &rarr; Import, export and bulk actions &rarr; Import students or staff", "Owner, administrators",
      "Adds a whole list of students, or of staff, at once from the list you already have: a PDF or a CSV file. The file does not need to follow a template.",
      ["Open <b>Import, export and bulk actions</b> and choose <b>Import students</b> or <b>Import staff</b> (Import staff is also on the Staff page).",
       "Upload your PDF or CSV. The columns can be in any order and under your own names, for example <i>Father Name</i>, <i>Contact No</i> or <i>E-mail ID</i>: Edura works out which is which. It reads tables, plain lists and forms with one person on each page.",
       "A student list needs the student's name and the guardian's name, email and Pakistani mobile number. If it has no usernames, Edura makes one from each name. The admission number, gender, date of birth and address are saved too when the file has them.",
       "A staff list needs each person's name and email. The role comes from the file's role or designation when it matches one of your roles; otherwise you choose the role, and the monthly salary, for the rows that do not give one.",
       "Look over the list Edura read and how it understood each column, then press <b>Check the file</b>. Every row is checked and any problems are shown, without saving anything.",
       "Confirm the import; rows with problems are skipped. <b>Download the temporary passwords</b>; they are shown only now.",
       "New students wait for payment: add them to a quote so they become active. Staff can sign in straight away."],
      "Move a whole school into Edura in minutes instead of typing each person.",
      "A file can hold up to 300 people and be up to 5 MB and 300 pages. A scanned page (a photo of paper) has no text to read, so upload the original file. Password-protected or secured PDFs cannot be read; save an unprotected copy first. Rows beyond your plan's student or teacher limit are flagged when you check the file and are not added. If the file has no column for a required detail, Edura tells you which one. Import each list once: a student list with no usernames gets new usernames every time, so importing it twice adds the students twice."),
    F("Export, bulk archive and restore", "People &rarr; Students &rarr; Import, export and bulk actions", "Owner, administrators",
      "Downloads your student list as an Excel file, and lets you archive or restore many students in one go (for example, a graduating class).",
      ["Open <b>Import, export and bulk actions</b>.",
       "Choose <b>Export to Excel</b> to download the list.",
       "Choose <b>Archive or restore several students</b>, tick the students and confirm."],
      "End-of-year clean-up takes one step, and you always have your data in a spreadsheet when you need it."),
    F("Student profile, family and notes", "People &rarr; Students &rarr; click a student", "Administrators; teachers can view",
      "One page with everything about a student: profile, class, guardians and emergency contact, family (brothers and sisters), private staff notes and account actions.",
      ["Open the student from the list or the search box.",
       "<b>Family:</b> see linked guardians and their relationship (father, mother and so on), and brothers and sisters at the school.",
       "<b>Notes (private to staff):</b> add a note about the student. Students and guardians never see these notes.",
       "<b>View as student:</b> preview what this student sees in Edura, to help them over the phone.",
       "<b>Reset password</b> if the student forgot it, or <b>Archive student</b> when they leave."],
      "Staff have the full story of a student in one place, and support calls are easier when you can see what the student sees."),
    F("Users and roles", "People &rarr; Users &amp; Roles", "Owner, administrators with members permission",
      "Lists everyone who can sign in to your organization, with their roles and campuses.",
      ["Open <b>People &rarr; Users &amp; Roles</b> and find the person.",
       "Add or remove roles.",
       "Limit a staff member to one or more campuses if needed.",
       "<b>Suspend</b> a person to block sign-in at once, or reactivate them later.",
       "Open their <b>login history</b> to see when and from where they signed in."],
      "You control exactly who can enter and what they can reach, and you can stop access at once when needed.",
      "You can only manage people whose permissions you also hold. For example, a campus administrator cannot reset, suspend, archive or change the roles of an institute administrator, and only an Owner can change an Owner's roles. Giving someone the Student role counts against your plan's student limit."),
    F("Roles and permissions", "People &rarr; Roles &amp; Permissions", "Owner, administrators with roles permission",
      "A role is a named set of permissions (for example, \"may record fee payments\"). Edura has ready-made templates and you can build your own.",
      ["Open <b>People &rarr; Roles &amp; Permissions</b>.",
       "Use a ready-made template with <b>Add this role</b>: School Administrator, Campus Administrator, Principal, Accountant or Librarian.",
       "Or choose <b>Create a custom role</b>, give it a name and tick the permissions it needs.",
       "Give the role to people from <b>Users &amp; Roles</b>."],
      "Fits any school structure. An exam coordinator, a transport in-charge or a part-time accountant gets exactly the access their job needs.",
      "For safety, you cannot give a permission you do not have yourself."),
    F("Staff attendance", "People &rarr; Staff Attendance", "All staff check in; administrators manage",
      "Records when staff arrive and leave. Edura asks staff to check in when they open it.",
      ["Staff: tap <b>Check in</b> when you arrive and <b>Check out</b> when you leave.",
       "Administrators: open <b>People &rarr; Staff Attendance</b> to mark someone absent, on leave or late, or to correct a time.",
       "View the monthly summary with days present and hours worked."],
      "Replaces the paper sign-in sheet and gives payroll a ready monthly summary."),
    F("Archive and restore accounts", "People &rarr; Archived Accounts", "Owner, administrators",
      "When a student or staff member leaves, archive them instead of deleting them. Their sign-in stops, but their records (results, fees, attendance) stay.",
      ["Open the person and choose <b>Archive student</b> or <b>Archive staff member</b>.",
       "To bring them back, open <b>People &rarr; Archived Accounts</b> and choose <b>Restore</b>."],
      "Nothing is ever lost. Old records stay available for certificates, transcripts and audits.",
      "You can archive or reset the password only of people whose permissions you also hold. Owners cannot be archived."),
    F("Alumni", "People &rarr; Alumni", "Owner, administrators and staff who can see students",
      "Students who finished the highest class, labelled \"Class of\" the academic year they finished. Alumni are not counted as active students, so they are not billed.",
      ["Open <b>People &rarr; Alumni</b>.",
       "Choose a year under <b>Class of</b> to see one graduating group.",
       "Alumni and their guardians can still sign in to see results, attendance and fees, but cannot change anything."],
      "A lasting record of every graduating class, at no monthly cost."),
])

chapter("Academics", "The structure of your school year and the daily academic work.", [
    F("Academic periods (sessions and terms)", "Academics &rarr; Academic Periods", "Administrators",
      "Defines your academic year (session) and its terms or semesters. Exams, classes and fees all belong to a session.",
      ["Open <b>Academics &rarr; Academic Periods</b> and choose <b>New academic session</b>.",
       "Add its terms with <b>New term or semester</b>.",
       "Mark the current session and term.",
       "Next year, use <b>Copy from another year</b> to bring last year's structure forward in one step. You can also copy it to other campuses."],
      "Setting up a new year takes minutes instead of days."),
    F("Sections, classes and rooms", "Academics &rarr; Classes &amp; Year Groups", "Administrators",
      "Sections group your classes (for example Nursery, Primary, Secondary). Each session has its own classes. Rooms are used by the timetable.",
      ["Open <b>Academics &rarr; Classes &amp; Year Groups</b>.",
       "<b>Add a section</b>, then <b>Add a class</b> inside it. Pick its <b>Level</b> (PG, Nursery, KG, Grade 1 to Grade 12); leave the name blank to use the level, or type one such as \"Grade 5 A\".",
       "Classes without a level show <b>Not set</b>: open the class and choose its level under <b>Class details</b>, so year-end promotion knows where its students go.",
       "<b>Add a room</b> for each classroom or lab.",
       "Open a class to see its students, subjects and courses."],
      "A clear structure that every other part of Edura (attendance, timetable, fees, results) uses."),
    F("Put students into classes", "Academics &rarr; Classes &amp; Year Groups &rarr; open a class", "Administrators",
      "Adds students to a class with roll numbers, moves them between classes, or removes them.",
      ["Open the class and choose <b>Add students to this class</b>.",
       "Search and tick students, set roll numbers and save.",
       "Use the list of <b>students not in any class</b> to make sure nobody is missed."],
      "Every student is in the right class from day one, so attendance and fees go to the right place."),
    F("Subjects", "Academics &rarr; Subjects", "Administrators",
      "The list of subjects your school teaches, assigned to the classes that study them.",
      ["Open <b>Academics &rarr; Subjects</b> and add each subject.",
       "Choose <b>Assign a subject</b> to link it to classes."],
      "Exams, marks sheets and report cards are built from these subjects automatically."),
    F("Timetables", "Academics &rarr; Timetables", "Administrators build; teachers, students and guardians view",
      "A weekly timetable for each class. Edura stops a class, teacher or room being booked twice in the same slot.",
      ["Set the periods of the day with <b>Add a period</b> (start and end times).",
       "Open a class and place a course and room in each slot. The course's teacher is assigned automatically.",
       "View the timetable by class, teacher, room or student."],
      "No more clashes, and everyone always has the latest timetable on their phone."),
    F("Calendar", "Academics &rarr; Calendar", "Administrators create; everyone views",
      "School holidays, exams, events and notices on one calendar.",
      ["Open <b>Academics &rarr; Calendar</b> and choose <b>Add event</b>.",
       "Choose the type (holiday, exam, event or notice), dates and who it is for. It is saved as a draft.",
       "Publish it. The chosen people get a notification that opens the event."],
      "Everyone knows what is coming, and nobody misses a holiday or exam date."),
    F("Promotions", "Academics &rarr; Promotions", "Administrators, campus administrators, principals and the owner",
      "Moves every student up one level (PG &rarr; Nursery &rarr; KG &rarr; Grade 1 ... Grade 12) into the next academic year. It happens by itself the first time Edura is used after the year's last day, as long as the next year exists. The highest class of each campus graduates to Alumni.",
      ["Before the year ends, create the next academic year under <b>Academics &rarr; Academic Periods</b>. If it has no classes, Edura copies this year's classes into it.",
       "To stop a student moving up, open <b>Academics &rarr; Promotions</b>, choose the class and tick <b>Hold back</b>. That student repeats the class next year with the students newly promoted into it.",
       "To promote now, choose the year under <b>Promote all classes</b>, press <b>Preview</b> to see where each class goes, then confirm.",
       "Students Edura cannot place (a class with no level, or no matching class next year) are listed and stay where they are; decide for them class by class.",
       "See every decision in the history and promotion report."],
      "The whole school moves up on time with no manual work, and nobody is moved by mistake.",
      "Grade 8 A moves to Grade 9 A: parallel classes are matched by what follows the level in the name."),
    F("Library", "Academics &rarr; Library", "Librarian; teachers can view",
      "A catalogue of your books, with how many copies you own, who has borrowed them and late fines.",
      ["<b>Add a book</b> with title, author and number of copies.",
       "<b>Lend a book</b> to an active student or staff member and set the return date. Inside a campus, only that campus's people (and staff for the whole organization) are listed.",
       "When it comes back, choose <b>Mark returned</b>. Any fine is worked out automatically: days late &times; the daily fine in Settings (default PKR 5)."],
      "You always know where every book is, and fines are fair and consistent.",
      "Two librarians can never lend the last copy of a book twice at the same moment."),
    F("Homework", "Academics &rarr; Homework", "Teachers set and mark; students submit; guardians view",
      "Teachers set homework for a class. Students hand it in online. Teachers mark it.",
      ["Teacher: choose <b>Assign homework</b>, pick the class, write the task, add links and set a due date.",
       "Student: open the homework and submit before the due date. Late work is still accepted and marked as late.",
       "Teacher: open the submissions, give a mark and feedback. Once marked, it is final."],
      "No lost notebooks or \"I forgot\" excuses. Guardians can see what is due."),
])

chapter("Finance and fees", "From fee rules to vouchers, payments, receipts and the school's own accounts.", [
    F("Fee structures", "Finance &rarr; Fee Structures", "Accountant, administrators",
      "The rules for what each student must pay: for a class, for one student or for everyone. Types include monthly, annual, admission, exam and transport fees.",
      ["Open <b>Finance &rarr; Fee Structures</b> and choose <b>New fee structure</b>.",
       "Choose who it applies to (a class, one student or everyone), the fee type and the amount.",
       "Save. Add one structure for each kind of charge."],
      "Set the fees once; Edura uses them every time it makes vouchers."),
    F("Generate fee vouchers", "Finance &rarr; Fees &rarr; Generate vouchers", "Accountant, administrators",
      "Creates one fee voucher per student for a period (for example, the month of March), with a due date.",
      ["Open <b>Finance &rarr; Fees</b> and choose <b>Generate vouchers</b>.",
       "Choose the class or classes, the period and the due date.",
       "Confirm. Edura makes a voucher for every active student, using the current session's fee structures."],
      "A whole school's monthly vouchers in one step, with no calculation errors.",
      "Only active (paid-up) students are billed. Students waiting for their quote to be approved are skipped."),
    F("Record a payment and print a receipt", "Finance &rarr; Fees &rarr; open a voucher &rarr; Record a payment", "Fee collector, accountant",
      "Records money received against a voucher and gives a printable receipt.",
      ["Find the voucher by student name or voucher number.",
       "Choose <b>Record a payment</b>, enter the amount and method (cash, bank and so on) and save.",
       "Print the receipt for the family."],
      "Every rupee is recorded. Payments cannot be edited afterwards, and two people cannot accidentally collect more than is owed."),
    F("Fee adjustments", "Finance &rarr; Fee Adjustments", "Accountant, administrators",
      "Scholarships, discounts, waivers and extra charges on a voucher, each with a reason and the name of the person who approved it.",
      ["Open <b>Finance &rarr; Fee Adjustments</b>.",
       "Choose the voucher, the type (scholarship, discount, waiver or charge), the amount and the reason.",
       "Save."],
      "Every discount is explained and approved, so there are no unexplained gaps in your fee income.",
      "A reduction can never take a voucher below what has already been paid, and no voucher can go above PKR 21,474,836.47."),
    F("Late fees", "Finance &rarr; Fees", "Accountant, administrators",
      "Adds a late fee to every overdue voucher that has not been paid and has not been charged a late fee yet.",
      ["Open <b>Finance &rarr; Fees</b>.",
       "Apply the late fee. Edura charges it only to overdue, unpaid vouchers, and only once each."],
      "Fair and consistent late charges, applied in one click.",
      "If two people apply late fees at the same moment, each voucher is still charged only once."),
    F("Fee reminders", "Communications page &rarr; Send fee reminders", "Administrators",
      "Sends an in-app reminder to families with overdue vouchers.",
      ["Open the Communications page (type <code>/communications</code> after your Edura address).",
       "Choose <b>Send fee reminders</b>."],
      "Families are reminded without phone calls. Each overdue voucher gets at most one reminder per day."),
    F("Fee collectors", "Finance &rarr; Fee Collectors", "Accountant, administrators",
      "Shows how much each staff member collected, and by which payment method.",
      ["Open <b>Finance &rarr; Fee Collectors</b> and choose the dates."],
      "Easy end-of-day cash checks for each collector."),
    F("Income and expenses", "Finance &rarr; Income &amp; Expenses", "Accountant, administrators",
      "The school's own account book: money in (beyond fees) and money out (salaries, bills, supplies).",
      ["Open <b>Finance &rarr; Income &amp; Expenses</b> and choose <b>Add an entry</b>.",
       "Choose income or expense, the category, amount and date.",
       "To correct a mistake, void the entry with a reason. Entries are never deleted.",
       "Download as CSV for your accountant."],
      "Simple bookkeeping inside the same system, with a full trail of every correction."),
    F("Financial overview", "Finance &rarr; Financial Overview", "Owner, accountant",
      "Fees collected, fees still owed and money spent, on one screen.",
      ["Open <b>Finance &rarr; Financial Overview</b> and choose the period and campus."],
      "The owner sees the school's financial health at a glance."),
])

chapter("Exams and results", "From marks entry to published report cards.", [
    RAW("""<p>Results in Edura follow four stages, so marks are checked before families see them:</p>
<div class="flow"><span>Draft</span><i>&rarr;</i><span>Under review</span><i>&rarr;</i><span>Approved</span><i>&rarr;</i><span class="last">Published</span></div>
<p class="center small">A reviewer can send a sheet back to draft for corrections. Students and guardians only ever see published results.</p>"""),
    F("Report settings and grading scale", "Results &rarr; Report Settings", "Administrators, exam coordinator",
      "Sets the grade bands (for example A+ for 90% and above) used on report cards.",
      ["Open <b>Results &rarr; Report Settings</b>.",
       "Edit the grade bands. The lowest band must go down to 0% so every mark gets a grade.",
       "Save."],
      "Every report card uses the same grading rules."),
    F("Create an exam and enter marks", "Results &rarr; Results", "Administrators create; teachers enter marks",
      "An exam belongs to a class, session and term. Each subject gets its own marks sheet.",
      ["Open <b>Results &rarr; Results</b> and create the exam (for example \"Mid-term, Class 7\").",
       "Teachers open the marks sheet for their subject and enter a mark, or <b>absent</b>, for every student.",
       "When every student has a mark, choose <b>Submit for review</b>."],
      "Teachers enter marks once, and Edura does the totals, percentages and grades.",
      "Teachers can only open sheets for classes they teach."),
    F("Review, approve and publish", "Results &rarr; Results &rarr; open the exam", "Reviewer (Principal or exam coordinator), publisher",
      "Checks the marks before anyone outside the staff can see them.",
      ["Open the exam and choose <b>Start review</b> on a submitted sheet.",
       "Check the marks. <b>Approve</b> them, or choose <b>Return to draft</b> with a note so the teacher can fix them.",
       "When all sheets are approved, choose <b>Publish results to students</b>. Students and guardians can now see them."],
      "Mistakes are caught before they reach families, and results reach every home at the same moment."),
    F("Broadsheet and gradebook", "Results &rarr; Results &rarr; Broadsheet, Results &rarr; Gradebook", "Staff with results access",
      "The broadsheet shows a whole class's results for one exam. The gradebook shows every student's grades across all exams.",
      ["Open the exam and choose <b>Broadsheet</b>, or open <b>Results &rarr; Gradebook</b>."],
      "Class positions and progress over the year without making a spreadsheet."),
    F("Report cards", "Results &rarr; Results &rarr; open exam &rarr; student", "Staff; families see published ones",
      "A printable report card per student per exam, with marks, grades, attendance, teacher remarks and skill ratings.",
      ["Open the exam, pick a student and open their report card.",
       "Print it, or let families view it online once published."],
      "Professional report cards are ready the moment results are published. No typing."),
    F("Teacher remarks and comment bank", "Results &rarr; Teacher Remarks, Results &rarr; Comment Bank", "Teachers",
      "Remarks are the teacher's comments on a report card. The comment bank stores ready-made comments to reuse.",
      ["Add common comments to <b>Results &rarr; Comment Bank</b>.",
       "Open <b>Results &rarr; Teacher Remarks</b>, choose <b>New remark</b>, pick a student and write or choose a comment."],
      "Personal comments for a whole class in a fraction of the time."),
    F("Aptitude ratings", "Results &rarr; Aptitude Ratings", "Teachers",
      "Ratings for skills and behaviour, such as neatness, punctuality or teamwork, shown on the report card.",
      ["<b>Add a skill</b> and set its maximum rating.",
       "Rate each student for the term."],
      "Report cards show the whole child, not only marks."),
])

chapter("Teacher portal", "Everything a teacher does in Edura. Teachers only see their own classes and courses.", [
    F("Mark class attendance", "Academics &rarr; Attendance", "Teachers",
      "Marks each student present, late or absent for the day.",
      ["Open <b>Academics &rarr; Attendance</b> and choose your class and the date.",
       "Everyone starts as present. Change the students who are late or absent.",
       "Save, then finalise the day. Guardians of absent students get a notification."],
      "Takes under a minute, and guardians know the same morning if their child is absent.",
      "Once a day is finalised, teachers cannot change it. An administrator can correct it, and the correction is recorded."),
    F("Subject (course) attendance", "Academics &rarr; Courses &rarr; open a course &rarr; Attendance", "Teachers",
      "Attendance for one subject period, useful in colleges and academies where students change rooms.",
      ["Open your course and its attendance register.",
       "Mark the students and save. See summaries per student."],
      "Know exactly which lessons each student missed."),
    F("Your timetable", "Academics &rarr; Timetables", "Teachers",
      "Your own weekly timetable: which class, course and room in each period.",
      ["Open <b>Academics &rarr; Timetables</b> and choose the teacher view."],
      "Always up to date, on any device."),
    F("Courses and enrolment", "Academics &rarr; Courses", "Teachers and administrators",
      "A course is a subject taught to one or more classes (for example \"Mathematics, Class 6\"). Students are enrolled in it.",
      ["Choose <b>New course</b>, pick the class and subject, and save.",
       "Choose <b>Add students</b>. Search and filter by class, section or gender; students already in the course are ticked.",
       "Add more classes with <b>Add classes</b>, or copy the course to another campus."],
      "Each course becomes the home for lessons, quizzes, attendance, discussions and analytics.",
      "On the course page you also have a <b>random student picker</b> and a <b>group maker</b> for classroom activities."),
    F("Build course content: chapters and lessons", "Courses &rarr; open a course &rarr; Course content", "Teachers",
      "Organise teaching material into chapters, sections and lessons. A lesson can hold text, images, audio, PDF files, links and quizzes.",
      ["Open the course and choose <b>Course content</b>.",
       "Add a chapter, then sections and lessons inside it.",
       "Open a lesson and add parts with <b>Add a file</b>, text, links or a quiz.",
       "Publish now, or schedule the lesson to open on a date. Students only see published lessons.",
       "To reuse another teacher's work, choose <b>Copy lessons from a shared course</b> from the campus library."],
      "Students can learn and revise at home, and good lessons can be shared and reused across the school."),
    F("Create an online quiz", "Results &rarr; Assignments &amp; Quizzes, or inside a course", "Teachers",
      "Online quizzes that students take on a computer or phone. Most question types are marked automatically.",
      ["Create the quiz, give it a title and choose the course.",
       "Set when it opens and closes, the time limit, the number of attempts and whether students may see the right answers after results are published.",
       "Add questions (see the table below), or reuse questions from your <b>question bank</b>.",
       "Publish the quiz. Enrolled students see it under <b>My Quizzes</b>."],
      "Instant marking saves hours, and every student gets the questions in a different order to reduce copying."),
    RAW("<h3 class=\"plain\">Question types</h3>" + table(["Type", "The student...", "Marked by"], [
        ["Multiple choice", "picks one answer", "Edura"],
        ["Multiple answers", "picks all correct answers (part marks)", "Edura"],
        ["True or false", "picks true or false", "Edura"],
        ["Short answer", "types a word or phrase", "Edura (teacher can change it)"],
        ["Fill in the blanks", "fills each gap", "Edura, per blank"],
        ["Number", "types a number (a small margin can be allowed)", "Edura"],
        ["Long answer", "writes a paragraph or essay", "Teacher"],
        ["Matching", "pairs items on the left with items on the right", "Edura, per pair"],
        ["Ordering", "puts items in the right order", "Edura, per position"],
        ["Categorise", "sorts items into groups", "Edura, per item"],
        ["Reading passage", "reads a text and answers the questions under it", "Each question"],
        ["Drawing", "draws or marks on a picture", "Teacher"],
    ], "qtypes") + "<p class=\"small\">Any question can include a picture or an audio clip.</p>"),
    F("Mark answers and publish quiz results", "Assignments &amp; Quizzes &rarr; open quiz &rarr; attempts", "Teachers",
      "Review attempts, mark long answers and drawings, and release results.",
      ["Open the quiz and its list of attempts.",
       "Open an attempt and choose <b>Mark attempt</b> for answers that need a teacher. You can also change an automatic mark and add feedback.",
       "Publish the results. Students and guardians can now see the marks."],
      "You only mark what needs a human eye. Edura does the rest."),
    F("Quiz analytics", "Assignments &amp; Quizzes &rarr; open quiz &rarr; Analytics", "Teachers",
      "Shows how the class did: average, highest and lowest scores, a score spread, how many got each question right, and which wrong answers were popular.",
      ["Open the quiz and choose <b>Analytics</b>."],
      "See at once which topic the class did not understand, and reteach it."),
    F("Assignments and marks-only records", "Results &rarr; Assignments &amp; Quizzes", "Teachers",
      "For work done on paper: create an assessment, enter each student's marks and publish them.",
      ["Choose <b>New assessment</b>, pick the type and course.",
       "Enter marks for each student, then publish."],
      "Paper tests and projects still count in the gradebook and reach families."),
    F("Pathways and certificates", "Academics &rarr; Pathways", "Teachers create; students follow",
      "A pathway is a learning route made of several courses or lessons, such as \"Basic Computer Skills\". Students who finish it get a printable certificate.",
      ["Open <b>Academics &rarr; Pathways</b> and create a pathway.",
       "Add its steps and choose <b>Assign to students</b>. Teachers can assign a pathway only to students already in one of their courses (others are shown as skipped); administrators can assign anyone.",
       "Follow each student's progress and grade. Certificates are created when they finish."],
      "Motivates students with clear goals and gives them a certificate to be proud of."),
    F("Early literacy", "Academics &rarr; Early Literacy", "Teachers of young learners",
      "Short activities for young children: letters, phonics, vocabulary, reading, counting, number words and number facts, at three levels.",
      ["Open <b>Academics &rarr; Early Literacy</b>.",
       "Choose an activity and level, then <b>Assign to students</b>.",
       "Review each child's results."],
      "Young learners practise basic skills in a playful way, and the teacher can see who needs help."),
    F("Course discussions", "Academics &rarr; Discussions", "Teachers and students",
      "A question-and-answer board for each course. Students ask, classmates and teachers reply, and the teacher can mark the best answer.",
      ["Open <b>Academics &rarr; Discussions</b> and choose the course.",
       "Choose <b>Start a topic</b>, or reply to one.",
       "Mark a reply as the accepted answer so everyone can find it."],
      "Questions get answered outside class time, and the answers help the whole class."),
    F("Learning analytics, points and awards", "Results &rarr; Learning Analytics", "Teachers, administrators",
      "Shows each course's progress: lessons finished, quiz scores, active students and those falling behind. Teachers can also give points and badges.",
      ["Open <b>Results &rarr; Learning Analytics</b> and choose a course.",
       "Look for students who are behind and follow up.",
       "Give an award to a student for good work.",
       "Administrators can design badges in <b>Learning &rarr; Badges</b> (<b>Add a badge</b>)."],
      "Spot problems early and keep students motivated."),
    F("Live meetings: teach a class online", "Academics &rarr; Live Meetings", "Teachers (Enterprise plan)",
      "Run an online class inside Edura with video, screen sharing, a shared whiteboard and chat. You choose who is invited: whole sections, classes, or single students from the classes you teach. Each student is invited once, however many of your choices include them, and only invited students can join, even if someone shares the link.",
      ["Open <b>Academics &rarr; Live Meetings</b> and choose <b>New meeting</b>.",
       "Type a title, choose <b>Start now</b> or <b>Schedule for later</b> (date, time and an optional length), and tick <b>Waiting room</b> if you want to let each student in yourself.",
       "Under <b>Who is invited</b>, tick <b>All my classes</b>, whole sections, classes, or search for single students. The form shows how many students will be invited.",
       "Students get a notification with a <b>Join</b> link; a scheduled class also sends a reminder 10 minutes before (while the server is on) and a notice when you start it.",
       "In the meeting, use the bottom bar for your microphone, camera, <b>Share screen</b>, <b>Whiteboard</b>, <b>People</b> and <b>Chat</b>. <b>End for all</b> closes the meeting for everyone.",
       "In <b>People</b> you can mute a student or everyone, remove a student (they may join again), ban a student (they cannot rejoin until you unban them), lock the meeting, turn the waiting room on or off, let waiting students in, and stop students from chatting.",
       "Students cannot share their screen on their own: they press <b>Ask to share</b>, you see the request in <b>People</b> and choose <b>Allow</b> or <b>Refuse</b>. Only one screen is shared at a time; <b>Stop share</b> ends a student's sharing.",
       "Afterwards, open the meeting from <b>History</b> (<b>Attendance &amp; board</b>) to see who attended, when they joined and left, for how many minutes, reconnects, and who was removed or banned, plus the chat and the saved whiteboard."],
      "Teach from anywhere and keep an attendance record, without a separate video app or accounts outside Edura.",
      "Video and screen sharing work once Edura's video service is switched on for your school; until then the meeting still has the whiteboard, chat and attendance. Students join with their microphone and camera off."),
    F("The meeting whiteboard", "In a live meeting &rarr; Whiteboard", "Teachers; students when allowed",
      "A large shared board inside the meeting. Everything you draw appears on every student's screen at once, students who join late see the whole board, and it is saved with the meeting.",
      ["In the meeting, press <b>Whiteboard</b> to open it for everyone (press again to close it). Use the tabs at the top to switch between the whiteboard, a shared screen and the video.",
       "Pick a tool: pen, highlighter, eraser, text, line, arrow, rectangle, circle or triangle; choose a colour and thickness. <b>Select and move</b> lets you drag something you drew. You can also insert a picture.",
       "Use <b>Undo</b> and <b>Redo</b>, zoom in and out, move the view with the hand tool, and change the background (plain, grid or lines). <b>Clear</b> empties the board.",
       "To let students draw, tick <b>Students may draw</b> in <b>People</b>. Students can then add pen strokes, text and shapes and change only their own; untick it to stop them at any time.",
       "Download the board as <b>PNG</b> or <b>PDF</b> from the corner buttons, during the class or later from the meeting's history."],
      "Explain equations and diagrams as you would on a classroom board, and keep the notes for later."),
])

chapter("Student portal", "What students do in Edura. Students only see their own work.", [
    F("Sign in as a student", "Sign in &rarr; Students", "Students",
      "Students sign in with three things: the school code, their username and their password.",
      ["Choose the <b>Students</b> door.",
       "Type the school code, your username and password (from your school).",
       "The first time, choose your own new password."],
      "Students do not need an email address to use Edura."),
    F("My learning", "Results &rarr; My Learning", "Students",
      "Your home for learning: your courses, the next lesson to do, your points, streak, badges and skills.",
      ["Open <b>My Learning</b>.",
       "Choose a course, then open the next lesson under <b>Up next</b>.",
       "Read, watch or listen to each part. Your progress is saved as you go."],
      "You always know what to do next, and you can learn at your own speed."),
    F("Take a quiz", "Results &rarr; My Quizzes", "Students",
      "Shows the quizzes your teachers have opened for you.",
      ["Open <b>My Quizzes</b> and choose <b>Start</b> on a quiz.",
       "Answer the questions. Your answers are saved automatically as you go.",
       "Watch the timer if there is one. When time runs out, the quiz is submitted with your saved answers.",
       "Choose <b>Submit</b> when you finish. If you lose internet or close the page, choose <b>Resume</b> to continue."],
      "Get your marks quickly, and never lose your answers if the internet drops."),
    F("Submit homework", "Academics &rarr; Homework", "Students",
      "Your homework list with due dates.",
      ["Open the homework, do the task and submit it.",
       "See the mark and feedback when the teacher has marked it."],
      "Nothing is lost, and you always know what is due."),
    F("Revision", "Results &rarr; Revision", "Students",
      "Edura brings back questions you found hard, at the right time, so you remember them for longer.",
      ["Open <b>Revision</b> and answer today's questions.",
       "Come back each day. Questions you get right come back less often."],
      "A few minutes a day helps you remember much more before exams."),
    F("My pathways and certificates", "Results &rarr; My Pathways", "Students",
      "The learning routes your teacher has given you, with your progress.",
      ["Open <b>My Pathways</b>, choose a pathway and continue the next step.",
       "When you finish, open and print your certificate."],
      "Clear goals and a certificate to show for your work."),
    F("Points, streaks, badges and leaderboard", "Results &rarr; Leaderboard, My Learning", "Students",
      "You earn points for finishing lessons and quizzes. Learning on several days in a row builds a streak. Badges and trophies reward good work.",
      ["See your points, streak and badges on <b>My Learning</b>.",
       "Open <b>Leaderboard</b> to see rankings for your class, course or campus."],
      "Learning feels like a game, and students want to come back every day."),
    F("Early literacy activities", "Academics &rarr; Early Literacy", "Young students",
      "Fun short activities with letters, sounds, words, reading and numbers.",
      ["Open <b>Early Literacy</b> and play the activity your teacher gave you."],
      "Young children practise the basics in an enjoyable way."),
    F("Timetable, attendance, results and fees", "Academics &rarr; Timetables / Attendance; Results &rarr; My Results; Finance &rarr; Fees", "Students",
      "Your own timetable, attendance record, published results and report cards, and your fee vouchers and balance.",
      ["Open each page from the menus listed above."],
      "All your school information in one place, any time."),
    F("Discussions and messages", "Academics &rarr; Discussions, People &rarr; Messages", "Students",
      "Ask questions in your course discussion, or message your teacher directly.",
      ["Open <b>Discussions</b> and choose <b>Start a topic</b>, or open <b>Messages</b> and choose <b>New message</b>."],
      "Get help without waiting for the next class."),
    F("Join a live class", "Academics &rarr; Live Meetings, or the meeting notification", "Students (Enterprise plan)",
      "Your teacher can invite you to an online class. You see it under <b>Live Meetings</b> and get a notification with a <b>Join</b> link. Only invited students can join, and you must be signed in with your own account.",
      ["Open the notification, or <b>Academics &rarr; Live Meetings</b>, and press <b>Join</b>. If you were signed out, sign in and Edura brings you back to the class.",
       "If the class has not started, the page waits and opens the class by itself when your teacher starts it. If the teacher uses a waiting room, wait until they let you in.",
       "Choose whether to turn your microphone and camera on (both are off unless you tick them), then press <b>Join the meeting</b>.",
       "Use <b>Chat</b> to write to the class. To show your screen, press <b>Ask to share</b> and wait for your teacher to allow it.",
       "When the teacher opens the whiteboard you see it live; you can draw on it only if the teacher allows it."],
      "Take part in class from home, see everything the teacher writes, and your attendance is recorded.",
      "If the teacher removes you, you can join again; if they ban you, you cannot rejoin that meeting."),
])

chapter("Guardian portal", "What parents and guardians see. Guardians only see their own children.", [
    F("Sign in as a guardian", "Sign in &rarr; Guardians", "Guardians",
      "The school creates your account when it enrols your child, using your email and mobile number.",
      ["Choose the <b>Guardians</b> door.",
       "Type your email and the temporary password from the school, then choose your own password."],
      "One account for all your children at the school."),
    F("My children's progress", "Results &rarr; Child Progress", "Guardians",
      "For each child linked to you: lessons done, points, streaks, skills and recent quiz results.",
      ["Open <b>Child Progress</b>.",
       "Choose a child if you have more than one."],
      "See how your child is really doing every week, not only at report-card time."),
    F("Attendance and absence alerts", "Academics &rarr; Attendance", "Guardians",
      "Your child's daily attendance. You get a notification in Edura when your child is marked absent.",
      ["Open <b>Attendance</b> to see the record by date.",
       "Check the bell for absence notifications."],
      "Know the same day if your child is not in school."),
    F("Results and report cards", "Results &rarr; My Results", "Guardians",
      "Your child's published exam results, report cards, and quiz and assignment marks.",
      ["Open <b>My Results</b> and choose the exam."],
      "Results reach you the moment the school publishes them."),
    F("Fees and receipts", "Finance &rarr; Fees", "Guardians",
      "Each child's fee vouchers, what is paid and what is still owed.",
      ["Open <b>Fees</b> to see vouchers, due dates and balances."],
      "No confusion about what is owed. You see the same figures as the school office."),
    F("Homework, timetable and courses", "Academics menu", "Guardians",
      "See your child's homework and due dates, weekly timetable and courses.",
      ["Open <b>Homework</b>, <b>Timetables</b> or <b>Courses</b> from the Academics menu."],
      "Help your child plan the week and keep up."),
    F("Message your child's teachers", "People &rarr; Messages", "Guardians",
      "Private messages with the teachers who teach your child and with the school office.",
      ["Open <b>Messages</b> and choose <b>New message</b>.",
       "Pick the teacher and write your message. Replies appear in the same conversation."],
      "A direct, private line to the school, without sharing personal phone numbers."),
])

chapter("Communication and school operations", "Notifications, messages, announcements, incidents and supply requests.", [
    F("Notifications", "Bell in the top bar", "Everyone",
      "Edura tells you about new events: an absence, a published result, a new calendar event, a fee reminder, a message and more.",
      ["Click the bell to see new notifications. Click one to open the related page.",
       "Use <b>Mark read</b> or <b>Mark all as read</b>.",
       "Open the full inbox to see older notifications."],
      "Important news reaches the right person without phone calls or group chats."),
    RAW("<h3 class=\"plain\">Who can send messages to whom</h3>" + table(["From", "Can message"], [
        ["Staff", "Other staff, plus students and guardians of the students they teach (staff who manage people can message any student or guardian)"],
        ["Student", "Their teachers and staff who manage people"],
        ["Guardian", "Their child's teachers and staff who manage people"],
        ["Not allowed", "Student to student, guardian to guardian, and student to guardian"],
    ]) + "<p class=\"small\">Each conversation can only be read by the two people in it.</p>"),
    F("Messages", "People &rarr; Messages", "Everyone",
      "Private one-to-one conversations inside Edura.",
      ["Open <b>People &rarr; Messages</b> and choose <b>New message</b>.",
       "Choose the person and write. Unread messages show a count."],
      "Safe, recorded communication without sharing personal phone numbers."),
    F("Announcements", "Communications page", "Staff with the send-messages permission",
      "Send a notice, class message, event or exam message to staff, students and guardians, or to one class only.",
      ["Open the Communications page (type <code>/communications</code> after your Edura address).",
       "Choose the type, the audience and (if needed) the class.",
       "Write the message and send it.",
       "The message history shows how many people it reached."],
      "One announcement reaches everyone who needs it, and nobody who does not."),
    F("Incidents", "Admin &rarr; Incidents", "Staff report; administrators manage",
      "Records behaviour, safety, bullying and other incidents, and tracks them until they are resolved.",
      ["Open <b>Admin &rarr; Incidents</b> and report the incident with details.",
       "An administrator chooses <b>Assign a reviewer</b>. Inside a campus, only that campus's people (and staff for the whole organization) can be chosen.",
       "The reviewer moves it through its stages and writes the resolution before closing it."],
      "Serious matters are never forgotten, and there is a clear record of how each one was handled."),
    F("Requisitions (supply requests)", "Requisitions page", "Staff request; administrators review",
      "Staff ask for supplies: stationery, equipment, furniture, maintenance, books, IT, event items and more.",
      ["Open the Requisitions page (type <code>/requisitions</code> after your Edura address) and choose <b>New requisition</b>.",
       "Describe what is needed and submit.",
       "The reviewer approves or rejects it. When the items are delivered, choose <b>Mark fulfilled</b>.",
       "Every step is kept in the request's history."],
      "No more lost paper requests. Everyone can see where their request stands."),
])

chapter("How do I...? Quick reference", "Find the right page fast.", [
    RAW(table(["I want to...", "Go to", "Who"], [
        ["Add a teacher", "People &rarr; Staff &rarr; Add teacher", "Admin"],
        ["Teach a class online", "Academics &rarr; Live Meetings &rarr; New meeting", "Teacher"],
        ["Join an online class", "Academics &rarr; Live Meetings, or the meeting notification", "Student"],
        ["Add one student", "People &rarr; Students (then a quote)", "Admin"],
        ["Add many students or staff", "People &rarr; Students &rarr; Import, export and bulk actions", "Admin"],
        ["Activate waiting students", "People &rarr; Student Store / Quotes", "Owner, admin"],
        ["Reset someone's password", "Open the person &rarr; Reset password", "Admin"],
        ["Stop someone signing in", "People &rarr; Users &amp; Roles &rarr; Suspend", "Admin"],
        ["Give someone more access", "People &rarr; Users &amp; Roles", "Admin"],
        ["Create a new role", "People &rarr; Roles &amp; Permissions", "Admin"],
        ["Start a new academic year", "Academics &rarr; Academic Periods &rarr; Copy from another year", "Admin"],
        ["Create a class", "Academics &rarr; Classes &amp; Year Groups &rarr; Add a class", "Admin"],
        ["Build the timetable", "Academics &rarr; Timetables", "Admin"],
        ["Announce a holiday", "Academics &rarr; Calendar &rarr; Add event &rarr; Publish", "Admin"],
        ["Promote students", "Academics &rarr; Promotions", "Admin"],
        ["Promote all classes at year end", "Academics &rarr; Promotions &rarr; Promote all classes", "Admin"],
        ["Hold a student back a year", "Academics &rarr; Promotions &rarr; class &rarr; Hold back", "Admin"],
        ["See past students", "People &rarr; Alumni", "Admin"],
        ["Mark attendance", "Academics &rarr; Attendance", "Teacher"],
        ["Set homework", "Academics &rarr; Homework &rarr; Assign homework", "Teacher"],
        ["Add a lesson", "Courses &rarr; course &rarr; Course content", "Teacher"],
        ["Make an online quiz", "Results &rarr; Assignments &amp; Quizzes", "Teacher"],
        ["Enter exam marks", "Results &rarr; Results &rarr; exam &rarr; marks sheet", "Teacher"],
        ["Publish exam results", "Results &rarr; Results &rarr; exam &rarr; Publish results", "Reviewer"],
        ["Print a report card", "Results &rarr; Results &rarr; exam &rarr; student", "Staff"],
        ["Set fees", "Finance &rarr; Fee Structures", "Accountant"],
        ["Make monthly vouchers", "Finance &rarr; Fees &rarr; Generate vouchers", "Accountant"],
        ["Take a fee payment", "Finance &rarr; Fees &rarr; voucher &rarr; Record a payment", "Collector"],
        ["Give a scholarship or discount", "Finance &rarr; Fee Adjustments", "Accountant"],
        ["See who owes fees", "Finance &rarr; Fees, Financial Overview", "Accountant"],
        ["Record an expense", "Finance &rarr; Income &amp; Expenses &rarr; Add an entry", "Accountant"],
        ["Lend a library book", "Academics &rarr; Library &rarr; Lend a book", "Librarian"],
        ["Report an incident", "Admin &rarr; Incidents", "Staff"],
        ["Request supplies", "/requisitions &rarr; New requisition", "Staff"],
        ["Check who changed something", "Admin &rarr; Audit Log", "Owner"],
        ["Add a campus", "Admin &rarr; Campuses &rarr; New campus", "Owner"],
        ["Add a school or college to your organization", "Admin &rarr; Organization &rarr; Add an institute", "Super Admin"],
        ["Take a quiz", "Results &rarr; My Quizzes", "Student"],
        ["See my child's progress", "Results &rarr; Child Progress", "Guardian"],
        ["Message a teacher", "People &rarr; Messages &rarr; New message", "Student, guardian"],
        ["Ask an AI app about my Edura data", "Account &rarr; Connected AI apps", "Everyone"],
    ], "quick")),
])

chapter("Security and privacy, in simple words", "How Edura keeps your school's information safe.", [
    RAW("""
<div class="cards">
 <div class="card"><b>Your data is kept apart</b><span>Every school's data is separated inside the database itself. One school can never see another school's records.</span></div>
 <div class="card"><b>Campuses are kept apart too</b><span>Staff limited to one campus cannot see the others.</span></div>
 <div class="card"><b>Strong passwords and two-step sign-in</b><span>Passwords are stored in a form that cannot be read back. Owners and administrators must use a second code from their phone.</span></div>
 <div class="card"><b>Access checked every time</b><span>Edura checks a person's role on its servers for every action, so hiding or guessing a page address does not give access.</span></div>
 <div class="card"><b>Private details protected</b><span>Phone numbers and addresses are encrypted when stored.</span></div>
 <div class="card"><b>Nothing silently deleted</b><span>Payments cannot be edited, ledger entries are voided with a reason, people are archived rather than deleted, and the audit log records important changes.</span></div>
 <div class="card"><b>Protection against attacks</b><span>Too many sign-in attempts or requests are slowed down or blocked automatically.</span></div>
 <div class="card"><b>Sign out everywhere</b><span>Lost a phone? Sign out of every device at once from your account page.</span></div>
</div>
<h3 class="plain">Good habits for your school</h3>
<ul class="ticks">
 <li>Give each person their own account. Never share passwords.</li>
 <li>Give people only the roles they need for their job.</li>
 <li>Hand out temporary passwords privately, not in group chats.</li>
 <li>Archive staff and students on the day they leave.</li>
 <li>Owners: keep your recovery codes in a safe place.</li>
 <li>Check the audit log from time to time.</li>
</ul>"""),
])

chapter("Good to know and common questions", "Current limits, and answers to questions schools often ask.", [
    RAW("<h3 class=\"plain\">Good to know</h3>" + table(["Topic", "How it works today"], [
        ["Notifications", "Notifications appear inside Edura (the bell). Email, SMS and WhatsApp messages are not sent yet."],
        ["Fee payments", "Families pay the school in the usual way (cash, bank). The school records each payment in Edura. Online card payment is not available yet."],
        ["Paying Edura", "Pay for a quote using the payment QR code and WhatsApp contact shown in Edura; Edura then approves the quote."],
        ["File uploads", "Pictures, audio and PDF files in lessons and quizzes need file storage to be switched on for your school. Ask Edura if uploads are not working."],
        ["Language", "Screens are in English. The Rahbar help chat also understands Roman Urdu and Urdu."],
        ["Updates", "New messages appear as soon as they are sent; discussions refresh every few seconds. You do not need to reload the page."],
        ["Two pages without a menu link", "Announcements (<code>/communications</code>) and Requisitions (<code>/requisitions</code>) open by typing the address."],
        ["AI apps", "You can connect an AI app such as Claude or LM Studio to ask about your data (Account &rarr; Connected AI apps). It can only read, and only what you can see. Claude on the web and phone, and ChatGPT, cannot connect yet; they need a sign-in button that is still to come."],
    ]) + "<h3 class=\"plain\">Common questions</h3>" + "".join(
        f'<div class="qa"><b>{q}</b><p>{a}</p></div>' for q, a in [
            ("A student cannot sign in.", "Check three things: the student is not still waiting for payment (their quote must be approved), they are typing the right school code and username, and their account is not archived or suspended. If they forgot the password, reset it from their profile."),
            ("A teacher cannot see a class or a marks sheet.", "Teachers only see the classes and courses they teach. Make sure they are the course's teacher, or are assigned in the timetable."),
            ("A menu in this guide is missing for me.", "Either your school's plan does not include that feature (the owner can upgrade under Admin &rarr; Upgrade Plan), or your role does not include that permission (ask your administrator to add it in People &rarr; Users &amp; Roles)."),
            ("Which plan includes what?", "Basic runs a school day to day: students, staff, classes, timetables, attendance, homework, courses, assignments, exam results, fees and announcements, on one campus, for up to 180 students and 15 teachers. Standard adds finance, gradebook and remarks, staff attendance, custom roles, library, incidents, requisitions and one sub-campus, for up to 450 students and 35 teachers. Enterprise adds the learning platform, Early Literacy, Play &amp; Learn, Live Meetings, unlimited campuses and several institutes in one organization, for any number of students and up to 150 teachers. Moving to a bigger plan needs Edura to confirm your payment first. See the Pricing page or Admin &rarr; Upgrade Plan."),
            ("What happens when the academic year ends?", "The first time anyone uses Edura after the year's last day, every class moves up one level into the next year, held-back students repeat their class, and the highest class moves to Alumni. If the next year has not been created yet, nothing moves and administrators see a reminder on the dashboard."),
            ("I made a mistake in attendance after finalising it.", "Ask an administrator to correct it. The correction is saved in the audit log."),
            ("A student does not appear when I generate vouchers.", "Only active students in a class of the current session are billed. Check that the student is active and placed in a class."),
            ("I entered a payment by mistake.", "Payments cannot be edited, which protects your records. Ask your accountant to record a fee adjustment with the reason."),
            ("Guardians say they cannot see results.", "Results appear only after they are published. Check the exam's stage in Results."),
            ("Two siblings share one guardian.", "Use the same guardian email for both children; Edura links them to one guardian account automatically."),
            ("I lost my phone with the authenticator app.", "Sign in with one of your recovery codes, then set up two-step verification again on your new phone."),
            ("How do I get help?", "Use the Rahbar help chat, or contact Edura support using the WhatsApp contact shown in the app."),
            ("Can an AI app I connect see other students' data?", "No. It sees only what your own Edura screens show you, with every person turned into a code (names, contacts and remarks stay in Edura), and it cannot change anything. Remove the connection under Account &rarr; Connected AI apps whenever you like."),
        ])),
])

chapter("Glossary", "Words used in Edura and in this guide.", [
    RAW(table(["Word", "Meaning"], [
        ["Organization", "Your school, college or academy as a whole in Edura, or a group of them under one Super Admin"],
        ["Institute", "One school, college or academy inside an organization, with its own campuses and administrator"],
        ["Super Admin", "Runs the whole organization: Owner of every institute, manages the plan and payments"],
        ["Campus", "One branch of your organization"],
        ["School code", "The short name of your organization; students type it when they sign in"],
        ["Portal (sign-in door)", "The entrance for each kind of person: owner, administrator, teacher, student or guardian"],
        ["Role", "A named set of permissions, such as Teacher or Accountant"],
        ["Permission", "One thing a person is allowed to do, such as record fee payments"],
        ["Session", "An academic year"],
        ["Term", "A part of a session, such as a semester or a quarter"],
        ["Section", "A group of classes, such as Primary or Secondary"],
        ["Course", "A subject taught to one or more classes, with its lessons, quizzes and students"],
        ["Pathway", "A learning route made of several steps, with a certificate at the end"],
        ["Live meeting", "An online class in Edura with video, screen sharing, a shared whiteboard and chat, open only to the students the teacher invited"],
        ["Waiting room", "In a live meeting, students wait until the teacher lets them in"],
        ["Voucher", "A fee bill for one student for one period"],
        ["Fee structure", "The rule that decides what a student must pay"],
        ["Adjustment", "A scholarship, discount, waiver or extra charge on a voucher"],
        ["Quote", "A list of new students that the school pays Edura for, so they become active"],
        ["Pending (waiting for payment)", "A student who has been added but whose quote is not approved yet"],
        ["Publish", "Make something visible to students and guardians"],
        ["Finalise", "Lock a day's attendance so it can no longer be changed by teachers"],
        ["Archive", "Stop a person's access while keeping all their records"],
        ["Alumni", "Students who finished the highest class; they can look at their records but change nothing"],
        ["Streak", "The number of days in a row a student has been learning"],
        ["Two-step verification", "A second sign-in check using a code from an app on your phone"],
        ["Audit log", "A permanent record of who did what, and when"],
        ["AI app connection (MCP)", "A key that lets an AI app read what you can see in Edura, with people as codes, and nothing more. MCP (Model Context Protocol) is the standard way AI apps connect to other services"],
    ])),
])

# ---------------------------------------------------------------- template
CSS = """
@page { size: A4; margin: 20mm 17mm 18mm 17mm;
  @top-left { content: "Edura User Guide"; font: 600 8pt 'Noto Sans'; color: #7a8a82; }
  @bottom-center { content: counter(page); font: 600 8.5pt 'Noto Sans'; color: #298559; } }
@page cover { margin: 0; @top-left{content:none} @bottom-center{content:none} }
:root { --g:#298559; --gd:#1e6b47; --gs:#ebf6f0; --ink:#1c2a23; --mute:#5d6e65; --line:#dfe7e2; }
* { box-sizing: border-box; }
html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { font-family: 'Noto Sans', sans-serif; font-size: 10pt; line-height: 1.5; color: var(--ink); margin: 0; }
.cover { page: cover; height: 297mm; background: linear-gradient(160deg,#298559 0%,#1e6b47 60%,#174f36 100%);
  color: #fff; padding: 34mm 22mm 22mm; display: flex; flex-direction: column; break-after: page; position: relative; overflow: hidden; }
.cover .mark { width: 22mm; height: 22mm; border-radius: 6mm; background: #fff; color: var(--g); display:flex;
  align-items:center; justify-content:center; font: 800 26pt 'Noto Sans'; }
.cover .brand { font: 700 15pt 'Noto Sans'; letter-spacing: .5px; margin-top: 7mm; opacity: .9; }
.cover h1 { font-size: 40pt; line-height: 1.08; margin: 30mm 0 6mm; font-weight: 800; }
.cover .sub { font-size: 14pt; max-width: 150mm; opacity: .92; line-height: 1.45; }
.cover .who { margin-top: 14mm; display: flex; flex-wrap: wrap; gap: 3mm; }
.cover .who span { border: 1px solid rgba(255,255,255,.55); border-radius: 20px; padding: 1.6mm 4.5mm; font-size: 10pt; }
.cover .foot { margin-top: auto; font-size: 9.5pt; opacity: .85; border-top: 1px solid rgba(255,255,255,.35); padding-top: 5mm; display:flex; justify-content:space-between; }
.cover .ring { position:absolute; right:-45mm; top:95mm; width:150mm; height:150mm; border-radius:50%; border: 22mm solid rgba(255,255,255,.06); }
.toc { page: toc; break-after: page; }
.toc h2 { font-size: 22pt; color: var(--gd); margin: 0 0 6mm; border: 0; padding: 0; }
.toc ol { list-style: none; padding: 0; margin: 0; }
.toc li.ch { margin-top: 1.8mm; }
.toc a { color: inherit; text-decoration: none; display: flex; align-items: baseline; }
.toc li.ch > a { font-weight: 700; font-size: 10.5pt; color: var(--gd); }
.toc li.ft > a { font-size: 9pt; padding-left: 9mm; color: #33433b; line-height: 1.38; }
.toc .n { width: 9mm; flex: none; }
.toc li.ft .n { width: 9mm; color: var(--mute); }
.toc .dots { flex: 1; border-bottom: 1px dotted #b9c6bf; margin: 0 2mm; transform: translateY(-1.2mm); }
.toc .pg { flex: none; min-width: 6mm; text-align: right; font-variant-numeric: tabular-nums; }
.chapter { break-before: page; }
.chap-head { background: var(--gs); border-left: 5px solid var(--g); border-radius: 0 8px 8px 0; padding: 5mm 6mm; margin-bottom: 6mm; }
.chap-head .num { font: 700 9pt 'Noto Sans'; color: var(--g); letter-spacing: 1.5px; text-transform: uppercase; }
.chap-head h2 { font-size: 21pt; margin: 1mm 0 0; color: var(--gd); line-height: 1.15; }
.chap-head p { margin: 2mm 0 0; color: var(--mute); }
h3.plain { font-size: 12.5pt; color: var(--gd); margin: 6mm 0 2.5mm; break-after: avoid; }
p.lead { font-size: 11pt; }
.small { font-size: 8.5pt; color: var(--mute); }
.center { text-align: center; }
.feature { border: 1px solid var(--line); border-radius: 8px; margin: 0 0 5mm; break-inside: avoid; overflow: hidden; }
.feature > .fh { background: #f6f9f7; border-bottom: 1px solid var(--line); padding: 3mm 4.5mm; }
.feature h3 { margin: 0; font-size: 12pt; color: var(--ink); }
.feature h3 .n { color: var(--g); margin-right: 2mm; }
.feature .meta { font-size: 8.3pt; color: var(--mute); margin-top: 1mm; }
.feature .meta b { color: #3b4b43; font-weight: 600; }
.feature .row { display: grid; grid-template-columns: 27mm 1fr; gap: 3mm; padding: 2.4mm 4.5mm; }
.feature .row + .row { border-top: 1px dashed #e7ede9; }
.feature .row p, .feature .row ol { margin: 0; }
.feature ol { padding-left: 5mm; }
.feature ol li { margin: .6mm 0; }
.tag { display: inline-block; font: 700 7.4pt 'Noto Sans'; letter-spacing: .4px; text-transform: uppercase; padding: .8mm 2mm; border-radius: 4px; white-space: nowrap; height: fit-content; }
.t-what { background: #e6eef9; color: #234c86; }
.t-how  { background: #fdf1dc; color: #8a5a06; }
.t-why  { background: var(--gs); color: var(--gd); }
.t-tip  { background: #f1ecfa; color: #5a3d8f; }
.row.why p { color: var(--gd); font-weight: 500; }
.legend { display: grid; gap: 2mm; margin: 3mm 0 4mm; }
.legend .tag { width: 30mm; text-align: center; margin-right: 3mm; }
table { width: 100%; border-collapse: collapse; margin: 2mm 0 4mm; font-size: 9pt; break-inside: auto; }
thead { display: table-header-group; }
tr { break-inside: avoid; }
th { background: var(--g); color: #fff; text-align: left; font-weight: 600; padding: 1.7mm 3mm; }
th:first-child { border-radius: 6px 0 0 0; } th:last-child { border-radius: 0 6px 0 0; }
td { padding: 1.5mm 3mm; border-bottom: 1px solid var(--line); vertical-align: top; }
tbody tr:nth-child(even) td { background: #f8fbf9; }
table.steps td:first-child { font: 800 12pt 'Noto Sans'; color: var(--g); text-align: center; width: 10mm; }
table.steps td:last-child, table.quick td:last-child { white-space: nowrap; color: var(--mute); }
table.portals td:first-child { width: 30mm; }
table.compare td:first-child { color: #8a4b3c; width: 47%; }
table.compare td:last-child { color: var(--gd); font-weight: 500; }
table.tight { font-size: 8.7pt; } table.tight td { padding: 1.1mm 3mm; } table.tight th { padding: 1.4mm 3mm; }
.cards { display: grid; grid-template-columns: 1fr 1fr; gap: 3mm; margin: 2mm 0 4mm; }
.card { border: 1px solid var(--line); border-top: 3px solid var(--g); border-radius: 6px; padding: 3mm 3.5mm; break-inside: avoid; }
.card b { display: block; color: var(--gd); margin-bottom: .8mm; }
.card span { font-size: 9pt; color: #3b4b43; }
.box { border-radius: 6px; padding: 3mm 4mm; margin: 3mm 0; break-inside: avoid; }
.box.note { background: #fff8e8; border-left: 4px solid #e2a420; }
.box b { font-size: 9pt; }
.box p { margin: 1mm 0 0; font-size: 9pt; }
.flow { display: flex; align-items: center; justify-content: center; gap: 2mm; margin: 5mm 0 2mm; }
.flow span { background: var(--gs); border: 1.5px solid var(--g); color: var(--gd); font-weight: 700; border-radius: 20px; padding: 2mm 5mm; font-size: 9.5pt; }
.flow span.last { background: var(--g); color: #fff; }
.flow i { color: var(--g); font-style: normal; font-size: 14pt; }
.qa { border-left: 3px solid var(--g); padding: 1mm 0 1mm 4mm; margin: 0 0 3.5mm; break-inside: avoid; }
.qa p { margin: .8mm 0 0; color: #3b4b43; }
ul.ticks { list-style: none; padding: 0; }
ul.ticks li { padding-left: 6mm; position: relative; margin: 1.4mm 0; }
ul.ticks li::before { content: "\\2713"; position: absolute; left: 0; color: var(--g); font-weight: 800; }
code { font-family: 'Noto Sans Mono', monospace; font-size: 8.5pt; background: #eef3f0; padding: .2mm 1.2mm; border-radius: 3px; }
"""


def render(pages=None):
    pages = pages or {}
    pg = lambda k: pages.get(k, "")
    toc, body = [], []
    for ci, ch in enumerate(CHAPTERS, 1):
        cid = f"c{ci}"
        subs, parts, fi = [], [], 0
        for it in ch["items"]:
            if it["kind"] == "raw":
                parts.append(it["html"])
                continue
            fi += 1
            fid, num = f"{cid}-{fi}", f"{ci}.{fi}"
            subs.append(f'<li class="ft"><a href="#{fid}"><span class="n">{num}</span>{E(it["title"])}'
                        f'<span class="dots"></span><span class="pg">{pg(fid)}</span></a></li>')
            steps = "".join(f"<li>{s}</li>" for s in it["steps"])
            tip = (f'<div class="row"><span class="tag t-tip">Tip</span><p>{it["tip"]}</p></div>'
                   if it["tip"] else "")
            parts.append(f"""<section class="feature" id="{fid}"><div class="fh">
<h3><span class="n">{num}</span>{E(it["title"])}</h3>
<div class="meta"><b>Menu:</b> {it["menu"]} &nbsp;&middot;&nbsp; <b>Who:</b> {it["who"]}</div></div>
<div class="row"><span class="tag t-what">What it does</span><p>{it["what"]}</p></div>
<div class="row"><span class="tag t-how">How to do it</span><ol>{steps}</ol></div>
<div class="row why"><span class="tag t-why">Why it helps</span><p>{it["benefit"]}</p></div>{tip}</section>""")
        toc.append(f'<li class="ch"><a href="#{cid}"><span class="n">{ci}</span>{E(ch["title"])}'
                   f'<span class="dots"></span><span class="pg">{pg(cid)}</span></a>'
                   + (f"<ol>{''.join(subs)}</ol>" if subs else "") + "</li>")
        intro = f"<p>{ch['intro']}</p>" if ch["intro"] else ""
        body.append(f"""<section class="chapter" id="{cid}"><header class="chap-head">
<div class="num">Chapter {ci}</div><h2>{E(ch["title"])}</h2>{intro}</header>{''.join(parts)}</section>""")
    return f"""<!doctype html><html lang="en"><head><meta charset="utf-8">
<title>Edura User Guide</title><style>{CSS}</style></head><body>
<div class="cover"><div class="ring"></div><div class="mark">E</div><div class="brand">EDURA</div>
<h1>The Complete<br>User Guide</h1>
<div class="sub">How to run your school, college or academy with Edura: every portal, every feature,
what it does, how to use it and how it helps you. Written in simple words.</div>
<div class="who"><span>Owners</span><span>Administrators</span><span>Teachers</span><span>Students</span><span>Guardians</span></div>
<div class="foot"><span>School management, learning and fees in one place</span><span>Version 1.0 &middot; November 2026</span></div></div>
<nav class="toc"><h2>Contents</h2><ol>{''.join(toc)}</ol></nav>
{''.join(body)}</body></html>"""


def chrome(src, dst):
    subprocess.run(["google-chrome", "--headless=new", "--disable-gpu", "--no-pdf-header-footer",
                    f"--print-to-pdf={dst}", src.resolve().as_uri()], check=True, capture_output=True)


def find_pages(pdf):
    """Page number (as printed) where each chapter / feature heading first appears, after the contents."""
    text = subprocess.run(["pdftotext", "-layout", str(pdf), "-"], capture_output=True, text=True, check=True).stdout
    pages = text.split("\f")
    norm = lambda s: re.sub(r"\s+", " ", html.unescape(s)).strip()
    start = next(i for i, p in enumerate(pages) if re.search(r"CHAPTER 1\b", p))
    found = {}
    for ci, ch in enumerate(CHAPTERS, 1):
        for i in range(start, len(pages)):
            if re.search(rf"CHAPTER {ci}\b", pages[i]) and norm(ch["title"])[:25] in norm(pages[i]):
                found[f"c{ci}"] = i + 1
                break
        fi = 0
        for it in ch["items"]:
            if it["kind"] != "feature":
                continue
            fi += 1
            key = norm(f"{ci}.{fi}{it['title']}")[:30]
            for i in range(start, len(pages)):
                if key.replace(" ", "") in norm(pages[i]).replace(" ", ""):
                    found[f"c{ci}-{fi}"] = i + 1
                    break
    return found


if __name__ == "__main__":
    OUT_HTML.write_text(render())
    chrome(OUT_HTML, OUT_PDF)
    pages = find_pages(OUT_PDF)
    OUT_HTML.write_text(render(pages))
    chrome(OUT_HTML, OUT_PDF)
    if find_pages(OUT_PDF) != pages:
        sys.exit("contents page numbers moved between passes")
    total = sum(1 for c in CHAPTERS for i in c["items"] if i["kind"] == "feature")
    print(f"{OUT_PDF}  features={total}  located={len(pages)}")
