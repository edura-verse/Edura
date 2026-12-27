import Link from 'next/link';
import type { ReactNode } from 'react';
import { fmtDate, pkr } from '../../../lib/format';
import { hintProps } from '../../../lib/hints';
import { apiGet, requireSession } from '../../../lib/session';
import { Icon } from '../../icons';
import { CountUp } from '../../motion-bits';
import { NAV, visible } from '../nav-config';
import { AttendanceTrend, FeesByMonth, ShareBar } from './charts';
import { GuardianDashboard, StudentDashboard, TeacherDashboard } from './roles';

export const metadata = { title: 'Dashboard' };

/** Voucher states in the order of the split bar and its key. */
const VOUCHER_STATES = [
  ['paid', 'Paid', 'ok'],
  ['partial', 'Part paid', 'warn'],
  ['unpaid', 'Not yet due', 'info'],
  ['overdue', 'Overdue', 'danger'],
] as const;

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

export default async function Dashboard({
  searchParams,
}: {
  searchParams: Promise<{ child?: string }>;
}) {
  const session = await requireSession({ allowWithoutMfa: true, allowEmailVerification: true });
  // The layout's pop-up asks for a number and email first; until then the API has nothing to give.
  if (session.mustVerifyEmail) return <p className="muted">Your portal opens after this step.</p>;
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
      <Link className="btn" href="/security" {...hintProps('account.mfa.setup')}>
        Set it up
      </Link>
    </div>
  );

  if (!d && !needsMfa) {
    if (session.roles.includes('teacher')) return <TeacherDashboard session={session} />;
    if (session.roles.includes('guardian'))
      return <GuardianDashboard session={session} child={(await searchParams).child} />;
    if (session.roles.includes('student')) return <StudentDashboard session={session} />;
  }
  if (!d) {
    // Anyone else without the school overview: their own shortcuts, from what they are allowed to open.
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
  const lastMonth = d.feesByMonth.at(-2);
  const status = (k: string) => d.feeStatus.find((f) => f.status === k);
  const overdue = status('overdue');
  const anyPayments = d.feesByMonth.some((m) => m.collectedMinor > 0);
  const vouchers = d.feeStatus.reduce((n, f) => n + f.vouchers, 0);
  const activity = session.permissions.includes('audit:read')
    ? ((await apiGet<{ id: string; at: string; text: string }[]>('/audit?limit=6')) ?? [])
    : [];
  // The one figure that needs attention today gets an amber outline, and only one.
  const attention =
    s.attendanceToday.marked === 0 && toMark.length > 0
      ? 'attendance'
      : (overdue?.vouchers ?? 0) > 0
        ? 'fees'
        : null;
  const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  const next = d.onboarding.steps.find((st) => !st.done);
  return (
    <div className="stack dash">
      {/* The red kicker over the title (Figma "Register" dashboards): today, then the period. */}
      <p className="dash-kicker">
        <span>{today}</span>
        {period && <span>{period}</span>}
      </p>
      <section className="welcome">
        <div>
          <h1>
            A <mark>calmer</mark> day
          </h1>
          <p>
            Here’s how {d.institution.name} is doing today.
            {!period && (
              <>
                {' '}
                <Link href="/academics/periods">Set up a current period</Link>
              </>
            )}
          </p>
        </div>
        {session.permissions.includes('people:manage') && (
          <Link className="btn" href="/store" {...hintProps('students.enrol')}>
            <Icon name="plus" size={18} />
            Enrol new students
          </Link>
        )}
      </section>
      {mfa}
      {ended.map((y) => (
        <p key={y.id} className="notice">
          <Icon name="calendar" size={18} />
          <span>
            {y.name} has ended.{' '}
            {y.nextYear
              ? `Its students are being promoted into ${y.nextYear}.`
              : 'Create the next academic year so its students can be promoted.'}
          </span>
          <Link href={y.nextYear ? '/academics/promotions' : '/academics/periods'}>
            {y.nextYear ? 'See promotions' : 'Academic Periods'}
          </Link>
        </p>
      ))}
      {s.pendingStudents > 0 && (
        <p className="notice">
          <Icon name="students" size={18} />
          <span>{plural(s.pendingStudents, 'student')} waiting for payment approval.</span>
          {session.permissions.includes('people:manage') && (
            <Link href="/quotes">See the quotes</Link>
          )}
        </p>
      )}

      <dl className="dash-stats">
        <div className="kpi">
          <dt>Active students</dt>
          <dd>
            <CountUp>{s.activeStudents.toLocaleString('en-PK')}</CountUp>
          </dd>
          <p>
            {plural(s.classes, 'class', 'classes')} · {s.staff} staff
          </p>
        </div>
        <div className={attention === 'attendance' ? 'kpi attention' : 'kpi'}>
          <dt>Today’s attendance</dt>
          <dd>
            <CountUp>
              {s.attendanceToday.percent === null ? 'Not taken' : `${s.attendanceToday.percent}%`}
            </CountUp>
          </dd>
          <p>
            {s.attendanceToday.present} of {s.attendanceToday.marked} marked
          </p>
        </div>
        <div className="kpi">
          <dt>Collected this month</dt>
          <dd>
            <CountUp>{pkr(s.feeCollectedThisMonthMinor)}</CountUp>
          </dd>
          <p>
            {lastMonth
              ? `${pkr(lastMonth.collectedMinor)} in ${monthName(lastMonth.month)}`
              : 'This month so far'}
          </p>
        </div>
        <div className={attention === 'fees' ? 'kpi attention' : 'kpi'}>
          <dt>Outstanding fees</dt>
          <dd>
            <CountUp>{pkr(s.outstandingMinor)}</CountUp>
          </dd>
          <p>{plural(overdue?.vouchers ?? 0, 'voucher')} to follow up</p>
        </div>
      </dl>

      <div className="dash-row">
        <Panel title="Attendance over time" sub="Last 14 class days · Present students">
          {d.attendanceTrend.length === 0 ? (
            <p className="empty">
              No attendance taken yet. <Link href="/academics/attendance">Take attendance</Link>
            </p>
          ) : (
            <AttendanceTrend days={d.attendanceTrend} />
          )}
        </Panel>
        <Panel
          title="Still to mark today"
          sub={
            d.studentsByClass.length === 0
              ? undefined
              : toMark.length === 0
                ? 'Every class has been marked today'
                : `${plural(toMark.length, 'class', 'classes')} need a little attention`
          }
        >
          {d.studentsByClass.length === 0 ? (
            <p className="empty">
              No classes yet. <Link href="/academics/classes">Create the first class</Link>
            </p>
          ) : (
            <ul className="to-mark">
              {toMark.slice(0, 5).map((c) => (
                <li key={c.id}>
                  <span>
                    <strong>{c.name}</strong>
                    <small>{plural(c.count, 'student')}</small>
                  </span>
                  {session.permissions.includes('attendance:mark') && (
                    <Link
                      className="btn secondary small"
                      href={`/academics/attendance/register?classId=${c.id}`}
                      {...hintProps('attendance.class.take')}
                    >
                      Take attendance
                    </Link>
                  )}
                </li>
              ))}
              {toMark.length > 5 && (
                <li className="to-mark-more">
                  <Link href="/academics/attendance">and {toMark.length - 5} more</Link>
                </li>
              )}
            </ul>
          )}
        </Panel>
      </div>

      <div className="dash-row">
        <Panel title="Fees collected" sub="PKR · Last 6 months" more={may('fees:read', '/fees')}>
          {anyPayments ? (
            <FeesByMonth months={d.feesByMonth} />
          ) : (
            <p className="empty">No payments recorded in the last six months</p>
          )}
        </Panel>
        <Panel title="Vouchers at a glance">
          {vouchers === 0 ? (
            <p className="empty">No fee vouchers issued yet</p>
          ) : (
            <>
              <ShareBar
                caption={`of ${monthName(d.today.slice(0, 7))}’s vouchers paid`}
                parts={VOUCHER_STATES.map(([k, label]) => ({
                  key: k,
                  label,
                  n: status(k)?.vouchers ?? 0,
                }))}
              />
              <ul className="dash-list key">
                {VOUCHER_STATES.map(([k, label, tone]) => (
                  <li key={k} className={k}>
                    <span>{label}</span>
                    <span className={`pill ${tone}`}>
                      {plural(status(k)?.vouchers ?? 0, 'voucher')}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </Panel>
      </div>

      <div className="dash-row">
        <Panel title="Recent payments" more={may('fees:read', '/fees')}>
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
                  <span className="pill">{pkr(p.amountMinor)}</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        {next ? (
          <Panel
            title="A good start, step by step"
            sub={`${d.onboarding.completed} of ${d.onboarding.total} setup steps complete`}
          >
            <ul className="dash-list">
              {d.onboarding.steps.map((st) => (
                <li key={st.key} className={st.done ? 'done' : st === next ? 'next' : undefined}>
                  <Link href={st.href}>{st.label}</Link>
                  {st.done ? (
                    <span className="pill">Done</span>
                  ) : st === next ? (
                    <span className="pill warn">Next</span>
                  ) : null}
                </li>
              ))}
            </ul>
            <Link
              className="btn secondary"
              href={next.href}
              {...hintProps('dashboard.continue_setup')}
            >
              Continue setup
            </Link>
          </Panel>
        ) : (
          <Panel title="Recently added students" more={may('people:read', '/students')}>
            {d.recentStudents.length === 0 ? (
              <p className="empty">
                No students yet. <Link href="/store">Enrol your first students</Link>
              </p>
            ) : (
              <ul className="dash-list">
                {d.recentStudents.map((r) => (
                  <li key={r.userId}>
                    <span>
                      <Link href={`/students/${r.userId}`}>{r.name}</Link>
                      <small>{fmtDate(r.addedAt.slice(0, 10))}</small>
                    </span>
                    {r.className && <span className="pill plain">{r.className}</span>}
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        )}
      </div>

      <div className="dash-row halves">
        <Panel
          title="Our students"
          sub={`${s.activeStudents.toLocaleString('en-PK')} active ${s.activeStudents === 1 ? 'student' : 'students'}`}
          more={may('academics:read', '/academics/classes')}
        >
          {d.studentsByClass.length === 0 ? (
            <p className="empty">
              No classes yet. <Link href="/academics/classes">Create the first class</Link>
            </p>
          ) : (
            <ul className="dash-list">
              {d.gender
                .filter((g) => g.gender === 'female' || g.gender === 'male')
                .map((g) => (
                  <li key={g.gender}>
                    <span>{g.gender === 'female' ? 'Girls' : 'Boys'}</span>
                    <span className="pill">{g.count}</span>
                  </li>
                ))}
              {[...d.studentsByClass]
                .sort((a, b) => b.count - a.count)
                .slice(0, 6)
                .map((c) => (
                  <li key={c.id}>
                    <span>{c.name}</span>
                    <span className="pill">{c.count}</span>
                  </li>
                ))}
            </ul>
          )}
        </Panel>
        {session.permissions.includes('audit:read') && (
          <Panel title="Recent activity" sub="Every change has a record." more="/admin/audit">
            {activity.length === 0 ? (
              <p className="empty">Nothing recorded yet</p>
            ) : (
              <ul className="dash-list">
                {activity.map((a) => (
                  <li key={a.id}>
                    <span>
                      {a.text}
                      <small>{ago(a.at)}</small>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        )}
      </div>
    </div>
  );
}

/** A dashboard card in the Figma style: title, a quiet line under it, then the content. */
function Panel({
  title,
  sub,
  more,
  children,
}: {
  title: string;
  sub?: string;
  more?: string;
  children: ReactNode;
}) {
  return (
    <section className="card panel">
      <div className="panel-head">
        <h2>{title}</h2>
        {more && (
          <Link className="card-more" href={more}>
            View all
          </Link>
        )}
      </div>
      {sub && <p className="panel-sub">{sub}</p>}
      {children}
    </section>
  );
}

/** "24 minutes ago", "Yesterday", or a date. */
function ago(iso: string) {
  const min = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (min < 1) return 'Just now';
  if (min < 60) return `${min} minute${min === 1 ? '' : 's'} ago`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} hour${h === 1 ? '' : 's'} ago`;
  return h < 48 ? 'Yesterday' : fmtDate(iso.slice(0, 10));
}
