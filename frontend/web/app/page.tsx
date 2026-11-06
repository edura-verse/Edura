import Link from 'next/link';
import { MODULES } from './(app)/modules';
import { Icon } from './icons';
import { ROLES } from './login/roles';
import { SiteShell } from './site-shell';

const STEPS = [
  {
    title: 'Register your organization',
    text: 'Sign up as the administrator of your school, college or academy.',
  },
  {
    title: 'Add your people',
    text: 'Create accounts for teachers, students and their guardians in a few clicks.',
  },
  {
    title: 'Everyone signs in',
    text: 'Each person sees only what their role allows, nothing else.',
  },
];

export default function Home() {
  return (
    <SiteShell>
      <section className="container home-hero">
        <p className="eyebrow">For schools, colleges and academies</p>
        <h1>
          One place for your <mark>whole school</mark>.
        </h1>
        <p className="lead">
          Courses, attendance, results and fees, with a private space for every institution and the
          right access for every role.
        </p>
        <div className="row center-row">
          <Link className="btn" href="/signup">
            Register your school
          </Link>
          <Link className="btn secondary" href="/login">
            Sign in
          </Link>
        </div>
      </section>

      <section className="container section" aria-labelledby="doors-title">
        <h2 id="doors-title" className="sr-only">
          Sign in as
        </h2>
        <ul className="doors four">
          {ROLES.map((r) => (
            <li key={r.slug}>
              <Link className="door" href={`/login/${r.slug}`}>
                <span className={`stat-icon ${r.hue}`}>
                  <Icon name={r.icon} />
                </span>
                <strong>{r.label}</strong>
                <Icon name="arrow" size={18} />
              </Link>
            </li>
          ))}
        </ul>
      </section>

      <section id="features" className="container section">
        <div className="section-head center">
          <h2>Everything your institution needs</h2>
          <p>We are building these one at a time. The ones marked “Coming soon” are on the way.</p>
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
              <span className="badge">Coming soon</span>
            </li>
          ))}
        </ul>
      </section>

      <section id="how" className="container section">
        <div className="section-head center">
          <h2>How it works</h2>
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
      </section>

      <section className="cta">
        <div className="container">
          <h2>Ready to bring your school onto Edura?</h2>
          <Link className="btn yellow" href="/signup">
            Register your school
          </Link>
        </div>
      </section>
    </SiteShell>
  );
}
