import { apiGet, requirePermission } from '../../../../lib/session';
import { PageHead, Table } from '../../ui';

export const metadata = { title: 'Audit Log' };

interface A {
  id: string;
  at: string;
  actor: string | null;
  action: string;
  entityType: string | null;
  entityId: string | null;
  meta: Record<string, unknown> | null;
  campus: { id: string; name: string } | null;
}

export default async function Audit({
  searchParams,
}: {
  searchParams: Promise<{ action?: string; entityType?: string }>;
}) {
  await requirePermission('audit:read');
  const sp = await searchParams;
  const q = new URLSearchParams({
    limit: '200',
    ...(sp.action ? { action: sp.action } : {}),
    ...(sp.entityType ? { entityType: sp.entityType } : {}),
  });
  const rows = (await apiGet<A[]>(`/audit?${q}`)) ?? [];
  return (
    <div className="stack">
      <PageHead
        title="Audit Log"
        sub="Who did what, and when. This log is read-only: nobody, including administrators, can edit or delete it."
      />
      <form method="get" className="inline-form form card card-body">
        <label>
          Action starts with
          <input name="action" defaultValue={sp.action} placeholder="e.g. finance." />
        </label>
        <label>
          Record type
          <input name="entityType" defaultValue={sp.entityType} placeholder="e.g. fee_voucher" />
        </label>
        <button className="btn" type="submit">
          Filter
        </button>
      </form>
      <Table
        rows={rows}
        id={(r) => r.id}
        empty="No matching activity."
        cols={[
          {
            h: 'When',
            r: (r) => new Date(r.at).toLocaleString('en-GB', { timeZone: 'Asia/Karachi' }),
          },
          { h: 'Who', r: (r) => r.actor ?? 'System' },
          { h: 'Campus', r: (r) => r.campus?.name ?? 'Organization' },
          { h: 'Action', r: (r) => r.action },
          {
            h: 'Record',
            r: (r) => [r.entityType, r.entityId?.slice(-8)].filter(Boolean).join(' '),
          },
          { h: 'Details', r: (r) => (r.meta ? <code>{JSON.stringify(r.meta)}</code> : '') },
        ]}
      />
    </div>
  );
}
