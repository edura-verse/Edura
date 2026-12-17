import Link from 'next/link';
import { pkr, todayPk } from '../../../../lib/format';
import { apiGet, can } from '../../../../lib/session';
import { DataForm } from '../../kit';
import { ActionLink, campusCol, opts, PageHead, Pill, SideCard, Table } from '../../ui';
import { monthLabel, newKey, payrollPage } from '../shared';

export const metadata = { title: 'Loans & Advances' };

interface Loan {
  id: string;
  userId: string;
  name: string;
  kind: 'loan' | 'advance';
  label: string;
  principalMinor: number;
  installments: number;
  startPeriod: string;
  status: 'active' | 'settled' | 'cancelled';
  campusId: string;
  outstandingMinor: number;
  nextDue: string | null;
  changePending: boolean;
}

const TONE = { active: 'warn', settled: 'ok', cancelled: undefined } as const;

export default async function Loans() {
  const { session, blocked } = await payrollPage('payroll:read', 'Loans & Advances');
  if (blocked) return blocked;
  const manage = can(session, 'payroll:manage');
  const rows = (await apiGet<Loan[]>('/payroll/loans')) ?? [];
  const staff = manage
    ? ((await apiGet<{ profiles: { userId: string; name: string }[] }>('/payroll/profiles'))
        ?.profiles ?? [])
    : [];
  return (
    <div className="stack">
      <PageHead
        title="Loans & Advances"
        sub="Money paid to staff in advance and taken back in equal monthly installments from their pay. Skipping a month or settling early needs approval."
      />
      <div className={manage ? 'page-split' : undefined}>
        <Table
          title="Loans & advances"
          unit={['loan or advance', 'loans and advances']}
          rows={rows}
          id={(l) => l.id}
          empty="No loans or advances."
          cols={[
            ...campusCol<Loan>(session.campuses),
            { h: 'Staff', r: (l) => l.name },
            { h: 'For', r: (l) => `${l.kind === 'advance' ? 'Advance' : 'Loan'}: ${l.label}` },
            { h: 'Amount', r: (l) => pkr(l.principalMinor) },
            { h: 'Still to recover', r: (l) => pkr(l.outstandingMinor) },
            { h: 'Next installment', r: (l) => (l.nextDue ? monthLabel(l.nextDue) : '-') },
            {
              h: 'Status',
              r: (l) => (
                <>
                  <Pill tone={TONE[l.status]}>
                    {{ active: 'Active', settled: 'Settled', cancelled: 'Cancelled' }[l.status]}
                  </Pill>
                  {l.changePending && <Pill tone="warn">Change waiting for approval</Pill>}
                </>
              ),
            },
            {
              h: '',
              right: true,
              r: (l) => <ActionLink href={`/payroll/loans/${l.id}`}>Open</ActionLink>,
            },
          ]}
        />
        {manage && (
          <div className="side-stack">
            <SideCard icon="fees" title="Give a loan or advance">
              <DataForm
                endpoint="/payroll/loans"
                campus="one"
                submit="Create"
                done="Created. The first installment is taken in the start month."
                extra={{ idempotencyKey: newKey() }}
                fields={[
                  {
                    name: 'userId',
                    label: 'Staff member',
                    type: 'select',
                    required: true,
                    options: opts(
                      staff,
                      (p) => p.userId,
                      (p) => p.name,
                    ),
                  },
                  {
                    name: 'kind',
                    label: 'Type',
                    type: 'select',
                    required: true,
                    options: [
                      { value: 'loan', label: 'Loan' },
                      { value: 'advance', label: 'Salary advance' },
                    ],
                  },
                  {
                    name: 'label',
                    label: 'Label',
                    required: true,
                    maxLength: 80,
                    placeholder: 'e.g. Motorbike loan',
                  },
                  {
                    name: 'principalMinor',
                    label: 'Amount (PKR)',
                    type: 'number',
                    money: true,
                    required: true,
                    min: 1,
                  },
                  {
                    name: 'installments',
                    label: 'Number of monthly installments',
                    type: 'number',
                    numeric: true,
                    required: true,
                    min: 1,
                    max: 120,
                  },
                  {
                    name: 'startPeriod',
                    label: 'First deduction month',
                    required: true,
                    defaultValue: todayPk().slice(0, 7),
                    hint: 'Format YYYY-MM',
                  },
                  { name: 'reason', label: 'Reason (optional)', maxLength: 300 },
                ]}
              />
            </SideCard>
          </div>
        )}
      </div>
      <p className="hint">
        Installments are taken automatically in each monthly run.{' '}
        <Link href="/payroll/reports">Loans outstanding</Link> lists what is still to recover.
      </p>
    </div>
  );
}
