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
<p class="lead">Edura is one online system that runs your whole school, academy or college: students,
teachers, classes, attendance, homework, online quizzes, exams, report cards, fees and messages. It works in
any web browser on a computer, tablet or phone. There is nothing to install and no server to buy.</p>
<h3 class="plain">What Edura replaces</h3>
""" + table(["The old way", "The Edura way"], [
        ["Attendance written in a register, then copied into a sheet", "The teacher marks it once; it is in every report straight away"],
        ["Marks sit in notebooks until result cards are typed", "Teachers enter marks, the office checks them, and families see them when they are published"],
        ["The office phones families all day about fees", "Edura makes vouchers, records every payment and shows the balance to the family"],
        ["Notices, homework and complaints mixed in WhatsApp groups", "Each person signs in and sees only what is about them"],
        ["Spreadsheets on a shared laptop that anyone can open", "Everyone has their own sign-in, and Edura keeps a record of who did what"],
        ["Old management software that needs a server and an IT person", "Runs in the browser; registering takes about two minutes"],
    ], "compare") + """
<h3 class="plain">The main benefits</h3>
<div class="cards">
 <div class="card"><b>Saves time</b><span>Teachers mark, enter and publish in one place. No copying from paper to computer.</span></div>
 <div class="card"><b>Families stay informed</b><span>Guardians see attendance, results and fees for each child without calling the institute.</span></div>
 <div class="card"><b>Fees under control</b><span>Every voucher, payment, discount and late fee is recorded and cannot be secretly changed.</span></div>
 <div class="card"><b>Many campuses, one system</b><span>Run every branch from one account and switch between them from the organization card in the left menu.</span></div>
 <div class="card"><b>Right access for each person</b><span>Every person sees only what their role allows. You decide the roles.</span></div>
 <div class="card"><b>Safe and private</b><span>Your organization's data is kept apart from every other organization's data, and the system records every important change.</span></div>
</div>
<h3 class="plain">How to read this guide</h3>
<p>Chapters 1 to 4 are for everyone. Chapters 5 to 9 are for owners and administrators. Chapter 10 is for
teachers, chapter 11 for students and chapter 12 for guardians. Chapter 14 is a quick "How do I...?" list.
Each feature is explained in the same way:</p>
<div class="legend">
 <div><span class="tag t-what">What it does</span> what the feature is for, in plain words</div>
 <div><span class="tag t-how">How to do it</span> numbered steps to follow on screen</div>
 <div><span class="tag t-why">Why it helps</span> the benefit for your organization</div>
</div>
<p>Each feature also shows a <b>Menu</b> line telling you where to find it. For example, <i>People &rarr; Staff</i>
means: open the <b>People</b> menu at the top of the screen, then choose <b>Staff</b>.</p>
""" + note("You only see the menus your role allows. If a menu in this guide is missing for you, your "
           "administrator has not given your role that permission. Ask them, or see 6.7 (Roles and permissions).")),
])

chapter("The portals: who uses Edura", "", [
    RAW("""
<p class="lead">Edura has five sign-in doors, called portals. Each kind of person uses their own door and sees
their own part of the organization.</p>
""" + table(["Portal", "Who uses it", "Signs in with", "What they can do"], [
        ["<b>Super Admin or Owner</b>", "The person who registered the organization", "Email, password and a two-step code", "Everything, across all campuses: campuses, administrators, plan and billing, settings"],
        ["<b>Administrators</b>", "Principal, office staff, accountant, librarian, campus administrator", "Email and password (plus two-step code if required)", "Run the institute or one campus day to day. Exactly what depends on the role given to them"],
        ["<b>Teachers</b>", "Teaching staff", "Email and password", "Their classes: attendance, courses, quizzes, homework, marks, timetable"],
        ["<b>Students</b>", "Enrolled students", "Organization code, username and password", "Their own lessons, quizzes, homework, timetable, attendance, results and fees"],
        ["<b>Guardians</b>", "Parents and guardians", "Email and password", "The same things for each of their children, plus messages with teachers"],
    ], "portals tight") + """
<h3 class="plain">How access really works</h3>
<p>The door only checks that the right kind of person is coming in. What a person can see and do comes from the
<b>roles</b> on their account, and Edura checks those roles every time, on its own servers. So a teacher who is
also the exam coordinator can be given an extra role, and the extra menus appear for them.</p>
<h3 class="plain">The main sections of the left menu</h3>
""" + table(["Menu", "What is inside", "Who usually sees it"], [
        ["<b>Overview</b> (students: <b>My day</b>)", "Your home page with key numbers, charts and what needs doing", "Everyone"],
        ["<b>Academics</b>", "Classes, subjects, calendar, timetables, attendance, homework, library, courses, pathways, discussions", "Staff by role; families see their own"],
        ["<b>Results</b>", "Exams, gradebook, report cards, quizzes, learning analytics; for families: My Results, My Learning, Child Progress", "Staff by role; families see their own"],
        ["<b>People</b>", "Students, staff, Student Store, quotes, users and roles, letter templates", "Administrators"],
        ["<b>Finance</b>", "In three groups: <b>Fees</b> (fees, vouchers, collect fee, student fee record, fee structures, adjustments, collectors), <b>Accounts</b> (financial overview, income and expenses) and <b>Subscription</b> (Upgrade Plan)", "Accounts staff and administrators; families see their own fees; Upgrade Plan for the owner and administrators"],
        ["<b>Admin</b>", "Settings, custom fields, campuses, incidents, audit log, integrations", "Owner and administrators; incidents for staff who may report"],
    ], "tight")),
])

chapter("Getting started", "Signing in, keeping your account safe and finding your way around.", [
    F("Register your organization", "Edura website &rarr; Register your organization (also under Sign in)", "The organization's owner (once)",
      "Creates your organization's private space in Edura and makes you its owner. Whichever plan you pick (Basic, Standard or Enterprise), you get a free 14-day trial of that plan with all its features.",
      ["Open the Edura website and choose <b>Register your organization</b> (also offered under <b>Sign in</b>). Registering takes three steps; <b>Back</b> keeps what you typed, and nothing is created until the last step.",
       "<b>Step 1, Choose a plan:</b> press <b>Claim free trial</b> on the plan you want (Basic if you are not sure); you try it free for 14 days. If you came from the <b>Pricing</b> page, your plan is already chosen; <b>Change plan</b> goes back. On any page of the website, <b>Home</b> in the top bar (or the Edura logo) takes you back to the home page.",
       "<b>Step 2, Organization details:</b> enter your organization's name and type, its <b>address</b>, <b>city</b>, a <b>mobile number</b> and an <b>email</b> for the office, the <b>expected number of students and teachers</b>, and a short <b>organization code</b> (for example <i>greenfield</i>; students type it when they sign in, so keep it simple). The numbers must fit the plan: Free is for up to 50 students and 5 teachers, Basic up to 180 students and 15 teachers, Standard up to 450 students and 35 teachers, Enterprise any number of students and up to 150 teachers. Press <b>Next</b>.",
       "<b>Step 3, Create your login:</b> enter your name, your email and a strong password, then press <b>Create organization</b>. You are now the owner (Super Admin) and are signed in.",
       "Set up two-step verification when Edura asks you (see 3.4)."],
      "No paperwork, no card and no installation. You can start setting up the same day.",
      "A banner at the top shows how many trial days are left. You can hide it for the day. If Edura says the email or organization code cannot be used, try another organization code, or sign in if you already have an Edura account. The address, city, phone and email become your organization's settings: change them any time in Admin &rarr; Settings. Registration is on the website only; the mobile app's <b>New organization? Register</b> shows its address."),
    F("Sign in", "Edura website &rarr; Sign in &rarr; choose your portal", "Everyone",
      "Lets each person into their own part of Edura.",
      ["Open the Edura website and choose <b>Sign in</b> (or pick your door under <b>Sign in as</b> on the home page).",
       "Pick your door: <b>Teachers</b>, <b>Students</b>, <b>Guardians</b>, <b>Administrators</b> or <b>Super Admin or Owner</b>.",
       "Staff and guardians: type your email and password.",
       "Students: type the organization code, your username and your password.",
       "If two-step verification is on for your account, type the 6-digit code from your authenticator app."],
      "Every person has their own sign-in, so nobody needs to share a password and every action is recorded against the right person.",
      "Too many wrong tries in a short time are blocked for a while to stop password guessing. Wait a few minutes and try again."),
    F("First sign-in and changing your password", "My Account &rarr; Change Password", "Everyone",
      "New staff, students and guardians receive a temporary password from the institute. Edura asks them to choose their own password the first time they sign in.",
      ["Sign in with the temporary password you were given.",
       "Edura opens the <b>Change password</b> page. Type the temporary password, then your new password twice.",
       "Save. Use the new password from now on.",
       "To change it later, open <b>My Account &rarr; Change Password</b> in the left menu (or your name at the top right, then <b>Change password</b>)."],
      "Only the person themselves knows their final password, not the office.",
      "Forgot your password? Ask your administrator to reset it. They will give you a new temporary password."),
    F("Two-step verification", "My Account &rarr; Security", "Required for owners and administrators; available to all",
      "Adds a second check at sign-in: a 6-digit code from an app on your phone. Even if someone learns your password, they cannot get in without your phone.",
      ["Install a free authenticator app on your phone (for example Google Authenticator or Microsoft Authenticator).",
       "In Edura, open <b>My Account &rarr; Security</b> in the left menu (or from the menu under your name) and start setup.",
       "Scan the QR code shown on screen with the app.",
       "Type the 6-digit code the app shows to confirm.",
       "<b>Save your recovery codes</b> somewhere safe (print them or keep them in a locked place). Each one works once if you lose your phone."],
      "Protects the accounts that can see and change the most data in your organization.",
      "Lost your phone? Sign in with one of your recovery codes, then set up two-step verification again on the new phone."),
    F("Your account page", "My Account &rarr; My Account (or your name, top right)", "Everyone",
      "Shows your profile, your roles, your recent sign-ins and your security settings.",
      ["Open <b>My Account &rarr; My Account</b> in the left menu, or <b>Account</b> from the menu under your name.",
       "Check your details and the roles you hold.",
       "Look at recent sign-ins. If you see one you do not recognise, change your password.",
       "Use <b>Sign out everywhere</b> if you signed in on a shared or lost device."],
      "You stay in control of your own account and can spot misuse early."),
    F("Finding your way around", "Left menu and top bar", "Everyone",
      "The left menu shows your organization (with the campus switch), which portal you are in (Admin, Teacher, Student or Parent) and the main sections. The top bar shows where you are, a search box, the notifications bell, the messages icon and your account menu. On a phone the left menu opens from the menu button at the top.",
      ["<b>Left menu:</b> <b>Overview</b> (students: <b>My day</b>) opens your dashboard. Choose Academics, Results, People, Communication, Finance, Admin or My Account to open that section and see its pages, then pick one. <b>Communication</b> holds Messages, Communications (announcements and fee reminders), Notifications and, for the super admin, Review Chats. <b>My Account</b> holds your account, password, security and connected AI apps. You only see the pages you are allowed to use. <b>A little help?</b> opens the online guide, and the button next to your name signs you out.",
       "<b>Search</b> (or press <b>Ctrl K</b>): type a name or word to find students, staff, classes, subjects, courses, fee vouchers, library books or pages. It also finds <b>features</b>: type what you want to do, such as <i>import students</i>, <i>fee vouchers</i> or <i>change password</i>. Each feature shows its path through the menus (for example <i>People › Students › Import</i>); click it to go straight there. You only find what you are allowed to see.",
       "<b>Messages icon</b> (next to the bell): opens your messages; a number shows how many are unread.",
       "<b>Bell:</b> a dot shows when you have new notifications. Click one to open the related page. <b>Mark all as read</b> clears the count.",
       "<b>Campus switch</b> (organizations with more than one campus, under your organization's name in the left menu): choose one campus, or <b>Whole organization</b> to see everything you are allowed to see. Switching does not extend your sign-in: you sign in again 24 hours after you first signed in."],
      "Everything is two clicks away, and search saves you from scrolling through long lists."),
    F("Rahbar (help chat)", "Rahbar button on every page", "Everyone",
      "Rahbar (\"guide\") is the built-in help chat. It answers simple questions and explains how to do common tasks. It understands English, Roman Urdu and Urdu.",
      ["Click the <b>Rahbar</b> robot (green graduation cap) in the bottom-right corner of any page. You can drag the robot anywhere on the screen and it stays where you leave it. Rahbar waves, thinks while it works out an answer and hops when it has one; click it in the chat header for a little trick.",
       "Type a question, for example <i>\"meri attendance\"</i>, <i>\"how do I add a student\"</i> or <i>\"fees due\"</i>.",
       "Read the answer or follow the steps it gives. Press the speaker button beside an answer to hear it read aloud (see 3.11)."],
      "Quick answers without waiting for the office. Students can ask about their own attendance, results, fees and timetable.",
      "To understand a question asked in different words, Rahbar may send the words you typed to Edura's AI provider (Amazon Web Services), which only picks the matching help topic. Your organization's records are never sent, and every answer comes from Edura itself. At very busy times Rahbar answers from its built-in knowledge instead."),
    F("Ads and your plan", "Any menu page", "Everyone at organizations on Basic or Standard",
      "Organizations on the Basic and Standard plans see a sponsored ad now and then, which keeps those plans affordable. The ad fills the screen when you open a page from the menu, before the page itself. On Basic it shows at most once every 3 minutes; on Standard at most once every 7.5 minutes (60% fewer). Enterprise organizations see no ads, and nobody sees ads during the free trial.",
      ["Click a page in the menu, for example <b>Academics &rarr; Timetables</b>.",
       "If an ad is due, a full-screen page marked <b>Advertisement</b> appears first.",
       "Not interested? Press <b>Skip</b> in the top-right corner (or the Esc key). Your page opens straight away.",
       "Interested? Tap anywhere else on the ad. The sponsor's website opens in a new tab, and your Edura page opens in the tab you were using."],
      "Basic and Standard stay low-priced, and skipping an ad always takes one tap.",
      "Ads never appear in front of quizzes, fee payments or the Upgrade Plan page. To remove ads for your whole organization, move to Enterprise under Finance &rarr; Upgrade Plan."),
    F("Connect an AI app to Edura", "My Account &rarr; Connected AI Apps", "Everyone",
      "Ask an AI app such as Claude, VS Code (GitHub Copilot), Cursor or LM Studio about your Edura data in your own words, for example <i>\"What is my attendance this month?\"</i> or <i>\"Which fees are still due?\"</i>. The AI app sees only what you can see in Edura and cannot change anything. Staff get what their own screens show; students and guardians get their own records and help using Edura.",
      ["Open <b>My Account &rarr; Connected AI Apps</b> in the left menu (or <b>Account</b>, then <b>Manage</b> next to <b>Connected AI apps</b>).",
       "Read the note, give the connection a name (for example <i>Claude on my laptop</i>), enter your password (and the 6-digit code from your authenticator app if you use two-step verification), then choose <b>Connect an AI app</b>.",
       "Copy the key now: it is shown only once. Open the setup for your app and paste it where the page says.",
       "Ask your question in the AI app. If a feature is not on your organization's plan, the answer says which plan includes it; ask your administrator to upgrade.",
       "The AI app never gets people's names, phone numbers, emails or addresses. It sees each person as a code such as <i>P-3F9A1C07B2</i>, with their marks, attendance or fees exact, so it can still compare and rank. To see who a code is, open the link at the end of the answer: Edura shows the names to you, signed in, on <b>Who are these codes?</b>. Codes change every day and differ for each AI app.",
       "Some answers are totals only: student and staff lists, members, alumni, incidents, notifications and messages give counts, not the people or the text. Open the screen in Edura for the details."],
      "Answers in plain words from your own data, in the AI app you already use, without giving it the power to change anything.",
      "Your questions and the coded records that answer them go to the AI company you choose and are handled under its privacy terms. Names, contact details and written remarks stay in Edura. LM Studio runs the AI on your own computer, so nothing leaves it. A connection lasts 90 days and you can have up to 5. Remove one under Connected AI apps at any time; changing your password, turning on two-step verification or signing out everywhere removes all of them."),
    F("Read aloud", "Speaker button on Rahbar answers, lessons, announcements and notifications", "Everyone, on every plan",
      "Reads a text out loud so you can listen instead of read. The speaker button sits on Rahbar's answers, at the top of a lesson (students), in the message history under <b>Communication &rarr; Communications</b> and beside each notification in the full notifications inbox. It uses the voices already on your phone or computer, so nothing is sent to Edura and it costs nothing. It does not appear if your browser has no speech.",
      ["Press the <b>speaker</b> button beside the text (its label says <i>Read aloud</i>).",
       "Edura reads it. Urdu text is read with an Urdu voice and everything else with an English voice (Pakistani English first, if your device has it).",
       "Press the button again to stop. Starting a new reading stops the one before it.",
       "A long text is read up to its first 5,000 characters."],
      "Helps young readers, people who take things in better by ear and anyone with busy hands.",
      "Urdu needs an Urdu voice installed on your device (see its text-to-speech or language settings). Without one, Urdu text is read in the device's usual voice and does not sound right. Also in the mobile app: the speaker button is on Rahbar's answers and uses the phone's own voices."),
    F("Sounds", "My Account &rarr; My Account &rarr; Sounds (mobile app: Profile &rarr; Settings &rarr; Sounds)", "Everyone, on every plan",
      "Edura plays a few short, soft sounds: a click when you switch something on or off, a ping for a new notification or message, and right, wrong and level-cleared sounds in Play &amp; Learn games. Pressing buttons and saving make no sound. Sounds are on to start with.",
      ["Open <b>My Account</b> (your name, top right).",
       "Under your details, find <b>Sounds</b>.",
       "Press <b>Turn off</b> for silence, or <b>Turn on</b> to hear them again.",
       "In the mobile app, open <b>Profile</b> and use the <b>Sounds</b> switch under <b>Settings</b>."],
      "Quick, quiet confirmation that a save or a message went through, and more fun in the games.",
      "The setting belongs to the browser or phone you change it on, not your whole account: turn it off on a shared computer without changing it anywhere else. Your device's own volume and mute also apply."),
    F("Button hints", "Any button (being added area by area: attendance, students, fees and the dashboard first)", "Everyone",
      "Every button can tell you what it does before you press it. Buttons whose result is not obvious, or cannot be undone, also have a small <b>&#9432;</b> beside them.",
      ["On a computer, rest the pointer on a button, or move to it with the <b>Tab</b> key: a short note says what it does.",
       "On a phone or tablet, press and hold the button: the note shows instead of the button being pressed.",
       "Click or tap the <b>&#9432;</b> beside a button to read its note; click anywhere else, or press <b>Esc</b>, to close it.",
       "In the mobile app, press and hold a button for its note, or tap the <b>&#9432;</b>."],
      "Use Edura with confidence: know what a button does, and what cannot be undone, before you press it.",
      "Screen readers read the same note as the button's description."),
])

chapter("Set up your organization in 10 steps", "A checklist for a new organization. The dashboard shows a setup checklist that ticks itself off as you go.", [
    RAW(table(["Step", "What to do", "Where", "See"], [
        ["1", "Fill in your organization's details: name, address, colour, time zone, working days, passing percentage", "Admin &rarr; Settings", "5.2"],
        ["2", "Add your campuses (only if you have more than one branch)", "Admin &rarr; Campuses", "5.4"],
        ["3", "Create the academic session (year) and its terms, and mark the current one", "Academics &rarr; Academic Periods", "7.1"],
        ["4", "Create sections (e.g. Primary, Secondary), then classes and rooms", "Academics &rarr; Classes &amp; Year Groups", "7.2"],
        ["5", "Create subjects and assign them to classes", "Academics &rarr; Subjects", "7.4"],
        ["6", "Add teachers and other staff", "People &rarr; Staff", "6.1"],
        ["7", "Give staff the right roles (Principal, Accountant, Librarian, or your own)", "People &rarr; Roles &amp; Permissions", "6.7"],
        ["8", "Enrol students with their guardians and send the quote to Edura", "People &rarr; Student Store", "5.6"],
        ["9", "Build the timetable and create courses for each class", "Academics &rarr; Timetables, Courses", "7.5, 10.4"],
        ["10", "Set up fee structures and generate the first fee vouchers", "Finance &rarr; Fee Structures, Fees", "8.1, 8.2"],
    ], "steps tight") + """
