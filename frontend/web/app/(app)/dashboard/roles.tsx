import Link from 'next/link';
import type { ReactNode } from 'react';
import { fmtDate, pkr, todayPk } from '../../../lib/format';
import { type HintId, hintProps } from '../../../lib/hints';
import type { Profile } from '../../../lib/learning';
import { apiClasses, apiGet, hasFeature, type Session } from '../../../lib/session';
import { Icon, type IconName } from '../../icons';
import { CountUp } from '../../motion-bits';
import type { Period } from '../academics/timetable/grid';
import type { Card as ReportCard } from '../results/report-card';

/** Dashboards for teachers, students and guardians (Figma, Dec 2026). Every figure is real data
 * from endpoints these roles can already read; a block with nothing to show says so plainly. */

type Lesson = {
  classId: string;
  className: string;
  day: number;
  periodId: string;
  subject: string;
  teacherUserId: string | null;
  teacher?: string | null;
  room: string | null;
};
type Tone = 'ok' | 'warn' | 'info' | 'danger' | 'plain';

const firstName = (name: string) => name.trim().split(/\s+/)[0] || name;
/** Monday = 1 ... Sunday = 7, in Pakistan. */
const weekdayPk = () => {
  const d = new Date(`${todayPk()}T00:00:00Z`).getUTCDay();
  return d === 0 ? 7 : d;
};
const hourPk = () =>
  Number(new Date().toLocaleString('en-GB', { hour: 'numeric', timeZone: 'Asia/Karachi' }));
const greeting = () => {
  const h = hourPk();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
};
const longDate = (opts: Intl.DateTimeFormatOptions = {}) =>
  new Date().toLocaleDateString('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'short',
    timeZone: 'Asia/Karachi',
    ...opts,
  });

// ---------- shared pieces ----------

function Head({
  school,
  place,
  title,
  sub,
  action,
}: {
  school: string;
  place: string;
  title: string;
  sub: ReactNode;
  action?: { href: string; label: string; icon: IconName; hint: HintId };
}) {
  return (
    <>
      {/* The red kicker over the title (Figma "Register" dashboards): today, then where you are. */}
      <p className="dash-kicker">
        <span>{longDate({ year: 'numeric' })}</span>
        <span>{school}</span>
        <span className="sr-only">{place}</span>
      </p>
      <section className="welcome">
        <div>
          <h1>{title}</h1>
          <p>{sub}</p>
        </div>
        {action && (
          <Link className="btn" href={action.href} {...hintProps(action.hint)}>
            <Icon name={action.icon} size={18} />
            {action.label}
          </Link>
        )}
      </section>
    </>
  );
}

function Kpis({ items }: { items: { label: string; value: string; note: string }[] }) {
  return (
    <dl className="dash-stats three">
      {items.map((k) => (
        <div key={k.label} className="kpi">
          <dt>{k.label}</dt>
          <dd>
            <CountUp>{k.value}</CountUp>
          </dd>
          <p>{k.note}</p>
        </div>
      ))}
    </dl>
  );
}

function Panel({ title, sub, children }: { title: string; sub?: string; children: ReactNode }) {
  return (
    <section className="card panel">
      <h2>{title}</h2>
      {sub && <p className="panel-sub">{sub}</p>}
      {children}
    </section>
  );
}

function Rows({
  rows,
  empty,
}: {
  rows: { key: string; title: ReactNode; note?: ReactNode; pill?: string; tone?: Tone }[];
  empty: string;
}) {
  if (rows.length === 0) return <p className="empty">{empty}</p>;
  return (
    <ul className="dash-list">
      {rows.map((r) => (
        <li key={r.key}>
          <span>
            {r.title}
            {r.note && <small>{r.note}</small>}
          </span>
          {r.pill && <span className={`pill ${r.tone ?? 'ok'}`}>{r.pill}</span>}
        </li>
      ))}
    </ul>
  );
}

// ---------- teacher ----------

