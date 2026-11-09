import { fmtDate, todayPk } from '../../../../lib/format';
import { apiGet, requireSession } from '../../../../lib/session';
import { ActionButton, DataForm } from '../../kit';
import { PageHead, Pill, Table } from '../../ui';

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

export default async function CalendarPage({
  searchParams,
}: {
  searchParams: Promise<{ category?: string }>;
}) {
  const s = await requireSession();
  const { category } = await searchParams;
  const manage = s.permissions.includes('academics:manage');
  const all = (await apiGet<Ev[]>('/calendar')) ?? [];
  const events = category ? all.filter((e) => e.category === category) : all;
  const today = todayPk();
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
            : 'Upcoming school events.'
        }
      />
      <div className="seg-row">
        <a className="pill-link" aria-current={!category} href="/academics/calendar">
          All
        </a>
        {CATS.map((c) => (
          <a
            key={c}
            className="pill-link"
            aria-current={category === c}
            href={`/academics/calendar?category=${c}`}
          >
            {c}
          </a>
        ))}
      </div>
      <h2>Upcoming</h2>
      <Table rows={upcoming} id={(e) => e.id} empty="No upcoming events." cols={cols()} />
      {past.length > 0 && (
        <>
          <h2>Past</h2>
          <Table rows={past} id={(e) => e.id} empty="" cols={cols()} />
        </>
      )}
      {manage && (
        <>
          <h2>New event</h2>
          <DataForm
            endpoint="/calendar"
            campus="shared"
            submit="Save event"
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
              { name: 'description', label: 'Description', type: 'textarea', maxLength: 2000 },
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
        </>
      )}
    </div>
  );
}
