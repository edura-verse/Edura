import Link from 'next/link';
import { FEATURE_GROUPS, PILLARS } from './features';
import { Icon, type IconName } from './icons';
import { ROLES } from './login/roles';
import { BlurText } from './motion-bits';
import { SiteShell } from './site-shell';

const AUDIENCES: { who: string; icon: IconName; hue: string; does: string[] }[] = [
  {
    who: 'Administrators',
    icon: 'building',
    hue: 'red',
    does: [
      'Set up campuses, classes and academic years',
      'Add staff for free and students with their guardians',
      'Watch attendance, results and fees for the whole school',
    ],
  },
  {
    who: 'Teachers',
    icon: 'teacher',
    hue: 'blue',
    does: [
      'Mark attendance for your classes in a few taps',
      'Set homework, enter marks and write remarks',
      'See your timetable and your students in one place',
    ],
  },
  {
    who: 'Students',
    icon: 'cap',
    hue: 'green',
    does: [
      'Courses, homework and the timetable for your class',
      'Published results and report cards',
      'Your own fee vouchers and balance',
    ],
  },
  {
    who: 'Guardians',
    icon: 'students',
    hue: 'orange',
    does: [
      'Each child’s attendance, day by day',
      'Results as soon as the school publishes them',
      'Fee vouchers and what is still owed',
    ],
  },
];

const YEAR = [
  { icon: 'calendar', title: 'Open the year', text: 'Create the academic year and its terms.' },
  {
    icon: 'book',
    title: 'Copy the structure',
    text: 'Bring last year’s sections, classes and subjects across in one step.',
  },
  {
    icon: 'students',
    title: 'Admit and enrol',
    text: 'Add students with a class and roll no.; guardians are linked.',
  },
  {
    icon: 'attendance',
    title: 'Run each day',
    text: 'Attendance, homework, timetables and fee vouchers.',
  },
  { icon: 'chart', title: 'Exams and results', text: 'Enter marks, review, publish report cards.' },
  {
    icon: 'arrow',
    title: 'Promote',
    text: 'Pick students and move them into next year’s classes.',
  },
] satisfies { icon: IconName; title: string; text: string }[];

const STEPS = [
  {
    title: 'Register your school',
    text: 'Takes about two minutes. You become the administrator; no card, no paperwork.',
  },
  {
    title: 'Add your people',
    text: 'Add teachers, students and parents. Everyone gets their own sign-in.',
  },
  {
    title: 'Everyone gets going',
    text: 'Teachers mark attendance, parents see results, you see the whole picture.',
  },
];

const TRUST: { icon: IconName; title: string; text: string }[] = [
  {
    icon: 'lock',
    title: 'Your data stays yours',
    text: 'Each school’s records are walled off inside the database itself, not just in the screens.',
  },
  {
    icon: 'shield',
    title: 'Two-step verification',
    text: 'Owners must use an authenticator app; everyone else can turn it on.',
  },
  {
    icon: 'eye',
    title: 'A record of every change',
    text: 'The audit log shows who did what and when, and nobody can edit it.',
  },
  {
    icon: 'key',
    title: 'Everyone sees only their part',
    text: 'Roles and permissions are checked on the server for every request.',
  },
];

const FAQ = [
  {
    q: 'What does Edura cost?',
    a: 'Teachers and staff are free. Schools pay per student, and you see the amount before you pay anything.',
  },
  {
    q: 'Do we need to install anything?',
    a: 'No. Edura runs in the browser on a computer or a phone. Registering takes about two minutes.',
  },
  {
    q: 'Can we run more than one campus?',
    a: 'Yes. Add each branch under Campuses, give it a vice administrator, and switch campus from the top bar.',
  },
  {
    q: 'How do students sign in without an email?',
    a: 'You pick a username for each student. They sign in with your school code, that username and their password.',
  },
  {
    q: 'What happens at the end of the academic year?',
    a: 'Create the new year, copy last year’s classes and subjects across (students are not copied), then promote students into their new classes.',
  },
  {
    q: 'Can parents see marks before teachers are ready?',
    a: 'No. Marks stay with the teacher until they are reviewed and published.',
  },
];