export async function TeacherDashboard({ session }: { session: Session }) {
  const today = weekdayPk();
  const date = todayPk();
  const [view, periods, classes, homework, unread] = await Promise.all([
    apiGet<Lesson[]>(`/timetable/view?teacherUserId=${session.userId}`),
    apiGet<Period[]>('/timetable/periods'),
    apiClasses(),
    session.permissions.includes('homework:manage')
      ? apiGet<
          {
            id: string;
            title: string;
            className: string;
            subject: string;
            submitted: number;
            graded: number;
          }[]
        >('/homework')
      : null,
    apiGet<{ count: number }>('/messages/unread'),
  ]);
  const period = new Map((periods ?? []).map((p) => [p.id, p]));
  const classLabel = new Map((classes ?? []).map((c) => [c.id, c.name]));
  const lessons = (view ?? [])
    .filter((l) => l.day === today && l.teacherUserId === session.userId)
    .map((l) => ({ ...l, p: period.get(l.periodId) }))
    .sort((a, b) => (a.p?.startsAt ?? '').localeCompare(b.p?.startsAt ?? ''));
  const now = new Date().toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Karachi',
  });
  const next = lessons.find((l) => l.p && l.p.startsAt.slice(0, 5) > now);

  // Registers still open today, for the classes this teacher teaches today (one call per class).
  const todayClasses = [...new Set(lessons.map((l) => l.classId))];
  const sheets = session.permissions.includes('attendance:read')
    ? await Promise.all(
        todayClasses.map(async (id) => ({
          id,
          sheet: await apiGet<{ finalized: boolean; students: { status: string | null }[] }>(
            `/class-attendance/sheet?classId=${id}&date=${date}`,
          ),
        })),
      )
    : [];
  const toMark = sheets.filter(
    (x) => x.sheet && !x.sheet.finalized && x.sheet.students.some((st) => st.status === null),
  );
  const toReview = (homework ?? []).filter((h) => h.submitted > h.graded);
  const reviewCount = toReview.reduce((n, h) => n + h.submitted - h.graded, 0);
  const name = (id: string, fallback: string) => classLabel.get(id) ?? fallback;
  const hhmm = (t?: string) => t?.slice(0, 5) ?? '';

  return (
    <div className="stack dash">
      <Head
        school={session.institutionName ?? 'Your organization'}
        place="Teacher"
        title={`${greeting()}, ${firstName(session.displayName)}`}
        sub="A little planning. More room for teaching."
        action={
          session.permissions.includes('homework:manage')
            ? {
                href: '/academics/homework',
                label: 'Set homework',
                icon: 'plus',
                hint: 'dashboard.homework',
              }
            : undefined
        }
      />
      <Kpis
        items={[
          {
            label: 'Lessons today',
            value: String(lessons.length),
            note: next ? `Next lesson at ${hhmm(next.p?.startsAt)}` : 'No more lessons today',
          },
          {
            label: 'Attendance to mark',
            value: `${toMark.length} ${toMark.length === 1 ? 'class' : 'classes'}`,
            note:
              toMark.length === 0
                ? 'Every register is done'
                : toMark.map((x) => name(x.id, 'Class')).join(' and '),
          },
          {
            label: 'Work to review',
            value: String(reviewCount),
            note: `${toReview.length} homework ${toReview.length === 1 ? 'task' : 'tasks'}`,
          },
        ]}
      />
      <div className="dash-row">
        <Panel
          title="Your teaching day"
          sub={[
            new Date().toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'Asia/Karachi' }),
            session.campus?.name,
          ]
            .filter(Boolean)
            .join(' · ')}
        >
          {lessons.length === 0 ? (
            <p className="empty">No lessons on your timetable today.</p>
          ) : (
            <ul className="lessons">
              {lessons.map((l) => (
                <li key={`${l.periodId}-${l.classId}`} className={l === next ? 'next' : undefined}>
                  <strong>{l.subject}</strong>
                  {l.p && (
                    <span className={l === next ? 'pill ok' : 'pill plain'}>
                      {hhmm(l.p.startsAt)}–{hhmm(l.p.endsAt)}
                    </span>
                  )}
                  <small>
                    {[name(l.classId, l.className), l.room].filter(Boolean).join(' · ')}
                  </small>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel title="Before the bell" sub="The small things that keep today moving.">
          <Rows
            empty="Nothing waiting. Enjoy your lessons."
            rows={[
              ...toMark.map((x) => ({
                key: `att-${x.id}`,
                title: `${name(x.id, 'Class')} attendance`,
                note: `${x.sheet?.students.length ?? 0} ${x.sheet?.students.length === 1 ? 'student' : 'students'} · today’s register`,
                pill: 'To do',
                tone: 'warn' as Tone,
              })),
              ...toReview.slice(0, 4).map((h) => ({
                key: `hw-${h.id}`,
                title: h.title,
                note: `${h.submitted - h.graded} submissions to review · ${h.className}`,
                pill: 'Review',
                tone: 'warn' as Tone,
              })),
              ...((unread?.count ?? 0) > 0
                ? [
                    {
                      key: 'msgs',
                      title: <Link href="/messages">Messages</Link>,
                      note: `${unread?.count} unread`,
                      pill: 'Unread',
                      tone: 'info' as Tone,
                    },
                  ]
                : []),
            ]}
          />
          {toMark.length > 0 && session.permissions.includes('attendance:mark') && (
            <Link className="btn" href="/academics/attendance" {...hintProps('attendance.take')}>
              <Icon name="check" size={18} />
              Take attendance
            </Link>
          )}
        </Panel>
      </div>
    </div>
  );
}

// ---------- student ----------

type Homework = {
  id: string;
  title: string;
  dueOn: string;
  subject: string;
  className: string;
  studentUserId: string;
  status: 'pending' | 'submitted' | 'graded' | 'overdue';
};
const HW_PILL: Record<Homework['status'], [string, Tone]> = {
  pending: ['Open', 'warn'],
  overdue: ['Overdue', 'danger'],
  submitted: ['Submitted', 'ok'],
  graded: ['Marked', 'ok'],
};

export async function StudentDashboard({ session }: { session: Session }) {
  const today = weekdayPk();
  const [me, homework, quizzes, timetable] = await Promise.all([
    apiGet<Profile>('/learning/me'),
    apiGet<Homework[]>('/homework/mine'),
    apiGet<
      {
        id: string;
        title: string;
        course: string;
        status: string;
        closesAt: string | null;
        attemptsUsed: number;
      }[]
    >('/quizzes/mine'),
    apiGet<{ studentUserId: string; entries: Lesson[] }[]>('/me/timetable'),
  ]);
  const mine = timetable?.find((t) => t.studentUserId === session.userId) ?? timetable?.[0];
  const lessons = (mine?.entries ?? []).filter((e) => e.day === today);
  const cls = mine?.entries[0]?.className;
  const next = me?.recommended[0];
  const course = next && me?.courses.find((c) => c.name === next.course);
  const todo = [
    ...(homework ?? [])
      .filter((h) => h.status === 'pending' || h.status === 'overdue')
      .map((h) => ({
        key: `hw-${h.id}`,
        title: <Link href="/academics/homework">{h.title}</Link>,
        note: `Homework · ${h.subject} · Due ${fmtDate(h.dueOn)}`,
        pill: HW_PILL[h.status][0],
        tone: HW_PILL[h.status][1],
      })),
    ...(quizzes ?? [])
      .filter((q) => q.status === 'live' && q.attemptsUsed === 0)
      .map((q) => ({
        key: `qz-${q.id}`,
        title: <Link href="/quizzes">{q.title}</Link>,
        note: `Quiz · ${q.course}${q.closesAt ? ` · Due ${fmtDate(q.closesAt.slice(0, 10))}` : ''}`,
        pill: 'Start',
        tone: 'info' as Tone,
      })),
  ];
  const latest = me?.badges.earned[0];

  return (
    <div className="stack dash">
      <Head
        school={session.institutionName ?? 'Your organization'}
        place="Student"
        title={`A good day to learn, ${firstName(session.displayName)}`}
        sub={cls ?? 'Here’s what’s on today.'}
        action={
          me
            ? {
                href: '/learn',
                label: 'Continue learning',
                icon: 'arrow',
                hint: 'dashboard.continue_learning',
              }
            : undefined
        }
      />
      {hasFeature(session, 'phone_alerts') && (
        <p className="notice">
          Your organization is notified when Edura is used on a phone during class hours.
        </p>
      )}
      <Kpis
        items={
          me
            ? [
                {
                  label: 'Learning points',
                  value: me.points.total.toLocaleString('en-PK'),
                  note: `${me.points.thisWeek} earned this week`,
                },
                {
                  label: 'Your streak',
                  value: `${me.streak.days} ${me.streak.days === 1 ? 'day' : 'days'}`,
                  note: 'A little practice, every day',
                },
                {
                  label: 'Badges earned',
                  value: String(me.badges.earned.length),
                  note: latest ? `Latest: ${latest.name}` : 'Your first one is close',
                },
              ]
            : [
                {
                  label: 'Lessons today',
                  value: String(lessons.length),
                  note: lessons[0] ? `Starting with ${lessons[0].subject}` : 'No lessons today',
                },
                {
                  label: 'Things to finish',
                  value: String(todo.length),
                  note: todo.length ? 'Homework and quizzes' : 'All caught up',
                },
                {
                  label: 'Marked work',
                  value: String((homework ?? []).filter((h) => h.status === 'graded').length),
                  note: 'Homework your teachers have marked',
                },
              ]
        }
      />
      <div className="dash-row">
        <div className="stack">
          {me && (
            <Panel title="Your next small step">
              {next ? (
                <div className="next-step">
                  <span className="pill ok">{next.course}</span>
                  <h3>{next.title}</h3>
                  {course && (
                    <>
                      <p className="muted">
                        Lesson {Math.min(course.done + 1, course.total)} of {course.total} · Pick up
                        where you left off. You’re doing well.
                      </p>
                      <span
                        className="progress"
                        role="progressbar"
                        aria-label={`${course.name} progress`}
                        aria-valuenow={course.percent}
                        aria-valuemin={0}
                        aria-valuemax={100}
                      >
                        <span style={{ width: `${course.percent}%` }} />
                      </span>
                    </>
                  )}
                  <Link
                    className="btn"
                    href={`/learn/lesson/${next.id}`}
                    {...hintProps('dashboard.continue_lesson')}
                  >
                    <Icon name="arrow" size={18} />
                    Continue lesson
                  </Link>
                </div>
              ) : (
                <p className="empty">You’re all caught up. New lessons will appear here.</p>
              )}
            </Panel>
          )}
          <Panel title="Today’s lessons">
            <Rows
              empty="No lessons on your timetable today."
              rows={lessons.map((l) => ({
                key: l.periodId,
                title: l.subject,
                note: [l.teacher, l.room].filter(Boolean).join(' · ') || undefined,
              }))}
            />
          </Panel>
        </div>
        <div className="stack">
          <Panel title="A few things to finish">
            <Rows empty="Nothing due. Nicely done." rows={todo.slice(0, 6)} />
          </Panel>
          {me && (
            <Panel title="Keep going, at your pace">
              <Icon name="book" size={28} />
              <p>
                {me.streak.days > 1
                  ? `You practised on ${me.streak.days} class days in a row. Small steps add up.`
                  : 'A few minutes of practice today starts a new streak.'}
              </p>
              <Link
                className="btn secondary"
                href="/learn/pathways"
                {...hintProps('dashboard.pathway')}
              >
                <Icon name="arrow" size={16} />
                See your pathway
              </Link>
            </Panel>
          )}
        </div>
      </div>
    </div>
  );
}

// ---------- guardian ----------

const EVENT_PILL: Record<string, Tone> = {
  holiday: 'info',
  exam: 'warn',
  meeting: 'warn',
  deadline: 'danger',
};

export async function GuardianDashboard({
  session,
  child: picked,
}: {
  session: Session;
  child?: string;
}) {
  const [children, attendance, results, fees, homework, events] = await Promise.all([
    apiGet<{ userId: string; name: string }[]>('/me/students'),
    apiGet<{ studentUserId: string; present: number; late: number; percent: number | null }[]>(
      '/me/class-attendance',
    ),
    apiGet<(ReportCard & { studentUserId: string })[]>('/me/exam-results'),
    apiGet<
      {
        id: string;
        title: string;
        balanceMinor: number;
        dueOn: string | null;
        studentUserId: string;
        status: string;
      }[]
    >('/me/fees'),
    apiGet<Homework[]>('/homework/mine'),
    apiGet<
      {
        id: string;
        title: string;
        category: string;
        startsOn: string;
        description: string | null;
      }[]
    >(`/calendar?from=${todayPk()}`),
  ]);
  const kids = children ?? [];
  const child = kids.find((k) => k.userId === picked) ?? kids[0];
  if (!child) {
    return (
      <div className="stack dash">
        <Head
          school={session.institutionName ?? 'Your organization'}
          place="Guardian"
          title="Your child’s day"
          sub="No child is linked to your account yet. Ask the office to link them."
        />
      </div>
    );
  }
  const mine = <T extends { studentUserId: string }>(rows: T[] | null) =>
    (rows ?? []).filter((r) => r.studentUserId === child.userId);
  const att = mine(attendance)[0];
  const result = mine(results).at(-1);
  const due = mine(fees).filter((f) => f.balanceMinor > 0);
  const dueTotal = due.reduce((n, f) => n + f.balanceMinor, 0);
  const nextDue = due
    .map((f) => f.dueOn)
    .filter((d): d is string => !!d)
    .sort()[0];
  const hw = mine(homework);
  const cls = hw[0]?.className ?? result?.exam.className;
  const name = firstName(child.name);
  const HW: Record<Homework['status'], [string, Tone]> = {
    pending: ['Not submitted', 'warn'],
    overdue: ['Overdue', 'danger'],
    submitted: ['Submitted', 'ok'],
    graded: ['Marked', 'ok'],
  };

  return (
    <div className="stack dash">
      {kids.length > 1 && (
        <nav className="child-tabs" aria-label="Your children">
          {kids.map((k) => (
            <Link
              key={k.userId}
              href={`/dashboard?child=${k.userId}`}
              aria-current={k.userId === child.userId ? 'page' : undefined}
            >
              {k.name}
            </Link>
          ))}
        </nav>
      )}
      <Head
        school={session.institutionName ?? 'Your organization'}
        place="Guardian"
        title={`${name}’s day`}
        sub="Stay close to the little things that matter."
        action={{
          href: '/messages',
          label: 'Message a teacher',
          icon: 'chat',
          hint: 'dashboard.message_teacher',
        }}
      />
      <Kpis
        items={[
          {
            label: 'Attendance',
            value: att?.percent == null ? 'Not marked' : `${att.percent}%`,
            note: att?.percent == null ? 'No days marked yet' : 'Of the days marked this year',
          },
          {
            label: 'Latest result',
            value: result ? `${result.result.percent}%` : 'None yet',
            note: result
              ? `${result.exam.name} · Grade ${result.result.grade}`
              : 'Shown once published',
          },
          {
            label: 'Fees due',
            value: pkr(dueTotal),
            note: nextDue ? `Due ${fmtDate(nextDue)}` : 'Nothing outstanding',
          },
        ]}
      />
      <div className="dash-row">
        <div className="stack">
          <Panel title="What’s happening in class" sub={cls}>
            <Rows
              empty="No homework set yet."
              rows={hw.slice(0, 5).map((h) => ({
                key: h.id,
                title: h.title,
                note: `${h.subject} · Due ${fmtDate(h.dueOn)}`,
                pill: HW[h.status][0],
                tone: HW[h.status][1],
              }))}
            />
          </Panel>
          {result && (
            <Panel title="Latest results" sub={`${result.exam.name} · ${result.exam.sessionName}`}>
              <Rows
                empty="No marks yet."
                rows={result.subjects.map((s) => {
                  const m = result.result.marks[s.id];
                  return {
                    key: s.id,
                    title: s.name,
                    note: m?.absent ? 'Absent' : `${m?.marks ?? '—'} of ${s.maxMarks}`,
                    pill:
                      m && !m.absent && m.marks !== null
                        ? `${Math.round((100 * m.marks) / s.maxMarks)}%`
                        : undefined,
                  };
                })}
              />
            </Panel>
          )}
        </div>
        <Panel title="From the organization">
          <Rows
            empty="Nothing new from the organization."
            rows={(events ?? []).slice(0, 4).map((e) => ({
              key: e.id,
              title: e.title,
              note: fmtDate(e.startsOn),
              pill: e.category[0].toUpperCase() + e.category.slice(1),
              tone: EVENT_PILL[e.category] ?? 'info',
            }))}
          />
          <Link className="btn secondary" href="/messages" {...hintProps('dashboard.messages')}>
            <Icon name="chat" size={16} />
            Open messages
          </Link>
        </Panel>
      </div>
    </div>
  );
}
