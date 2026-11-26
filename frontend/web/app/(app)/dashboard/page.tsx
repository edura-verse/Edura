import Link from 'next/link';
import { LabeledProgressIndicator } from '@/components/watermelon/labeled-progress-indicator';
import { fmtDate, pkr } from '../../../lib/format';
import { apiGet, requireSession } from '../../../lib/session';
import { Icon, type IconName } from '../../icons';
import { NAV, visible } from '../nav-config';
import { Card, Pill, Stat } from '../ui';

export const metadata = { title: 'Dashboard' };

interface Summary {
  institution: { name: string };
  session: string | null;
  term: string | null;
  today: string;
  onboarding: {
    steps: {
      key: string;
      label: string;
      hint: string;
      icon: string;
      href: string;
      done: boolean;
    }[];
    completed: number;
    total: number;
    percent: number;
  };
  stats: {
    activeStudents: number;
    pendingStudents: number;
    classes: number;
    staff: number;
    attendanceToday: { marked: number; present: number; percent: number | null };
    feeCollectedThisMonthMinor: number;
    outstandingMinor: number;
  };
  studentsByClass: { id: string; name: string; count: number }[];
  gender: { gender: string; count: number }[];
  recentPayments: {
    id: string;
    student: string;
    amountMinor: number;
    receivedOn: string;
    method: string;
  }[];
  recentStudents: { userId: string; name: string; addedAt: string; className: string | null }[];
}

const QUICK: { label: string; href: string; icon: IconName; perm: string }[] = [
  {
    label: "Take today's attendance",
    href: '/academics/attendance',
    icon: 'attendance',
    perm: 'attendance:mark',
  },
  {
    label: 'Enter examination scores',
    href: '/assessments',
    icon: 'assessments',
    perm: 'assessments:manage',
  },
  { label: 'Record fee payment', href: '/fees', icon: 'fees', perm: 'fees:manage' },
  { label: 'Enrol new students', href: '/store', icon: 'students', perm: 'people:manage' },
  { label: 'School settings', href: '/admin/settings', icon: 'settings', perm: 'settings:read' },
];

