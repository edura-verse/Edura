import Link from 'next/link';
import { Arrow, MarginNote, RedTick, SectionLabel, Stamp } from './register-bits';
import { SiteShell } from './site-shell';

// The landing page, as in the Figma "edura" file (Dec 2026), page "02 · Public website (new)",
// frame "Home · Register direction".

/** The five sign-in doors, owner first. Slugs match login/roles.ts. */
const DOORS = [
  { slug: 'owner', label: 'Owner', blurb: 'Manage your organization' },
  { slug: 'administrator', label: 'Administrator', blurb: 'Keep the place running' },
  { slug: 'teacher', label: 'Teacher', blurb: 'Make room for teaching' },
  { slug: 'student', label: 'Student', blurb: 'See what’s next to learn' },
  { slug: 'guardian', label: 'Guardian', blurb: 'Stay close to their progress' },
];

const AUDIENCES = [
  {
    tag: 'The office',
    title: 'A clear desk for the office.',
    text: 'Admissions, fees and records together. Find what you need without opening another register.',
  },
  {
    tag: 'Teachers',
    title: 'More time with students.',
    text: 'Attendance in a few taps. Homework and results shared without taking work home.',
  },
  {
    tag: 'Parents',
    title: 'A window into their day.',
    text: 'Attendance, homework and fees in one place. No important update lost in a group chat.',
  },
];

const DAY = [
  {
    time: '07:45',
    title: 'Attendance, without the register',
    text: 'Mark the class in a few taps. Families of absent students hear straight away.',
  },
  {
    time: '10:30',
    title: 'Results, without the wait',
    text: 'From marks entry to a report card worth keeping.',
  },
  {
    time: '12:15',
    title: 'Fees, without the chasing',
    text: 'Clear vouchers, payment records and gentle reminders.',
  },
  {
    time: '14:00',
    title: 'A calendar everyone shares',
    text: 'Lessons, holidays and exams, all in the right place.',
  },
];

const YEAR = [
  { title: 'Open the year', text: 'Set your session and terms.' },
  { title: 'Copy the structure', text: 'Bring forward classes, subjects and fees.' },
  { title: 'Admit and enrol', text: 'Welcome students and connect families.' },
  { title: 'Run each day', text: 'Attendance, lessons, homework and fees.' },
  { title: 'Exams and results', text: 'Enter, review, approve and publish.' },
  { title: 'Promote', text: 'Move classes up and celebrate your alumni.' },
];

const STEPS = [
  {
    title: 'Register',
    text: 'Register your organization and choose a plan. Every plan is free for the first 14 days.',
  },
  {
    title: 'Add your people',
    text: 'Import a spreadsheet or PDF. Add your classes and invite your staff.',
  },
  {
    title: 'Everyone gets going',
    text: 'Teachers, students and parents sign in through their own simple door.',
  },
];

const TRUST = [
  { title: 'Your data stays yours.', text: 'Your records belong to your organization.' },
  { title: 'A record of every change.', text: 'Know who changed what, and when.' },
  { title: 'Two-step sign-in.', text: 'An extra lock on every account.' },
  { title: 'Everyone sees only their part.', text: 'Permissions follow each person’s role.' },
];

const FAQ = [
  {
    q: 'Do we need to install anything?',
    a: 'No. Edura runs in a browser on a computer, tablet or phone.',
  },
  {
    q: 'Will it work for a small academy?',
    a: 'Yes. Start with one class or a whole organization, and grow at your own pace.',
  },
  {
    q: 'Can parents use it on their phones?',
    a: 'Yes. Attendance, results, homework and fees are easy to read on a phone.',
  },
  {
    q: 'Can we bring our existing records?',
    a: 'Yes. Import students from a spreadsheet or PDF.',
  },
];

