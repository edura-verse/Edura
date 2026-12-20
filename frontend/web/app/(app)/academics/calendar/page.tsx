import Link from 'next/link';
import { fmtDate, todayPk } from '../../../../lib/format';
import { apiGet, requireSession } from '../../../../lib/session';
import { Icon } from '../../../icons';
import { ActionButton, DataForm } from '../../kit';
import { ModalButton } from '../../modal-button';
import { PageHead, Pill, Table } from '../../ui';
import { MonthPicker } from './month-picker';

export const metadata = { title: 'Calendar' };

interface Ev {
  id: string;
  title: string;
  category: string;
  startsOn: string;
  endsOn: string;
  description: string | null;
  audience: string[];
  status: string;
}
const CATS = ['event', 'holiday', 'exam', 'meeting', 'deadline', 'other'];
const WEEK = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const DAY = 86_400_000;
const iso = (d: Date) => d.toISOString().slice(0, 10);

/** The days shown for a month: whole weeks, Monday first. */
function monthGrid(month: string) {
  const [y, m] = month.split('-').map(Number);
  const first = Date.UTC(y, m - 1, 1);
  const lead = (new Date(first).getUTCDay() + 6) % 7;
  const len = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const weeks = Math.ceil((lead + len) / 7);
  return Array.from({ length: weeks * 7 }, (_, i) => iso(new Date(first + (i - lead) * DAY)));
}
const shiftMonth = (month: string, n: number) => {
  const [y, m] = month.split('-').map(Number);
  return iso(new Date(Date.UTC(y, m - 1 + n, 1))).slice(0, 7);
};

