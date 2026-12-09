import Link from 'next/link';
import { Icon, type IconName } from './icons';
import { CountUp } from './motion-bits';
import { SiteShell } from './site-shell';

// The landing page, as in the Figma design (Dec 2026).

/** The five sign-in doors, owner first. Slugs match login/roles.ts. */
const DOORS: { slug: string; label: string; icon: IconName; blurb: string }[] = [
  { slug: 'owner', label: 'Owner', icon: 'shield', blurb: 'Manage your organization' },
  {
    slug: 'administrator',
    label: 'Administrator',
    icon: 'grid',
    blurb: 'Keep the organization running',
  },
  { slug: 'teacher', label: 'Teacher', icon: 'book', blurb: 'Make room for teaching' },
  { slug: 'student', label: 'Student', icon: 'cap', blurb: 'See what’s next to learn' },
  { slug: 'guardian', label: 'Guardian', icon: 'user', blurb: 'Stay close to their progress' },
];

const AUDIENCES = [
  {
    title: 'A clear desk for the office',
    text: 'Keep admissions, fees and records together. Find what you need without opening another register.',
  },
  {
    title: 'More time with students',
    text: 'Take attendance in a few taps. Set homework and share results without taking work home.',
  },
  {
    title: 'A window into their day',
    text: 'Parents see attendance, homework and fees in one place. No important update lost in a group chat.',
  },
];

