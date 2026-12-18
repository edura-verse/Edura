import Link from 'next/link';
import { PILLARS } from '../features';
import { Icon, type IconName } from '../icons';
import { SiteShell } from '../site-shell';

export const metadata = {
  title: 'How it works',
  description:
    'What Edura is, how an organization gets started, what it carries and why it beats registers, spreadsheets and old-style software.',
};

const PROBLEMS: { icon: IconName; hue: string; title: string; text: string }[] = [
  {
    icon: 'clipboard',
    hue: 'red',
    title: 'Registers that live in one cupboard',
    text: 'Attendance is marked on paper, then copied into a sheet, then asked about again. In Edura the teacher marks it once and it is already in the report.',
  },
  {
    icon: 'chart',
    hue: 'orange',
    title: 'Results that take weeks to reach home',
    text: 'Marks sit in a notebook until the result card is typed. Teachers enter marks in Edura, check them, and publish; students and guardians see them the same minute.',
  },
  {
    icon: 'fees',
    hue: 'yellow',
    title: 'Fee chasing by phone',
    text: 'Who has paid, who is late, and how much is owed is a question the office answers all day. Edura issues vouchers, records every payment and shows the balance to the family too.',
  },
  {
    icon: 'megaphone',
    hue: 'blue',
    title: 'WhatsApp groups as the office',
    text: 'Notices, homework and complaints all land in the same chat. Each person signs in to Edura and sees only what concerns them: their classes, their children, their organization.',
  },
  {
    icon: 'settings',
    hue: 'teal',
    title: 'Software that needs an IT person',
    text: 'Old-style ERPs come with a server, a consultant and a yearly licence. Edura runs in the browser; registering takes about two minutes and nothing is installed.',
  },
  {
    icon: 'shield',
    hue: 'green',
    title: 'Shared passwords and open files',
    text: 'A spreadsheet on a shared laptop is everyone’s to read. Edura gives every person their own sign-in, with two-step verification and a record of who did what.',
  },
];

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

const EXTRAS: { name: string; icon: IconName; hue: string; blurb: string }[] = [
  {
    name: 'Four doors, one truth',
    icon: 'key',
    hue: 'blue',
    blurb:
      'Separate sign-in for administrators, teachers, students and guardians. Access is decided on the server, never by which door you pick.',
  },
  {
    name: 'Security built in',
    icon: 'shield',
    hue: 'green',
    blurb:
      'Two-step verification, rate limits on every request, an audit trail, and each organization’s data walled off inside the database.',
  },
  {
    name: 'Rahbar',
    icon: 'search',
    hue: 'orange',
    blurb:
      'Rahbar (“guide”) is an in-app helper that answers in English, Roman Urdu or Urdu, without sending your organization’s data to any outside service.',
  },
];

