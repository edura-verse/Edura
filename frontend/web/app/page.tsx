import Link from 'next/link';
import { MODULES } from './(app)/modules';
import { Icon } from './icons';
import { ROLES } from './login/roles';
import { SiteShell } from './site-shell';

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

export default function Home() {
  return (
    <SiteShell>
      <section className="container home-hero">
        <p className="eyebrow">Made for schools, colleges and academies in Pakistan</p>
        <h1>
          Run your <mark>whole school</mark> from one calm place.
        </h1>
        <p className="lead">
          Attendance, results, fees and timetables, so teachers teach, parents stay in the loop and
          you stop chasing registers.
        </p>
        <div className="row center-row">
          <Link className="btn" href="/signup">
            Register your school
          </Link>
          <Link className="btn secondary" href="/login">
            Sign in
          </Link>
        </div>
        <p className="hint">Free for teachers. Your school's data stays private to your school.</p>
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

      <section id="features" className="container section">
        <div className="section-head center">
          <h2>Everything a school day needs</h2>
          <p>Built with teachers and school offices, one module at a time.</p>
        </div>
        <ul className="tiles">
          {MODULES.map((m) => (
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
