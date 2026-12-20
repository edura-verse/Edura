import { pkr } from '../../../../lib/format';
import { apiGet, can } from '../../../../lib/session';
import { DataForm } from '../../kit';
import { ModalButton } from '../../modal-button';
import { Card, PageHead, Pill, SideCard, Table } from '../../ui';
import { payrollPage, pctText } from '../shared';
import { type TaxTable, TaxTableForm } from './tax-table-form';

export const metadata = { title: 'Payroll Settings' };

interface Settings {
  dayDivisor: number | null;
  payDay: number;
  showPaisa: boolean;
}

export default async function PayrollSettings() {
  const { session, blocked } = await payrollPage('payroll:read', 'Payroll Settings');
  if (blocked) return blocked;
  const manage = can(session, 'payroll:manage');
  const [s, tables] = await Promise.all([
    apiGet<Settings>('/payroll/settings'),
    apiGet<TaxTable[]>('/payroll/tax-tables'),
  ]);
  return (
    <div className="stack">
      <PageHead
        title="Payroll Settings"
        sub="How pay is counted, the usual pay day, and the income tax slabs."
      />
      <Card title="Pay rules">
        {manage ? (
          <DataForm
            endpoint="/payroll/settings"
            method="PUT"
            submit="Save"
            reset={false}
            done="Saved. It applies the next time a run is calculated."
            fields={[
              {
                name: 'dayDivisor',
                label: 'Days in a month for deductions (20 to 31)',
                type: 'number',
                numeric: true,
                min: 20,
                max: 31,
                defaultValue: s?.dayDivisor ?? undefined,
                hint: 'A day of pay is monthly pay divided by this. Leave empty to use the real number of days in the month.',
              },
              {
                name: 'payDay',
                label: 'Usual pay day of the month',
                type: 'number',
                numeric: true,
                required: true,
                min: 1,
                max: 31,
                defaultValue: s?.payDay ?? 1,
              },
              {
                name: 'showPaisa',
                label: 'Show paisa (two decimals) on payslips',
                type: 'checkbox',
                defaultValue: s?.showPaisa ?? true,
              },
            ]}
          />
        ) : (
          <p>
            {s?.dayDivisor
              ? `${s.dayDivisor} days per month`
              : 'The real number of days in each month'}
            ; usual pay day: {s?.payDay ?? 1}.
          </p>
        )}
      </Card>
      <Card title="Income tax tables">
        <p className="hint">
          Edura does not come with any tax rates. Your accountant enters the current slabs from the
          Federal Board of Revenue schedule. Until a table is in force for a month, no income tax is
          deducted and each payslip is flagged.
        </p>
      </Card>
      <div className={manage ? 'page-split' : undefined}>
        <Table
          title="Tax tables"
          unit={['tax table', 'tax tables']}
          rows={tables ?? []}
          id={(t) => t.id}
          empty="No tax table yet."
          cols={[
            { h: 'Name', r: (t) => t.name },
            { h: 'Basis', r: (t) => (t.basis === 'annual' ? 'Yearly income' : 'Monthly income') },
            {
              h: 'In force',
              r: (t) => `${t.effectiveFrom}${t.effectiveTo ? ` to ${t.effectiveTo}` : ' onwards'}`,
            },
            {
              h: 'Slabs',
              r: (t) => (
                <ul className="plain-list">
                  {t.slabs.map((x) => (
                    <li key={x.fromMinor}>
                      from {pkr(x.fromMinor)}: {x.fixedMinor ? `${pkr(x.fixedMinor)} + ` : ''}
                      {pctText(x.bps)}
                    </li>
                  ))}
                </ul>
              ),
            },
            {
              h: 'Status',
              r: (t) => (
                <Pill tone={t.active ? 'ok' : undefined}>{t.active ? 'In use' : 'Not in use'}</Pill>
              ),
            },
            ...(manage
              ? [
                  {
                    h: '',
                    right: true,
                    r: (t: TaxTable) => (
                      <ModalButton
                        label="Edit"
                        title={`Edit ${t.name}`}
                        icon={null}
                        className="btn small secondary"
                      >
                        <TaxTableForm table={t} />
                      </ModalButton>
                    ),
                  },
                ]
              : []),
          ]}
        />
        {manage && (
          <div className="side-stack">
            <SideCard icon="fees" title="Add a tax table">
              <TaxTableForm />
            </SideCard>
          </div>
        )}
      </div>
    </div>
  );
}