export default async function Dashboard() {
  const session = await requireSession({ allowWithoutMfa: true });
  const needsMfa = session.mfaRequired && !session.mfaVerified;
  const d = session.permissions.includes('people:read')
    ? await apiGet<Summary>('/dashboard')
    : null;
  // A year whose last day has passed: its students move up once the next year exists.
  const ended = session.permissions.includes('academics:manage')
    ? ((await apiGet<{ id: string; name: string; nextYear: string | null }[]>(
        '/promotions/ended-years',
      )) ?? [])
    : [];
  const today = new Date().toLocaleDateString('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Asia/Karachi',
  });

  const mfa = needsMfa && (
    <div className="notice" role="alert">
      <span className="notice-icon">
        <Icon name="shield" />
      </span>
      <p>
        <strong>Two-step verification is required for your role.</strong> Turn it on to keep using
        Edura.
      </p>
      <Link className="btn" href="/security">
        Set it up
      </Link>
    </div>
  );

  if (!d) {
    // Teachers, students and guardians: their own shortcuts, from what they are allowed to open.
    const items = NAV.flatMap((g) =>
      visible(g.items, session.permissions, session.roles, session.plan?.features ?? []),
    );
    return (
      <div className="stack">
        <section className="hero">
          <div>
            <p className="eyebrow">{today}</p>
            <h1>Welcome back!</h1>
            <p>
              {session.institutionSlug
                ? `You are signed in to ${session.institutionSlug}.`
                : 'Select an institution to continue.'}
            </p>
          </div>
        </section>
        {mfa}
        {items.length === 0 ? (
          <p className="empty-state card">Nothing has been shared with you yet.</p>
        ) : (
          <ul className="tiles">
            {items.map((i) => (
              <li key={i.href} className="tile open">
                <Link className="tile-link" href={i.href}>
                  <div>
                    <h3>{i.label}</h3>
                  </div>
                  <span className="badge go">Open</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }

  const s = d.stats;
  const hour = Number(
    new Date().toLocaleString('en-GB', {
      hour: '2-digit',
      hour12: false,
      timeZone: 'Asia/Karachi',
    }),
  );
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const first = session.displayName.split(' ')[0] || 'there';
  const maxByClass = Math.max(1, ...d.studentsByClass.map((c) => c.count));
  // The dashboard shows the biggest classes; the full list is on the classes page.
  const TOP_CLASSES = 8;
  const topClasses = [...d.studentsByClass].sort((a, b) => b.count - a.count).slice(0, TOP_CLASSES);
  const hiddenClasses = d.studentsByClass.length - topClasses.length;
  const may = (perm: string, href: string) =>
    session.permissions.includes(perm) ? href : undefined;
  const genderTotal = d.gender.reduce((n, g) => n + g.count, 0);
  return (
    <div className="stack">
      <section className="welcome">
        <div>
          <h1>
            {greeting}, {first}
          </h1>
          <p>
            {d.institution.name} ·{' '}
            {d.session ? (
              `Session ${d.session}${d.term ? `, ${d.term}` : ''}`
            ) : (
              <Link href="/academics/periods">Set up a current period</Link>
            )}
          </p>
        </div>
        <span className="date">{today}</span>
      </section>
      {mfa}

      {d.onboarding.completed < d.onboarding.total && (
        <section className="setup">
          <div className="setup-head">
            <div>
              <h2>Set up your school</h2>
              <p>
                Complete these steps to get {d.institution.name} ready. {d.onboarding.completed} of{' '}
                {d.onboarding.total} done.
              </p>
            </div>
            <div
              className="setup-progress"
              role="progressbar"
              aria-valuenow={d.onboarding.percent}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="School setup"
            >
              <LabeledProgressIndicator
                progress={`${d.onboarding.percent}%`}
                labels={[
                  `${d.onboarding.percent}% done`,
                  ...d.onboarding.steps
                    .filter((st) => !st.done)
                    .slice(0, 1)
                    .map((st) => `Next: ${st.label}`),
                ]}
              />
            </div>
          </div>
          <ul className="steps-grid">
            {d.onboarding.steps.map((st) => (
              <li key={st.key}>
                <Link href={st.href} className={st.done ? 'step done' : 'step'}>
                  <span className="ico">
                    <Icon name={st.done ? 'check' : (st.icon as IconName)} size={20} />
                  </span>
                  <span>
                    <b>{st.label}</b>
                    <small>{st.hint}</small>
                  </span>
                  {!st.done && <span className="go">Start →</span>}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <dl className="stats">
        <Stat label="Active students" value={s.activeStudents} icon="students" hue="teal" />
        <Stat label="Classes" value={s.classes} icon="courses" hue="blue" />
        <Stat label="Staff members" value={s.staff} icon="staff" hue="red" />
        <Stat
          label="Attendance today"
          value={s.attendanceToday.percent === null ? 'Not taken' : `${s.attendanceToday.percent}%`}
          icon="attendance"
          hue="green"
        />
        <Stat
          label="Collected this month"
          value={pkr(s.feeCollectedThisMonthMinor)}
          icon="fees"
          hue="yellow"
        />
        <Stat label="Outstanding fees" value={pkr(s.outstandingMinor)} icon="fees" hue="orange" />
      </dl>
      {ended.map((y) => (
        <p key={y.id} className="notice">
          <span>
            {y.name} has ended.{' '}
            {y.nextYear
              ? `Its students are being promoted into ${y.nextYear}.`
              : 'Create the next academic year so its students can be promoted.'}
          </span>
          <Link href={y.nextYear ? '/academics/promotions' : '/academics/periods'}>
            {y.nextYear ? 'See promotions →' : 'Academic Periods →'}
          </Link>
        </p>
      ))}
      {s.pendingStudents > 0 && (
        <p className="notice">
          <span>
            {s.pendingStudents} student{s.pendingStudents === 1 ? '' : 's'} waiting for payment
            approval.
          </span>
          {session.permissions.includes('people:manage') && (
            <Link href="/quotes">See the quotes →</Link>
          )}
        </p>
      )}

      <Card title="Quick actions">
        <ul className="tiles">
          {QUICK.filter((q) => session.permissions.includes(q.perm)).map((q) => (
            <li key={q.href} className="tile open">
              <Link className="tile-link" href={q.href}>
                <span className="stat-icon blue">
                  <Icon name={q.icon} />
                </span>
                <div>
                  <h3>{q.label}</h3>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      </Card>

      <div className="grid-2">
        <Card title="Students by class" more={may('academics:read', '/academics/classes')}>
          {d.studentsByClass.length === 0 ? (
            <p className="empty">
              No classes yet. <Link href="/academics/classes">Create the first class</Link>.
            </p>
          ) : (
            <div className="bars">
              {topClasses.map((c) => (
                <div key={c.id}>
                  {session.permissions.includes('academics:read') ? (
                    <Link href={`/academics/classes/${c.id}`}>{c.name}</Link>
                  ) : (
                    <span>{c.name}</span>
                  )}
                  <span className="progress">
                    <span style={{ width: `${(100 * c.count) / maxByClass}%` }} />
                  </span>
                  <strong>{c.count}</strong>
                </div>
              ))}
              {hiddenClasses > 0 && (
                <p className="muted">
                  and {hiddenClasses} more class{hiddenClasses === 1 ? '' : 'es'}
                </p>
              )}
            </div>
          )}
        </Card>
        <Card title="Gender breakdown" more={may('people:read', '/students')}>
          {genderTotal === 0 ? (
            <p className="empty">No active students yet.</p>
          ) : (
            <div className="bars">
              {d.gender.map((g) => (
                <div key={g.gender}>
                  <span style={{ textTransform: 'capitalize' }}>{g.gender}</span>
                  <span className="progress">
                    <span style={{ width: `${(100 * g.count) / genderTotal}%` }} />
                  </span>
                  <strong>{g.count}</strong>
                </div>
              ))}
            </div>
          )}
        </Card>
        <Card title="Today's attendance" more={may('attendance:read', '/academics/attendance')}>
          {s.attendanceToday.marked === 0 ? (
            <p className="empty">
              Attendance has not been taken today.{' '}
              <Link href="/academics/attendance">Take attendance</Link>.
            </p>
          ) : (
            <p>
              <strong>{s.attendanceToday.present}</strong> of {s.attendanceToday.marked} students
              present or late ({s.attendanceToday.percent}%).
            </p>
          )}
        </Card>
        <Card title="Recent payments" more={may('fees:read', '/fees')}>
          {d.recentPayments.length === 0 ? (
            <p className="empty">No payments recorded yet.</p>
          ) : (
            <ul className="todo">
              {d.recentPayments.map((p) => (
                <li key={p.id}>
                  <span>
                    {p.student} · <strong>{pkr(p.amountMinor)}</strong> <Pill>{p.method}</Pill>{' '}
                    <small className="muted">{fmtDate(p.receivedOn)}</small>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title="Recently added students" more={may('people:read', '/students')}>
          {d.recentStudents.length === 0 ? (
            <p className="empty">
              No students yet. <Link href="/store">Enrol your first students</Link>.
            </p>
          ) : (
            <ul className="todo">
              {d.recentStudents.map((r) => (
                <li key={r.userId}>
                  <span>
                    {session.permissions.includes('people:read') ? (
                      <Link href={`/students/${r.userId}`}>{r.name}</Link>
                    ) : (
                      r.name
                    )}{' '}
                    {r.className && <Pill>{r.className}</Pill>}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}
