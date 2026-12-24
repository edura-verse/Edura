import Link from 'next/link';
import { Arrow, SectionLabel, Strike } from '../register-bits';
import { SiteShell } from '../site-shell';

export const metadata = {
  title: 'How it works',
  description:
    'What Edura is, how an organization gets started, what it replaces and how it compares with registers, spreadsheets and old-style software.',
};

// Figma "edura", frame "How it works · Register direction".

/** What Edura replaces: the old way (crossed out in red pen) and what happens instead. */
const REPLACES = [
  {
    old: 'Registers that live in one cupboard',
    now: 'The teacher marks attendance once and it is already in the report.',
  },
  {
    old: 'Results that take weeks to reach home',
    now: 'Marks are entered, checked and published; families see them the same minute.',
  },
  {
    old: 'Fee chasing by phone',
    now: 'Vouchers are issued, every payment recorded, and the family sees the balance too.',
  },
  {
    old: 'WhatsApp groups as the office',
    now: 'Each person signs in and sees only what concerns them.',
  },
  {
    old: 'Software that needs an IT person',
    now: 'It runs in the browser. Registering takes about two minutes.',
  },
  {
    old: 'Shared passwords and open files',
    now: 'Everyone has their own sign-in, two-step verification and a record of who did what.',
  },
];

/** A handwritten note in the margin of some steps (same order as STEPS). */
const STEP_NOTES = ['about 2 minutes', 'import a spreadsheet or PDF', '', '', ''];

const STEPS = [
  {
    title: 'Register your organization',
    text: 'Pick an organization code, give your name and email, and you are the administrator. No card, no paperwork, no installation.',
  },
  {
    title: 'Add your people',
    text: 'Add teachers and staff for free; they are active at once. Add students with their guardians, and each gets their own sign-in.',
  },
  {
    title: 'Set up the academic year',
    text: 'Create the year and its terms, then its sections, classes and courses, or copy them from last year in one step. Timetables come next.',
  },
  {
    title: 'Run the working day',
    text: 'Teachers mark attendance and enter marks. The office issues fee vouchers and records payments. Everything is saved as it happens.',
  },
  {
    title: 'Everyone sees their part',
    text: 'Students see their courses, results and fees. Guardians see each child. You see the whole organization, campus by campus, from one dashboard.',
  },
];

