import { todayPk } from '../../../../lib/format';
import { apiGet, can, requirePermission } from '../../../../lib/session';
import { DateInput } from '../../../date-input';
import { ActionButton } from '../../kit';
import { PageHead, Pill, Table } from '../../ui';

export const metadata = { title: 'Phones on Campus' };

interface Row {
  id: string;
  name: string;
  className: string | null;
  firstSeen: string;
  lastSeen: string;
  count: number;
  evidence: string[];
  hasDevice: boolean;
  status: 'seen' | 'alerted' | 'collected' | 'school_device';
}

const STATUS: Record<Row['status'], { label: string; tone?: 'ok' | 'warn' | 'danger' }> = {
  seen: { label: 'Seen, no alert' },
  alerted: { label: 'Alert', tone: 'danger' },
  collected: { label: 'Phone collected', tone: 'ok' },
  school_device: { label: 'Organization device', tone: 'ok' },
};

/** Spec 2026-12-05 part B: Edura used on a phone or tablet in school hours. */
export default async function PhonesPage({
  searchParams,
}: {
  searchParams: Promise<{ date?: string }>;
}) {
  const s = await requirePermission('attendance:mark');
  const admin = can(s, 'academics:manage');
  const date = (await searchParams).date ?? todayPk();
  const rows = (await apiGet<Row[]>(`/phones?date=${date}`)) ?? [];
  const t = (iso: string) =>
    new Date(iso).toLocaleTimeString('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'Asia/Karachi',
    });
  return (
    <div className="stack">
      <PageHead
        title="Phones on Campus"
        sub={
          admin
            ? 'Students who used Edura on a phone or tablet during class hours while marked present or on campus.'
            : 'Students of your class who used Edura on a phone or tablet during class hours.'
        }
      />
      <form method="get" className="inline-form form card card-body">
        <label>
          Date
          <DateInput name="date" defaultValue={date} />
        </label>
        <button className="btn" type="submit">
          Show
        </button>
      </form>
      <Table
        rows={rows}
        id={(r) => r.id}
        empty="No phone use seen on this day."
        cols={[
          { h: 'Student', r: (r) => r.name },
          { h: 'Class', r: (r) => r.className ?? '—' },
          { h: 'First seen', r: (r) => t(r.firstSeen) },
          { h: 'Last seen', r: (r) => `${t(r.lastSeen)} (${r.count}×)` },
          { h: 'Evidence', r: (r) => r.evidence.join('; ') },
          {
            h: 'Status',
            r: (r) => <Pill tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Pill>,
          },
          {
            h: '',
            r: (r) =>
              r.status === 'alerted' || r.status === 'seen' ? (
                <div className="row">
                  <ActionButton label="Phone collected" endpoint={`/phones/${r.id}/collected`} />
                  {admin && r.hasDevice && (
                    <ActionButton
                      label="Organization device"
                      endpoint={`/phones/${r.id}/school-device`}
                      confirm="Mark this device as the organization's? Edura will ignore it from now on."
                    />
                  )}
                </div>
              ) : null,
          },
        ]}
      />
    </div>
  );
}
