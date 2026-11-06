import Link from 'next/link';
import { requireSession } from '../../../lib/session';
import { Icon } from '../../icons';
import { canOpen, MODULES } from '../modules';

export const metadata = { title: 'Overview' };

export default async function Home() {
  const session = await requireSession(); // layouts don't re-run on client navigation
  const needsMfa = session.mfaRequired && !session.mfaVerified;
  // ponytail: fixed to Pakistan time; use the institution's time zone once settings exist.
  const today = new Date().toLocaleDateString('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'Asia/Karachi',
  });
  return (
    <div className="stack">
      <section className="hero">
        <div>
          <p className="eyebrow">{today}</p>
          <h1>Welcome back!</h1>
          <p>
            {session.institutionSlug
              ? `You're signed in to ${session.institutionSlug}. Here's what's ready for you.`
              : 'Select an institution to continue.'}
          </p>
        </div>
      </section>

      {needsMfa && (
        <div className="notice" role="alert">
          <span className="notice-icon">
            <Icon name="shield" />
          </span>
          <p>
            <strong>Two-step verification is required for your role.</strong> Turn it on to keep
            using Edura.
          </p>
          <Link className="btn" href="/security">
            Set it up
          </Link>
        </div>
      )}

      <dl className="stats">
        <div className="stat">
          <span className="stat-icon blue">
            <Icon name="building" />
          </span>
          <dt>Institution</dt>
          <dd>{session.institutionSlug ?? '—'}</dd>
        </div>
        <div className="stat">
          <span className="stat-icon green">
            <Icon name="shield" />
          </span>
          <dt>Two-step verification</dt>
          <dd>
            {session.mfaVerified ? (
              <span className="status ok">On</span>
            ) : session.mfaRequired ? (
              <span className="status warn">Required</span>
            ) : (
              <span className="status">Off</span>
            )}
          </dd>
        </div>
        <div className="stat">
          <span className="stat-icon yellow">
            <Icon name="key" />
          </span>
          <dt>Permissions</dt>
          <dd>{session.permissions.length}</dd>
        </div>
      </dl>

      <section className="stack-sm">
        <div className="section-head">
          <h2>Your modules</h2>
          <p>Open what is ready. The rest is on its way.</p>
        </div>
        <ul className="tiles">
          {MODULES.map((m) => {
            const open = canOpen(m, session.permissions, session.roles);
            if (m.href && !open) return null;
            const body = (
              <>
                <span className={`stat-icon ${m.hue}`}>
                  <Icon name={m.icon} />
                </span>
                <div>
                  <h3>{m.name}</h3>
                  <p>{m.blurb}</p>
                </div>
                <span className={open ? 'badge go' : 'badge'}>{open ? 'Open' : 'Soon'}</span>
              </>
            );
            return (
              <li key={m.name} className={open ? 'tile open' : 'tile'}>
                {open && m.href ? (
                  <Link className="tile-link" href={m.href}>
                    {body}
                  </Link>
                ) : (
                  body
                )}
              </li>
            );
          })}
        </ul>
      </section>

      <section className="card">
        <header>
          <h2>What you can do</h2>
        </header>
        <div className="card-body">
          {session.permissions.length ? (
            <ul className="perms">
              {session.permissions.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          ) : (
            <p className="empty">No permissions in this workspace yet.</p>
          )}
        </div>
      </section>
    </div>
  );
}