const GUIDES: {
  who: string;
  items: { task: string; steps: string[] }[];
}[] = [
  {
    who: 'Administrators',
    items: [
      {
        task: 'Start a new academic year',
        steps: [
          'Academics → Academic Periods: add the new year and its terms, then mark it current.',
          'Academics → Classes & Year Groups: choose the new year at the top.',
          'Press "Copy from another year" and pick last year. Sections, classes, capacity and each class’s courses are copied; tick the box if teachers should come too. Students are never copied.',
          'Add or rename anything that changed this year.',
        ],
      },
      {
        task: 'Promote students into the new year',
        steps: [
          'Academics → Promotions: pick last year’s class, last year and the new year.',
          'Open a past class from Classes & Year Groups to see who was in it, with their roll no., attendance and results.',
          'Tick the students to move, choose their class in the new year, and apply. Anyone you do not tick stays where they are.',
          'Every decision is kept in the promotion history.',
        ],
      },
      {
        task: 'Add a student',
        steps: [
          'People → Students → Add student.',
          'Enter the name, a username, the class and a roll no. for the year, and the guardian’s name, email and phone.',
          'Copy the sign-in details shown once for the student and the guardian.',
          'Once the student is activated they are placed in that class with that roll no.',
        ],
      },
      {
        task: 'Add a teacher or office staff',
        steps: [
          'People → Staff → Add teacher. Teachers and staff are free and active at once.',
          'Give the temporary password to the teacher; they choose their own at first sign-in.',
          'Make them a class teacher from Classes & Year Groups, or a course’s teacher in the timetable.',
        ],
      },
      {
        task: 'Give someone a custom role',
        steps: [
          'People → Roles & Permissions: create the role and tick its permissions.',
          'People → Users & Roles: find the person and give them the role.',
        ],
      },
    ],
  },
  {
    who: 'Teachers',
    items: [
      {
        task: 'Mark attendance',
        steps: [
          'Academics → Attendance: pick your class and the date.',
          'Press "Mark all present", change anyone who is late, absent or on leave, and save.',
          'Guardians see the day’s record on their own screen.',
        ],
      },
      {
        task: 'Set and check homework',
        steps: [
          'Academics → Homework: choose the class and subject, write the title, instructions and due date.',
          'Open it later to see submissions and give feedback and marks.',
        ],
      },
      {
        task: 'Enter marks and publish results',
        steps: [
          'Results: open the exam and enter each student’s marks.',
          'Check them; nothing is visible to families until the results are published.',
          'Add remarks and aptitude ratings for report cards; the Comment Bank saves typing.',
        ],
      },
    ],
  },
  {
    who: 'Students and guardians',
    items: [
      {
        task: 'Sign in',
        steps: [
          'Students: use the Students door with the organization code, username and password from the organization.',
          'Guardians: use the Guardians door with your email and password.',
          'You will be asked to choose your own password the first time.',
        ],
      },
      {
        task: 'See attendance, results and fees',
        steps: [
          'Attendance, My Results and Fees are in the menu.',
          'Guardians see each of their children; students see their own.',
        ],
      },
    ],
  },
  {
    who: 'Everyone',
    items: [
      {
        task: 'Manage your account',
        steps: [
          'Click your initial in the top-right corner.',
          'See your details, your roles and your organization, change your password, or turn on two-step verification.',
          'Sign out of every device from the same menu if a phone is lost.',
        ],
      },
      {
        task: 'Get help',
        steps: [
          'Press Rahbar in the bottom-right corner and type your question in English, Roman Urdu or Urdu.',
        ],
      },
    ],
  },
];

// Cells: a short phrase; the Edura column is highlighted by CSS.
const COMPARE: { row: string; paper: string; erp: string; lms: string; edura: string }[] = [
  {
    row: 'Getting started',
    paper: 'Buy registers; retype everything each term',
    erp: 'Weeks, a consultant and a server',
    lms: 'Minutes, but courses only',
    edura: 'About two minutes, in the browser',
  },
  {
    row: 'Attendance, results and fees together',
    paper: 'Three different books',
    erp: 'Separate modules, bought separately',
    lms: 'No admissions, no fees',
    edura: 'One system, one sign-in',
  },
  {
    row: 'Parents and guardians',
    paper: 'Phone calls and notes in the diary',
    erp: 'Sometimes, as an extra portal',
    lms: 'Email summaries at best',
    edura: 'Their own door: attendance, results, fees per child',
  },
  {
    row: 'Who can see what',
    paper: 'Whoever opens the file',
    erp: 'Set up by the vendor',
    lms: 'Teachers and students',
    edura: 'Roles and permissions per person, enforced on the server',
  },
  {
    row: 'Keeping each organization’s data apart',
    paper: 'Not a question',
    erp: 'Depends on the vendor',
    lms: 'Yes',
    edura: 'Yes, enforced inside the database itself',
  },
  {
    row: 'Sign-in security',
    paper: 'A shared laptop password',
    erp: 'Username and password',
    lms: 'A Google account',
    edura: 'Password plus two-step verification, with rate limits',
  },
  {
    row: 'Several campuses',
    paper: 'Separate files per branch',
    erp: 'An extra licence per branch',
    lms: 'Not a concept',
    edura: 'Built in; switch campus from the top bar',
  },
  {
    row: 'What it costs',
    paper: 'Free, except your afternoons',
    erp: 'A yearly licence per institution',
    lms: 'Free tier, then per user',
    edura: 'Per student; teachers and staff are free',
  },
];

/**
 * Every cookie Edura sets for schools, teachers, students and parents (the cookie notice links here).
 * Keep this in step with the code: edura_session (identity module), edura_view / edura_mask /
 * edura_next (proxy.ts, url-mask.tsx), edura_trial_hidden ((app)/trial-band.tsx), edura_cookie_notice
 * (cookie-notice.tsx). No analytics or advertising cookies exist; a new cookie must be listed here.
 */
