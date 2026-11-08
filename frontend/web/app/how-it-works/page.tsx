import Link from 'next/link';
import { MODULES } from '../(app)/modules';
import { Icon, type IconName } from '../icons';
import { SiteShell } from '../site-shell';

export const metadata = {
  title: 'How it works',
  description:
    'What Edura is, how a school gets started, what it carries and why it beats registers, spreadsheets and old school software.',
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
    title: 'WhatsApp groups as the school office',
    text: 'Notices, homework and complaints all land in the same chat. Each person signs in to Edura and sees only what concerns them: their classes, their children, their school.',
  },
  {
    icon: 'settings',
    hue: 'teal',
    title: 'Software that needs an IT person',
    text: 'Old school ERPs come with a server, a consultant and a yearly licence. Edura runs in the browser; registering takes about two minutes and nothing is installed.',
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
    title: 'Register your school',
    text: 'Pick a school code, give your name and email, and you are the administrator. No card, no paperwork, no installation.',
  },
  {
    title: 'Add your people',
    text: 'Add teachers and staff for free; they are active at once. Add students with their guardians, and each gets their own sign-in.',
  },
  {
    title: 'Set up classes',
    text: 'Create courses, attach lessons and materials, and put teachers and students into them. Timetables sit on the same page.',
  },
  {
    title: 'Run the school day',
    text: 'Teachers mark attendance and enter marks. The office issues fee vouchers and records payments. Everything is saved as it happens.',
  },
  {
    title: 'Everyone sees their part',
    text: 'Students see their courses, results and fees. Guardians see each child. You see the whole school, campus by campus, from one dashboard.',
  },
];

const EXTRAS: { name: string; icon: IconName; hue: string; blurb: string }[] = [
  {
    name: 'Multi-campus',
    icon: 'building',
    hue: 'teal',
    blurb:
      'Run several branches under one school with one sign-in; switch campus from the top bar.',
  },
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
      'Two-step verification, rate limits on every request, an audit trail, and each school’s data walled off inside the database.',
  },
  {
    name: 'Ask Edura',
    icon: 'search',
    hue: 'orange',
    blurb:
      'An in-app helper that answers in English, Roman Urdu or Urdu, without sending your school’s data to any outside service.',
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
    row: 'Keeping each school’s data apart',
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
          One calm system for the <mark>whole school</mark>.
        </h1>
        <p className="lead">
          Edura is a school management system for schools, colleges and academies in Pakistan.
          Students, staff, courses, attendance, assessments and fees live in one place, and every
          administrator, teacher, student and guardian signs in to see their own part of it.
        </p>
        <div className="row center-row">
          <Link className="btn" href="/signup">
            Register your school
          </Link>
          <Link className="btn secondary" href="/home#features">
            See the features
          </Link>
        </div>
      </section>

      <section className="container section" aria-labelledby="problems-title">
        <div className="section-head center">
          <h2 id="problems-title">The problems it solves</h2>
          <p>Every one of these is a real afternoon lost somewhere in a school office.</p>
        </div>
        <ul className="tiles">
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
          <h2 id="steps-title">From sign-up to a running school</h2>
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

      <section className="container section" aria-labelledby="carries-title">
        <div className="section-head center">
          <h2 id="carries-title">What it carries</h2>
          <p>Six modules for the school day, and the foundations underneath them.</p>
        </div>
        <ul className="tiles">
          {[...MODULES, ...EXTRAS].map((m) => (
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
          <p>Paper and spreadsheets, the classic school ERP, and classroom-only apps.</p>
        </div>
        <div className="compare-wrap">
          <table className="compare">
            <thead>
              <tr>
                <th scope="col">
                  <span className="sr-only">Question</span>
                </th>
                <th scope="col">Paper and spreadsheets</th>
                <th scope="col">Old school ERP</th>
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
            <h2>See it with your own school</h2>
            <p>Register today, add your first class tomorrow.</p>
          </div>
          <Link className="btn yellow" href="/signup">
            Register your school
          </Link>
        </div>
      </section>
    </SiteShell>
  );
}