<h3 class="plain">A normal day in Edura</h3>
""" + table(["When", "Who", "What happens in Edura"], [
        ["Arrival", "Staff", "Open Edura and tap <b>Check in</b> for staff attendance (with face and location once the campus location is set)"],
        ["First period", "Class teachers", "Mark class attendance; guardians of absent students get a notification"],
        ["During lessons", "Teachers and students", "Students open lessons, take quizzes and submit homework; teachers set homework and share lessons"],
        ["Fee desk", "Accounts office", "Record payments against vouchers and print receipts"],
        ["Library", "Librarian", "Lend and return books; late fines are worked out automatically"],
        ["After classes", "Teachers", "Mark homework, enter marks, reply to messages"],
        ["Evening", "Guardians", "See the day's attendance, homework, results and fees for each child"],
        ["Leaving", "Staff", "Tap <b>Check out</b>; hours worked are added to the monthly summary"],
    ], "tight")),
])

chapter("Owner and administrator: running the organization", "For the owner and administrators. These pages control the whole organization.", [
    F("Dashboard", "Overview in the left menu", "Everyone (each sees their own version)",
      "Your home page, headed with your organization and today's date. Each person sees their own version. <b>Administrators</b> see <i>A calmer day</i>: four key figures (active students, today's attendance, fees collected this month and outstanding fees), a chart of attendance over the last 14 class days, recent payments, the classes still to mark today, fees collected in each of the last six months, fee vouchers at a glance (a ring showing the share paid, then paid, part paid, not yet due and overdue), students by gender and class, the setup steps with what is done and what is next (once setup is finished, recently added students instead) and, for those who may read the audit log, the latest changes under <i>Recent activity</i>. The one figure that needs attention today has an amber outline. <b>Teachers</b> see how many lessons they have today and when the next one starts, the classes whose attendance they still have to take today, homework submissions waiting for review, today's lessons in order and a short <i>Before the bell</i> to-do list. <b>Students</b> see the homework and quizzes still to finish and today's lessons; on plans with the learning platform they also see their learning points, streak, badges and the next lesson to continue, with their progress in that course. <b>Guardians</b> see, for each child, attendance, the latest published result with marks for each subject, fees due and when, the homework set and whether it was handed in, and upcoming events from the calendar. Charts, bars and figures animate in briefly, unless your device is set to reduce motion.",
      ["Open <b>Overview</b> (students: <b>My day</b>) at the top of the left menu.",
       "Read the figures and charts. They come straight from your data and only cover the campus you have selected. Point at a dot or bar in a chart to see its exact value.",
       "Administrators: check <b>Still to mark today</b> and choose <b>Take attendance</b>; use <b>Enrol new students</b> at the top right, and <b>Continue setup</b> to finish the setup steps. Teachers: use <b>Set homework</b> or <b>Take attendance</b>. Students: choose <b>Continue learning</b> or <b>Continue lesson</b>. Guardians with more than one child: pick the child's name at the top; <b>Message a teacher</b> opens Messages."],
      "A quick picture of the organization every morning, without building any report."),
    F("Organization settings", "Admin &rarr; Settings", "Owner, administrators with settings permission",
      "Your organization's basic details and rules that the rest of Edura uses.",
      ["Open <b>Admin &rarr; Settings</b>.",
       "Fill in name, address, city, phone and email (these appear on receipts and reports). The ones given at registration are already there.",
       "Pick your <b>organization colour</b>, time zone, currency and language. This colour shows as a thin band on your own sign-in page, along the top bar and on report cards, and on fee vouchers and letters; it never changes buttons or text.",
       "Tick your <b>working days</b>, set the <b>passing percentage</b> and the <b>library fine per late day</b>.",
       "Save.",
       "Under <b>On fee vouchers</b>, upload your logo (PNG or JPEG, up to 500 KB). The logo also shows on your own sign-in page, in the left menu, on report cards, letters and certificates, and in the mobile app's menu. The bank account or payment note printed on vouchers is set by the Super Admin in <b>Admin &rarr; Organization</b>, under <b>Where families pay</b>."],
      "Set once, used everywhere: on receipts, fee vouchers, report cards, calendars and fine calculations."),
    F("Your organization's web address", "Admin &rarr; Settings", "Everyone in the organization (the owner shares it)",
      "Every organization has its own address: <b>https://&lt;organization code&gt;.&lt;Edura's domain&gt;</b>, for example <i>beacon.edura.com</i>. It opens your organization's own sign-in page with your logo, name and colour. It costs nothing extra and is on every plan. The address starts working when Edura goes live on its own domain; until then it is not shown.",
      ["Open <b>Admin &rarr; Settings</b>. Your address is shown at the top once it is live; share it with staff, students and families.",
       "Open the address: the sign-in page shows your logo and <i>Sign in to</i> your organization's name.",
       "Students sign in there with just their username and password: the address already tells Edura the organization, so there is no organization code to type.",
       "Teachers, guardians and administrators sign in with their email as usual. Someone from another organization who tries it is told <i>This account is not part of</i> your organization, and to use the main Edura address instead.",
       "Sign-up, pricing and the public home page stay on the main Edura address; opening them on your address takes you there."],
      "Families and staff see your organization first, and students never mistype the organization code.",
      "Signing in on your organization's address does not sign you in on the main Edura address, and the other way round. Your organization code is your address, so it cannot be changed after sign-up."),
    F("Campuses and campus administrators", "Admin &rarr; Campuses", "Owner",
      "Lets one organization run several branches. Each campus keeps its own classes, students, staff and fees, and you can still see all of them together. Free and Basic have the main campus only, Standard adds one sub-campus, and Enterprise has no limit.",
      ["Open <b>Admin &rarr; Campuses</b> and choose <b>New campus</b>.",
       "Give it a name and save.",
       "Appoint a <b>vice administrator</b> (campus administrator). They can run everything inside that campus, but not other campuses or organization settings.",
       "Switch campus from the organization card in the left menu to work inside one campus, or choose <b>Whole organization</b>.",
       "To close a branch, choose <b>Archive campus</b>. You can bring it back later with <b>Restore campus</b>.",
       "If Edura says your plan allows fewer campuses, archive a campus or upgrade under <b>Finance &rarr; Upgrade Plan</b>."],
      "Each branch manager gets full control of their own campus, while the owner keeps the full picture.",
      "You can copy academic years, classes and courses from one campus to others instead of typing them again."),
    F("Upgrade or change your plan", "Finance &rarr; Upgrade Plan", "Owner, administrators",
      "Shows your current plan, trial days left, how many students and teachers you have against your plan's limits, the estimated monthly charge and the history of plan changes, with the three plans side by side: Basic (PKR 30 per student a month + PKR 20 one-time enrolment, up to 180 students and 15 teachers, one campus), Standard (PKR 40 + PKR 20, up to 450 students and 35 teachers, adds finance, gradebook and remarks, staff attendance with face check-in, phone alerts, custom roles, library, incidents, requisitions and one sub-campus) and Enterprise (PKR 50 + PKR 25, any number of students and up to 150 teachers, adds the learning platform, Early Literacy, Play &amp; Learn, Live Meetings, unlimited campuses, several institutes in one organization and Integrations: API keys and webhooks). Letters, record history, custom fields and read aloud are on every plan. Only Super Admins can change the plan; one plan and one bill cover every institute of the organization.",
      ["Open <b>Finance &rarr; Upgrade Plan</b>.",
       "Press <b>Ask for ...</b> (a bigger plan) or <b>Switch to ...</b> (a smaller plan) on the one you want.",
       "Enter how many students and teachers you have. The numbers must fit the plan you picked.",
       "A bigger plan is a <b>request</b>: a <b>Waiting for Edura</b> box appears and you stay on your current plan. Pay as Edura asks; once your payment is confirmed you move to the new plan and its features open. You can withdraw the request until then. If Edura declines it, the reason appears in the history.",
       "A smaller plan happens straight away: features it does not include lock at once. It is refused while you have more campuses, students or teachers than it allows, so archive the extra ones first.",
       "The new per-student price applies from your next bill on the 1st and to new quotes. Free has no price."],
      "Pay only for what your organization uses and move up when you grow. Teachers and staff are free, up to your plan's teacher limit.",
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
      "A permanent record of important actions, written as plain sentences: who did what, and when. For example <i>Ayesha recorded a payment of PKR 5,000 on voucher 100015</i> or <i>Bilal changed Maths marks in Mid-term: Sara 38 &rarr; 42</i>. Where something was changed, the sentence says what it was and what it became. Edura records fees and payments, income and expenses, exam marks and results, changes to student and staff profiles, letters, custom fields, sign-in and security, plan and settings changes, and API keys and webhooks. Nobody, not even an administrator, can edit or delete it.",
      ["Open <b>Admin &rarr; Audit Log</b>. The newest entries come first, each with its time, the sentence and the campus.",
       "To narrow the list, choose an <b>Area</b> (Fees, Finance, Results and marks, People, Sign-in and security, Settings and plan, Courses and learning or Other), a <b>Person</b> (the list holds the people who changed something recently, the most recent first) and a <b>From</b> and <b>To</b> date, then press <b>Show</b>. <b>Clear</b> removes the filters.",
       "The page shows the latest 100 entries. Press <b>Older entries</b> at the bottom to see the next ones; your filters stay on.",
       "To follow one record, open its <b>History</b> section: it is at the bottom of a student's page, a staff member's page and a fee voucher for anyone who may read the audit log, and lists only the entries about that record. For a student it also includes their fee vouchers and marks."],
      "Builds trust and settles questions quickly, because every important change can be traced to a person, with what it was before.",
      "Entries made before this wording was introduced may read less clearly, because they did not keep the old and new values. The Overview page's <i>Recent activity</i> uses the same sentences. Also in the mobile app: a History section on the student profile and on a fee voucher."),
    F("Organization: several schools, academies or colleges", "Admin &rarr; Organization", "Super Admin (Enterprise for more than one institute)",
      "Groups several institutes (schools, academies, colleges) under one organization. Each institute has its own campuses, staff, students, settings and its own <b>institute administrator</b>. The <b>Super Admin</b> runs the whole organization: they are Owner of every institute, manage the plan and pay one bill for all institutes. Every organization starts with one institute; adding more needs the Enterprise plan.",
      ["Open <b>Admin &rarr; Organization</b>.",
       "Under <b>Add an institute</b>, enter its name, type and a new organization code, and press <b>Add institute</b>. You become its Owner straight away.",
       "On the institute's card, appoint an <b>institute administrator</b> with their name and email. A new email gets an account with a temporary password, shown once. They can run everything in that institute (campuses, people, roles, settings) except the plan and payments, and must turn on two-step verification.",
       "Use the <b>institute menu</b> at the top (next to the campus menu) to move between institutes.",
       "Under <b>Super Admins</b>, make another staff member a Super Admin, or remove one. The organization always keeps at least one.",
       "Rename the organization at the bottom of the page."],
      "One group, one login and one bill, while each institute keeps its own data and its own administrator.",
      "Plan limits (students, teachers) count every institute together, and moving below Enterprise is refused while you have more than one institute."),
    F("Where families pay: bank accounts and payment notes", "Admin &rarr; Organization &rarr; Where families pay", "Super Admin",
      "Sets what fee vouchers say about paying. Keep a list of <b>bank accounts</b> (bank, branch name and code, account title, account number, IBAN) and <b>payment notes</b> (for example \"Pay in cash at the office, 8 am to 1 pm\") for places that take fees by hand. One entry is the <b>default</b> for every institute and campus; any institute or campus can use another one instead. Each voucher prints the entry for its student's campus.",
      ["Open <b>Admin &rarr; Organization</b> and find <b>Where families pay</b>.",
       "Choose <b>Add bank account</b> and fill in the bank, account title and the account number or IBAN (branch name and code are optional), or choose <b>Add payment note</b> and write what families should do. The first entry you add becomes the default.",
       "To use another entry somewhere, open <b>Which entry each place uses</b> (shown once you have two entries), pick it for the whole institute or for one campus and press <b>Save</b>. A campus uses its own choice, else its institute's, else the default.",
       "Use <b>Edit</b>, <b>Make default</b> or <b>Delete</b> on an entry to change it. Places that used a deleted entry go back to the default. To delete the default, first make another entry the default."],
      "One place to manage where fees go for every institute and campus, with the right account (or the right instructions) printed on each voucher automatically.",
      "A payment note replaces the bank box on the voucher: the first copy is then called the <b>Office Copy</b> and the stamp space reads <b>Received By</b>. With no entry at all, vouchers tell families to pay at the office."),
    F("Campus location, Wi-Fi and hours", "Admin &rarr; Campuses", "Owner and holders of the organization settings permission",
      "Tells Edura where each campus is, which internet connections belong to the campus and when classes start and end. Setting a campus's location turns on <b>face check-in</b> for its staff; until then staff check in with one tap as before. These hours are used for phone alerts.",
      ["Open <b>Admin &rarr; Campuses</b> and open <b>Location, campus Wi-Fi and hours</b> on the campus.",
       "Stand at the campus and press <b>Use my current location</b>, or type the latitude and longitude. Set the boundary radius (150 metres suits most campuses).",
       "While connected to the campus Wi-Fi, press <b>Add this network</b>. Staff on that network pass the location check even without GPS.",
       "Tick <b>Teachers may only check in on the campus Wi-Fi</b> if you do not want location (GPS) check-ins.",
       "Set <b>Staff arrive by</b> and the grace minutes: a check-in after that time is marked late, with the minutes late. Set <b>Classes start</b> and <b>Classes end</b> for phone alerts.",
       "Press <b>Save location and hours</b>."],
      "Staff can only check in when they are really on campus, and lateness is worked out for you.",
      "Internet addresses can change. If staff on the campus Wi-Fi are refused, press <b>Add this network</b> again."),
    F("Custom fields", "Admin &rarr; Custom Fields", "Owner and institute administrators (settings permission)",
      "Lets you add your own details to student and staff profiles, such as blood group, B-Form number or transport route. Each field has a name and a type: text, number, date, yes or no, or a choice from a list. You can have up to 30 fields for students and 30 for staff.",
      ["Open <b>Admin &rarr; Custom Fields</b>. <b>Student fields</b> and <b>Staff fields</b> are two separate lists.",
       "Under <b>Add a field</b>, type the name and choose the type. For a choice, type the choices one per line (at least two). Tick <b>Must be filled in</b> if every new person needs it, then press <b>Add field</b>.",
       "The field now appears when you add a student or staff member, and on their profile, where administrators can fill it in or change it. People who can only view a profile see the filled-in values under <b>More details</b>.",
       "Use <b>Up</b> and <b>Down</b> to change the order. <b>Archive</b> hides a field from the forms but keeps the values already saved; <b>Restore</b> brings it back.",
       "To print a field in a letter, write its code from the <b>In letters</b> column, such as <code>{{custom.blood_group}}</code>, in a letter template (see 6.14)."],
      "Keep every detail your organization needs in Edura instead of in a side spreadsheet.",
      "A field's code comes from its name when you add it and cannot change afterwards. A field marked <b>Must be filled in</b> is asked for when you add a person; people already on file can still be saved without it. Custom fields are on every plan. Also in the mobile app: a student's profile shows these fields."),
    F("Integrations: API keys", "Admin &rarr; Integrations", "Owner and institute administrators (Enterprise plan)",
      "An API key lets your own software, such as an accounting system or your own website, read your organization's data from Edura. A key can only read: it cannot change anything. It reads only the lists you tick when you make it (students, staff, classes, attendance, fee vouchers, payments, exam results), for the whole organization, every campus. Integrations are part of the Enterprise plan; on other plans the page offers to show the plans.",
      ["Open <b>Admin &rarr; Integrations</b>. The page is for people who hold the integrations permission: the Owner and the institute administrator have it by default. Creating or changing keys and webhooks also needs that permission through an organization-wide role, not one limited to a campus.",
       "Under <b>API keys</b>, type a name that says what will use the key (for example <i>Accounts system</i>).",
       "Under <b>What this key can read</b>, tick only the lists that software needs. The first six start ticked; <b>Exam results</b> is not, because marks are more sensitive. Then press <b>Create key</b>.",
       "Edura shows the key once. It starts with <i>edura_sk_</i>. Copy it now and keep it on your own server, never in a web page or an app. Edura cannot show it again. Then press <b>I have copied it</b>.",
       "The list shows each key's name, how it starts, the lists it <b>Reads</b>, who made it, when it was made and last used, and whether it is active. Press <b>Revoke</b> to stop a key at once.",
       "Press <b>Usage</b> beside a key to see its calls for each list on each day of the last 30 days. Days are UTC days, and refused calls are not counted.",
       "To change what a key reads, create a new key with the right lists and revoke the old one. Keys made before lists could be chosen read the first six lists and not exam results.",
       "To see how your software uses the key, see 5.13."],
      "Connect your accounts, website or reports to Edura without sharing anyone's sign-in.",
      "You can have up to 10 active keys, and each key may make 600 requests a minute. A key stops working when the person who made it leaves or can no longer manage integrations for the whole organization, and when the organization leaves the Enterprise plan. Creating and revoking keys is recorded in the audit log."),
    F("Integrations: reading data with the API", "Admin &rarr; Integrations &rarr; How to use a key", "Whoever builds the connection (needs an API key)",
      "The read-only API is eight lists of your organization's records, returned as JSON: students, staff, classes, attendance, fee vouchers, payments, published exams and exam results. Call your Edura website address followed by <code>/api/public/</code>, for example <code>/api/public/students</code>. Every call carries your API key in an <code>Authorization: Bearer edura_sk_...</code> header.",
      ["Create a key (see 5.12) and keep it on your server.",
       "Send a GET request, for example <code>curl -H \"Authorization: Bearer edura_sk_...\" https://your-edura-address/api/public/students</code>. The addresses and their filters are in the table below.",
       "Each answer looks like <code>{\"data\": [...], \"next\": \"...\"}</code> and holds up to 100 records. Add <code>?limit=</code> (up to 200) for more. When <code>next</code> is not empty, ask again with <code>?after=</code> set to that value to get the next page; stop when it is empty.",
       "Dates are written YYYY-MM-DD. Amounts are in paisa (PKR 1 is 100).",
       "A missing, wrong or revoked key is refused (401), and so is a key whose maker no longer manages integrations for the whole organization. More than 600 requests a minute are refused (429). An organization that is not on Enterprise is refused (403), and so is a key asking for a list it was not given (403)."],
      "Your own systems always have today's student, attendance and fee figures without anyone exporting a file.",
      "None of the lists returns passwords, private notes, ID card numbers, face data or teachers' remarks. Exams appear only once they are published, exactly as families see them."),
    RAW(table(["Address", "What it returns", "Filters"], [
        ["<code>students</code>", "id, name, admission number, gender, date of birth, class, campus, status and your custom fields", "none"],
        ["<code>staff</code>", "id, name, email, employee number, designation, department, joining date and campuses", "none"],
        ["<code>classes</code>", "id, name and campus", "none"],
        ["<code>attendance</code>", "student, class, date and status from the class registers", "<code>date=YYYY-MM-DD</code> (required)"],
        ["<code>fee-vouchers</code>", "id, voucher number, student, title, amount, paid, balance, due date and status (paid, partial, unpaid or overdue)", "<code>status=open</code>, <code>paid</code> or <code>all</code>; <code>from=</code> and <code>to=</code> on the due date"],
        ["<code>payments</code>", "id, voucher, voucher number, student, amount, date paid and method", "<code>from=</code> and <code>to=</code> on the date paid"],
        ["<code>exams</code>", "published exams: id, name, type, class, session, term and when it was published", "<code>sessionId=</code> (one academic year)"],
        ["<code>exam-results</code>", "one row per student for one published exam: total, maximum and each subject's marks, maximum, pass mark and absent", "<code>examId=</code> (required; an exam that is not published is not found, 404)"],
    ], "tight")),
    F("Integrations: webhooks", "Admin &rarr; Integrations", "Owner and institute administrators (Enterprise plan)",
      "A webhook tells your own software the moment something changes in Edura: Edura sends a signed message to a web address you choose. You pick the events: <i>student.created</i> (a student is added), <i>student.updated</i> (a student's details actually change; saving without a change sends nothing), <i>student.archived</i>, <i>attendance.marked</i> (a class register is saved), <i>fee_voucher.created</i> (vouchers are made from a fee structure or the Create vouchers form) and <i>payment.recorded</i>.",
      ["Open <b>Admin &rarr; Integrations</b>. Under <b>Webhooks</b>, type the address, tick the events you want and press <b>Add webhook</b>. The address must start with <i>https://</i>, be on the public internet and use the normal https port (no private or local addresses, no port number).",
       "Copy the signing secret now. Edura shows it only once.",
       "Press <b>Send test</b> to send a test event (called <i>ping</i>) to your address, then <b>Deliveries</b> to see each event with its status (sent, pending or failed), the number of attempts and your server's answer. <b>Send test</b> does not work while a webhook is paused: press <b>Resume</b> first.",
       "In your software, check the signature of every message. Edura sends a header <code>Edura-Signature: t=&lt;time&gt;,v1=&lt;signature&gt;</code>. The signature is the HMAC-SHA256 of the time, a dot and the raw message body, using your signing secret, written in hexadecimal. Work it out yourself, compare it with <i>v1</i> and refuse any message whose time is more than 5 minutes old.",
       "Answer every message with a 2xx status within 5 seconds. Edura does not follow redirects.",
       "If your server fails, Edura tries again after 1 minute, 5 minutes, 30 minutes, 2 hours and 12 hours, then marks the message failed. After 20 failed attempts in a row the webhook is <b>paused</b> and the person who added it gets a notification. Fix your server, then press <b>Resume</b>.",
       "<b>Pause</b>, <b>Resume</b> or <b>Delete</b> a webhook from the list."],
      "Your accounts or messaging software hears about new students, payments and attendance at once, without asking Edura again and again.",
      "You can have up to 5 webhooks. A message is JSON with <i>id</i>, <i>event</i>, <i>at</i> and <i>data</i>; <i>data</i> holds ids, names, dates, counts and amounts, never contact details (for <i>fee_voucher.created</i>: <i>voucherIds</i>, <i>studentIds</i> and <i>count</i>). The same message can arrive twice, so use its id (also in the <i>Edura-Delivery</i> header) to ignore repeats. A paused webhook sends nothing, not even a test: press <b>Resume</b> first."),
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
      "Your plan sets how many teachers you can have: 15 on Basic, 35 on Standard, 150 on Enterprise. Archived teachers do not count. If Edura says your plan allows fewer teachers, archive teachers who have left or ask for a bigger plan under Finance &rarr; Upgrade Plan."),
    F("Add a student", "People &rarr; Students", "Owner, administrators",
      "Creates a student record, the student's sign-in and a linked guardian account.",
      ["Open <b>People &rarr; Students</b> and add a new student.",
       "Enter name, admission number, date of birth, class and roll number.",
       "Choose the student's <b>username</b> (they sign in with organization code + username).",
       "Enter the guardian's name, email and mobile number (required). If that guardian already has a child at the institute, Edura links them to the same guardian.",
       "Save. Temporary passwords for the student and guardian are shown <b>once</b>. Keep them to hand out.",
       "The student waits for payment. Add them to a quote (see 5.6) so they become active."],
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
      "Move a whole institute into Edura in minutes instead of typing each person.",
      "A file can hold up to 300 people and be up to 5 MB and 300 pages. A scanned page (a photo of paper) has no text to read, so upload the original file. Password-protected or secured PDFs cannot be read; save an unprotected copy first. Rows beyond your plan's student or teacher limit are flagged when you check the file and are not added. If the file has no column for a required detail, Edura tells you which one. Import each list once: a student list with no usernames gets new usernames every time, so importing it twice adds the students twice."),
    F("Export, bulk archive and restore", "People &rarr; Students &rarr; Import, export and bulk actions", "Owner, administrators",
      "Downloads your student list as an Excel file, and lets you archive or restore many students in one go (for example, a graduating class).",
      ["Open <b>Import, export and bulk actions</b>.",
       "Choose <b>Export to Excel</b> to download the list.",
       "Choose <b>Archive or restore several students</b>, tick the students and confirm."],
      "End-of-year clean-up takes one step, and you always have your data in a spreadsheet when you need it."),
    F("Student profile, family and notes", "People &rarr; Students &rarr; click a student", "Administrators; teachers can view",
      "One page with everything about a student: profile, class, guardians and emergency contact, your organization's own custom fields, family (brothers and sisters), private staff notes, letters, history and account actions.",
      ["Open the student from the list or the search box.",
       "<b>Family:</b> see linked guardians and their relationship (father, mother and so on), and brothers and sisters at the institute.",
       "<b>Profile:</b> administrators fill in or change the organization's own fields, such as blood group (see 5.11), in the profile form and press <b>Save profile</b>. <b>More details</b> is the read-only view everyone else sees.",
       "<b>Notes (private to staff):</b> add a note about the student. Students and guardians never see these notes.",
       "<b>Letters:</b> issue a leaving, character or other letter for this student (see 6.13). <b>History:</b> every change to this student, in plain words (see 5.7).",
       "<b>View as student:</b> preview what this student sees in Edura, to help them over the phone.",
       "<b>Reset password</b> if the student forgot it, or <b>Archive student</b> when they leave."],
      "Staff have the full story of a student in one place, and support calls are easier when you can see what the student sees.",
      "Also in the mobile app: open a student from the attendance register or from Collect fee to see the details and custom fields, Letters and History."),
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
       "Use a ready-made template with <b>Add this role</b>: Administrator, Campus Administrator, Principal, Accountant or Librarian.",
       "Or choose <b>Create a custom role</b>, give it a name and tick the permissions it needs.",
       "Give the role to people from <b>Users &amp; Roles</b>."],
      "Fits any organization's structure. An exam coordinator, a transport in-charge or a part-time accountant gets exactly the access their job needs.",
      "For safety, you cannot give a permission you do not have yourself."),
    F("Staff attendance", "People &rarr; Staff Attendance", "All staff check in; administrators manage",
      "Records when staff arrive and leave. Edura asks staff to check in when they open it. Once the campus location is set, staff check in with their face and location (see Face check-in).",
      ["Staff: tap <b>Check in</b> when you arrive and <b>Check out</b> when you leave.",
       "Administrators: open <b>People &rarr; Staff Attendance</b> to mark someone absent, on leave or late, or to correct a day.",
       "The monthly summary shows days present, late, absent and on leave, hours worked, <b>minutes late</b> and <b>not checked in</b> (class days so far with no record).",
       "Under <b>Day detail</b>, pick a date to see each check-in's time, status, method (face or recorded by hand), selfie and where it came from (campus Wi-Fi or distance from the campus), plus <b>refused check-ins</b> with their photos.",
       "Three refused check-ins by one person in a day send administrators a notification."],
      "Replaces the paper sign-in sheet and gives payroll a ready monthly summary.",
      "Check-in photos and refused attempts are kept for 90 days, then deleted. A warning shows when the internet address's city is far from the phone's location."),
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
    F("Face check-in", "People &rarr; Staff Attendance (or the check-in window)", "All staff, once the campus location is set",
      "Staff check in with three quick photos and their location. Edura checks the face against the one on file, that the head turns follow the instructions (so a printed photo or a video does not work), and that the person is on campus (campus Wi-Fi or inside the campus boundary). Faces are checked on Edura's own server and never leave Edura.",
      ["First time: the check-in window shows <b>Set up face check-in</b>. Read what is stored, tick the agreement and take three photos: looking straight, turned a little left, then a little right. You can choose <b>Later</b>, but you cannot check in until it is set up.",
       "Every day: open Edura and press <b>Check in now</b>, then <b>Start</b>. Allow location and camera when the browser asks.",
       "Take the three photos in the order shown (it changes every time) and wait a moment.",
       "If check-in is refused, the message says why: not on campus, location not precise enough, not on the campus Wi-Fi, face not clear, face not matching or head turns wrong. Fix it and try again (up to 10 tries an hour)."],
      "Nobody can check in for a colleague or from home, and the institute no longer needs a biometric machine.",
      "Your face is locked after setup. If it needs changing (for example a new look), ask the Owner to allow one re-scan; <b>Re-scan my face</b> then appears on your Staff Attendance page."),
    F("Face re-scan and face data", "Staff &rarr; open a staff member", "Owner only",
      "The Owner controls staff face data: allowing a re-scan and deleting it.",
      ["Open the staff member under <b>Staff</b>.",
       "Under <b>Face check-in</b>, press <b>Allow one face re-scan</b>. The staff member can replace their face once; after that it is locked again.",
       "Press <b>Delete face data</b> to remove their face template and photo. They set it up again at their next check-in.",
       "Face data is also deleted when a staff member is archived."],
      "Faces cannot be changed quietly, and every change is in the audit log."),
    F("Letters", "People &rarr; Students (or Staff) &rarr; open a person &rarr; Letters", "Owner, administrators and principals (letters permission)",
      "Issues an official letter on your letterhead, as a PDF. Edura has eleven ready-made letters: Leaving Certificate, Character Certificate, Fee Clearance Certificate and Bonafide Certificate for students, and for staff an Experience Letter, Appointment Letter, Employment Verification, Promotion Letter, Warning Letter, Leave Approval Letter and Contract Renewal Letter. Edura fills in the person's name, father's name, class, admission number, fee status and more for you.",
      ["Open the student under <b>People &rarr; Students</b> (or the staff member under <b>People &rarr; Staff</b>) and find <b>Letters</b>.",
       "Choose the <b>Letter</b>. Some letters ask for a few details: the reason, conduct and character (Excellent, Good, Satisfactory, or your own words), the date of leaving or a note. Fill in what is asked and press <b>Preview</b>.",
       "Read the filled-in text. Change any wording you need, including the title. <b>Back</b> returns to the questions.",
       "Press <b>Issue letter</b>. The letter gets its number (for example <i>LTR-2026-0001</i>: the year and a running number for your organization), is saved exactly as you checked it and downloads as a PDF with your logo, name and address, the date and a signature line.",
       "The list below shows every letter issued to that person, with its number, date and who issued it. <b>Download</b> gives the PDF again.",
       "Issued by mistake? Press <b>Revoke</b>. The letter stays in the list marked <b>Revoked</b> and its PDF is stamped as revoked, but the family no longer sees it. Issue a new one with the right details.",
       "Guardians see each child's letters under <b>Results &rarr; Child Progress</b>, in <b>Letters from the organization</b>, and can download the PDFs."],
      "Leaving and character certificates in a minute, in your own wording, numbered and traceable.",
      "An issued letter cannot be edited, and later changes to a template never change it. Letters are on every plan. The Owner, administrators, campus administrators and principals can issue letters by default; teachers cannot until you give their role the letters permission (see 6.7). Also in the mobile app: Letters on the student profile (list, download, <b>Issue a letter</b>), and <b>My Letters</b> for students and guardians."),
    F("Letter templates", "People &rarr; Letter Templates", "Owner, administrators with the letters (manage templates) permission",
      "Change the wording of the ready-made letters to suit your organization, or add your own for students or for staff. In the text you write a <b>placeholder</b> in double curly brackets, such as <code>{{name}}</code>, and Edura fills it in for each person.",
      ["Open <b>People &rarr; Letter Templates</b>. Each template is a card marked <b>Built-in</b>, <b>Built-in, edited</b> or <b>Your template</b>.",
       "To change the wording, edit the title or the letter text and press <b>Save</b>.",
       "To go back to the original wording of a built-in template, press <b>Restore default</b>.",
       "To add your own, use <b>Add a template</b> at the bottom: type the title, choose <b>Students</b> or <b>Staff</b>, write the text and press <b>Add template</b>. <b>Archive</b> removes one of your own templates; letters already issued from it are not affected.",
       "Use the placeholders in the table below. One Edura does not know is refused when you save, and the message names it."],
      "Every letter says what your organization wants it to say, and the details are filled in without typing.",
      "The Letter Templates page lists the placeholders for your own custom fields too, as <code>{{custom.key}}</code>. The person issuing a letter sees the filled-in text and can change it before it is issued."),
    RAW(table(["Placeholder", "What Edura puts there"], [
        ["<code>{{name}}</code>, <code>{{father_name}}</code>", "The person's name; the father's name (the first guardian if none is a father)"],
        ["<code>{{admission_no}}</code>, <code>{{class}}</code>, <code>{{date_of_birth}}</code>, <code>{{gender}}</code>", "From the student record"],
        ["<code>{{employee_id}}</code>, <code>{{designation}}</code>, <code>{{joined_on}}</code>", "From the staff profile"],
        ["<code>{{fees_status}}</code>", "<i>all fees are paid</i>, or <i>PKR 1,500 is outstanding</i>"],
        ["<code>{{school}}</code>, <code>{{campus}}</code>, <code>{{today}}</code>, <code>{{serial}}</code>", "The institute, the campus, the date of issue and the letter's number"],
        ["<code>{{custom.key}}</code>", "One of your custom fields (see 5.11), for example <code>{{custom.blood_group}}</code>"],
        ["<code>{{department}}</code>, <code>{{reporting_manager}}</code>, <code>{{employment_status}}</code>", "From the staff member's HR record: department, reporting manager, active / on probation / serving notice / left"],
        ["<code>{{contract_type}}</code>, <code>{{contract_start}}</code>, <code>{{contract_end}}</code>, <code>{{probation_end}}</code>, <code>{{contract_terms}}</code>", "From the HR record: the kind of contract, its dates, and a ready sentence about the terms"],
        ["<code>{{leave_type}}</code>, <code>{{leave_from}}</code>, <code>{{leave_to}}</code>, <code>{{leave_days}}</code>", "The staff member's most recent approved leave (for the Leave Approval Letter)"],
        ["<code>{{reason}}</code>, <code>{{conduct}}</code>, <code>{{leaving_date}}</code>, <code>{{note}}</code>", "Typed by the person issuing the letter. Left blank when the template does not ask"],
        ["<code>{{new_designation}}</code>, <code>{{effective_date}}</code>, <code>{{new_contract_end}}</code>", "Typed by the person issuing a Promotion or Contract Renewal letter"],
    ], "tight")),
    # os-s3: HR (Stage 3). Appended so earlier section numbers do not move.
    F("HR dashboard", "HR &rarr; HR Dashboard", "Owner, administrators and HR managers (hr read permission); Standard plan and up",
      "One page that tells HR what needs attention: how many staff are active, on probation, serving notice or have left, who is on leave today, leave waiting for a decision, contracts ending in the next 60 days and open appraisal cycles, then a list of what is coming up.",
      ["Open <b>HR &rarr; HR Dashboard</b>.",
       "Read the figures at the top: <b>Active staff</b>, <b>On probation</b>, <b>Serving notice</b>, <b>Left</b>, <b>On leave today</b>, <b>Leave waiting for a decision</b>, <b>Contracts ending in 60 days</b> and <b>Open appraisal cycles</b>.",
       "Under <b>Coming up</b>, each contract end, probation end and last working day is listed with the person's name and the date. Press the name to open their HR record."],
      "HR sees contracts about to lapse and leave waiting for a decision without searching.",
      "Everything on HR except leave needs the Standard plan or higher. On the Basic plan, HR pages show a short note and the Super Admin can upgrade under Finance &rarr; Upgrade Plan."),
    F("Staff directory", "HR &rarr; Staff Directory", "Owner, administrators and HR managers (hr read permission); Standard plan and up",
      "Every staff member in one list with their designation, department, employment status and reporting manager. Search by name, filter by status (active, on probation, serving notice, left) and open anyone's HR record.",
      ["Open <b>HR &rarr; Staff Directory</b>.",
       "Type a name, employee ID or designation in the search box, or choose a <b>Status</b>. The list is in pages; the page controls are under it.",
       "Press a person's name to open their <b>HR record</b>.",
       "On <b>People &rarr; Staff &rarr; a person</b>, the <b>HR record</b> button opens the same page."],
      "One place to find any staff member's employment position.",
      "People who have left stay in the directory (status <b>Left</b>) so their history is kept."),
    F("A staff member's HR record", "HR &rarr; Staff Directory &rarr; open a person", "Owner, administrators and HR managers (hr manage permission to change)",
      "The employment record for one person: status, contract type and dates, probation end, reporting manager, designation history, emergency contacts, documents, leave balance, appraisals and letters. Changes keep a history.",
      ["Open the person from <b>HR &rarr; Staff Directory</b>. The tabs are <b>Employment</b>, <b>Documents</b>, <b>Emergency contacts</b>, <b>Leave</b>, <b>Appraisals</b> and <b>Letters</b>.",
       "<b>Employment</b>: set the status (active or on probation), contract type (permanent, fixed-term, part-time or visiting), start and end dates, probation end and reporting manager, then <b>Save</b>. A change of designation or department is added to the <b>Designation history</b> with the date it takes effect. A person cannot report to themselves or to someone who reports to them.",
       "<b>Documents</b>: add a contract, certificate, ID copy or other file (a picture or a PDF), with a title. <b>Remove</b> hides it from the list; the person can view their own documents.",
       "<b>Emergency contacts</b>: add up to five people with their relationship and phone number. Phone numbers are stored encrypted.",
       "<b>Leave</b> shows their balance and applications; HR can add or subtract days with a note under <b>Adjust a balance</b>.",
       "<b>Appraisals</b> shows their scores by cycle. <b>Letters</b> issues appointment, verification, promotion, warning, leave approval and contract renewal letters (see Letters)."],
      "Contracts, probation and history are recorded once, not in a spreadsheet.",
      "Only HR managers and the Owner see another person's HR record. A teacher sees only their own, under HR &rarr; My HR Record. Every change is in the audit log."),
    F("Staff exit and clearance", "HR &rarr; Staff Directory &rarr; a person &rarr; Start exit", "Owner, administrators and HR managers (hr manage permission); Standard plan and up",
      "A person leaves in steps: they serve notice, HR checks that they have handed back everything, and only then is the exit completed. When it is completed they can no longer sign in and their face check-in data is deleted. Their records stay.",
      ["Open the person's HR record and press <b>Start exit</b>. Choose the kind of exit, the notice date, the <b>last working day</b> and the reason, then press <b>Start exit</b>.",
       "The exit page lists <b>clearance items</b>: <b>Library books</b> (books still on loan), <b>Children's fees</b> (unpaid vouchers of their own children studying here) and <b>Keys</b>. Edura checks the first two for you; press <b>Re-check automatic items</b> after the person has returned books or paid. Other items, such as assets, appear here when that part of Edura is in use.",
       "Press <b>Mark done</b> on the keys item by hand, or <b>Waive</b> an item when HR decides not to require it (<b>Reopen</b> undoes either). A waived item stays visible in the record.",
       "When every item is cleared or waived <b>and the last working day has come</b>, press <b>Complete exit</b>. The person is signed out everywhere, cannot sign in again, and their staff attendance face data is deleted.",
       "<b>Cancel the exit</b> returns a person who is still serving notice to active. <b>Rehire</b> (on the HR record of someone who has left) brings them back as active if your plan has room for them."],
      "Nobody leaves with the library's books, a key or an unpaid child's fee unnoticed, and a person who has left cannot get in.",
      "You cannot start an exit for yourself or for an Owner, and an administrator cannot exit someone who holds powers they do not hold themselves. On People &rarr; Archived Accounts, a person who has left cannot be restored: use <b>Rehire</b> instead."),
    F("Leave types and balances", "HR &rarr; Leave Types", "Owner, administrators and HR managers (hr manage permission)",
      "Define the kinds of leave your organization gives, how many days each person gets a year, whether unused days carry into next year, whether a half day is allowed, and after how many days a supporting document (for example a medical certificate) is required.",
      ["Open <b>HR &rarr; Leave Types</b>. If the list is empty, press <b>Add the usual types</b> to create Casual (10 days), Sick (8 days, certificate after 2 days), Annual (14 days, up to 7 carried forward) and Unpaid leave (no limit).",
       "Press <b>New leave type</b> to make your own: name, whether it is paid, days a year (leave empty for no limit), the most days carried forward, half days allowed, and the document rule. <b>Edit</b> changes one; <b>Archive</b> hides it from new applications without touching past leave.",
       "Everyone's entitlement for the year is added to their balance the first time it is needed, and unused days up to the carry-forward limit are brought over from last year.",
       "To correct a balance for one person, open their HR record &rarr; <b>Leave</b> &rarr; <b>Adjust a balance</b>, enter the days (plus or minus) and a note, and press <b>Add adjustment</b>. Adjustments are kept in an unalterable ledger."],
      "Fair, consistent leave rules that Edura applies for you.",
      "Leave is on every plan, including Basic. Leave days and unpaid leave are available to Payroll, when your organization uses it."),
    F("My Leave", "HR &rarr; My Leave", "Every staff member (not students or guardians)",
      "Apply for leave, see how many days of each type you have left, and cancel leave you no longer need.",
      ["Open <b>HR &rarr; My Leave</b>. <b>Balance</b> shows, for each leave type, the days you are entitled to, the days waiting for approval and the days still available.",
       "Press <b>Apply for leave</b>. Choose the type, the first and last day (a single day for one day), tick <b>Half day only</b> if it is allowed for that type, add a reason and, if the type needs one, attach a document. Press <b>Apply for leave</b>.",
       "Edura counts only your working days: days off and holidays do not use up leave. It refuses an application that overlaps leave you already have, that needs more days than you have available (unlimited types excepted), or that is dated more than 31 days in the past.",
       "Your approvers are notified. When one decides, you are notified too and the application shows <b>Approved</b> or <b>Rejected</b> with their note.",
       "A <b>pending</b> application, or an approved one that has not started, has a <b>Cancel</b> button. The days go back to your balance. Once leave has started only an approver can cancel it."],
      "Leave is requested and approved in Edura, with the balance always correct, instead of on paper.",
      "Approved leave is shown as <b>Leave</b> on the staff attendance register for those days. Also in the mobile app: My Leave with the balance, apply and cancel, from the menu under HR."),
    F("Leave applications", "HR &rarr; Leave Applications", "Owner, administrators, campus administrators and HR managers (leave approve permission)",
      "The list of leave requests waiting for a decision at the campus you work in. Approve or reject each one, with an optional note.",
      ["Open <b>HR &rarr; Leave Applications</b>. Everything is listed with the requests waiting for you first; the <b>Show</b> menu narrows it to <b>Waiting</b>, <b>Approved</b>, <b>Rejected</b> or <b>Cancelled</b>.",
       "Press <b>Approve</b> or <b>Reject</b> and add a note if you wish. Approving takes the days off the person's balance and marks those days as leave on the staff attendance register. If two people try to decide at once, only the first counts.",
       "To take back leave that was already approved, press <b>Cancel leave</b> on it: the days return to the balance and the attendance marks are removed.",
       "You cannot decide your own leave: ask another approver."],
      "Leave is decided once, in one place, and attendance follows.",
      "A campus administrator sees and decides only the leave of their own campus. Also in the mobile app: Leave Applications with Approve and Reject."),
    F("Leave calendar and reports", "HR &rarr; Leave Calendar, HR &rarr; Leave Reports", "Owner, administrators and HR managers (leave approve permission for the calendar; hr read for reports)",
      "See who is away on which day, and a report of leave taken in a period, by person and type.",
      ["<b>HR &rarr; Leave Calendar</b> lists, day by day for one month, who is away; leave still waiting for a decision is marked. Use <b>Previous month</b> and <b>Next month</b> to move.",
       "<b>HR &rarr; Leave Reports</b> shows absence between two dates and everyone's leave balance for a year. Pick <b>From</b>, <b>To</b> and the <b>Balance year</b> and press <b>Show</b>."],
      "Plan cover before a day, and count absence without a spreadsheet.",
      None),
    F("Appraisal cycles", "HR &rarr; Appraisal Cycles", "Owner, administrators and HR managers (appraisals manage permission); Standard plan and up",
      "Run a staff appraisal: HR defines a cycle with weighted criteria, opens it for chosen staff, every person rates themselves, their reviewer rates them, and Edura works out a score. A closed cycle is locked for good.",
      ["Open <b>HR &rarr; Appraisal Cycles</b> and press <b>New cycle</b>, then <b>Create cycle</b> once the details are in. Give it a name, the period it covers and its criteria (for example Teaching quality 40%, Punctuality 20%). The weights must add up to exactly 100%; the page shows the running total.",
       "While a cycle is a <b>draft</b> you can change it or delete it. Press <b>Open cycle</b> to start it: every staff member (or the ones you choose) gets an appraisal, and their reviewer is their reporting manager, or the default reviewer you pick.",
       "On the cycle page, change one person's reviewer with <b>Set reviewer</b>. <b>Delete draft</b> removes a cycle that was never opened. See who has submitted their self-assessment and who has been reviewed.",
       "When everyone is reviewed, press <b>Close cycle</b>. Scores are final, nothing can be edited afterwards, and each person can then see their result."],
      "A fair, repeatable appraisal with a score, not a free-text form.",
      "Reviewers' ratings stay hidden from the person until the appraisal is completed. The score is the weighted average of the reviewer's 1 to 5 ratings, shown as, for example, 3.90 / 5."),
    F("My Appraisals", "HR &rarr; My Appraisals", "Every staff member; Standard plan and up",
      "Rate yourself against each criterion of an open appraisal cycle, and, if you are someone's reviewer, review the people assigned to you.",
      ["Open <b>HR &rarr; My Appraisals</b>. Each cycle you are in shows where it stands: <b>Your self-assessment is due</b>, <b>With your reviewer</b> or <b>Complete</b>.",
       "Open the appraisal that is due. Give each criterion a rating from 1 to 5, add a comment and, if you like, a link as evidence. <b>Save draft</b> keeps it for later; <b>Submit</b> sends it to your reviewer and you cannot change it after that.",
       "Under <b>To review</b>, a reviewer opens each person waiting for them, rates the criteria, writes a comment and presses <b>Complete review</b>. Edura works out the score.",
       "When the review is complete you see your reviewer's ratings, their comment and your score."],
      "Staff take part in their own appraisal, and the result is on the record.",
      "Also in the mobile app: My Appraisals with the self-assessment (rate each criterion, save a draft, submit)."),
    F("My HR record", "HR &rarr; My HR Record", "Every staff member; Standard plan and up",
      "Your own employment details and the documents HR holds for you, view only.",
      ["Open <b>HR &rarr; My HR Record</b>.",
       "<b>Employment</b> shows your status, designation, department, joining date and contract.",
       "<b>Documents</b> lists the files HR has added (a contract, certificates). Press a title to open it.",
       "<b>Emergency contacts</b> shows who HR would call. To change anything, ask HR."],
      "You can see what the organization holds about you.",
      "Also in the mobile app: My HR Record, with the documents opening on the phone."),
])

chapter("Academics", "The structure of your academic year and the daily academic work.", [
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
      "The list of subjects your organization teaches, assigned to the classes that study them.",
      ["Open <b>Academics &rarr; Subjects</b> and add each subject.",
       "Choose <b>Assign a subject</b> to link it to classes."],
      "Exams, marks sheets and report cards are built from these subjects automatically."),
    F("Timetables", "Academics &rarr; Timetables", "Administrators build; teachers, students and guardians view",
      "A weekly timetable for each class. Edura stops a class, teacher or room being booked twice in the same slot.",
      ["Set the periods of the day with <b>Add a period</b> (start and end times).",
       "Open a class and place a course and room in each slot. The course's teacher is assigned automatically.",
       "View the timetable by class, teacher, room or student. Choose more than one to narrow it down: class, teacher and room together show only that class's lessons with that teacher in that room.",
       "To change a class's lessons, choose only the class (with a teacher or room chosen too, the timetable is view-only)."],
      "No more clashes, and everyone always has the latest timetable on their phone."),
    F("Calendar", "Academics &rarr; Calendar", "Administrators create; everyone views",
      "Holidays, exams, events and notices on one calendar.",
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
      "The whole institute moves up on time with no manual work, and nobody is moved by mistake.",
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
    F("Phones on campus", "Academics &rarr; Phones on Campus", "Administrators (whole organization) and class teachers (their own class)",
      "Shows students who used Edura on a phone or tablet during class hours. An alert goes to the class teacher and administrators when the student is marked present or late that day, or the phone was on the campus Wi-Fi or inside the campus. Laptops and computers are ignored.",
      ["Set the campus location and hours first (Admin &rarr; Campuses).",
       "Open <b>Academics &rarr; Phones on Campus</b>. Today is shown; pick another date if needed.",
       "Each row shows the student, class, first and last time seen and the evidence, for example \"On campus Wi-Fi\" or \"Location outside campus while marked present\".",
       "Press <b>Phone collected</b> when you have taken the phone. Administrators can press <b>Organization device</b> for a tablet the institute owns: Edura ignores that device from then on."],
      "Teachers know straight away when phones are used in class, with evidence a fake location cannot hide.",
      "Edura only sees phones that use Edura, and only while Edura is open on them. One alert per student per day."),
])

chapter("Finance and fees", "From fee rules to vouchers, payments, receipts and your own accounts.", [
    F("Fee structures", "Finance &rarr; Fee Structures", "Accountant, administrators",
      "The rules for what each student must pay: for a class, for one student or for everyone. Types include monthly, annual, admission, exam and transport fees.",
      ["Open <b>Finance &rarr; Fee Structures</b> and choose <b>New fee structure</b>.",
       "Choose who it applies to (a class, one student or everyone), the fee type and the amount.",
       "Save. Add one structure for each kind of charge."],
      "Set the fees once; Edura uses them every time it makes vouchers."),
    F("Generate fee vouchers", "Finance &rarr; Create Vouchers", "Accountant, administrators",
      "Creates one fee voucher per student for a period (for example, the month of March), with a due date.",
      ["Open <b>Finance &rarr; Create Vouchers</b>.",
       "Choose the class or classes, the period and the due date.",
       "Confirm. Edura makes a voucher for every active student, using the current session's fee structures."],
      "A whole institute's monthly vouchers in one step, with no calculation errors.",
      "Only active (paid-up) students are billed. Students waiting for their quote to be approved are skipped. "
      "Made vouchers by mistake? Open one and choose <b>Delete voucher</b>, or tick several in the <b>Fees</b> list (the box at the top ticks every voucher shown, so search for the title first) and choose <b>Delete selected</b>. This works only while no payment or adjustment (discount, late fee and so on) is recorded on it; after that, add a waiver in <b>Finance &rarr; Fee Adjustments</b> instead."),
    F("Extra charges on a voucher", "Finance &rarr; Create Vouchers", "Accountant, administrators",
      "Adds named charges on top of a voucher's amount, such as air conditioning in summer, a trip or lab charges. Each charge is listed by name on the voucher, so families see exactly what they are paying for.",
      ["Open <b>Finance &rarr; Create Vouchers</b>.",
       "Enter the voucher title, the amount and the due date.",
       "Under <b>Extra charges</b>, choose <b>Add a charge</b>, type what it is for (for example <i>Air conditioning</i>) and its amount. Add up to 20 charges.",
       "Choose who is billed and select <b>Create vouchers</b>. The voucher total is the amount plus every charge."],
      "No surprise totals: every rupee on the voucher has a name, and the family sees the same list as the office.",
      "Open a voucher to see <i>What this voucher is for</i>: the amount, each extra charge, any late fee and other adjustments, and the total."),
    F("Record a payment and print a receipt", "Finance &rarr; Collect Fee", "Fee collector, accountant",
      "Every voucher has its own number, printed on all three copies. When a family pays at the counter, or brings back the bank's copy, type that number to bring up the voucher and record the payment against it.",
      ["Open <b>Finance &rarr; Collect Fee</b>.",
       "Type the <b>voucher number</b> the family gives you and choose <b>Find voucher</b>. Check the student, class and amount still due.",
       "Enter the amount received, the date and the method (cash, bank transfer and so on) and choose <b>Record payment</b>.",
       "Choose <b>Print receipt</b> for the family."],
      "No searching through names: one number finds the right voucher. Payments cannot be edited afterwards, and two people cannot accidentally collect more than is owed.",
      "You can also record a payment from the voucher's own page (open it from <b>Fees</b>). At the bottom of that page, staff who may read the audit log see <b>History</b>: every change to the voucher, in plain words. The mobile app's voucher screen has it too."),
    F("Fee adjustments", "Finance &rarr; Fee Adjustments", "Accountant, administrators",
      "Scholarships, discounts, waivers and extra charges on a voucher, each with a reason and the name of the person who approved it.",
      ["Open <b>Finance &rarr; Fee Adjustments</b>.",
       "Choose the voucher, the type (scholarship, discount, waiver or charge), the amount and the reason.",
       "Save."],
      "Every discount is explained and approved, so there are no unexplained gaps in your fee income.",
      "A reduction can never take a voucher below what has already been paid, and no voucher can go above PKR 21,474,836.47."),
    F("Late fees", "Finance &rarr; Create Vouchers", "Accountant, administrators",
      "Charges families who pay after the due date. Set the rule when you create vouchers: a one-time amount, or an amount per day, per week or per month late. The institute decides the amount, for example PKR 20 per day.",
      ["Open <b>Finance &rarr; Create Vouchers</b>.",
       "Under <b>Late fee</b>, choose <b>One-time amount</b>, <b>Per day late</b>, <b>Per week late</b> or <b>Per month late</b>, and enter the amount.",
       "Create the vouchers. From the day after the due date, Edura adds the late fee by itself until the voucher is paid in full.",
       "For vouchers made without a rule, open <b>Finance &rarr; Fee Adjustments</b> and use <b>Charge late fees</b> to add one fixed late fee to every overdue voucher."],
      "Fair, consistent late charges with no daily work: the voucher always shows what is owed today.",
      "Counting starts on the first late day: one day late is already 1 day, 1 week or 1 month. A voucher paid in full is never charged again. To forgive a late fee, add a waiver under Fee adjustments."),
    F("Fee reminders", "Communication &rarr; Communications &rarr; Fee reminders", "Administrators",
      "Sends an in-app reminder to families with overdue vouchers.",
      ["Open <b>Communication &rarr; Communications</b> in the left menu.",
       "Choose <b>Send fee reminders</b>."],
      "Families are reminded without phone calls. Each overdue voucher gets at most one reminder per day.",
      "Fee reminders are part of the Finance feature of the Standard and Enterprise plans. On the Basic plan the Fee reminders card does not appear; upgrade under Finance &rarr; Upgrade Plan."),
    F("Fee collectors", "Finance &rarr; Fee Collectors", "Accountant, administrators",
      "Shows how much each staff member collected, and by which payment method.",
      ["Open <b>Finance &rarr; Fee Collectors</b> and choose the dates."],
      "Easy end-of-day cash checks for each collector."),
    F("Income and expenses", "Finance &rarr; Income &amp; Expenses", "Accountant, administrators",
      "The organization's own account book: money in (beyond fees) and money out (salaries, bills, supplies).",
      ["Open <b>Finance &rarr; Income &amp; Expenses</b> and choose <b>Add an entry</b>.",
       "Choose income or expense, the category, amount and date.",
       "To correct a mistake, void the entry with a reason. Entries are never deleted.",
       "Download as CSV for your accountant."],
      "Simple bookkeeping inside the same system, with a full trail of every correction."),
    F("Financial overview", "Finance &rarr; Financial Overview", "Owner, accountant",
      "Fees collected, fees still owed and money spent, on one screen.",
      ["Open <b>Finance &rarr; Financial Overview</b> and choose the period and campus."],
      "The owner sees the organization's financial health at a glance."),
    F("Student fee record", "Finance &rarr; Student Fee Record", "Accountant, fee collector, administrators",
      "One student's whole fee history: every voucher, what was paid and when, discounts and late fees, and what is still due.",
      ["Open <b>Finance &rarr; Student Fee Record</b>.",
       "Type the student's <b>roll number</b>, admission number or name and choose <b>Search</b>. A roll number is used once in each class, so pick the student by class.",
       "See the totals billed, paid and still due, then the vouchers, payments (with receipts) and adjustments."],
      "Answer a parent's question about past fees in seconds, with every date and amount in front of you."),
    F("Fee voucher PDF", "Finance &rarr; Fees &rarr; open a voucher &rarr; Download PDF", "Accountant, administrators; students and guardians for their own",
      "A printable A4 (landscape) fee voucher with three copies side by side: <b>Bank Copy</b>, <b>Accounts Copy</b> and <b>Student Copy</b>. Each copy shows your logo, name and address, where to pay (the bank account, with branch, or a payment note set for the campus) and the due date; the student ID (admission number), voucher number, name, guardian, class and roll number; a numbered table of every fee line with the total (and amount received and balance when part is paid); the amount in words; a space for the bank stamp; and notes on the late fee and how to pay.",
      ["Add your logo first in <b>Admin &rarr; Settings</b>, under <b>On fee vouchers</b>. The Super Admin sets the bank account or payment note in <b>Admin &rarr; Organization</b>, under <b>Where families pay</b>.",
       "Open a voucher and choose <b>Download PDF</b>. To print many at once, tick vouchers in the <b>Fees</b> list (search for the title first) and choose <b>Download PDFs</b>: one page per voucher.",
       "Print, cut along the two dashed lines and hand the copies out. The bank keeps the Bank Copy, the institute keeps the Accounts Copy and the student keeps the stamped Student Copy."],
      "Professional vouchers without a printing shop, always showing the latest balance and late fee.",
      "When vouchers are created, every student and their guardians get a notification in Edura, and can download their own voucher from <b>Fees</b>."),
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
    F("Certificates", "Results &rarr; Certificates", "Teachers (their own classes), administrators",
      "Give students a certificate for anything: merit, attendance, sports, a position in class, completion or taking part. Each one is a PDF with its own serial number.",
      ["Open <b>Results &rarr; Certificates</b> and choose <b>Issue certificates</b>.",
       "Pick the kind, then a look: one of the 50 ready templates (10 designs in 5 colours) or one of your organization's own designs. <b>Preview PDF</b> shows a sample.",
       "Choose the class and tick the students, write the title and, if you like, a line of wording such as <i>For outstanding attendance in Term 1</i>. Set the date.",
       "Choose <b>Issue</b>. Download one certificate, or tick several and choose <b>Download selected</b> to get them all in one PDF, a page each.",
       "Issued by mistake? Choose <b>Revoke</b>. The student and guardian no longer see it; the record stays."],
      "Recognise effort in a minute, with certificates that look professional and print on any printer.",
      "Teachers can issue only to students in the classes they teach."),
    F("Certificate designs", "Results &rarr; Certificate Designs", "Administrators with results management",
      "Use your organization's own certificate. Upload a blank design and place the text on it once; Edura then prints every certificate on it.",
      ["Open <b>Results &rarr; Certificate Designs</b> and choose <b>New design</b>.",
       "Give it a name, choose landscape or portrait and upload the blank certificate as a PNG or JPEG picture.",
       "Drag the student's name (and, if you want them, the title, wording, date, serial and signature line) to where they belong. Set each one's size and colour.",
       "Choose <b>Preview PDF</b> to check it, then <b>Save</b>. The design now appears when anyone issues certificates.",
       "Also on this page: choose which template pathway certificates use."],
      "Your certificates keep your organization's own look, logo and signatures.",
      "Archiving a design hides it for new certificates; certificates already issued with it still print."),
    F("Class leaderboard", "Results &rarr; Class Leaderboard", "Teachers (their own classes), administrators",
      "Ranks the students of a class on their whole record: exam marks, test marks, quiz marks, attendance, homework handed in and behaviour.",
      ["Open <b>Results &rarr; Class Leaderboard</b>, choose the class and the term (or the whole year).",
       "Each student gets a score out of 100. The table shows every part, so you can see why a student is where they are.",
       "Choose <b>Issue certificates to top 3</b> to give 1st, 2nd and 3rd position certificates in one go.",
       "Administrators set how much each part counts under <b>Weights</b> (for example exams 30, tests 20, quizzes 15, attendance 15, homework 10, behaviour 10)."],
      "Rewards steady effort, not only exam day, and makes prize-giving quick and fair.",
      "Behaviour uses the term's aptitude ratings (not rated counts as full marks), less 5 points for each resolved incident. A part with no data for the whole class is left out and the other parts count for more."),
])

chapter("Teacher portal", "Everything a teacher does in Edura. Teachers only see their own classes and courses.", [
    F("Mark class attendance", "Academics &rarr; Attendance", "Teachers",
      "Marks each student present, late or absent for the day.",
      ["Open <b>Academics &rarr; Attendance</b> and choose your class and the date.",
       "Everyone starts as present. Change the students who are late or absent.",
       "Save, then finalise the day. Guardians of absent students get a notification."],
      "Takes under a minute, and guardians know the same morning if their child is absent.",
      "Once a day is finalised, teachers cannot change it. An administrator can correct it, and the correction is recorded. Saving the class teacher's subject attendance fills this register too (on days the class teacher has no lesson, the day's first lesson does), so it may already be marked."),
    F("Subject (course) attendance", "Academics &rarr; Subject Attendance, or Academics &rarr; Courses &rarr; open a course &rarr; Attendance", "Teachers",
      "Attendance for one subject period, useful in colleges and academies where students change rooms.",
      ["Open <b>Academics &rarr; Subject Attendance</b>. Each course is listed once, however many classes take it, with its classes underneath. Switch between <b>Cards</b> (the course with its classes as bullet points) and <b>List</b> (a row per course) at the top right.",
       "To find one quickly, type in the search box (course, class or teacher), or pick a class or a course from the filters beside it.",
       "Click the course to open it and see a row for each class that takes it, then click the class to open its register.",
       "Mark the students and save. See summaries per student."],
      "Know exactly which lessons each student missed.",
      "One lesson a day is also the class's full-day (daily) attendance: the lesson of the class's class teacher, on days it is in the timetable (and on any day the class has no timetable). On days the class teacher has no lesson, or when the class has no class teacher, the class's first lesson of the day (its earliest period in the timetable) counts instead. That lesson's register shows a note, and saving asks you to confirm, because it also saves the class's daily attendance: guardians of absent students are told and the dashboard counts it. Students in the course who are not in the class are left out. A day already finalised is not changed. Other lessons count only for their subject."),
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
      "Students can learn and revise at home, and good lessons can be shared and reused across the organization."),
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
      "Video and screen sharing work once Edura's video service is switched on for your organization; until then the meeting still has the whiteboard, chat and attendance. Students join with their microphone and camera off."),
    F("The meeting whiteboard", "In a live meeting &rarr; Whiteboard", "Teachers; students when allowed",
      "A large shared board inside the meeting. Everything you draw appears on every student's screen at once, students who join late see the whole board, and it is saved with the meeting.",
      ["In the meeting, press <b>Whiteboard</b> to open it for everyone (press again to close it). Use the tabs at the top to switch between the whiteboard, a shared screen and the video.",
       "Pick a tool: pen, highlighter, eraser, text, line, arrow, rectangle, circle or triangle; choose a colour and thickness. <b>Select and move</b> lets you drag something you drew. You can also insert a picture.",
       "Use <b>Undo</b> and <b>Redo</b>, zoom in and out, move the view with the hand tool, and change the background (plain, grid or lines). <b>Clear</b> empties the board.",
       "To let students draw, tick <b>Students may draw</b> in <b>People</b>. Students can then add pen strokes, text and shapes and change only their own; untick it to stop them at any time.",
       "Download the board as <b>PNG</b> or <b>PDF</b> from the corner buttons, during the class or later from the meeting's history."],
      "Explain equations and diagrams as you would on a classroom board, and keep the notes for later."),
    F("Record a meeting, with live subtitles", "In a live meeting &rarr; Record", "Teachers (Enterprise plan)",
      "Record your online class so students can watch it again. While it records, everyone sees subtitles of what each person says, with their name.",
      ["In the meeting, press <b>Record</b>. Everyone sees a red <b>&#9679; Recording</b> label while it runs. Press <b>Stop recording</b> to finish; you can record again later in the same meeting.",
       "The recording shows the shared screen or the whiteboard (with the presenter's camera in a corner), otherwise the cameras that are on, with names. It includes everyone's sound.",
       "Recording works in Chrome or Edge on a computer. Keep the meeting tab open while it records; if the tab closes, Edura keeps what was already saved, which is all but the last few minutes.",
       "Subtitles: each person's own browser turns their speech into text while their microphone is on. Pick <b>English</b> or <b>اردو</b> from the list next to <b>CC</b>. <b>CC</b> hides or shows subtitles on your screen only.",
       "Afterwards, open the meeting's <b>Recordings</b> to watch it or download it. See <i>Watch a class recording</i>."],
      "Students who missed the class, or want to go over it again, can watch it with subtitles.",
      "Recordings are kept for 72 hours after the meeting ends and then deleted for good; a file someone downloaded stays on their device. In Chrome, speech for subtitles is sent to Google's speech service to be turned into text. Firefox and most iPhone browsers can't make subtitles of their own user's speech, but still show everyone else's."),
])

chapter("Student portal", "What students do in Edura. Students only see their own work.", [
    F("Sign in as a student", "Sign in &rarr; Students", "Students",
      "Students sign in with three things: the organization code, their username and their password.",
      ["Choose the <b>Students</b> door.",
       "Type the organization code, your username and password (from your institute).",
       "The first time, choose your own new password."],
      "Students do not need an email address to use Edura."),
    F("My learning", "Results &rarr; My Learning", "Students",
      "Your home for learning: your courses, the next lesson to do, your points, streak, badges and skills.",
      ["Open <b>My Learning</b>.",
       "Choose a course, then open the next lesson under <b>Up next</b>.",
       "Read, watch or listen to each part. Your progress is saved as you go. Press the speaker button at the top of a lesson to have it read aloud (see 3.11)."],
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
       "When you finish, open your certificate and choose <b>Download PDF</b>."],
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
    F("Play & Learn games", "Academics &rarr; Play &amp; Learn", "Students (Enterprise plan)",
      "Games your teacher made from the course's lesson notes: Memory Cards, Match It, Quiz Show, True or False, Fill the Gap, Sort the Baskets, Put in Order and Word Builder. Each topic is a path of levels and ends with a quiz. A game does not end on a mistake: a question you get wrong comes back later, shuffled, until you get it right. Stars and the 75% you need to clear a level count only your first try.",
      ["Open <b>Play &amp; Learn</b>, choose a course, then a topic.",
       "Choose <b>Keep going</b>. It opens the next thing to play: the next level, with a different game from last time, and once every level is cleared, the topic quiz.",
       "Play until the end. At the end, choose <b>Keep going</b> again. If you scored under 75%, it gives you the same level again as another game.",
       "Score 75% in the quiz to master the topic. Under 75%, <b>Keep going</b> takes you back to the levels the quiz showed need more practice, then to the quiz again."],
      "Children never reach a dead end: they keep practising until they have learned the whole topic.",
      "You can also pick any open level and game yourself on the topic page, and leave at any time: an unfinished game carries on where you stopped."),
    F("Timetable, attendance, results and fees", "Academics &rarr; Timetables / Attendance; Results &rarr; My Results; Finance &rarr; Fees", "Students",
      "Your own timetable, attendance record, published results and report cards, and your fee vouchers and balance (download any voucher as a PDF from Fees).",
      ["Open each page from the menus listed above."],
      "All your study information in one place, any time."),
    F("Discussions and messages", "Academics &rarr; Discussions, Messages", "Students",
      "Ask questions in your course discussion, or message your teacher directly.",
      ["Open <b>Discussions</b> and choose <b>Start a topic</b>, or open <b>Messages</b> and choose <b>New message</b>."],
      "Get help without waiting for the next class."),
    F("Phone use in class hours", "Dashboard", "Students",
      "If your institute uses phone alerts, your class teacher is told when Edura is used on a phone or tablet during class hours. Your dashboard says so.",
      ["The first time, Edura explains and your browser asks for your location. Your exact location is not stored, only whether you were inside the campus."],
      "Clear rules: everyone knows the institute can see phone use in class."),
    F("My certificates", "Results &rarr; My Certificates", "Students",
      "Every certificate your institute has given you: merit, attendance, sports, class position and more.",
      ["Open <b>My Certificates</b>.",
       "Choose <b>Download PDF</b> to save or print a certificate."],
      "Something to be proud of, ready to print or share."),
    F("My place in my class", "Results &rarr; My Class Rank", "Students",
      "Where you stand in your class this term, from your exams, tests, quizzes, attendance, homework and behaviour.",
      ["Open <b>My Class Rank</b>.",
       "See the top 10 of your class and your own place. Pick another term or the whole year."],
      "A clear picture of how you are doing, and what to work on."),
    F("Join a live class", "Academics &rarr; Live Meetings, or the meeting notification", "Students (Enterprise plan)",
      "Your teacher can invite you to an online class. You see it under <b>Live Meetings</b> and get a notification with a <b>Join</b> link. Only invited students can join, and you must be signed in with your own account.",
      ["Open the notification, or <b>Academics &rarr; Live Meetings</b>, and press <b>Join</b>. If you were signed out, sign in and Edura brings you back to the class.",
       "If the class has not started, the page waits and opens the class by itself when your teacher starts it. If the teacher uses a waiting room, wait until they let you in.",
       "Choose whether to turn your microphone and camera on (both are off unless you tick them), then press <b>Join the meeting</b>.",
       "Use <b>Chat</b> to write to the class. To show your screen, press <b>Ask to share</b> and wait for your teacher to allow it.",
       "When the teacher opens the whiteboard you see it live; you can draw on it only if the teacher allows it."],
      "Take part in class from home, see everything the teacher writes, and your attendance is recorded.",
      "If the teacher removes you, you can join again; if they ban you, you cannot rejoin that meeting."),
    F("Watch a class recording", "Academics &rarr; Live Meetings &rarr; Recordings", "Students and teachers (Enterprise plan)",
      "If your teacher recorded an online class you were invited to, you can watch it, or download it, for 72 hours after the class ends.",
      ["Open <b>Academics &rarr; Live Meetings</b> and press <b>Recordings</b> next to the class (staff can also open it from the meeting's history page).",
       "Each recording shows how long it is still available, for example <i>Available for 51 more hours</i>.",
       "<b>Watch</b> plays it with subtitles (turn them off in the player). You can jump to any point.",
       "<b>Download video</b> saves the video; <b>Download subtitles</b> saves an .srt file that VLC, phones and YouTube can open; <b>Download with subtitles</b> makes a copy with the subtitles in the picture, on your own computer, in Chrome or Edge (about 2 to 6 minutes for a 45-minute class; keep the tab open)."],
      "Catch up on a missed class or revise at your own pace.",
      "After 72 hours the recording is deleted and can't be watched or downloaded from Edura any more."),
])

chapter("Guardian portal", "What parents and guardians see. Guardians only see their own children.", [
    F("Sign in as a guardian", "Sign in &rarr; Guardians", "Guardians",
      "The institute creates your account when it enrols your child, using your email and mobile number.",
      ["Choose the <b>Guardians</b> door.",
       "Type your email and the temporary password from the institute, then choose your own password."],
      "One account for all your children at the institute."),
    F("My children's progress", "Results &rarr; Child Progress", "Guardians",
      "For each child linked to you: lessons done, points, streaks, skills and recent quiz results.",
      ["Open <b>Child Progress</b>.",
       "Choose a child if you have more than one.",
       "Under <b>Letters from the organization</b>, download any letter the institute has issued for your child, such as a leaving or character certificate. Also in the mobile app: <b>My Letters</b>."],
      "See how your child is really doing every week, not only at report-card time."),
    F("Attendance and absence alerts", "Academics &rarr; Attendance", "Guardians",
      "Your child's daily attendance. You get a notification in Edura when your child is marked absent.",
      ["Open <b>Attendance</b> to see the record by date.",
       "Check the bell for absence notifications."],
      "Know the same day if your child is not in class."),
    F("Results and report cards", "Results &rarr; My Results", "Guardians",
      "Your child's published exam results, report cards, and quiz and assignment marks.",
      ["Open <b>My Results</b> and choose the exam."],
      "Results reach you the moment the institute publishes them."),
    F("Fees and receipts", "Finance &rarr; Fees", "Guardians",
      "Each child's fee vouchers, what each one is for, what is paid and what is still owed.",
      ["Open <b>Fees</b> to see vouchers, due dates and balances. Under each voucher you see its parts (for example tuition, air conditioning and any late fee) and the institute's late-fee rule.",
       "Choose <b>Download PDF</b> to get the voucher with its number. Pay where the voucher says (at the bank or at the office) and quote that number. You get a notification whenever a new voucher is issued."],
      "No confusion about what is owed. You see the same figures as the office."),
    F("Homework, timetable and courses", "Academics menu", "Guardians",
      "See your child's homework and due dates, weekly timetable and courses.",
      ["Open <b>Homework</b>, <b>Timetables</b> or <b>Courses</b> from the Academics menu."],
      "Help your child plan the week and keep up."),
    F("Message your child's teachers", "Communication &rarr; Messages", "Guardians",
      "Private messages with the teachers who teach your child and with the office.",
      ["Open <b>Messages</b> and choose <b>New message</b>.",
       "Pick the teacher and write your message. Replies appear in the same conversation."],
      "A direct, private line to the institute, without sharing personal phone numbers."),
    F("Your child's certificates and class place", "Results &rarr; My Certificates, Results &rarr; My Class Rank", "Guardians",
      "Certificates the institute has given your child, and their place in their class.",
      ["Open <b>My Certificates</b>, choose your child and <b>Download PDF</b>.",
       "Open <b>My Class Rank</b> to see the top 10 of your child's class and your child's own place, by term or for the whole year."],
      "Celebrate your child's achievements and see their progress at a glance."),
])

chapter("Communication and daily operations", "Notifications, messages, announcements, incidents and supply requests.", [
    F("Notifications", "Bell in the top bar, or Communication &rarr; Notifications", "Everyone",
      "Edura tells you about new events: an absence, a published result, a new calendar event, a fee reminder, a message and more.",
      ["Click the bell to see new notifications. Click one to open the related page.",
       "Use <b>Mark read</b> or <b>Mark all as read</b>.",
       "Open the full inbox to see older notifications. Press the speaker button beside one to hear it read aloud (see 3.11)."],
      "Important news reaches the right person without phone calls or group chats."),
    RAW("<h3 class=\"plain\">Who can send messages to whom</h3>" + table(["From", "Can message"], [
        ["Staff", "Other staff, plus students and guardians of the students they teach (staff who manage people can message any student or guardian)"],
        ["Student", "Their teachers and staff who manage people"],
        ["Guardian", "Their child's teachers and staff who manage people"],
        ["Not allowed", "Student to student, guardian to guardian, and student to guardian"],
    ]) + "<p class=\"small\">Each conversation can only be read by the two people in it.</p>"),
    F("Messages", "Communication &rarr; Messages (or the messages icon in the top bar)", "Everyone",
      "Private one-to-one conversations inside Edura. Besides text you can send photos, videos, documents and voice messages, like WhatsApp.",
      ["Open <b>Messages</b> and choose <b>New message</b>.",
       "Choose the person and write. Unread messages show a count.",
       "To send a file, click the <b>paperclip</b> next to the message box and choose <b>Document</b> (PDF, Word, Excel, PowerPoint, text), <b>Photos &amp; videos</b>, <b>Camera</b> (phones and tablets) or <b>Audio</b>. You can pick several; check them, add a caption if you like, then press send. Each file arrives as its own message.",
       "To send a voice message, leave the message box empty and tap the <b>microphone</b>. Speak, then tap send (or the bin to cancel). A voice message can be up to 5 minutes long. The first time, your browser asks to use the microphone: choose Allow.",
       "Photos and videos open inside the chat; tap a photo to see it full size. Documents download when you click them."],
      "Safe, recorded communication without sharing personal phone numbers. Files and voice messages are kept with the chat like any other message.",
      "Size limits: photos 5 MB (large photos are made smaller for you), videos 20 MB (about 1 to 2 minutes), audio 8 MB, documents 10 MB. Programs, web pages and zip files cannot be sent."),
    F("Announcements", "Communication &rarr; Communications", "Staff with the send-messages permission",
      "Send a notice, class message, event or exam message to staff, students and guardians, or to one class only.",
      ["Open <b>Communication &rarr; Communications</b> in the left menu.",
       "Choose the type, the audience and (if needed) the class.",
       "Write the message and send it.",
       "The message history shows how many people it reached. Its <b>Listen</b> column reads a message aloud (see 3.11)."],
      "One announcement reaches everyone who needs it, and nobody who does not."),
    F("Incidents", "Admin &rarr; Incidents", "Staff report; administrators manage",
      "Records behaviour, safety, bullying and other incidents, and tracks them until they are resolved.",
      ["Open <b>Admin &rarr; Incidents</b> and report the incident with details.",
       "An administrator chooses <b>Assign a reviewer</b>. Inside a campus, only that campus's people (and staff for the whole organization) can be chosen.",
       "The reviewer moves it through its stages and writes the resolution before closing it."],
      "Serious matters are never forgotten, and there is a clear record of how each one was handled."),
    F("Requisitions (supply requests)", "Admin &rarr; Requisitions", "Staff request; administrators review",
      "Staff ask for supplies: stationery, equipment, furniture, maintenance, books, IT, event items and more.",
      ["Open <b>Admin &rarr; Requisitions</b> in the left menu and choose <b>New requisition</b>.",
       "Describe what is needed and submit.",
       "The reviewer approves or rejects it. When the items are delivered, choose <b>Mark fulfilled</b>.",
       "Every step is kept in the request's history."],
      "No more lost paper requests. Everyone can see where their request stands."),
    # os-s1: Approvals, Approval Rules and Background Tasks
    F("Approvals", "Admin &rarr; Approvals", "Staff (not students or guardians); what you can decide depends on the rules",
      "Where requests that need someone's sign-off are decided. Some changes in Edura, such as a refund or a payroll run, do not happen until the right person approves them. The page has three tabs: <b>To decide</b> (what waits for you), <b>My requests</b> (what you asked for) and <b>History</b> (what was decided).",
      ["Open <b>Admin &rarr; Approvals</b>. <b>To decide</b> lists only requests you are allowed to decide at this step, never your own.",
       "Open a request to see who asked, the amount, who has to approve and in what order, and the timeline of everything that happened.",
       "Choose <b>Approve</b> (a note is optional) or <b>Reject</b>. A rejection needs a reason; the person who asked will read it. When the last step is approved, the change happens at once; a rejection stops it for good.",
       "If you asked for it and changed your mind, open it and choose <b>Withdraw request</b>.",
       "Going away? Choose <b>While I am away</b>, pick a colleague and the days (at most 90). They can decide what you could decide, and the timeline shows who decided for whom. You can end it early.",
       "Use the search box, the <b>Status</b> filter, the column headings (to sort) and <b>Export</b> (CSV or Excel) to find and keep a list. On a phone, the same queue is in the app under Admin &rarr; Approvals."],
      "Nothing important changes on one person's say-so, and every decision is on record with its reason.",
      "Nobody can decide their own request, even if they hold the permission, and one person cannot approve two steps of the same request unless the rule allows it. A request nobody decides is flagged after the number of days in its rule."),
    F("Approval Rules", "Admin &rarr; Approval Rules", "Owner and Institute Administrator",
      "Choose who has to approve each kind of request, in what order, from what amount, and after how many days a waiting request is flagged.",
      ["Open <b>Admin &rarr; Approval Rules</b>. Each kind of request shows its steps; <b>Changed by you</b> means it differs from the standard rule.",
       "Open one. Step 1 always applies. Add up to two more steps, each for people who hold a chosen permission. A later step can apply only from an amount, for example a second approver for refunds of PKR 5,000 and above.",
       "Set after how many days a waiting request is flagged (the people who can decide it are reminded), or leave it empty for never.",
       "Tick <b>One person may approve more than one step</b> if your organization is small. Switch <b>This kind of request needs approval</b> off to apply that kind of change at once.",
       "Save. The rule applies to new requests; requests already waiting keep the steps they started with. <b>Use the standard rule</b> undoes your changes."],
      "Each organization decides how careful it wants to be, without a developer.",
      "Every change to a rule is written in the Audit Log."),
    F("Background Tasks", "Admin &rarr; Background Tasks", "Owner and Institute Administrator",
      "Edura does some work by itself in the background, such as reminders and daily checks. This page shows the tasks that failed so you can try them again.",
      ["Open <b>Admin &rarr; Background Tasks</b>. By default it lists only what needs attention: tasks that failed and will be tried again, and tasks that gave up.",
       "A task that fails is tried again by itself, after 30 seconds, 2 minutes, 10 minutes, 1 hour and 6 hours. If it still fails it gives up and stays on this page with the reason.",
       "Choose <b>Try again</b> on a task that failed or gave up. Use the <b>Show</b> filter to see waiting, running and finished tasks too."],
      "A reminder that did not go out is not lost silently: you can see it and send it again."),
])

chapter("How do I...? Quick reference", "Find the right page fast.", [
    RAW(table(["I want to...", "Go to", "Who"], [
        ["Add a teacher", "People &rarr; Staff &rarr; Add teacher", "Admin"],
        ["Teach a class online", "Academics &rarr; Live Meetings &rarr; New meeting", "Teacher"],
        ["Join an online class", "Academics &rarr; Live Meetings, or the meeting notification", "Student"],
        ["Record a class", "In a live meeting &rarr; Record", "Teacher"],
        ["Watch a class recording", "Academics &rarr; Live Meetings &rarr; Recordings", "Student, teacher"],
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
        ["Make monthly vouchers", "Finance &rarr; Create Vouchers", "Accountant"],
        ["Take a fee payment", "Finance &rarr; Collect Fee", "Collector"],
        ["Give a scholarship or discount", "Finance &rarr; Fee Adjustments", "Accountant"],
        ["See who owes fees", "Finance &rarr; Fees, Financial Overview", "Accountant"],
        ["Record an expense", "Finance &rarr; Income &amp; Expenses &rarr; Add an entry", "Accountant"],
        ["Lend a library book", "Academics &rarr; Library &rarr; Lend a book", "Librarian"],
        ["Report an incident", "Admin &rarr; Incidents", "Staff"],
        ["Approve or reject a request", "Admin &rarr; Approvals &rarr; To decide", "Staff named in the rule"],
        ["Hand my approvals to a colleague while I am away", "Admin &rarr; Approvals &rarr; While I am away", "Staff"],
        ["Change who approves a kind of request", "Admin &rarr; Approval Rules", "Owner, admin"],
        ["Try a failed background task again", "Admin &rarr; Background Tasks", "Owner, admin"],
        ["Request supplies", "/requisitions &rarr; New requisition", "Staff"],
        ["Check who changed something", "Admin &rarr; Audit Log, or History on a student, staff member or fee voucher", "Owner"],
        ["Issue a leaving or character certificate", "People &rarr; Students &rarr; open the student &rarr; Letters", "Admin"],
        ["Change the wording of a letter", "People &rarr; Letter Templates", "Admin"],
        ["Add my own details to student or staff profiles", "Admin &rarr; Custom Fields", "Owner, institute administrator"],
        ["Connect another system with an API key", "Admin &rarr; Integrations &rarr; API keys", "Owner"],
        ["Get told when a student or payment is added", "Admin &rarr; Integrations &rarr; Webhooks", "Owner"],
        ["Add a campus", "Admin &rarr; Campuses &rarr; New campus", "Owner"],
        ["Add a school, academy or college to your organization", "Admin &rarr; Organization &rarr; Add an institute", "Super Admin"],
        ["Set the bank account or payment note on fee vouchers", "Admin &rarr; Organization &rarr; Where families pay", "Super Admin"],
        ["Take a quiz", "Results &rarr; My Quizzes", "Student"],
        ["See my child's progress", "Results &rarr; Child Progress", "Guardian"],
        ["Message a teacher", "Communication &rarr; Messages &rarr; New message", "Student, guardian"],
        ["Ask an AI app about my Edura data", "My Account &rarr; Connected AI Apps", "Everyone"],
        ["Give students certificates", "Results &rarr; Certificates &rarr; Issue certificates", "Teacher, admin"],
        ["Use our own certificate design", "Results &rarr; Certificate Designs &rarr; New design", "Admin"],
        ["See who leads a class", "Results &rarr; Class Leaderboard", "Teacher, admin"],
        ["Apply for leave", "HR &rarr; My Leave &rarr; Apply for leave", "Staff"],
        ["Approve or reject leave", "HR &rarr; Leave Applications", "Admin, HR"],
        ["See who is on leave today", "HR &rarr; Leave Calendar", "Admin, HR"],
        ["Rate myself in an appraisal", "HR &rarr; My Appraisals", "Staff"],
        ["Run a staff appraisal", "HR &rarr; Appraisal Cycles &rarr; New cycle", "Admin, HR"],
        ["Record a contract or probation end", "HR &rarr; Staff Directory &rarr; open a person &rarr; Employment", "Admin, HR"],
        ["Let a staff member leave properly", "HR &rarr; Staff Directory &rarr; open a person &rarr; Start exit", "Admin, HR"],
        ["See my own HR documents", "HR &rarr; My HR Record", "Staff"],
    ], "quick")),
])

chapter("Security and privacy, in simple words", "How Edura keeps your organization's information safe.", [
    RAW("""