const DAY: { title: string; icon: IconName; text: string }[] = [
  {
    title: 'Attendance, without the register',
    icon: 'check',
    text: 'Mark the class. Let absent students’ families know.',
  },
  {
    title: 'Results, without the wait',
    icon: 'book',
    text: 'From marks entry to a report card worth keeping.',
  },
  {
    title: 'Fees, without the chasing',
    icon: 'grid',
    text: 'Clear vouchers, payment records and gentle reminders.',
  },
  {
    title: 'A calendar everyone shares',
    icon: 'calendar',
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
    text: 'Register your organization and choose a plan: every plan is free for the first 14 days.',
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
  { title: 'Your data stays yours', text: 'Your records belong to your organization.' },
  { title: 'A record of every change', text: 'Know who changed what and when.' },
  { title: 'Two-step sign-in', text: 'An extra layer of safety for your account.' },
  { title: 'Everyone sees only their part', text: 'Permissions follow each person’s role.' },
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
  return (
    <SiteShell>
      <section className="container home-hero hero-split">
        <div className="hero-copy">
          <p className="eyebrow">Made for schools, academies and colleges in Pakistan</p>
          <h1>
            Run your <em>whole organization</em> from one calm place.
          </h1>
          <p className="lead">
            Attendance, results, fees and timetables, so teachers teach, parents stay in the loop
            and you stop chasing registers.
          </p>
          <div className="row hero-actions">
            <Link className="btn" href="/signup">
              <Icon name="arrow" size={18} />
              Register your organization
            </Link>
            <Link className="btn secondary" href="/how-it-works">
              See how it works
            </Link>
          </div>
          <p className="hint">14 days free · Nothing to install · Your data stays yours</p>
        </div>
        <HeroPreview />
      </section>

      <section className="container section" aria-labelledby="doors-title">
        <div className="section-head">
          <h2 id="doors-title">Sign in as</h2>
        </div>
        <ul className="doors five">
          {DOORS.map((r) => (
            <li key={r.slug}>
              <Link className="door" href={`/login/${r.slug}`}>
                <strong>{r.label}</strong>
                <Icon name={r.icon} size={24} />
                <small>{r.blurb}</small>
                <span className="door-go">
                  <Icon name="arrow" size={16} /> Sign in
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </section>

      <section className="container section" aria-labelledby="who-title">
        <div className="section-head">
          <h2 id="who-title">Built for everyone in your organization</h2>
        </div>
        <ul className="tiles three">
          {AUDIENCES.map((a) => (
            <li key={a.title} className="tile">
              <h3>{a.title}</h3>
              <p>{a.text}</p>
            </li>
          ))}
        </ul>
      </section>

      <section className="container section">
        <div className="grow-band">
          <h2>Room to grow with your organization</h2>
          <p>
            One campus today. A whole organization tomorrow. Start with what you need, and keep your
            people and records together as you grow.
          </p>
          <Link className="btn secondary" href="/pricing">
            <Icon name="arrow" size={16} />
            Explore the plans
          </Link>
        </div>
      </section>

      <section id="features" className="container section" aria-labelledby="day-title">
        <div className="section-head">
          <h2 id="day-title">Everything a working day needs</h2>
        </div>
        <ul className="tiles four">
          {DAY.map((d) => (
            <li key={d.title} className="tile">
              <h3>{d.title}</h3>
              <Icon name={d.icon} size={24} />
              <p>{d.text}</p>
            </li>
          ))}
        </ul>
      </section>

      <section className="container section" aria-labelledby="year-title">
        <div className="section-head">
          <h2 id="year-title">A whole academic year, start to finish</h2>
        </div>
        <ol className="year-grid">
          {YEAR.map((y, i) => (
            <li key={y.title} className="tile">
              <h3>
                <span className="num">{String(i + 1).padStart(2, '0')}</span> {y.title}
              </h3>
              <p>{y.text}</p>
            </li>
          ))}
        </ol>
      </section>

      <section id="how" className="container section" aria-labelledby="how-title">
        <div className="section-head">
          <h2 id="how-title">Up and running in an afternoon</h2>
        </div>
        <ol className="how-cols">
          {STEPS.map((s, i) => (
            <li key={s.title}>
              <h3>
                {i + 1}. {s.title}
              </h3>
              <p>{s.text}</p>
            </li>
          ))}
        </ol>
        <section className="card trust" aria-labelledby="trust-title">
          <h3 id="trust-title">Safe with children’s data</h3>
          <ul>
            {TRUST.map((t) => (
              <li key={t.title}>
                <strong>{t.title}</strong>
                <small>{t.text}</small>
              </li>
            ))}
          </ul>
        </section>
      </section>

      <section id="faq" className="container section" aria-labelledby="faq-title">
        <div className="section-head">
          <h2 id="faq-title">A few things you might be wondering</h2>
        </div>
        <dl className="card qa">
          {FAQ.map((f) => (
            <div key={f.q}>
              <dt>{f.q}</dt>
              <dd>{f.a}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="container section">
        <div className="cta-band">
          <h2>Ready to give your organization a calmer week?</h2>
          <p>Start with 14 free days. Make the next working day a little simpler.</p>
          <Link className="btn light" href="/signup">
            <Icon name="arrow" size={16} />
            Register your organization
          </Link>
        </div>
      </section>
    </SiteShell>
  );
}

/** An illustration of a school's day in Edura. Example figures, not data. */
function HeroPreview() {
  const today = new Date().toLocaleDateString('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Karachi',
  });
  const rows = [
    { title: 'Class 7-B attendance', note: 'All 32 students marked', pill: 'Saved', tone: 'ok' },
    { title: 'December fee vouchers', note: 'Shared with guardians', pill: 'Sent', tone: 'ok' },
    { title: 'Term results', note: 'Ready for your review', pill: 'Review', tone: 'warn' },
  ];
  return (
    <figure className="hero-preview" aria-label="Example of a day in Edura">
      <strong className="hp-school">Greenfield School</strong>
      <small className="hp-date">{today}</small>
      <span className="pill ok">A good day is taking shape</span>
      <div className="hp-stats">
        <div>
          <small>In class today</small>
          <b>
            <CountUp>94.2%</CountUp>
          </b>
        </div>
        <div>
          <small>Fees collected</small>
          <b>
            <CountUp>PKR 842,500</CountUp>
          </b>
        </div>
      </div>
      <div className="hp-list">
        <strong>A little less chasing.</strong>
        <ul>
          {rows.map((r) => (
            <li key={r.title}>
              <span>
                {r.title}
                <small>{r.note}</small>
              </span>
              <span className={`pill ${r.tone}`}>{r.pill}</span>
            </li>
          ))}
        </ul>
      </div>
      <figcaption>One organization. One clear picture.</figcaption>
    </figure>
  );
}
