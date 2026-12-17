import Link from 'next/link';
import { notFound } from 'next/navigation';
import { fmtDate, fmtDateTime, pkr } from '../../../../../lib/format';
import { apiGet } from '../../../../../lib/session';
import { DataForm } from '../../../kit';
import { ModalButton } from '../../../modal-button';
import { PageHead, Pill, Table } from '../../../ui';
import { places, suppliers } from '../../data';
import { inventoryPage } from '../../guard';
import { ASSET_LABEL, ASSET_TONE } from '../../po-labels';
import { InventoryTabs } from '../../tabs';

export const metadata = { title: 'Asset' };

interface Detail {
  id: string;
  tagNo: string;
  item: string;
  itemId: string;
  serialNo: string | null;
  status: string;
  purchaseDate: string;
  purchaseCostMinor: number;
  usefulLifeMonths: number | null;
  salvageMinor: number;
  location: string | null;
  assignee: string | null;
  assigneeKind: string | null;
  notes: string | null;
  disposalReason: string | null;
  depreciation: {
    monthsUsed: number;
    monthlyMinor: number;
    accumulatedMinor: number;
    bookValueMinor: number;
    fullyDepreciated: boolean;
  };
  assignments: {
    id: string;
    toKind: string;
    to: string | null;
    assignedBy: string;
    assignedAt: string;
    note: string | null;
    returnedAt: string | null;
    condition: string | null;
  }[];
  maintenance: {
    id: string;
    kind: string;
    description: string;
    supplier: string | null;
    costMinor: number | null;
    openedAt: string;
    closedAt: string | null;
    outcome: string | null;
  }[];
  events: { action: string; by: string | null; at: string }[];
}
type Holder = { id: string; name: string };