<div class="cards">
 <div class="card"><b>Your data is kept apart</b><span>Every organization's data is separated inside the database itself. One organization can never see another organization's records.</span></div>
 <div class="card"><b>Campuses are kept apart too</b><span>Staff limited to one campus cannot see the others.</span></div>
 <div class="card"><b>Strong passwords and two-step sign-in</b><span>Passwords are stored in a form that cannot be read back. Owners and administrators must use a second code from their phone.</span></div>
 <div class="card"><b>Access checked every time</b><span>Edura checks a person's role on its servers for every action, so hiding or guessing a page address does not give access.</span></div>
 <div class="card"><b>Private details protected</b><span>Phone numbers and addresses are encrypted when stored.</span></div>
 <div class="card"><b>Nothing silently deleted</b><span>Payments cannot be edited, ledger entries are voided with a reason, people are archived rather than deleted, and the audit log records important changes.</span></div>
 <div class="card"><b>Protection against attacks</b><span>Too many sign-in attempts or requests are slowed down or blocked automatically.</span></div>
 <div class="card"><b>Sign out everywhere</b><span>Lost a phone? Sign out of every device at once from your account page.</span></div>
</div>
<h3 class="plain">Good habits for your organization</h3>
<ul class="ticks">
 <li>Give each person their own account. Never share passwords.</li>
 <li>Give people only the roles they need for their job.</li>
 <li>Hand out temporary passwords privately, not in group chats.</li>
 <li>Archive staff and students on the day they leave.</li>
 <li>Owners: keep your recovery codes in a safe place.</li>
 <li>Check the audit log from time to time.</li>
