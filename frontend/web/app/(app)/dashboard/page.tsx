import Link from 'next/link';
import { LabeledProgressIndicator } from '@/components/watermelon/labeled-progress-indicator';
import { fmtDate, pkr } from '../../../lib/format';
import { apiGet, requireSession } from '../../../lib/session';
import { Icon, type IconName } from '../../icons';
import { CountUp } from '../../motion-bits';
import { NAV, visible } from '../nav-config';
import { Card } from '../ui';
import { AttendanceTrend, FeesByMonth, Segments } from './charts';

export const metadata = { title: 'Dashboard' };

const monthName = (ym: string) =>
  new Date(`${ym}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', timeZone: 'UTC' });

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
  studentsByClass: { id: string; name: string; count: number; markedToday: boolean }[];
  attendanceTrend: { date: string; marked: number; present: number; percent: number }[];
  feesByMonth: { month: string; collectedMinor: number }[];
  feeStatus: { status: string; vouchers: number; balanceMinor: number }[];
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
            <h1>{today}</h1>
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
  const may = (perm: string, href: string) =>
    session.permissions.includes(perm) ? href : undefined;
  // "Session 2026-27" already says session; a term named like its year is not repeated.
  const period = d.session
    ? [
        /^session\b/i.test(d.session) ? d.session : `Session ${d.session}`,
        d.term && d.term.toLowerCase() !== d.session.toLowerCase() ? d.term : null,
      ]
        .filter(Boolean)
        .join(' · ')
    : null;
  const toMark = d.studentsByClass.filter((c) => !c.markedToday && c.count > 0);
  const markedClasses = d.studentsByClass.filter((c) => c.markedToday).length;
  const TOP_CLASSES = 8;
  const topClasses = [...d.studentsByClass].sort((a, b) => b.count - a.count).slice(0, TOP_CLASSES);
  const hiddenClasses = d.studentsByClass.length - topClasses.length;
  const maxByClass = Math.max(1, ...topClasses.map((c) => c.count));
  const thisMonth = d.feesByMonth.at(-1);
  const lastMonth = d.feesByMonth.at(-2);
  const status = (k: string) => d.feeStatus.find((f) => f.status === k);
  const overdue = status('overdue');
  const anyPayments = d.feesByMonth.some((m) => m.collectedMinor > 0);
  const genderTotal = d.gender.reduce((n, g) => n + g.count, 0);
  // The highlighter marks the one figure that needs attention today, and only one.
  const attention =
    s.attendanceToday.marked === 0 && toMark.length > 0
      ? 'attendance'
      : (overdue?.vouchers ?? 0) > 0
        ? 'fees'
        : null;
  const GENDER_COLOR: Record<string, string> = { female: '#c2410c', male: '#1f5fbf' };
  return (
    <div className="stack dash">
      <section className="welcome">
        <div>
          <h1>{d.institution.name}</h1>
          <p>{period ?? <Link href="/academics/periods">Set up a current period</Link>}</p>
        </div>
        <span className="date">{today}</span>
      </section>
      {QUICK.some((q) => session.permissions.includes(q.perm)) && (
        <nav className="dash-actions" aria-label="Quick actions">
          {QUICK.filter((q) => session.permissions.includes(q.perm)).map((q) => (
            <Link key={q.href} className="btn secondary small" href={q.href}>
              <Icon name={q.icon} size={16} />
              {q.label}
            </Link>
          ))}
        </nav>
      )}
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

      <dl className="dash-stats">
        <div className="kpi">
          <dt>Active students</dt>
          <dd>
            <CountUp>{s.activeStudents.toLocaleString('en-PK')}</CountUp>
          </dd>
          <p>
            {s.classes} classes · {s.staff} staff
          </p>
        </div>
        <div className={attention === 'attendance' ? 'kpi attention' : 'kpi'}>
          <dt>Attendance today</dt>
          <dd>
            <CountUp>
              {s.attendanceToday.percent === null ? 'Not taken' : `${s.attendanceToday.percent}%`}
            </CountUp>
          </dd>
          <p>
            {markedClasses} of {d.studentsByClass.length} classes marked
          </p>
        </div>
        <div className="kpi">
          <dt>Collected this month</dt>
          <dd>
            <CountUp>{pkr(s.feeCollectedThisMonthMinor)}</CountUp>
          </dd>
          {lastMonth && (
            <p>
              {pkr(lastMonth.collectedMinor)} in {monthName(lastMonth.month)}
            </p>
          )}
        </div>
        <div className={attention === 'fees' ? 'kpi attention' : 'kpi'}>
          <dt>Outstanding fees</dt>
          <dd>
            <CountUp>{pkr(s.outstandingMinor)}</CountUp>
          </dd>
          <p>
            {overdue?.vouchers ?? 0} voucher{overdue?.vouchers === 1 ? '' : 's'} overdue
          </p>
        </div>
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

      <div className="dash-row">
        <Card
          title="Attendance, last 14 school days"
          more={may('attendance:read', '/academics/attendance')}
        >
          {d.attendanceTrend.length === 0 ? (
            <p className="empty">
              No attendance taken yet. <Link href="/academics/attendance">Take attendance</Link>
            </p>
          ) : (
            <AttendanceTrend days={d.attendanceTrend} />
          )}
        </Card>
        <Card title="Still to mark today">
          {d.studentsByClass.length === 0 ? (
            <p className="empty">
              No classes yet. <Link href="/academics/classes">Create the first class</Link>
            </p>
          ) : toMark.length === 0 ? (
            <p className="empty">Every class has been marked today</p>
          ) : (
            <>
              <ul className="dash-list">
                {toMark.slice(0, 6).map((c) => (
                  <li key={c.id}>
                    <span>{c.name}</span>
                    <span className="num">{c.count} students</span>
                  </li>
                ))}
              </ul>
              {toMark.length > 6 && <p className="muted">and {toMark.length - 6} more</p>}
              {session.permissions.includes('attendance:mark') && (
                <Link className="btn small" href="/academics/attendance">
                  Take attendance
                </Link>
              )}
            </>
          )}
        </Card>
      </div>

      <div className="dash-row">
        <Card title="Fees collected, last 6 months" more={may('fees:read', '/fees')}>
          {anyPayments && thisMonth ? (
            <FeesByMonth months={d.feesByMonth} />
          ) : (
            <p className="empty">No payments recorded in the last six months</p>
          )}
        </Card>
        <Card title="Fee vouchers">
          {d.feeStatus.length === 0 ? (
            <p className="empty">No fee vouchers issued yet</p>
          ) : (
            <Segments
              label="Fee vouchers by status"
              parts={[
                { key: 'paid', label: 'Paid', color: '#298559' },
                { key: 'partial', label: 'Part paid', color: '#d9a521' },
                { key: 'unpaid', label: 'Not yet due', color: '#ccd8d1' },
                { key: 'overdue', label: 'Overdue', color: '#b42318' },
              ].map((p) => {
                const f = status(p.key);
                return {
                  ...p,
                  value: f?.vouchers ?? 0,
                  note:
                    f && p.key !== 'paid' && f.balanceMinor > 0
                      ? `${pkr(f.balanceMinor)} due`
                      : undefined,
                };
              })}
            />
          )}
        </Card>
      </div>

      <div className="dash-row three">
        <Card title="Students" more={may('academics:read', '/academics/classes')}>
          {genderTotal > 0 && (
            <Segments
              label="Active students by gender"
              parts={d.gender.map((g) => ({
                key: g.gender,
                label: g.gender[0].toUpperCase() + g.gender.slice(1),
                value: g.count,
                color: GENDER_COLOR[g.gender] ?? '#ccd8d1',
              }))}
            />
          )}
          {d.studentsByClass.length === 0 ? (
            <p className="empty">
              No classes yet. <Link href="/academics/classes">Create the first class</Link>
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
        <Card title="Recent payments" more={may('fees:read', '/fees')}>
          {d.recentPayments.length === 0 ? (
            <p className="empty">No payments recorded yet</p>
          ) : (
            <ul className="dash-list">
              {d.recentPayments.map((p) => (
                <li key={p.id}>
                  <span>
                    {p.student}
                    <small>
                      {fmtDate(p.receivedOn)} · {p.method}
                    </small>
                  </span>
                  <span className="num">{pkr(p.amountMinor)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title="Recently added students" more={may('people:read', '/students')}>
          {d.recentStudents.length === 0 ? (
            <p className="empty">
              No students yet. <Link href="/store">Enrol your first students</Link>
            </p>
          ) : (
            <ul className="dash-list">
              {d.recentStudents.map((r) => (
                <li key={r.userId}>
                  <span>
                    {session.permissions.includes('people:read') ? (
                      <Link href={`/students/${r.userId}`}>{r.name}</Link>
                    ) : (
                      r.name
                    )}
                  </span>
                  {r.className && <span className="muted">{r.className}</span>}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}