export default async function AssetPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await inventoryPage();
  const { id } = await params;
  const a = await apiGet<Detail>(`/inventory/assets/${id}`);
  if (!a) notFound();
  const m = s.canManage;
  const inStore = a.status === 'in_store';
  const [staff, rooms, classes] =
    m && inStore
      ? await Promise.all([
          apiGet<Holder[]>('/inventory/holders?kind=staff'),
          apiGet<Holder[]>('/inventory/holders?kind=room'),
          apiGet<Holder[]>('/inventory/holders?kind=class'),
        ])
      : [null, null, null];
  const locs = m ? await places() : [];
  const sup = m ? await suppliers() : [];
  const assign = (kind: 'staff' | 'room' | 'class', label: string, list: Holder[] | null) => (
    <ModalButton key={kind} label={label} title={label} className="btn secondary" icon={null}>
      <DataForm
        endpoint={`/inventory/assets/${id}/assign`}
        submit="Assign"
        extra={{ toKind: kind }}
        fields={[
          {
            name: 'toId',
            label: kind === 'staff' ? 'Staff member' : kind === 'room' ? 'Room' : 'Class',
            type: 'select',
            required: true,
            options: (list ?? []).map((h) => ({ value: h.id, label: h.name })),
          },
          { name: 'note', label: 'Note', maxLength: 300 },
        ]}
      />
    </ModalButton>
  );
  return (
    <div className="stack">
      <PageHead
        title={a.tagNo}
        sub={`${a.item}${a.serialNo ? ` · serial ${a.serialNo}` : ''}`}
        actions={
          m && inStore ? (
            <>
              {assign('staff', 'Assign to staff', staff)}
              {assign('room', 'Assign to room', rooms)}
              {assign('class', 'Assign to class', classes)}
            </>
          ) : undefined
        }
      />
      <InventoryTabs current="/inventory/assets" />
      <p className="row">
        <Pill tone={ASSET_TONE[a.status]}>{ASSET_LABEL[a.status] ?? a.status}</Pill>
        {a.assignee ? (
          <span>
            Held by <strong>{a.assignee}</strong> ({a.assigneeKind})
          </span>
        ) : a.location ? (
          <span>Kept at {a.location}</span>
        ) : null}
      </p>
      {m && (a.status === 'assigned' || (a.status === 'under_maintenance' && a.assignee)) && (
        <ModalButton
          label="Take it back"
          title="Return this asset"
          className="btn secondary"
          icon={null}
        >
          <DataForm
            endpoint={`/inventory/assets/${id}/return`}
            submit="Mark returned"
            fields={[
              {
                name: 'condition',
                label: 'Condition',
                type: 'select',
                required: true,
                defaultValue: 'good',
                options: [
                  { value: 'good', label: 'Good' },
                  { value: 'fair', label: 'Fair' },
                  { value: 'damaged', label: 'Damaged' },
                ],
              },
              {
                name: 'locationId',
                label: 'Put back at',
                type: 'select',
                options: locs.map((l) => ({ value: l.id, label: l.name })),
              },
              { name: 'note', label: 'Note', maxLength: 300 },
            ]}
          />
        </ModalButton>
      )}
      <h2>Value</h2>
      <dl className="detail-grid">
        <div>
          <dt>Bought</dt>
          <dd>
            {fmtDate(a.purchaseDate)} for {pkr(a.purchaseCostMinor)}
          </dd>
        </div>
        <div>
          <dt>Depreciation</dt>
          <dd>
            {a.usefulLifeMonths
              ? `${pkr(a.depreciation.monthlyMinor)} a month over ${a.usefulLifeMonths} months (salvage ${pkr(a.salvageMinor)})`
              : 'Not depreciated'}
          </dd>
        </div>
        <div>
          <dt>Months used</dt>
          <dd>{a.depreciation.monthsUsed}</dd>
        </div>
        <div>
          <dt>Written down so far</dt>
          <dd>{pkr(a.depreciation.accumulatedMinor)}</dd>
        </div>
        <div>
          <dt>Book value today</dt>
          <dd>
            <strong>{a.status === 'disposed' ? '—' : pkr(a.depreciation.bookValueMinor)}</strong>
          </dd>
        </div>
      </dl>
      {a.status === 'disposed' && <p className="notice">Disposed: {a.disposalReason}</p>}
      {m && a.status !== 'disposed' && (
        <div className="row">
          {(a.status === 'in_store' || a.status === 'assigned') && (
            <ModalButton
              label="Send for repair or service"
              title="Start maintenance"
              className="btn secondary"
              icon={null}
            >
              <DataForm
                endpoint={`/inventory/assets/${id}/maintenance`}
                submit="Start"
                fields={[
                  {
                    name: 'kind',
                    label: 'Kind',
                    type: 'select',
                    required: true,
                    defaultValue: 'repair',
                    options: [
                      { value: 'repair', label: 'Repair' },
                      { value: 'service', label: 'Service' },
                      { value: 'inspection', label: 'Inspection' },
                    ],
                  },
                  {
                    name: 'description',
                    label: 'What is wrong or being done',
                    type: 'textarea',
                    required: true,
                    maxLength: 500,
                  },
                  {
                    name: 'supplierId',
                    label: 'Sent to',
                    type: 'select',
                    options: sup.map((x) => ({ value: x.id, label: x.name })),
                  },
                ]}
              />
            </ModalButton>
          )}
          {a.status === 'under_maintenance' && (
            <ModalButton
              label="Maintenance done"
              title="Finish maintenance"
              className="btn secondary"
              icon={null}
            >
              <DataForm
                endpoint={`/inventory/assets/${id}/maintenance/finish`}
                submit="Finish"
                fields={[
                  { name: 'outcome', label: 'What was done', type: 'textarea', maxLength: 500 },
                  { name: 'costMinor', label: 'Cost (PKR)', type: 'number', money: true, min: 0 },
                ]}
              />
            </ModalButton>
          )}
          {a.status === 'in_store' && (
            <ModalButton
              label="Request disposal"
              title="Request disposal"
              className="btn secondary"
              icon={null}
            >
              <DataForm
                endpoint="/inventory/write-offs"
                submit="Send for approval"
                done="Sent for approval. The asset changes only once it is approved."
                extra={{ targetKind: 'asset', assetId: id }}
                fields={[
                  {
                    name: 'reason',
                    label: 'Why is it being disposed of',
                    type: 'textarea',
                    required: true,
                    maxLength: 500,
                  },
                ]}
              />
            </ModalButton>
          )}
          <Link className="btn secondary" href={`/inventory/labels?ids=${id}`}>
            Print label
          </Link>
        </div>
      )}
      <Table
        title="Who has had it"
        unit={['assignment', 'assignments']}
        rows={a.assignments}
        id={(r) => r.id}
        empty="Never assigned."
        cols={[
          { h: 'Holder', r: (r) => `${r.to ?? '—'} (${r.toKind})` },
          { h: 'Given', r: (r) => `${fmtDateTime(r.assignedAt)} by ${r.assignedBy}` },
          {
            h: 'Returned',
            r: (r) =>
              r.returnedAt ? (
                `${fmtDateTime(r.returnedAt)} · ${r.condition}`
              ) : (
                <Pill tone="ok">Still held</Pill>
              ),
          },
          { h: 'Note', r: (r) => r.note ?? '' },
        ]}
      />
      <Table
        title="Maintenance"
        unit={['record', 'records']}
        rows={a.maintenance}
        id={(r) => r.id}
        empty="No maintenance recorded."
        cols={[
          { h: 'When', r: (r) => fmtDateTime(r.openedAt) },
          { h: 'What', r: (r) => `${r.kind}: ${r.description}` },
          { h: 'Sent to', r: (r) => r.supplier ?? '—' },
          {
            h: 'Result',
            r: (r) =>
              r.closedAt ? (
                `${r.outcome ?? 'Done'}${r.costMinor ? ` · ${pkr(r.costMinor)}` : ''}`
              ) : (
                <Pill tone="warn">Open</Pill>
              ),
          },
        ]}
      />
      <Table
        title="History"
        unit={['event', 'events']}
        rows={a.events}
        id={(r) => `${r.action}${r.at}`}
        empty="Nothing recorded yet."
        cols={[
          { h: 'When', r: (r) => fmtDateTime(r.at) },
          { h: 'What', r: (r) => r.action.replace('inventory.', '').replaceAll('_', ' ') },
          { h: 'By', r: (r) => r.by ?? '—' },
        ]}
      />
      {m && a.status !== 'disposed' && (
        <>
          <h2>Edit</h2>
          <DataForm
            endpoint={`/inventory/assets/${id}`}
            method="PATCH"
            submit="Save changes"
            reset={false}
            fields={[
              {
                name: 'serialNo',
                label: 'Serial number',
                defaultValue: a.serialNo ?? '',
                maxLength: 80,
              },
              {
                name: 'notes',
                label: 'Notes',
                type: 'textarea',
                defaultValue: a.notes ?? '',
                maxLength: 500,
              },
            ]}
          />
        </>
      )}
    </div>
  );
}
