import { pkr } from '../../../../lib/format';
import { apiGet, can } from '../../../../lib/session';
import { ActionButton, DataForm, type Field } from '../../kit';
import { ModalButton } from '../../modal-button';
import { PageHead, Pill, SideCard, Table } from '../../ui';
import { CALC_LABEL, payrollPage, pctText } from '../shared';

export const metadata = { title: 'Salary Components' };

interface Component {
  id: string;
  name: string;
  kind: 'earning' | 'deduction';
  calc: string;
  amountMinor: number | null;
  bps: number | null;
  graceUnits: number;
  taxable: boolean;
  position: number;
  active: boolean;
}

const calcOptions = Object.entries(CALC_LABEL).map(([value, label]) => ({ value, label }));

const fields = (c?: Component): Field[] => [
  {
    name: 'name',
    label: 'Name',
    required: true,
    maxLength: 80,
    defaultValue: c?.name,
    placeholder: 'e.g. House rent allowance',
  },
  {
    name: 'kind',
    label: 'Adds to pay or takes from it',
    type: 'select',
    required: true,
    defaultValue: c?.kind,
    options: [
      { value: 'earning', label: 'Earning (adds to pay)' },
      { value: 'deduction', label: 'Deduction (takes from pay)' },
    ],
  },
  {
    name: 'calc',
    label: 'How it is worked out',
    type: 'select',
    required: true,
    defaultValue: c?.calc,
    options: calcOptions,
    hint: 'Earnings can be a fixed amount or a percentage of basic. Percentage of gross, attendance rules, tax and loans are deductions.',
  },
  {
    name: 'amountMinor',
    label: 'Amount (PKR)',
    type: 'number',
    money: true,
    min: 0,
    defaultValue: c?.amountMinor != null ? c.amountMinor / 100 : undefined,
    hint: 'For a fixed amount, or a flat amount for each absent day, unpaid leave day or late mark. Staff can have their own amount on their profile.',
  },
  {
    name: 'bps',
    label: 'Percentage',
    type: 'number',
    percent: true,
    min: 0,
    max: 1000,
    step: '0.01',
    defaultValue: c?.bps != null ? c.bps / 100 : undefined,
    hint: 'For a percentage of basic or gross pay, for example 40 for 40%. For absent days, unpaid leave days and late marks it is the share of one day’s pay (100 is a full day); leave both boxes empty for a full day.',
  },
  {
    name: 'graceUnits',
    label: 'Free late marks per month',
    type: 'number',
    numeric: true,
    min: 0,
    max: 31,
    defaultValue: c?.graceUnits ?? 0,
    hint: 'Only used for an amount per late mark.',
  },
  {
    name: 'position',
    label: 'Order on the payslip (smaller first)',
    type: 'number',
    min: 0,
    max: 1000,
    defaultValue: c?.position ?? 100,
  },
  {
    name: 'taxable',
    label: 'Counts as taxable income (earnings only)',
    type: 'checkbox',
    defaultValue: c?.taxable ?? false,
  },
  ...(c
    ? [{ name: 'active', label: 'In use', type: 'checkbox' as const, defaultValue: c.active }]
    : []),
];

export default async function Components() {
  const { session, blocked } = await payrollPage('payroll:read', 'Salary Components');
  if (blocked) return blocked;
  const rows = (await apiGet<Component[]>('/payroll/components')) ?? [];
  const manage = can(session, 'payroll:manage');
  return (
    <div className="stack">
      <PageHead
        title="Salary Components"
        sub="The building blocks of pay: allowances and deductions. Put them together in a Salary Structure, then give a structure to each staff member."
      />
      <div className={manage ? 'page-split' : undefined}>
        <Table
          title="Components"
          unit={['component', 'components']}
          rows={rows}
          id={(c) => c.id}
          empty="No components yet. Add the allowances and deductions your organization pays, such as House Rent or Provident Fund."
          cols={[
            { h: 'Name', r: (c) => c.name },
            { h: 'Type', r: (c) => (c.kind === 'earning' ? 'Earning' : 'Deduction') },
            { h: 'Worked out as', r: (c) => CALC_LABEL[c.calc] ?? c.calc },
            {
              h: 'Value',
              r: (c) =>
                c.bps != null ? (
                  pctText(c.bps)
                ) : c.amountMinor != null ? (
                  pkr(c.amountMinor)
                ) : (
                  <span className="muted">
                    {c.calc.startsWith('per_') ? 'A day’s pay' : 'Worked out'}
                  </span>
                ),
            },
            { h: 'Taxable', r: (c) => (c.taxable ? 'Yes' : 'No') },
            {
              h: 'Status',
              r: (c) => (
                <Pill tone={c.active ? 'ok' : undefined}>{c.active ? 'In use' : 'Not in use'}</Pill>
              ),
            },
            ...(manage
              ? [
                  {
                    h: '',
                    right: true,
                    r: (c: Component) => (
                      <div className="row">
                        <ModalButton
                          label="Edit"
                          title={`Edit ${c.name}`}
                          icon={null}
                          className="btn small secondary"
                        >
                          <DataForm
                            endpoint={`/payroll/components/${c.id}`}
                            method="PUT"
                            submit="Save"
                            fields={fields(c)}
                            reset={false}
                          />
                        </ModalButton>
                        <ActionButton
                          label={c.active ? 'Stop using' : 'Use again'}
                          method="PUT"
                          endpoint={`/payroll/components/${c.id}`}
                          body={{
                            name: c.name,
                            kind: c.kind,
                            calc: c.calc,
                            amountMinor: c.amountMinor,
                            bps: c.bps,
                            graceUnits: c.graceUnits,
                            taxable: c.taxable,
                            position: c.position,
                            active: !c.active,
                          }}
                        />
                      </div>
                    ),
                  },
                ]
              : []),
          ]}
        />
        {manage && (
          <div className="side-stack">
            <SideCard icon="plus" title="Add a component">
              <DataForm
                endpoint="/payroll/components"
                submit="+ Add component"
                fields={fields()}
                done="Component added."
              />
            </SideCard>
          </div>
        )}
      </div>
    </div>
  );
}
