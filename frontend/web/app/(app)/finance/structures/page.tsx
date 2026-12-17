import { pkr, todayPk } from '../../../../lib/format';
import { apiClasses, apiGet, can, requirePermission } from '../../../../lib/session';
import { ActionButton, DataForm } from '../../kit';
import { campusCol, opts, PageHead, Pill, SideCard, Table } from '../../ui';

export const metadata = { title: 'Fee Structures' };

interface St {
  id: string;
  campusId?: string | null;
  name: string;
  kind: string;
  amountMinor: number;
  active: boolean;
  className: string | null;
  studentName: string | null;
}

export default async function Structures() {
  const s = await requirePermission('finance:read');
  const manage = can(s, 'finance:manage');
  const [rows, classes, students] = await Promise.all([
    apiGet<St[]>('/finance/structures'),
    apiClasses(),
    manage ? apiGet<{ userId: string; name: string }[]>('/people/students') : Promise.resolve(null),
  ]);
  const month = todayPk().slice(0, 7);
  return (
    <div className="stack">
      <PageHead
        title="Fee Structures"
        sub="Monthly, annual, admission, exam, transport and other charges, for a class, a single student or everyone. Generate vouchers from them each period."
      />
      <div className={manage ? 'page-split' : undefined}>
        <Table
          title="Fee structures"
          unit={['structure', 'structures']}
          rows={rows ?? []}
          id={(r) => r.id}
          empty="No fee structures yet."
          cols={[
            ...campusCol<St>(s.campuses),
            { h: 'Charge', r: (r) => r.name },
            { h: 'Type', r: (r) => r.kind },
            { h: 'Amount', r: (r) => pkr(r.amountMinor) },
            { h: 'Applies to', r: (r) => r.className ?? r.studentName ?? 'All active students' },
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
                    r: (r: St) => (
                      <ActionButton
                        label={r.active ? 'Turn off' : 'Turn on'}
                        method="PATCH"
                        endpoint={`/finance/structures/${r.id}`}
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
            <SideCard icon="fees" title="New fee structure">
              <DataForm
                endpoint="/finance/structures"
                campus="shared"
                submit="Create"
                fields={[
                  { name: 'name', label: 'Name', required: true, placeholder: 'e.g. Tuition fee' },
                  {
                    name: 'kind',
                    label: 'Type',
                    type: 'select',
                    required: true,
                    options: [
                      'monthly',
                      'annual',
                      'admission',
                      'registration',
                      'exam',
                      'transport',
                      'other',
                    ].map((x) => ({ value: x, label: x })),
                  },
                  {
                    name: 'amountMinor',
                    label: 'Amount (PKR)',
                    type: 'number',
                    money: true,
                    required: true,
                    min: 1,
                  },
                  {
                    name: 'classId',
                    label: 'Class (leave empty for all)',
                    type: 'select',
                    options: opts(
                      classes ?? [],
                      (c) => c.id,
                      (c) => c.name,
                    ),
                  },
                  {
                    name: 'studentUserId',
                    label: 'or one student',
                    type: 'select',
                    options: opts(
                      students ?? [],
                      (c) => c.userId,
                      (c) => c.name,
                    ),
                  },
                ]}
              />
            </SideCard>
            <SideCard icon="clipboard" title="Generate vouchers">
              {(rows ?? []).filter((r) => r.active).length === 0 ? (
                <p className="empty">Create a structure first.</p>
              ) : (
                <DataForm
                  endpoint="/finance/structures/{structureId}/generate"
                  submit="Generate vouchers"
                  done="Vouchers generated (periods already generated are skipped)."
                  fields={[
                    {
                      name: 'structureId',
                      label: 'Fee structure',
                      type: 'select',
                      required: true,
                      options: opts(
                        (rows ?? []).filter((r) => r.active),
                        (r) => r.id,
                        (r) => `${r.name} (${r.className ?? r.studentName ?? 'everyone'})`,
                      ),
                    },
                    {
                      name: 'period',
                      label: 'Period',
                      type: 'text',
                      required: true,
                      defaultValue: month,
                      hint: 'Format YYYY-MM',
                    },
                    { name: 'dueOn', label: 'Due date', type: 'date', required: true },
                  ]}
                />
              )}
            </SideCard>
          </div>
        )}
      </div>
    </div>
  );
}
