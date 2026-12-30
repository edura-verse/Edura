import Link from 'next/link';
import { fmtDate, groupBy } from '../../../lib/format';
import { apiGet, requireSession } from '../../../lib/session';
import { Icon } from '../../icons';
import { roleLabel } from '../role-label';
import { PageHead } from '../ui';
import { EditDetails } from './edit-details';
import { NotificationPrefs } from './notification-prefs'; // os-s6
import { SignOutAll } from './sign-out-all';
import { SoundsSwitch } from './sounds-switch';

export const metadata = { title: 'My account' };

interface Account {
  displayName: string;
  email: string | null;
  username: string | null;
  createdAt: string | null;
  memberSince: string | null;
  /** Owners and administrators correct their own name and email; others ask theirs. */
  canEdit?: boolean;
  roles: { key: string; name: string; campus: string | null }[];
  signIns: string[];
}

const when = (ts: string) =>
  new Date(ts).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Karachi',
  });

// "people:read" -> group "people", action "read".
const AREA: Record<string, string> = {
  academics: 'Academics',
  attendance: 'Attendance',
  people: 'People',
  members: 'Users',
  roles: 'Roles',
  fees: 'Fees',
  finance: 'Finance',
  results: 'Results',
  assessments: 'Assessments',
  courses: 'Courses',
  settings: 'Settings',
  campuses: 'Campuses',
  audit: 'Audit log',
  library: 'Library',
  homework: 'Homework',
  incidents: 'Incidents',
  requisitions: 'Equipment',
  staffattendance: 'Staff attendance',
  faces: 'Face check-in data',
};

export default async function AccountPage() {
  const s = await requireSession({ allowWithoutMfa: true });
  const a = await apiGet<Account>('/auth/account');
  const prefs = await apiGet<{ channels: React.ComponentProps<typeof NotificationPrefs>['prefs'] }>(
    '/communications/preferences',
  ); // os-s6
  // The messaging permissions do nothing since that section was removed, so they are not listed.
  const perms = groupBy(
    s.permissions.filter((p) => !p.startsWith('comms:')),
    (p) => p.split(':')[0] ?? p,
  );
  return (
    <div className="stack">
      <PageHead title="My account" sub="Your details, your roles and how you sign in." />

      <div className="grid-2">
        <section className="card card-body account-card">
          <div className="account-hero">
            <span className="avatar-btn big" aria-hidden="true">
              {(a?.displayName || s.displayName).trim().charAt(0).toUpperCase() || '?'}
            </span>
            <div>
              <h2>{a?.displayName || s.displayName}</h2>
              <p className="muted">{s.institutionName ?? s.institutionSlug}</p>
            </div>
          </div>
          <dl className="kv">
            {a?.email && (
              <>
                <dt>Email</dt>
                <dd>{a.email}</dd>
              </>
            )}
            {a?.username && (
              <>
                <dt>Username</dt>
                <dd>@{a.username}</dd>
              </>
            )}
            <dt>Organization code</dt>
            <dd>{s.institutionSlug ?? '—'}</dd>
            <dt>Working in</dt>
            <dd>{s.campus?.name ?? (s.orgLevel ? 'Whole organization' : '—')}</dd>
            <dt>Member since</dt>
            <dd>{fmtDate(a?.memberSince?.slice(0, 10) ?? null)}</dd>
          </dl>
          {a?.canEdit ? (
            <EditDetails name={a.displayName} email={a.email} />
          ) : (
            <p className="hint">
              To change your name or email, ask your administrator: they are part of your
              organization record.
            </p>
          )}
          <ul className="settings-list">
            <li>
              <Icon name="volume" />
              <div>
                <strong>Sounds</strong>
                <small>
                  Soft sounds for presses, notifications, results and games, on this device.
                </small>
              </div>
              <SoundsSwitch />
            </li>
          </ul>
        </section>

        <section className="card card-body">
          <h2>Sign-in and security</h2>
          <ul className="settings-list">
            <li>
              <Icon name="key" />
              <div>
                <strong>Password</strong>
                <small>Change it any time; other devices are signed out.</small>
              </div>
              <Link className="btn small secondary" href="/account/password">
                Change
              </Link>
            </li>
            <li>
              <Icon name="shield" />
              <div>
                <strong>Two-step verification</strong>
                <small>
                  {s.mfaVerified
                    ? 'On. You are asked for a code when you sign in.'
                    : s.mfaRequired
                      ? 'Required for your role and not set up yet.'
                      : 'Off. Add a code from an authenticator app.'}
                </small>
              </div>
              <Link className="btn small secondary" href="/security">
                {s.mfaVerified ? 'Manage' : 'Turn on'}
              </Link>
            </li>
            <li>
              <Icon name="key" />
              <div>
                <strong>Connected AI apps</strong>
                <small>Ask about your Edura data from Claude, VS Code, Cursor or LM Studio.</small>
              </div>
              <Link className="btn small secondary" href="/account/ai-apps">
                Manage
              </Link>
            </li>
            <li>
              <Icon name="logout" />
              <div>
                <strong>Lost a phone or used a shared computer?</strong>
                <small>End every session of this account, everywhere.</small>
              </div>
              <SignOutAll />
            </li>
          </ul>
          <h3>Recent sign-ins</h3>
          {a?.signIns.length ? (
            <ul className="plain-list">
              {a.signIns.map((t) => (
                <li key={t}>{when(t)}</li>
              ))}
            </ul>
          ) : (
            <p className="muted">No sign-ins recorded yet.</p>
          )}
        </section>
      </div>

      {prefs && (
        <section className="card card-body" id="notifications">
          <h2>Notification preferences</h2>
          <NotificationPrefs prefs={prefs.channels} />
        </section>
      )}
      {/* os-s6 */}

      <section className="card card-body">
        <h2>Your roles</h2>
        <ul className="role-list">
          {(a?.roles.length
            ? a.roles
            : s.roles.map((k) => ({ key: k, name: roleLabel(k), campus: null }))
          ).map((r) => (
            <li key={`${r.key}-${r.campus ?? ''}`}>
              <strong>{r.name}</strong>
              <small>{r.campus ? `${r.campus} campus` : 'Whole organization'}</small>
            </li>
          ))}
        </ul>
        {perms.length > 0 && (
          <>
            <h3>What your roles let you do</h3>
            <ul className="perm-grid">
              {perms.map(([area, ps]) => (
                <li key={area}>
                  <strong>{AREA[area] ?? area}</strong>
                  <span>{ps.map((p) => p.split(':')[1]).join(', ')}</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
    </div>
  );
}