</ul>"""),
])

chapter("Good to know and common questions", "Current limits, and answers to questions organizations often ask.", [
    RAW("<h3 class=\"plain\">Good to know</h3>" + table(["Topic", "How it works today"], [
        ["Notifications", "Notifications appear inside Edura (the bell). Email, SMS and WhatsApp messages are not sent yet."],
        ["Fee payments", "Families pay the institute in the usual way (cash, bank). The institute records each payment in Edura. Online card payment is not available yet."],
        ["Paying Edura", "Pay for a quote using the payment QR code and WhatsApp contact shown in Edura; Edura then approves the quote."],
        ["File uploads", "Pictures, audio and PDF files in lessons and quizzes, and files and voice messages in Messages, need file storage to be switched on for your organization. Ask Edura if uploads are not working."],
        ["Urdu on certificates", "Names and wording on certificates print in English letters; Urdu script is not supported on certificates yet. Your own designs need file storage switched on (see File uploads)."],
        ["Language", "Screens are in English. The Rahbar help chat also understands Roman Urdu and Urdu."],
        ["Updates", "New messages appear as soon as they are sent; discussions refresh every few seconds. You do not need to reload the page."],
        ["Sounds", "Short, soft interface sounds are on to start with. Turn them off for this browser under My Account &rarr; Sounds, or in the mobile app under Profile &rarr; Settings."],
        ["Read aloud", "The speaker button uses the voices on your own phone or computer, so it costs nothing and sends nothing to Edura. Urdu is read well only if an Urdu voice is installed on the device."],
        ["Integrations", "API keys and webhooks are part of the Enterprise plan, and only the Owner and institute administrators manage them (Admin &rarr; Integrations). An API key can read but never change anything."],
        ["Leave and HR", "Leave (apply, approve, balances) is on every plan. The rest of HR (staff directory and HR records, exit and clearance, appraisals, HR letters) is part of the Standard plan and up. The HR Manager role is a ready-made role for the person who runs it."],
        ["Exited staff", "A staff member whose exit is completed cannot sign in again and their face check-in data is deleted. Their attendance, marks and letters stay. They come back only through Rehire on their HR record."],
        ["AI apps", "You can connect an AI app such as Claude or LM Studio to ask about your data (My Account &rarr; Connected AI Apps). It can only read, and only what you can see. Claude on the web and phone, and ChatGPT, cannot connect yet; they need a sign-in button that is still to come."],
    ]) + "<h3 class=\"plain\">Common questions</h3>" + "".join(
        f'<div class="qa"><b>{q}</b><p>{a}</p></div>' for q, a in [
            ("A student cannot sign in.", "Check three things: the student is not still waiting for payment (their quote must be approved), they are typing the right organization code and username, and their account is not archived or suspended. If they forgot the password, reset it from their profile."),
            ("A teacher cannot see a class or a marks sheet.", "Teachers only see the classes and courses they teach. Make sure they are the course's teacher, or are assigned in the timetable."),
            ("A menu in this guide is missing for me.", "Either your organization's plan does not include that feature (the owner can upgrade under Finance &rarr; Upgrade Plan), or your role does not include that permission (ask your administrator to add it in People &rarr; Users &amp; Roles)."),
            ("Which plan includes what?", "Every plan starts with a free 14-day trial of that plan. Basic runs an institute day to day: students, staff, classes, timetables, attendance, homework, courses, assignments, exam results, fees and announcements, on one campus, for up to 180 students and 15 teachers. Standard adds finance, gradebook and remarks, staff attendance with face check-in, phone alerts, custom roles, library, incidents, requisitions and one sub-campus, for up to 450 students and 35 teachers. Enterprise adds the learning platform, Early Literacy, Play &amp; Learn, Live Meetings, unlimited campuses, several institutes in one organization and Integrations (API keys and webhooks), for any number of students and up to 150 teachers. Letters, record history, custom fields and read aloud are on every plan. Moving to a bigger plan needs Edura to confirm your payment first. See the Pricing page or Finance &rarr; Upgrade Plan."),
            ("Is there a free plan?", "No, but every plan starts with a free 14-day trial of that plan: no card, all of the plan's features, and no ads during the trial. After the trial, the organization pays for the plan it is on."),
            ("What happens when the academic year ends?", "The first time anyone uses Edura after the year's last day, every class moves up one level into the next year, held-back students repeat their class, and the highest class moves to Alumni. If the next year has not been created yet, nothing moves and administrators see a reminder on the dashboard."),
            ("A teacher's face check-in keeps failing.", "Check the message: for location problems, connect to the campus Wi-Fi or turn on precise location; for face problems, face a window or light and remove a mask. If their look has changed, the Owner can allow one face re-scan from their staff page. An administrator can always record the day by hand in Staff Attendance."),
            ("I made a mistake in attendance after finalising it.", "Ask an administrator to correct it. The correction is saved in the audit log."),
            ("How do I see who changed a mark or a fee?", "Open Admin &rarr; Audit Log and filter by area (Results and marks, or Fees), by person or by date. Each entry is a sentence saying who did what, with what it was and what it became. You can also open the History section on the student, the staff member or the fee voucher."),
            ("How do I give a student a leaving or character certificate?", "Open the student under People &rarr; Students, find Letters, choose the letter, fill in what it asks and press Preview. Check the text, change it if you need to, then press Issue letter. The PDF downloads and the letter keeps its number (see 6.13)."),
            ("I issued a letter by mistake.", "Open the person, find the letter under Letters and press Revoke. It stays in the list marked Revoked and the family no longer sees it. Then issue a new one."),
            ("Can I keep extra details such as blood group on a student profile?", "Yes. The owner or an administrator adds a field under Admin &rarr; Custom Fields. It then appears on the add-student form and on the profile, and can be used in letters (see 5.11)."),
            ("My webhook says Paused.", "Edura paused it after 20 failed attempts in a row and sent the person who added it a notification. Make your receiving server answer with a 2xx status within 5 seconds, then press Resume under Admin &rarr; Integrations. A paused webhook sends nothing, not even a test, so use Send test only after you have resumed it (see 5.14)."),
            ("Read aloud does not sound right in Urdu.", "Read aloud uses the voices on your own device. Install an Urdu voice in the device's text-to-speech or language settings and try again (see 3.11)."),
            ("A student does not appear when I generate vouchers.", "Only active students in a class of the current session are billed. Check that the student is active and placed in a class."),
            ("I entered a payment by mistake.", "Payments cannot be edited, which protects your records. Ask your accountant to record a fee adjustment with the reason."),
            ("Guardians say they cannot see results.", "Results appear only after they are published. Check the exam's stage in Results."),
            ("Two siblings share one guardian.", "Use the same guardian email for both children; Edura links them to one guardian account automatically."),
            ("I lost my phone with the authenticator app.", "Sign in with one of your recovery codes, then set up two-step verification again on your new phone."),
            ("Can the API change data, like recording a payment?", "Not yet: the API only reads."),
            ("Can we have our own web address?", "Yes: every organization opens at its organization code in front of Edura's domain, for example beacon.edura.com (see 5.3). Using your own domain, such as portal.yourschool.edu.pk, is not available yet."),
            ("Edura shows \u201cEdura will be back in a moment\u201d.", "Edura is restarting or being updated, which usually takes less than a minute. Nothing already saved is lost. The page tries again by itself every 15 seconds. If you were sending a form when it appeared, check afterwards whether it was saved before sending it again. If the page stays for more than a few minutes, contact Edura support."),
            ("Why can I not apply for as much leave as I want?", "Each leave type has a number of days a year. Edura counts only your working days, and days already waiting for approval count against your balance. Unpaid leave has no limit. Ask HR if your balance looks wrong."),
            ("A teacher has resigned. How do I remove them properly?", "Open HR &rarr; Staff Directory &rarr; the person &rarr; Start exit, work through the clearance list, and press Complete exit on or after their last working day. Do not just archive them: the exit also checks library books and their children's fees."),
            ("How do I get help?", "Use the Rahbar help chat, or contact Edura support using the WhatsApp contact shown in the app."),
            ("Can an AI app I connect see other students' data?", "No. It sees only what your own Edura screens show you, with every person turned into a code (names, contacts and remarks stay in Edura), and it cannot change anything. Remove the connection under My Account &rarr; Connected AI Apps whenever you like."),
        ])),
])

chapter("Glossary", "Words used in Edura and in this guide.", [
    RAW(table(["Word", "Meaning"], [
        ["Organization", "Your school, academy or college as a whole in Edura, or a group of them under one Super Admin"],
        ["Institute", "One school, academy or college inside an organization, with its own campuses and administrator"],
        ["Super Admin", "Runs the whole organization: Owner of every institute, manages the plan and payments"],
        ["Campus", "One branch of your organization"],
        ["Clearance", "The checklist before a staff member's exit is completed: library books returned, their children's fees paid, keys handed back"],
        ["Appraisal cycle", "One round of staff appraisals: criteria with weights, a self-assessment, a reviewer's rating and a score"],
        ["Leave balance", "The leave days a person still has of one type this year: their entitlement plus carried-forward days, minus leave taken"],
        ["Organization code", "The short name of your organization; students type it when they sign in"],
        ["Organization address", "Your organization's own web address, the organization code in front of Edura's domain (beacon.edura.com); students signing in there need no organization code"],
        ["Portal (sign-in door)", "The entrance for each kind of person: owner, administrator, teacher, student or guardian"],
        ["Role", "A named set of permissions, such as Teacher or Accountant"],
        ["Permission", "One thing a person is allowed to do, such as record fee payments"],
        ["Approval", "A request waiting for one or more people to say yes before a change happens, such as a refund or a payroll run"],
        ["Background task", "Work Edura does by itself, such as sending reminders; failed ones are listed under Admin &rarr; Background Tasks"],
        ["Session", "An academic year"],
        ["Term", "A part of a session, such as a semester or a quarter"],
        ["Section", "A group of classes, such as Primary or Secondary"],
        ["Course", "A subject taught to one or more classes, with its lessons, quizzes and students"],
        ["Pathway", "A learning route made of several steps, with a certificate at the end"],
        ["Live meeting", "An online class in Edura with video, screen sharing, a shared whiteboard and chat, open only to the students the teacher invited"],
        ["Waiting room", "In a live meeting, students wait until the teacher lets them in"],
        ["Recording", "A video of a live meeting with subtitles; kept for 72 hours after the meeting ends, then deleted"],
        ["Voucher", "A fee bill for one student for one period"],
        ["Fee structure", "The rule that decides what a student must pay"],
        ["Adjustment", "A scholarship, discount, waiver or extra charge on a voucher"],
        ["Quote", "A list of new students that the organization pays Edura for, so they become active"],
        ["Pending (waiting for payment)", "A student who has been added but whose quote is not approved yet"],
        ["Publish", "Make something visible to students and guardians"],
        ["Finalise", "Lock a day's attendance so it can no longer be changed by teachers"],
        ["Archive", "Stop a person's access while keeping all their records"],
        ["Alumni", "Students who finished the highest class; they can look at their records but change nothing"],
        ["Streak", "The number of days in a row a student has been learning"],
        ["Two-step verification", "A second sign-in check using a code from an app on your phone"],
        ["Audit log", "A permanent record of who did what, and when, written as plain sentences"],
        ["Plan", "Basic, Standard or Enterprise: decides which features your organization has and how many students, teachers and campuses it can hold"],
        ["Letter", "An official document on your letterhead, such as a Leaving Certificate, issued to one person with its own number"],
        ["Custom field", "A detail your organization adds to student or staff profiles, such as blood group"],
        ["API key", "A secret that lets your own software read your organization's data from Edura; it cannot change anything (Enterprise)"],
        ["Webhook", "A web address Edura sends a signed message to when something changes, such as a payment (Enterprise)"],
        ["AI app connection (MCP)", "A key that lets an AI app read what you can see in Edura, with people as codes, and nothing more. MCP (Model Context Protocol) is the standard way AI apps connect to other services"],
    ])),
])

# Where each feature opens, for the app's search box (export-assistant.py writes
# frontend/web/app/(app)/features.ts from this). Keyed by feature title. "#slug" scrolls to (and opens,
# if it is a pop-up button or folded section) the element with that id, or the heading or button whose
# text slugifies to it. Features with no entry (signing in, the bell, the left menu) are not listed.
LINKS = {
    "First sign-in and changing your password": "/account/password",
    "Two-step verification": "/security",
    "Your account page": "/account",
    "Sounds": "/account",
    "Connect an AI app to Edura": "/account/ai-apps",
    "Dashboard": "/dashboard",
    "Organization settings": "/admin/settings",
    "Your organization's web address": "/admin/settings",
    "Campuses and campus administrators": "/admin/campuses",
    "Upgrade or change your plan": "/admin/subscription",
    "Enrol students and pay: Student Store and quotes": "/store",
    "Audit log": "/admin/audit",
    "HR dashboard": "/hr",
    "Staff directory": "/hr/staff",
    "Leave types and balances": "/hr/leave/types",
    "My Leave": "/leave",
    "Leave applications": "/hr/leave",
    "Leave calendar and reports": "/hr/leave/calendar",
    "Appraisal cycles": "/hr/appraisals",
    "My Appraisals": "/appraisals",
    "My HR record": "/hr/my",
    "Organization: several schools, academies or colleges": "/admin/organization",
    "Where families pay: bank accounts and payment notes": "/admin/organization#payment",
    "Add teachers and staff": "/staff/new",
    "Add a student": "/students/new",
    "Import many students or staff from a PDF or spreadsheet": "/students/import",
    "Export, bulk archive and restore": "/students/tools",
    "Student profile, family and notes": "/students",
    "Users and roles": "/people/users",
    "Roles and permissions": "/people/roles",
    "Staff attendance": "/people/staff-attendance",
    "Face check-in": "/people/staff-attendance",
    "Campus location, Wi-Fi and hours": "/admin/campuses",
    "Custom fields": "/admin/custom-fields",
    "Integrations: API keys": "/admin/integrations#api-keys",
    "Integrations: reading data with the API": "/admin/integrations#how-to-use-a-key",
    "Integrations: webhooks": "/admin/integrations#webhooks",
    "Phones on campus": "/academics/phones",
    "Archive and restore accounts": "/people/archived",
    "Alumni": "/people/alumni",
    "Letter templates": "/people/letter-templates",
    "Academic periods (sessions and terms)": "/academics/periods",
    "Sections, classes and rooms": "/academics/classes",
    "Put students into classes": "/academics/classes",
    "Subjects": "/academics/subjects",
    "Timetables": "/academics/timetable",
    "Calendar": "/academics/calendar",
    "Promotions": "/academics/promotions",
    "Library": "/academics/library",
    "Homework": "/academics/homework",
    "Fee structures": "/finance/structures",
    "Generate fee vouchers": "/fees/new",
    "Extra charges on a voucher": "/fees/new",
    "Record a payment and print a receipt": "/finance/collect",
    "Fee adjustments": "/finance/adjustments",
    "Late fees": "/fees/new",
    "Fee reminders": "/communications#fee-reminders",
    "Fee collectors": "/finance/collectors",
    "Income and expenses": "/finance/ledger",
    "Financial overview": "/finance/overview",
    "Student fee record": "/finance/students",
    "Fee voucher PDF": "/fees",
    "Report settings and grading scale": "/results/settings",
    "Create an exam and enter marks": "/results/exams",
    "Review, approve and publish": "/results/exams",
    "Broadsheet and gradebook": "/results/gradebook",
    "Report cards": "/results/exams",
    "Teacher remarks and comment bank": "/results/remarks",
    "Aptitude ratings": "/results/aptitude",
    "Certificates": "/results/certificates",
    "Certificate designs": "/results/certificate-designs",
    "Class leaderboard": "/results/leaderboard",
    "My certificates": "/results/my-certificates",
    "My place in my class": "/results/my-class",
    "Your child's certificates and class place": "/results/my-certificates",
    "Mark class attendance": "/academics/attendance",
    "Subject (course) attendance": "/attendance",
    "Your timetable": "/academics/timetable",
    "Courses and enrolment": "/courses",
    "Build course content: chapters and lessons": "/courses",
    "Create an online quiz": "/assessments/new",
    "Mark answers and publish quiz results": "/assessments",
    "Quiz analytics": "/assessments",
    "Assignments and marks-only records": "/assessments",
    "Pathways and certificates": "/pathways",
    "Early literacy": "/literacy",
    "Course discussions": "/discussions",
    "Learning analytics, points and awards": "/learning",
    "My learning": "/learn",
    "Take a quiz": "/quizzes",
    "Submit homework": "/academics/homework",
    "Revision": "/learn/revise",
    "My pathways and certificates": "/learn/pathways",
    "Points, streaks, badges and leaderboard": "/learn/leaderboard",
    "Early literacy activities": "/literacy",
    "Play & Learn games": "/play",
    "Live meetings: teach a class online": "/meetings",
    "Join a live class": "/meetings",
    "Record a meeting, with live subtitles": "/meetings",
    "Watch a class recording": "/meetings",
    "Timetable, attendance, results and fees": "/results/my",
    "Discussions and messages": "/discussions",
    "My children's progress": "/family",
    "Attendance and absence alerts": "/academics/attendance",
    "Results and report cards": "/results/my",
    "Fees and receipts": "/fees",
    "Homework, timetable and courses": "/academics/homework",
    "Message your child's teachers": "/messages#new-message",
    "Messages": "/messages#new-message",
    "Notifications": "/communications/inbox",
    "Announcements": "/communications",
    "Incidents": "/admin/incidents",
    "Approvals": "/approvals",
    "Approval Rules": "/admin/approval-rules",
    "Background Tasks": "/admin/background-tasks",
    "Requisitions (supply requests)": "/requisitions",
}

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
<div class="sub">How to run your school, academy or college with Edura: every portal, every feature,
what it does, how to use it and how it helps you. Written in simple words.</div>
<div class="who"><span>Owners</span><span>Administrators</span><span>Teachers</span><span>Students</span><span>Guardians</span></div>
<div class="foot"><span>Management, learning and fees in one place</span><span>Version 1.0 &middot; November 2026</span></div></div>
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