export default function Home() {
  return (
    <SiteShell>
      <section className="container home-hero hero-split">
        <div className="hero-copy">
          <p className="eyebrow">Made for schools, colleges and academies in Pakistan</p>
          <h1>
            <BlurText
              label="Run your whole school from one calm place."
              words={[
                'Run',
                'your',
                <mark key="m">whole school</mark>,
                'from',
                'one',
                'calm',
                'place.',
              ]}
            />
          </h1>
          <p className="lead">
            Attendance, results, fees and timetables, so teachers teach, parents stay in the loop
            and you stop chasing registers.
          </p>
          <div className="row hero-actions">
            <Link className="btn" href="/signup">
              Register your school
            </Link>
            <Link className="btn secondary" href="/how-it-works">
              See how it works
            </Link>
          </div>
          <p className="hint">
            Free for teachers. Your school's data stays private to your school.
          </p>
        </div>
        <HeroPreview />
      </section>

      <section className="container section" aria-labelledby="doors-title">
        <h2 id="doors-title" className="sr-only">
          Sign in as
        </h2>
        <p className="doors-lead">Already with us? Pick your door.</p>
        <ul className="doors four">
          {ROLES.map((r) => (
            <li key={r.slug}>
              <Link className="door" href={`/login/${r.slug}`}>
                <span className={`stat-icon ${r.hue}`}>
                  <Icon name={r.icon} />
                </span>
                <span>
                  <strong>{r.label}</strong>
                  <small>{r.blurb}</small>
                </span>
                <Icon name="arrow" size={18} />
              </Link>
            </li>
          ))}
        </ul>
      </section>

      <section className="container section" aria-labelledby="who-title">
        <div className="section-head center">
          <h2 id="who-title">Built for everyone in the school</h2>
          <p>Each person signs in and sees only what concerns them.</p>
        </div>
        <ul className="tiles">
          {AUDIENCES.map((a) => (
            <li key={a.who} className="tile">
              <span className={`stat-icon ${a.hue}`}>
                <Icon name={a.icon} />
              </span>
              <div>
                <h3>{a.who}</h3>
                <ul className="ticks">
                  {a.does.map((d) => (
                    <li key={d}>
                      <Icon name="check" size={14} />
                      {d}
                    </li>
                  ))}
                </ul>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section className="container section" aria-labelledby="pillars-title">
        <div className="section-head center">
          <h2 id="pillars-title">Room to grow with your school</h2>
          <p>From one classroom to several campuses, without changing systems.</p>
        </div>
        <ul className="pillars">
          {PILLARS.map((p) => (
            <li key={p.id} className="pillar">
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
              <Link href={`/how-it-works#${p.id}`} className="pillar-link">
                How to use it <Icon name="arrow" size={14} />
              </Link>
            </li>
          ))}
        </ul>
      </section>

      <section id="features" className="container section">
        <div className="section-head center">
          <h2>Everything a school day needs</h2>
          <p>Built with teachers and school offices, one module at a time.</p>
        </div>
        <div className="feature-groups">
          {FEATURE_GROUPS.map((g) => (
            <section key={g.title} className="feature-group">
              <h3>
                <span className={`stat-icon ${g.hue}`}>
                  <Icon name={g.icon} />
                </span>
                {g.title}
              </h3>
              <ul>
                {g.items.map((i) => (
                  <li key={i.name}>
                    <strong>{i.name}</strong>
                    <span>{i.text}</span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </section>

      <section className="container section" aria-labelledby="year-title">
        <div className="section-head center">
          <h2 id="year-title">A whole school year, start to finish</h2>
          <p>The same system from admissions to promotions at the end of the year.</p>
        </div>
        <ol className="year-line">
          {YEAR.map((y) => (
            <li key={y.title}>
              <span className="year-dot">
                <Icon name={y.icon} size={18} />
              </span>
              <h3>{y.title}</h3>
              <p>{y.text}</p>
            </li>
          ))}
        </ol>
      </section>

      <section id="how" className="container section">
        <div className="section-head center">
          <h2>Up and running in an afternoon</h2>
        </div>
        <ol className="how">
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
        <p className="center how-more">
          <Link href="/how-it-works">See how Edura works in detail</Link>
        </p>
      </section>

      <section className="container section" aria-labelledby="trust-title">
        <div className="section-head center">
          <h2 id="trust-title">Safe with children’s data</h2>
          <p>Security is part of every screen, not an extra you pay for.</p>
        </div>
        <ul className="tiles">
          {TRUST.map((t) => (
            <li key={t.title} className="tile">
              <span className="stat-icon green">
                <Icon name={t.icon} />
              </span>
              <div>
                <h3>{t.title}</h3>
                <p>{t.text}</p>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section id="faq" className="container section narrow-wide" aria-labelledby="faq-title">
        <div className="section-head center">
          <h2 id="faq-title">Common questions</h2>
        </div>
        <div className="faq">
          {FAQ.map((f) => (
            <details key={f.q}>
              <summary>{f.q}</summary>
              <p>{f.a}</p>
            </details>
          ))}
        </div>
      </section>

      <section className="cta">
        <div className="container">
          <div>
            <h2>Ready to give your school a calmer week?</h2>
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

/** An illustration of a school's day in Edura. Example figures, not data. */
function HeroPreview() {
  return (
    <figure className="hero-preview" aria-label="Example of a school's day in Edura">
      <div className="preview-bar">
        <span />
        <span />
        <span />
        <small>Today · example school</small>
      </div>
      <div className="preview-body">
        <div className="preview-row">
          <span className="stat-icon green">
            <Icon name="attendance" size={18} />
          </span>
          <div>
            <strong>Class 5-A attendance</strong>
            <span className="preview-meter">
              <span style={{ width: '93%' }} />
            </span>
          </div>
          <b>
            <span className="count">28</span> / 30
          </b>
        </div>
        <div className="preview-row">
          <span className="stat-icon orange">
            <Icon name="chart" size={18} />
          </span>
          <div>
            <strong>Mid-term results</strong>
            <small>Reviewed and published to families</small>
          </div>
          <b className="preview-pill">Published</b>
        </div>
        <div className="preview-row">
          <span className="stat-icon yellow">
            <Icon name="fees" size={18} />
          </span>
          <div>
            <strong>November fees</strong>
            <span className="preview-meter gold">
              <span style={{ width: '71%' }} />
            </span>
          </div>
          <b>
            <span className="count">71%</span>
          </b>
        </div>
        <div className="preview-row">
          <span className="stat-icon blue">
            <Icon name="calendar" size={18} />
          </span>
          <div>
            <strong>Science fair</strong>
            <small>Friday · whole school</small>
          </div>
          <b className="preview-pill blue">Event</b>
        </div>
      </div>
      <figcaption className="sr-only">
        Example only: attendance, results, fees and events on one screen.
      </figcaption>
    </figure>
  );
}
