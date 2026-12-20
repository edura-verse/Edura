import Link from 'next/link';
import { fmtDateTime } from '../../../../lib/format';
import { apiGet } from '../../../../lib/session';
import { ActionButton, DataForm } from '../../kit';
import { ModalButton } from '../../modal-button';
import { PageHead, Pill, Table } from '../../ui';
import { pickItems, places } from '../data';
import { inventoryPage, PAGE_SIZE, type Paged, qs } from '../guard';
import { InventoryTabs, Pager } from '../tabs';

export const metadata = { title: 'Write-offs' };

interface W {
  id: string;
  targetKind: 'stock' | 'asset';
  status: string;
  reason: string;
  qty: number | null;
  item: string | null;
  location: string | null;
  assetId: string | null;
  tagNo: string | null;
  requestedBy: string;
  createdAt: string;
}
const TONE: Record<string, 'ok' | 'warn' | 'danger' | undefined> = {
  pending: 'warn',
  approved: 'ok',
  rejected: 'danger',
};

export default async function WriteOffs({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; page?: string }>;
}) {
  const s = await inventoryPage();
  const sp = await searchParams;
  const page = Math.max(1, Number(sp.page) || 1);
  const [list, items, locs] = await Promise.all([
    apiGet<Paged<W>>(
      `/inventory/write-offs${qs({ status: sp.status, page, pageSize: PAGE_SIZE })}`,
    ),
    s.canManage ? pickItems('consumable') : Promise.resolve([]),
    s.canManage ? places() : Promise.resolve([]),
  ]);
  return (
    <div className="stack">
      <PageHead
        title="Write-offs"
        sub="Stock that was lost, damaged or expired, and assets being disposed of. Nothing changes until it is approved in Approvals."
        actions={
          s.canManage ? (
            <ModalButton label="Write off stock" title="Write off stock">
              <DataForm
                endpoint="/inventory/write-offs"
                submit="Send for approval"
                done="Sent for approval. The stock changes only once it is approved."
                extra={{ targetKind: 'stock' }}
                fields={[
                  {
                    name: 'itemId',
                    label: 'Item',
                    type: 'select',
                    required: true,
                    options: items.map((i) => ({ value: i.id, label: i.name })),
                  },
                  {
                    name: 'locationId',
                    label: 'Place',
                    type: 'select',
                    required: true,
                    options: locs.map((l) => ({ value: l.id, label: l.name })),
                  },
                  {
                    name: 'qty',
                    label: 'Quantity',
                    type: 'number',
                    required: true,
                    min: 1,
                    defaultValue: 1,
                  },
                  {
                    name: 'reason',
                    label: 'Why',
                    type: 'textarea',
                    required: true,
                    maxLength: 500,
                  },
                ]}
              />
            </ModalButton>
          ) : undefined
        }
      />
      <InventoryTabs current="/inventory/write-offs" />
      <p className="row">
        {[
          ['', 'All'],
          ['pending', 'Waiting'],
          ['approved', 'Approved'],
          ['rejected', 'Not approved'],
        ].map(([v, l]) => (
          <Link
            key={v}
            className="pill-link"
            href={v ? `?status=${v}` : '?'}
            aria-current={(sp.status ?? '') === v ? 'true' : undefined}
          >
            {l}
          </Link>
        ))}
      </p>
      <p className="muted">
        Decisions are made on the <Link href="/admin/approvals">Approvals</Link> page.
      </p>
      {list ? (
        <>
          <Table
            title="Write-offs"
            rows={list.rows}
            id={(r) => r.id}
            empty="No write-offs."
            cols={[
              {
                h: 'What',
                r: (r) =>
                  r.targetKind === 'asset' ? (
                    <Link href={`/inventory/assets/${r.assetId}`}>Dispose of asset {r.tagNo}</Link>
                  ) : (
                    `${r.qty} × ${r.item} at ${r.location}`
                  ),
              },
              { h: 'Why', r: (r) => r.reason },
              { h: 'By', r: (r) => `${r.requestedBy}, ${fmtDateTime(r.createdAt)}` },
              { h: 'Status', r: (r) => <Pill tone={TONE[r.status]}>{r.status}</Pill> },
              {
                h: '',
                right: true,
                r: (r) =>
                  s.canManage && r.status === 'pending' ? (
                    <ActionButton
                      label="Withdraw"
                      endpoint={`/inventory/write-offs/${r.id}/cancel`}
                      confirm="Withdraw this request?"
                    />
                  ) : null,
              },
            ]}
          />
          <Pager
            base="/inventory/write-offs"
            page={page}
            total={list.total}
            size={PAGE_SIZE}
            params={{ status: sp.status }}
          />
        </>
      ) : (
        <p className="alert" role="alert">
          Write-offs could not be loaded. Please try again.
        </p>
      )}
    </div>
  );
}
