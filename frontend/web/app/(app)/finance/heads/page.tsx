import { apiGet, can, requirePermission } from '../../../../lib/session';
import { ActionButton, DataForm } from '../../kit';
import { PageHead, Pill, SideCard, Table } from '../../ui';

export const metadata = { title: 'Fee Heads' };

interface Head {
  id: string;
  name: string;
  kind: string;
  taxable: boolean;
  active: boolean;
  uses: number;
}
const HEAD_KINDS = ['monthly', 'annual', 'admission', 'registration', 'exam', 'transport', 'other'];

/** The names fees are reported under: Tuition, Transport, Admission... */
export default async function FeeHeads() {
  const s = await requirePermission('fees:read');
  const manage = can(s, 'fees:manage');
  const rows = (await apiGet<Head[]>('/fees/heads')) ?? [];
  return (
    <div className="stack">
      <PageHead
        title="Fee Heads"
        sub="The kinds of fee your organization charges. Vouchers and fee structures are tagged with a head, so reports can add up Tuition, Transport and the rest separately. A head in use is switched off, never deleted."
      />
      <div className={manage ? 'page-split' : undefined}>
        <Table
          title="Fee heads"
          unit={['fee head', 'fee heads']}
          rows={rows}
          id={(r) => r.id}
          empty="No fee heads yet."
          cols={[
            { h: 'Name', r: (r) => r.name },
            { h: 'Type', r: (r) => r.kind },
            { h: 'Used on', r: (r) => `${r.uses} voucher${r.uses === 1 ? '' : 's'}` },
            {
              h: 'Status',
              r: (r) => (
                <Pill tone={r.active ? 'ok' : undefined}>{r.active ? 'Active' : 'Off'}</Pill>
              ),
            },
            ...(manage
              ? [
                  {
                    h: '',
                    right: true,
                    r: (r: Head) => (
                      <ActionButton
                        label={r.active ? 'Switch off' : 'Switch on'}
                        method="PATCH"
                        endpoint={`/fees/heads/${r.id}`}
                        body={{ active: !r.active }}
                      />
                    ),
                  },
                ]
              : []),
          ]}
        />
        {manage && (
          <div className="side-stack">
            <SideCard icon="fees" title="New fee head">
              <DataForm
                endpoint="/fees/heads"
                submit="+ Add head"
                fields={[
                  {
                    name: 'name',
                    label: 'Name',
                    required: true,
                    maxLength: 60,
                    placeholder: 'e.g. Tuition',
                  },
                  {
                    name: 'kind',
                    label: 'Type',
                    type: 'select',
                    required: true,
                    options: HEAD_KINDS.map((x) => ({ value: x, label: x })),
                  },
                  { name: 'taxable', label: 'Counts as taxable income', type: 'checkbox' },
                ]}
              />
            </SideCard>
          </div>
        )}
      </div>
    </div>
  );
}