export default async function CalendarPage({
  searchParams,
}: {
  searchParams: Promise<{ category?: string; month?: string; event?: string }>;
}) {
  const s = await requireSession();
  const { category, month: m, event: eventId } = await searchParams;
  const manage = s.permissions.includes('academics:manage');
  const all = (await apiGet<Ev[]>('/calendar')) ?? [];
  const events = category ? all.filter((e) => e.category === category) : all;
  const today = todayPk();
  // ?event=<id> (a notification's link): open that event's month, outline it and show its details.
  const focus = eventId ? all.find((e) => e.id === eventId) : undefined;
  const month =
    m && /^\d{4}-(0[1-9]|1[0-2])$/.test(m) ? m : (focus?.startsOn.slice(0, 7) ?? today.slice(0, 7));
  const days = monthGrid(month);
  const href = (q: { month?: string; category?: string }) => {
    const p = new URLSearchParams();
    if (q.month && q.month !== today.slice(0, 7)) p.set('month', q.month);
    if (q.category) p.set('category', q.category);
    return `/academics/calendar${p.size ? `?${p}` : ''}`;
  };
  const title = new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-GB', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
  const upcoming = events.filter((e) => e.endsOn >= today);
  const past = events.filter((e) => e.endsOn < today).reverse();
  const cols = () => [
    {
      h: 'When',
      r: (e: Ev) =>
        e.startsOn === e.endsOn
          ? fmtDate(e.startsOn)
          : `${fmtDate(e.startsOn)} to ${fmtDate(e.endsOn)}`,
    },
    {
      h: 'Event',
      r: (e: Ev) => (
        <span className="cell-stack">
          {e.title}
          {e.description && <small>{e.description}</small>}
        </span>
      ),
    },
    { h: 'Category', r: (e: Ev) => <Pill>{e.category}</Pill> },
    ...(manage
      ? [
          { h: 'For', r: (e: Ev) => e.audience.join(', ') },
          {
            h: 'Status',
            r: (e: Ev) => <Pill tone={e.status === 'published' ? 'ok' : 'warn'}>{e.status}</Pill>,
          },
          {
            h: '',
            right: true,
            r: (e: Ev) => (
              <>
                <ActionButton
                  label={e.status === 'published' ? 'Unpublish' : 'Publish'}
                  endpoint={`/calendar/${e.id}/${e.status === 'published' ? 'unpublish' : 'publish'}`}
                />{' '}
                <ActionButton
                  label="Delete"
                  tone="danger"
                  method="DELETE"
                  endpoint={`/calendar/${e.id}`}
                  confirm={`Delete “${e.title}”?`}
                />
              </>
            ),
          },
        ]
      : []),
  ];
  return (
    <div className="stack">
      <PageHead
        title="Calendar"
        sub={
          manage
            ? 'Create events, keep them as drafts, and publish them to the right people.'
            : 'Upcoming events.'
        }
        actions={
          manage ? (
            <ModalButton label="Add event" title="Add an event">
              <DataForm
                endpoint="/calendar"
                campus="shared"
                submit="Save event"
                done="Event saved."
                fields={[
                  { name: 'title', label: 'Title', required: true, maxLength: 100 },
                  {
                    name: 'category',
                    label: 'Category',
                    type: 'select',
                    required: true,
                    defaultValue: 'event',
                    options: CATS.map((c) => ({ value: c, label: c })),
                  },
                  { name: 'startsOn', label: 'Starts', type: 'date', required: true },
                  { name: 'endsOn', label: 'Ends', type: 'date', required: true },
                  {
                    name: 'description',
                    label: 'Description',
                    type: 'textarea',
                    maxLength: 2000,
                  },
                  {
                    name: 'audience',
                    label: 'Visible to',
                    type: 'checks',
                    defaultValue: ['staff', 'students', 'guardians'],
                    options: [
                      { value: 'staff', label: 'Staff' },
                      { value: 'students', label: 'Students' },
                      { value: 'guardians', label: 'Guardians' },
                    ],
                  },
                  {
                    name: 'publish',
                    label: 'Publish now (otherwise saved as a draft)',
                    type: 'checkbox',
                  },
                ]}
              />
            </ModalButton>
          ) : undefined
        }
      />
      {eventId &&
        (focus ? (
          <section className="card cal-focus" aria-labelledby="cal-focus-title">
            <header>
              <p className="eyebrow">
                <i className={`cal-dot cat-${focus.category}`} aria-hidden="true" />
                {focus.category}
              </p>
              <h2 id="cal-focus-title">{focus.title}</h2>
            </header>
            <div className="card-body">
              <p className="cal-focus-when">
                <Icon name="calendar" size={18} />
                {focus.startsOn === focus.endsOn
                  ? fmtDate(focus.startsOn)
                  : `${fmtDate(focus.startsOn)} to ${fmtDate(focus.endsOn)}`}
              </p>
              {focus.description && <p className="cal-focus-about">{focus.description}</p>}
              <p className="muted">
                For {focus.audience.map((a) => (a === 'guardians' ? 'parents' : a)).join(', ')}
              </p>
              <div className="row">
                <Link className="btn secondary small" href={href({ month, category })}>
                  Close
                </Link>
              </div>
            </div>
          </section>
        ) : (
          <p className="empty-state card">
            That event is no longer on the calendar: it was removed or unpublished.
          </p>
        ))}
      <section className="cal card">
        <div className="cal-bar">
          <div className="cal-nav">
            <Link
              className="icon-btn"
              href={href({ month: shiftMonth(month, -1), category })}
              aria-label="Previous month"
            >
              <span className="flip">
                <Icon name="arrow" size={18} />
              </span>
            </Link>
            <Link
              className="icon-btn"
              href={href({ month: shiftMonth(month, 1), category })}
              aria-label="Next month"
            >
              <Icon name="arrow" size={18} />
            </Link>
            <h2 className="sr-only">{title}</h2>
            <MonthPicker month={month} category={category} />
            {month !== today.slice(0, 7) && (
              <Link className="btn secondary small" href={href({ category })}>
                Today
              </Link>
            )}
          </div>
          <nav className="cal-cats" aria-label="Category">
            <Link className="pill-link" aria-current={!category} href={href({ month })}>
              All
            </Link>
            {CATS.map((c) => (
              <Link
                key={c}
                className={`pill-link cat-${c}`}
                aria-current={category === c}
                href={href({ month, category: c })}
              >
                <i aria-hidden="true" /> {c}
              </Link>
            ))}
          </nav>
        </div>
        <div className="cal-grid">
          {WEEK.map((w) => (
            <div key={w} className="cal-wd" aria-hidden="true">
              {w}
            </div>
          ))}
          {days.map((d) => {
            const on = events.filter((e) => e.startsOn <= d && e.endsOn >= d);
            const cls = ['cal-day', d.slice(0, 7) !== month && 'out', d === today && 'today']
              .filter(Boolean)
              .join(' ');
            return (
              <div key={d} className={cls}>
                <time className="cal-num" dateTime={d} title={fmtDate(d)}>
                  {Number(d.slice(8))}
                </time>
                {on.slice(0, 3).map((e) => (
                  <span
                    key={e.id}
                    className={`cal-chip cat-${e.category}${e.status === 'published' ? '' : ' draft'}${e.id === focus?.id ? ' focus' : ''}`}
                    title={`${e.title}${e.description ? ` — ${e.description}` : ''}${e.status === 'published' ? '' : ' (draft)'}`}
                  >
                    {e.title}
                  </span>
                ))}
                {on.length > 3 && <span className="cal-more">+{on.length - 3} more</span>}
              </div>
            );
          })}
        </div>
      </section>
      <Table
        title="Upcoming"
        unit={['event', 'events']}
        rows={upcoming}
        id={(e) => e.id}
        empty="No upcoming events."
        cols={cols()}
      />
      {past.length > 0 && (
        <Table
          title="Past"
          unit={['event', 'events']}
          rows={past}
          id={(e) => e.id}
          empty=""
          cols={cols()}
        />
      )}
    </div>
  );
}
