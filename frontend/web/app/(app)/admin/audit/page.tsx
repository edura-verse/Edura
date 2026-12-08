import Link from 'next/link';
import { apiGet, requirePermission } from '../../../../lib/session';
import { PageHead, Table } from '../../ui';

export const metadata = { title: 'Audit Log' };

interface Row {
  id: string;
  at: string;
  text: string;
  campus: { id: string; name: string } | null;
}
interface Log {
  rows: Row[];
  next: string | null;
  areas: { key: string; label: string }[];
  actors: { id: string; name: string }[];
}
type SP = { area?: string; actor?: string; from?: string; to?: string; before?: string };

const when = (at: string) =>
  new Date(at).toLocaleString('en-GB', {
    timeZone: 'Asia/Karachi',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

export default async function Audit({ searchParams }: { searchParams: Promise<SP> }) {
  await requirePermission('audit:read');
  const sp = await searchParams;
  // The filters the person chose; kept on the "Older entries" link.
  const keep = Object.fromEntries(
    Object.entries({ area: sp.area, actor: sp.actor, from: sp.from, to: sp.to }).filter(
      ([, v]) => v,
    ),
  ) as Record<string, string>;
  const log = await apiGet<Log>(
    `/audit/log?${new URLSearchParams({ limit: '100', ...keep, ...(sp.before ? { before: sp.before } : {}) })}`,
  );
  return (
    <div className="stack">
      <PageHead
        title="Audit Log"
        sub="Everything that changed, who changed it and when, in plain words. Nobody, including administrators, can edit or delete this log."
      />
      <form method="get" className="inline-form form card card-body">
        <label>
          Area
          <select name="area" defaultValue={sp.area ?? ''}>
            <option value="">All areas</option>
            {log?.areas.map((a) => (
              <option key={a.key} value={a.key}>
                {a.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Person
          <select name="actor" defaultValue={sp.actor ?? ''}>
            <option value="">Everyone</option>
            {log?.actors.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          From
          <input type="date" name="from" defaultValue={sp.from} />
        </label>
        <label>
          To
          <input type="date" name="to" defaultValue={sp.to} />
        </label>
        <button className="btn" type="submit">
          Show
        </button>
        {Object.keys(keep).length > 0 && <Link href="/admin/audit">Clear</Link>}
      </form>
      <Table
        rows={log?.rows ?? []}
        id={(r) => r.id}
        empty="Nothing matches these filters."
        cols={[
          { h: 'When', r: (r) => when(r.at) },
          { h: 'What happened', r: (r) => r.text },
          { h: 'Campus', r: (r) => r.campus?.name ?? 'Whole organization' },
        ]}
      />
      {log?.next && (
        <Link
          className="btn secondary"
          href={`/admin/audit?${new URLSearchParams({ ...keep, before: log.next })}`}
        >
          Older entries
        </Link>
      )}
    </div>
  );
}