export default function Home() {
  const today = new Date().toLocaleDateString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'Asia/Karachi',
  });
  return (
    <SiteShell>
      <section className="rg-hero" aria-labelledby="hero-title">
        <span className="rg-hero-date" aria-hidden="true">
          {today}
        </span>
        <div className="rg-wrap">
          <div className="rg-hero-copy">
            <p className="rg-mono">{'§ 01   A calmer way to run a school'}</p>
            <h1 id="hero-title" className="rg-display-xl">
              Run your whole organization from one{' '}
              <span className="rg-hl">
                <em>calm</em> place
              </span>
              .
            </h1>
            <p className="rg-body-l">
              Attendance, results, fees and timetables in one place — so teachers teach, parents
              stay in the loop, and nobody chases a register again.
            </p>
            <div className="rg-hero-actions">
              <Link className="rg-btn" href="/signup">
                Register your organization
                <Arrow />
              </Link>
              <Link className="rg-link" href="/how-it-works">
                See how it works
                <Arrow />
              </Link>
            </div>
            <div className="rg-hero-asides">
              <MarginNote>nothing to install</MarginNote>
              <Stamp>14 days free</Stamp>
            </div>
          </div>
          <HeroArt />
        </div>
      </section>

      <section className="rg-doors" aria-labelledby="doors-title">
        <div className="rg-wrap">
          <div className="rg-doors-head">
            <h2 id="doors-title" className="rg-display-m">
              Already with us? Pick your door.
            </h2>
            <span className="rg-hand">one account per person, never shared</span>
          </div>
          <ul className="rg-tabs">
            {DOORS.map((d, i) => (
              <li key={d.slug}>
                <Link className="rg-tab" href={`/login/${d.slug}`}>
                  <span className="rg-mono rg-red">{String(i + 1).padStart(2, '0')}</span>
                  <strong>{d.label}</strong>
                  <span className="rg-body-s">{d.blurb}</span>
                  <em>Sign in →</em>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="rg-section" aria-labelledby="who-title">
        <div className="rg-wrap">
          <SectionLabel n="§ 02">Who it is for</SectionLabel>
          <h2 id="who-title" className="rg-display-l" style={{ maxWidth: 860 }}>
            Built for everyone who keeps a school going.
          </h2>
          <ul className="rg-rows">
            {AUDIENCES.map((a) => (
              <li key={a.tag} className="rg-row">
                <span className="rg-mono rg-red">{a.tag}</span>
                <h3 className="rg-italic">{a.title}</h3>
                <p className="rg-body-m">{a.text}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section id="features" className="rg-section rg-board" aria-labelledby="day-title">
        <div className="rg-wrap" style={{ paddingBottom: 8 }}>
          <SectionLabel n="§ 03">The working day</SectionLabel>
          <h2 id="day-title" className="rg-display-l" style={{ maxWidth: 900 }}>
            Everything a working day needs,
            <br />
            in the order it happens.
          </h2>
          <ol className="rg-timetable">
            {DAY.map((d) => (
              <li key={d.time}>
                <time>{d.time}</time>
                <h3>{d.title}</h3>
                <p>{d.text}</p>
              </li>
            ))}
          </ol>
          <span className="rg-board-note">the bell rings, Edura keeps up</span>
        </div>
      </section>

      <section className="rg-section" aria-labelledby="year-title">
        <div className="rg-wrap">
          <SectionLabel n="§ 04">One academic year</SectionLabel>
          <div className="rg-head-row">
            <h2 id="year-title" className="rg-display-l" style={{ maxWidth: 780 }}>
              A whole year, start to finish — measured in terms, not tickets.
            </h2>
            <span className="rg-hand">April → March, or whenever yours begins</span>
          </div>
          <div className="rg-ruler" aria-hidden="true" />
          <ol className="rg-milestones">
            {YEAR.map((y, i) => (
              <li key={y.title}>
                <span className="rg-mono rg-red">{String(i + 1).padStart(2, '0')}</span>
                <h3 className="rg-heading-s">{y.title}</h3>
                <p className="rg-body-s">{y.text}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section id="how" className="rg-section deep" aria-labelledby="how-title">
        <div className="rg-wrap rg-two">
          <div>
            <SectionLabel n="§ 05">Getting started</SectionLabel>
            <h2 id="how-title" className="rg-display-l">
              Up and running
              <br />
              in an afternoon.
            </h2>
            <ol className="rg-checklist">
              {STEPS.map((s) => (
                <li key={s.title}>
                  <span className="rg-checkbox" aria-hidden="true">
                    <RedTick />
                  </span>
                  <div>
                    <h3 className="rg-heading-s">{s.title}</h3>
                    <p className="rg-body-m">{s.text}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
          <section className="rg-notice" aria-labelledby="trust-title">
            <span className="rg-mono rg-faint">Notice · For parents and staff</span>
            <h2 id="trust-title" className="rg-display-m">
              Safe with children’s data.
            </h2>
            <hr />
            <ol>
              {TRUST.map((t, i) => (
                <li key={t.title}>
                  <span aria-hidden="true">({'abcd'[i]})</span>
                  <div>
                    <strong>{t.title}</strong>
                    <span className="rg-body-s">{t.text}</span>
                  </div>
                </li>
              ))}
            </ol>
            <div className="rg-sign">
              <span className="rg-hand">— Edura</span>
              <Stamp>Verified</Stamp>
            </div>
          </section>
        </div>
      </section>

      <section id="faq" className="rg-section" aria-labelledby="faq-title">
        <div className="rg-wrap">
          <SectionLabel n="§ 06">Questions</SectionLabel>
          <h2 id="faq-title" className="rg-display-l" style={{ maxWidth: 900 }}>
            A few things you might be wondering.
          </h2>
          <dl className="rg-faq">
            {/* Two newspaper columns: questions 1 and 3 on the left, 2 and 4 on the right. */}
            {[0, 1].map((col) => (
              <div key={col}>
                {FAQ.filter((_, i) => i % 2 === col).map((f) => (
                  <div key={f.q} className="rg-faq-item">
                    <dt>{f.q}</dt>
                    <dd>{f.a}</dd>
                  </div>
                ))}
              </div>
            ))}
          </dl>
        </div>
      </section>

      <section className="rg-cta rg-board" aria-labelledby="cta-title">
        <div className="rg-wrap">
          <p className="rg-urdu" lang="ur" dir="rtl" style={{ textAlign: 'left' }}>
            آئیے، شروع کریں
          </p>
          <h2 id="cta-title" className="rg-display-l" style={{ maxWidth: 980, marginTop: 8 }}>
            Ready to give your organization
            <br />a calmer week?
          </h2>
          <p className="rg-body-l">
            Start with 14 free days. Make the next working day a little simpler.
          </p>
          <div className="rg-cta-actions">
            <Link className="rg-btn secondary on-board" href="/signup">
              Register your organization
              <Arrow />
            </Link>
            <Stamp onBoard tilt={-5}>
              14 days free
            </Stamp>
          </div>
        </div>
      </section>
    </SiteShell>
  );
}

/** A class register, a fee voucher and a stamp: what a day in Edura replaces. Example figures. */
function HeroArt() {
  const days = ['M', 'T', 'W', 'T', 'F', 'M', 'T', 'W', 'T', 'F'];
  const roll: [string, string][] = [
    ['Ayesha Khan', 'PPPPPPPPPP'],
    ['Bilal Ahmed', 'PPAPPPPPPP'],
    ['Fatima Noor', 'PPPPLPPPPP'],
    ['Hamza Raza', 'PPPPPPAPPP'],
    ['Iqra Siddiqui', 'PPPPPPPPPP'],
    ['Usman Tariq', 'PAPPPPPPPP'],
    ['Zainab Ali', 'PPPPPPPPLP'],
  ];
  const word = { P: 'present', A: 'absent', L: 'on leave' } as Record<string, string>;
  return (
    <div className="rg-hero-art">
      <figure className="rg-register" aria-label="Example: a class attendance register">
        <div className="rg-register-head">
          <strong>Class 7-B — Attendance</strong>
          <span className="rg-mono rg-faint">Dec 2026</span>
        </div>
        <table>
          <thead>
            <tr>
              <th scope="col">ROLL</th>
              {days.map((d, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: a fixed row of weekday letters
                <th key={i} scope="col">
                  {d}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {roll.map(([name, marks]) => (
              <tr key={name}>
                <th scope="row">{name}</th>
                {marks.split('').map((m, i) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: one cell per school day
                  <td key={i}>
                    <span className={`rg-mark ${m.toLowerCase()}`} title={word[m]}>
                      {m}
                    </span>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        <figcaption className="rg-register-foot">
          <span className="rg-body-s">32 of 34 in class today</span>
          <span className="rg-hand rg-pen">families of absent students told ✓</span>
        </figcaption>
      </figure>
      <div className="rg-slip" aria-hidden="true">
        <span className="rg-mono rg-faint">Fee voucher · Dec</span>
        <strong>PKR 4,500</strong>
        <span className="rg-body-s">Bilal Ahmed · Class 7-B</span>
      </div>
      <Stamp>Paid · 12 Dec</Stamp>
    </div>
  );
}
