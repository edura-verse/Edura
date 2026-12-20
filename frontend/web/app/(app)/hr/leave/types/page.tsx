import { apiGet, requirePermission } from '../../../../../lib/session';
import { ActionButton, DataForm, type Field } from '../../../kit';
import { ModalButton } from '../../../modal-button';
import { PageHead, Pill, Table } from '../../../ui';
import { daysText } from '../../hr-ui';

export const metadata = { title: 'Leave Types' };

interface T {
  id: string;
  name: string;
  paid: boolean;
  annualDays: number | null;
  carryForwardMax: number;
  halfDayAllowed: boolean;
  documentAfterDays: number | null;
  archivedAt: string | null;
}

const fields = (t?: T): Field[] => [
  { name: 'name', label: 'Name', required: true, maxLength: 100, defaultValue: t?.name ?? '' },
  {
    name: 'paid',
    label: 'Paid leave (unpaid leave is deducted from salary)',
    type: 'checkbox',
    defaultValue: t?.paid ?? true,
  },
  {
    name: 'annualDays',
    label: 'Days a year',
    type: 'number',
    min: 0,
    max: 366,
    step: '0.5',
    defaultValue: t?.annualDays ?? '',
    hint: 'Leave empty for no limit (usual for unpaid leave).',
  },
  {
    name: 'carryForwardMax',
    label: 'Most days carried to next year',
    type: 'number',
    required: true,
    min: 0,
    max: 366,
    step: '0.5',
    defaultValue: t?.carryForwardMax ?? 0,
  },
  {
    name: 'halfDayAllowed',
    label: 'Half days allowed',
    type: 'checkbox',
    defaultValue: t?.halfDayAllowed ?? true,
  },
  {
    name: 'documentAfterDays',
    label: 'A document is needed for leave longer than (days)',
    type: 'number',
    min: 0,
    max: 365,
    defaultValue: t?.documentAfterDays ?? '',
    hint: 'Leave empty if no document is ever needed.',
  },
];

export default async function LeaveTypes() {
  await requirePermission('hr:manage');
  const rows = (await apiGet<T[]>('/leave/types')) ?? [];
  return (
    <div className="stack">
      <PageHead
        title="Leave Types"
        sub="What kinds of leave your staff can take, and how many days a year. Staff see only active types."
        actions={
          <>
            <ActionButton
              label="Add the usual types"
              endpoint="/leave/types/standard"
              confirm="Add casual, sick, annual and unpaid leave? Types you already have are left alone."
            />
            <ModalButton label="New leave type" title="New leave type">
              <DataForm endpoint="/leave/types" submit="Add leave type" fields={fields()} />
            </ModalButton>
          </>
        }
      />
      <Table
        title="Leave types"
        unit={['leave type', 'leave types']}
        rows={rows}
        id={(t) => t.id}
        empty="No leave types yet. Add the usual ones with one click, or create your own."
        cols={[
          { h: 'Name', r: (t) => t.name },
          { h: 'Pay', r: (t) => (t.paid ? 'Paid' : 'Unpaid') },
          {
            h: 'Days a year',
            r: (t) => (t.annualDays === null ? 'No limit' : daysText(t.annualDays)),
          },
          {
            h: 'Carry forward',
            r: (t) => (t.carryForwardMax ? `up to ${daysText(t.carryForwardMax)}` : 'None'),
          },
          { h: 'Half days', r: (t) => (t.halfDayAllowed ? 'Yes' : 'No') },
          {
            h: 'Document',
            r: (t) =>
              t.documentAfterDays === null ? 'Never' : `After ${daysText(t.documentAfterDays)}`,
          },
          {
            h: 'Status',
            r: (t) => (t.archivedAt ? <Pill>Archived</Pill> : <Pill tone="ok">Active</Pill>),
          },
          {
            h: '',
            right: true,
            r: (t) => (
              <>
                <ModalButton
                  label="Edit"
                  title={`Edit ${t.name}`}
                  className="btn small secondary"
                  icon={null}
                >
                  <DataForm
                    method="PUT"
                    endpoint={`/leave/types/${t.id}`}
                    submit="Save"
                    reset={false}
                    fields={fields(t)}
                  />
                </ModalButton>
                <ActionButton
                  label={t.archivedAt ? 'Restore' : 'Archive'}
                  endpoint={`/leave/types/${t.id}/${t.archivedAt ? 'restore' : 'archive'}`}
                />
              </>
            ),
          },
        ]}
      />
    </div>
  );
}
