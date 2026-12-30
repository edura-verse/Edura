import { fmtDate, todayPk } from '../../../../../lib/format';
import { apiGet, requirePermission } from '../../../../../lib/session';
import { DateInput } from '../../../../date-input';
import { PageHead, Table } from '../../../ui';
import { daysText } from '../../hr-ui';

export const metadata = { title: 'Leave Reports' };

interface Absence {
  userId: string;
  name: string;
  paidDays: number;
  unpaidDays: number;
  absentDays: number;
}
interface Balance {
  userId: string;
  name: string;
  typeName: string;
  entitled: number;
  taken: number;
  balance: number;
}

export default async function LeaveReport({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string; year?: string }>;
}) {
  await requirePermission('hr:read');
  const f = await searchParams;
  const today = todayPk();
  const isDay = (v?: string) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);
  const from = isDay(f.from) ?? `${today.slice(0, 7)}-01`;
  const to = isDay(f.to) ?? today;
  const year = /^\d{4}$/.test(f.year ?? '') ? Number(f.year) : Number(today.slice(0, 4));
  const [absence, balances] = await Promise.all([
    apiGet<Absence[]>(`/leave/report?from=${from}&to=${[from, to].sort().at(-1)}`),
    apiGet<Balance[]>(`/leave/balances?year=${year}`),
  ]);
  return (
    <div className="stack">
      <PageHead
        title="Leave Reports"
        sub="Absence in a date range, and everyone's leave balance for a year."
      />
      <form method="get" className="inline-form form card card-body">
        <label>
          From
          <DateInput name="from" defaultValue={from} />
        </label>
        <label>
          To
          <DateInput name="to" defaultValue={to} />
        </label>
        <label>
          Balance year
          <input type="number" name="year" min={2000} max={2100} defaultValue={year} />
        </label>
        <button className="btn secondary" type="submit">
          Show
        </button>
      </form>
      <h2>
        Absence, {fmtDate(from)} to {fmtDate(to)}
      </h2>
      <Table
        rows={absence ?? []}
        id={(a) => a.userId}
        empty="Nobody was on leave or marked absent in this period."
        cols={[
          { h: 'Person', r: (a) => a.name },
          { h: 'Paid leave', r: (a) => daysText(a.paidDays) },
          { h: 'Unpaid leave', r: (a) => daysText(a.unpaidDays) },
          { h: 'Marked absent', r: (a) => daysText(a.absentDays) },
        ]}
      />
      <h2>Leave balances for {year}</h2>
      <Table
        rows={balances ?? []}
        id={(b) => `${b.userId}-${b.typeName}`}
        empty="No leave types with a yearly limit are set up."
        cols={[
          { h: 'Person', r: (b) => b.name },
          { h: 'Leave type', r: (b) => b.typeName },
          { h: 'Entitled', r: (b) => daysText(b.entitled) },
          { h: 'Taken', r: (b) => daysText(b.taken) },
          { h: 'Left', r: (b) => daysText(b.balance) },
        ]}
      />
    </div>
  );
}