const COOKIES: { name: string; what: string; how: string }[] = [
  {
    name: 'edura_session',
    what: 'Keeps you signed in. Set when you sign in. Your browser holds it privately, so scripts on the page cannot read it. Browsers may show its name as __Host-edura_session.',
    how: 'Up to 24 hours, or until you sign out',
  },
  {
    name: 'edura_view',
    what: 'Remembers which page you have open, so the address bar can stay on your organization’s code and a refresh brings you back to the same page.',
    how: 'Up to 7 days',
  },
  {
    name: 'edura_mask',
    what: 'Remembers the organization code shown in the address bar.',
    how: 'Up to 7 days',
  },
  {
    name: 'edura_next',
    what: 'While you are signed out, remembers the page you asked for, so you land on it after you sign in.',
    how: '15 minutes',
  },
  {
    name: 'edura_trial_hidden',
    what: 'Remembers that you hid the free-trial band today. Only set if you press ×.',
    how: '1 day',
  },
  {
    name: 'edura_cookie_notice',
    what: 'Remembers that you have seen the cookie notice, so it does not come back.',
    how: '1 year',
  },
];

export default function HowItWorks() {
  return (
    <SiteShell>
      <section className="rg-section" style={{ paddingTop: 88, paddingBottom: 72 }}>
        <div className="rg-wrap">
          <SectionLabel n="§ Guide">How Edura works</SectionLabel>
          <div className="rg-intro">
            <h1 className="rg-display-l">
              One place for the register,
              <br />
              the fee book and the result card.
            </h1>
            <p className="rg-body-m">
              Edura replaces the cupboard of registers, the shared spreadsheet and the WhatsApp
              group with one place where every person signs in and sees their part.
            </p>
          </div>
        </div>
      </section>

      <section
        className="rg-section sheet"
        style={{ paddingTop: 80, paddingBottom: 96 }}
        aria-labelledby="replaces-title"
      >
        <div className="rg-wrap">
          <div className="rg-head-row" style={{ alignItems: 'flex-end' }}>
            <h2 id="replaces-title" className="rg-display-m">
              What it replaces
            </h2>
            <span className="rg-hand" style={{ fontSize: 20, transform: 'rotate(-3deg)' }}>
              cross these out
            </span>
          </div>
          <ol className="rg-struck">
            {REPLACES.map((r, i) => (
              <li key={r.old}>
                <span className="rg-mono rg-faint">{String(i + 1).padStart(2, '0')}</span>
                <s>
                  {r.old}
                  <Strike />
                </s>
                <span aria-hidden="true">→</span>
                <p>{r.now}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="rg-section" aria-labelledby="steps-title">
        <div className="rg-wrap">
          <SectionLabel n="§ 01">Getting started</SectionLabel>
          <h2 id="steps-title" className="rg-display-l" style={{ maxWidth: 1100 }}>
            Five steps, the way a new term begins.
          </h2>
          <ol className="rg-lesson">
            {STEPS.map((s, i) => (
              <li key={s.title}>
                <b aria-hidden="true">{i + 1}</b>
                <div>
                  <h3>{s.title}</h3>
                  <p className="rg-body-m">{s.text}</p>
                </div>
                <span className="rg-hand">{STEP_NOTES[i]}</span>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section id="guide" className="rg-section sheet" aria-labelledby="guide-title">
        <div className="rg-wrap">
          <SectionLabel n="§ 02">How to use each feature</SectionLabel>
          <h2 id="guide-title" className="rg-display-l" style={{ maxWidth: 900 }}>
            Short walk-throughs for the jobs people do most.
          </h2>
          <div className="rg-guides">
            {GUIDES.map((g) => (
              <section key={g.who} aria-label={g.who}>
                <h3>{g.who}</h3>
                {g.items.map((i) => (
                  <details key={i.task}>
                    <summary>{i.task}</summary>
                    <ol>
                      {i.steps.map((x) => (
                        <li key={x}>{x}</li>
                      ))}
                    </ol>
                  </details>
                ))}
              </section>
            ))}
          </div>
        </div>
      </section>

      <section className="rg-section deep" aria-labelledby="compare-title">
        <div className="rg-wrap">
          <SectionLabel n="§ 03">How it compares</SectionLabel>
          <h2 id="compare-title" className="rg-display-l" style={{ maxWidth: 900 }}>
            Registers, old software, course apps — and Edura.
          </h2>
          <div className="rg-scroll">
            <table className="rg-compare">
              <thead>
                <tr>
                  <th scope="col">
                    <span className="sr-only">Question</span>
                  </th>
                  <th scope="col">Paper registers</th>
                  <th scope="col">Old-style ERP</th>
                  <th scope="col">Course apps</th>
                  <th scope="col" className="us">
                    Edura
                  </th>
                </tr>
              </thead>
              <tbody>
                {COMPARE.map((c) => (
                  <tr key={c.row}>
                    <th scope="row">{c.row}</th>
                    <td>{c.paper}</td>
                    <td>{c.erp}</td>
                    <td>{c.lms}</td>
                    <td className="us">{c.edura}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <section id="cookies" className="rg-section" aria-labelledby="cookies-title">
        <div className="rg-wrap">
          <SectionLabel n="§ 04">Cookies</SectionLabel>
          <h2 id="cookies-title" className="rg-display-l" style={{ maxWidth: 900 }}>
            Only the cookies it needs.
          </h2>
          <p className="rg-body-l" style={{ maxWidth: 640, marginTop: 18 }}>
            Edura sets a handful of small cookies to keep you signed in and to remember your place.
            None is used for advertising or to track you, and nothing is shared with anyone. These
            are the cookies Edura sets.
          </p>
          <div className="rg-scroll">
            <table className="rg-compare rg-cookies">
              <thead>
                <tr>
                  <th scope="col">Cookie</th>
                  <th scope="col">What it does</th>
                  <th scope="col">How long</th>
                </tr>
              </thead>
              <tbody>
                {COOKIES.map((c) => (
                  <tr key={c.name}>
                    <th scope="row">{c.name}</th>
                    <td>{c.what}</td>
                    <td>{c.how}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="rg-body-s" style={{ maxWidth: 760, marginTop: 24 }}>
            Edura also keeps a few small preferences in your browser’s own storage, which is not a
            cookie: whether sounds are on, your caption language in meetings, where the Rahbar
            button sits, and (on the Basic and Standard plans) when a sponsored page was last shown.
          </p>
          <p className="rg-body-s" style={{ maxWidth: 760, marginTop: 16 }}>
            Pages that are not Edura’s can add cookies of their own, for example the spam check on
            the public enquiry form (Cloudflare Turnstile) and, on the Basic and Standard plans, the
            sponsored pages that open in a new tab. Edura does not control those.
          </p>
        </div>
      </section>

      <section
        className="rg-section rg-board"
        style={{ paddingTop: 96 }}
        aria-labelledby="rahbar-title"
      >
        <div className="rg-wrap rg-rahbar">
          <div>
            <p className="rg-urdu" lang="ur" dir="rtl" style={{ textAlign: 'left', margin: 0 }}>
              رہبر
            </p>
            <h2 id="rahbar-title" className="rg-display-l" style={{ maxWidth: 620 }}>
              Rahbar, your guide inside Edura.
            </h2>
            <p className="rg-body-l">
              Ask in English, Roman Urdu or Urdu: how to promote a class, where a fee record is,
              what a screen does. Your organization’s data never goes to an outside service.
            </p>
            <div className="rg-cta-actions">
              <Link className="rg-btn secondary on-board" href="/signup">
                Register your organization
                <Arrow />
              </Link>
            </div>
          </div>
          <figure className="rg-chat" aria-label="Example question to Rahbar">
            <p lang="ur-Latn">Naye saal ke liye classes kaise copy karun?</p>
            <p>
              Academics → Classes &amp; Year Groups → “Copy from another year”. Sections, classes
              and subjects come across; students never do.
            </p>
          </figure>
        </div>
      </section>
    </SiteShell>
  );
}
