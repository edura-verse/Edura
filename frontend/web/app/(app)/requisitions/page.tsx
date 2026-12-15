import Link from 'next/link';
import { fmtDate, pkr } from '../../../lib/format';
import { apiGet, can, hasFeature, requirePermission } from '../../../lib/session';
import { pickItems } from '../inventory/data';
import { LinesForm } from '../inventory/lines-form';
import { ActionButton } from '../kit';
import { PageHead, Pill, Table } from '../ui';

export const metadata = { title: 'Requisitions' };

interface R {
  id: string;
  title: string;
  category: string;
  quantity: number;
  estimatedCostMinor: number | null;
  status: string;
  requester: string;
  requesterUserId: string;
  reviewer: string | null;
  rejectionReason: string | null;
  updatedAt: string;
}
const TONE: Record<string, 'ok' | 'warn' | 'danger' | undefined> = {
  approved: 'ok',
  fulfilled: 'ok',
  rejected: 'danger',
  submitted: 'warn',
  under_review: 'warn',
};

export default async function Requisitions() {
  const s = await requirePermission('requisitions:request');
  const review = can(s, 'requisitions:review');
  const rows = (await apiGet<R[]>('/requisitions')) ?? [];
  const catalog = hasFeature(s, 'inventory') && can(s, 'inventory:read') ? await pickItems() : [];
  return (
    <div className="stack">
      <PageHead
        title="Requisitions"
        sub={
          review
            ? 'Requests from staff for supplies and equipment. Review, approve or reject them, and mark them fulfilled.'
            : 'Ask for supplies or equipment and follow the decision.'
        }
      />
      <Table
        rows={rows}
        id={(r) => r.id}
        empty="No requisitions yet."
        cols={[
          {
            h: 'Request',
            r: (r) => (
              <span className="cell-stack">
                <Link href={`/requisitions/${r.id}`}>{r.title}</Link>
                <small>
                  {r.category} · qty {r.quantity}
                  {r.estimatedCostMinor ? ` · est. ${pkr(r.estimatedCostMinor)}` : ''}
                </small>
              </span>
            ),
          },
          { h: 'By', r: (r) => r.requester },
          { h: 'Updated', r: (r) => fmtDate(r.updatedAt.slice(0, 10)) },
          {
            h: 'Status',
            r: (r) => (
              <>
                <Pill tone={TONE[r.status]}>{r.status.replace('_', ' ')}</Pill>
                {r.rejectionReason && <small className="muted"> {r.rejectionReason}</small>}
              </>
            ),
          },
          {
            h: '',
            right: true,
            r: (r) => (
              <>
                {r.status === 'draft' && r.requesterUserId === s.userId && (
                  <ActionButton label="Submit" endpoint={`/requisitions/${r.id}/submit`} />
                )}
                {review && r.requesterUserId !== s.userId && r.status === 'submitted' && (
                  <ActionButton label="Start review" endpoint={`/requisitions/${r.id}/review`} />
                )}
                {review &&
                  r.requesterUserId !== s.userId &&
                  (r.status === 'submitted' || r.status === 'under_review') && (
                    <>
                      <ActionButton label="Approve" endpoint={`/requisitions/${r.id}/approve`} />
                      <ActionButton
                        label="Reject"
                        tone="danger"
                        endpoint={`/requisitions/${r.id}/reject`}
                        body={{ reason: 'Not approved at this time' }}
                        confirm="Reject this requisition (reason: not approved at this time)?"
                      />
                    </>
                  )}
                {review && r.requesterUserId !== s.userId && r.status === 'approved' && (
                  <ActionButton label="Mark fulfilled" endpoint={`/requisitions/${r.id}/fulfil`} />
                )}
              </>
            ),
          },
        ]}
      />
      <h2>New requisition</h2>
      <LinesForm
        endpoint="/requisitions"
        goto="/requisitions"
        allowEmpty
        skipBlank
        head={[
          { name: 'title', label: 'What do you need?', required: true, maxLength: 100 },
          {
            name: 'category',
            label: 'Category',
            type: 'select',
            required: true,
            options: [
              'stationery',
              'equipment',
              'furniture',
              'maintenance',
              'books',
              'it',
              'events',
              'other',
            ].map((c) => ({ value: c, label: c })),
          },
          { name: 'description', label: 'Details', type: 'textarea', maxLength: 2000 },
          {
            name: 'quantity',
            label: 'Quantity (when you do not list items below)',
            type: 'number',
            min: 1,
            defaultValue: 1,
          },
          {
            name: 'estimatedCostMinor',
            label: 'Estimated cost in all (PKR, optional when you list items)',
            type: 'number',
            money: true,
            min: 0,
          },
          { name: 'documentRef', label: 'Supporting document (link)', maxLength: 300 },
          {
            name: 'submit',
            label: 'Submit for review now (otherwise saved as a draft)',
            type: 'checkbox',
            defaultValue: true,
          },
        ]}
        cols={[
          { name: 'description', label: 'Item' },
          ...(catalog.length
            ? [
                {
                  name: 'itemId',
                  label: 'From the catalog (optional)',
                  type: 'select' as const,
                  options: catalog.map((i) => ({ value: i.id, label: i.name })),
                },
              ]
            : []),
          { name: 'qty', label: 'Quantity', type: 'number' as const, min: 1 },
          {
            name: 'estUnitCostMinor',
            label: 'Cost each (PKR)',
            type: 'number' as const,
            money: true,
            min: 0,
          },
        ]}
        initial={[]}
        addLabel="List an item"
        submit="Save request"
        done="Saved."
      />
    </div>
  );
}