const GUIDES: {
  who: string;
  icon: IconName;
  hue: string;
  items: { task: string; steps: string[] }[];
}[] = [
  {
    who: 'Administrators',
    icon: 'building',
    hue: 'red',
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
    icon: 'teacher',
    hue: 'blue',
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
    icon: 'students',
    hue: 'orange',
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
    icon: 'user',
    hue: 'green',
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

export default function HowItWorks() {
  return (
    <SiteShell>
      <section className="container home-hero">
        <p className="eyebrow">How Edura works</p>
        <h1>
          One calm system for the <mark>whole organization</mark>.
        </h1>
        <p className="lead">
          Edura is a management system for schools, academies and colleges in Pakistan. Students,
          staff, courses, attendance, assessments and fees live in one place, and every
          administrator, teacher, student and guardian signs in to see their own part of it.
        </p>
        <div className="row center-row">
          <Link className="btn" href="/signup">
            Register your organization
          </Link>
          <Link className="btn secondary" href="/home#features">
            See the features
          </Link>
        </div>
      </section>

      <section className="container section" aria-labelledby="problems-title">
        <div className="section-head center">
          <h2 id="problems-title">The problems it solves</h2>
          <p>Every one of these is a real afternoon lost somewhere in an office.</p>
        </div>
        <ul className="tiles three">
          {PROBLEMS.map((p) => (
            <li key={p.title} className="tile">
              <span className={`stat-icon ${p.hue}`}>
                <Icon name={p.icon} />
              </span>
              <div>
                <h3>{p.title}</h3>
                <p>{p.text}</p>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section className="container section" aria-labelledby="steps-title">
        <div className="section-head center">
          <h2 id="steps-title">From sign-up to a running organization</h2>
          <p>Five steps, no installation, no training day.</p>
        </div>
        <ol className="how steps">
          {STEPS.map((s, i) => (
            <li key={s.title}>
              <span className="num">{i + 1}</span>
              <div>
                <h3>{s.title}</h3>
                <p>{s.text}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section className="container section" aria-labelledby="pillars-title">
        <div className="section-head center">
          <h2 id="pillars-title">Built to run a whole organization</h2>
          <p>The four things that let Edura grow from one classroom to many campuses.</p>
        </div>
        <div className="pillar-detail">
          {PILLARS.map((p) => (
            <article key={p.id} id={p.id} className="pillar-row">
              <div>
                <span className={`stat-icon ${p.hue}`}>
                  <Icon name={p.icon} />
                </span>
                <h3>{p.name}</h3>
                <p>{p.blurb}</p>
                <ul className="ticks">
                  {p.points.map((x) => (
                    <li key={x}>
                      <Icon name="check" size={14} />
                      {x}
                    </li>
                  ))}
                </ul>
              </div>
              <div className="pillar-steps">
                <h4>How to use it</h4>
                <ol>
                  {p.steps.map((x) => (
                    <li key={x}>{x}</li>
                  ))}
                </ol>
              </div>
            </article>
          ))}
        </div>
      </section>

      <section id="guide" className="container section" aria-labelledby="guide-title">
        <div className="section-head center">
          <h2 id="guide-title">How to use each feature</h2>
          <p>Short walk-throughs for the jobs people do most. Open one to see the steps.</p>
        </div>
        <div className="guide-groups">
          {GUIDES.map((g) => (
            <section key={g.who} className="guide-group">
              <h3>
                <span className={`stat-icon ${g.hue}`}>
                  <Icon name={g.icon} />
                </span>
                {g.who}
              </h3>
              <div className="faq">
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
              </div>
            </section>
          ))}
        </div>
      </section>

      <section className="container section" aria-labelledby="carries-title">
        <div className="section-head center">
          <h2 id="carries-title">Underneath it all</h2>
          <p>The foundations every module stands on.</p>
        </div>
        <ul className="tiles three">
          {EXTRAS.map((m) => (
            <li key={m.name} className="tile">
              <span className={`stat-icon ${m.hue}`}>
                <Icon name={m.icon} />
              </span>
              <div>
                <h3>{m.name}</h3>
                <p>{m.blurb}</p>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section className="container section" aria-labelledby="compare-title">
        <div className="section-head center">
          <h2 id="compare-title">Edura against the old ways</h2>
          <p>Paper and spreadsheets, the classic ERP, and classroom-only apps.</p>
        </div>
        <div className="compare-wrap">
          <table className="compare">
            <thead>
              <tr>
                <th scope="col">
                  <span className="sr-only">Question</span>
                </th>
                <th scope="col">Paper and spreadsheets</th>
                <th scope="col">Old-style ERP</th>
                <th scope="col">Classroom-only app</th>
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
                  <td className="us">
                    <Icon name="check" size={16} />
                    {c.edura}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="cta">
        <div className="container">
          <div>
            <h2>See it with your own organization</h2>
            <p>Register today, add your first class tomorrow.</p>
          </div>
          <Link className="btn yellow" href="/signup">
            Register your organization
          </Link>
        </div>
      </section>
    </SiteShell>
  );
}
