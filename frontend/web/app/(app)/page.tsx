import Link from 'next/link';
import { requireSession } from '../../lib/session';

export default async function Home() {
  const session = await requireSession(); // layouts don't re-run on client navigation
  const needsMfa = session.mfaRequired && !session.mfaVerified;
  return (
    <div className="stack">
      <div className="page-head">
        <h1>Overview</h1>
        <p>
          {session.institutionSlug
            ? `You are working in ${session.institutionSlug}.`
            : 'Select an institution to continue.'}
        </p>
      </div>

      {needsMfa && (
        <div className="notice" role="alert">
          <span>Two-step verification is required for your role before you can continue.</span>
          <Link className="btn" href="/security">
            Set it up
          </Link>
        </div>
      )}

      <section className="card">
        <dl className="facts" style={{ margin: 0 }}>
          <div>
            <dt>Institution</dt>
            <dd>{session.institutionSlug ?? '—'}</dd>
          </div>
          <div>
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
          <div>
            <dt>Permissions</dt>
            <dd>{session.permissions.length}</dd>
          </div>
        </dl>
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
