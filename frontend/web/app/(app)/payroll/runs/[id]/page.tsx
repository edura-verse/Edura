import Link from 'next/link';
import { notFound } from 'next/navigation';
import { pkr, todayPk } from '../../../../../lib/format';
import { apiGet, can } from '../../../../../lib/session';
import { ActionButton, DataForm } from '../../../kit';
import { ActionLink, Card, opts, PageHead, Pill, Stat, Table } from '../../../ui';
import { monthLabel, newKey, payrollPage, StatusPill, WARNINGS } from '../../shared';

export const metadata = { title: 'Payroll run' };

interface Slip {
  id: string;
  userId: string;
  name: string;
  employeeId: string | null;
  department: string | null;
  basicMinor: number;
  grossMinor: number;
  deductionsMinor: number;
  netMinor: number;
  warnings: string[];
  hasAccount: boolean;
  paidOn: string | null;
  method: string | null;
  previousNetMinor: number | null;
  basicChanged: boolean;
}
interface Run {
  id: string;
  campusId: string;
  campusName: string;
  kind: 'regular' | 'adjustment';
  period: string;
  status: 'draft' | 'submitted' | 'approved' | 'paid';
  note: string | null;
  staffCount: number;
  grossMinor: number;
  deductionsMinor: number;
  netMinor: number;
  taxMinor: number;
  rejectedReason: string | null;
  adjustsRunId: string | null;
  paymentsMade: number;
  basis: {
    taxTable?: { name: string } | null;
    excluded?: { userId: string; name: string; reason: string }[];
  };
  slips: Slip[];
}
interface SlipDetail {
  lines: {
    id: string;
    kind: string;
    calc: string;
    label: string;
    amountMinor: number;
    explanation: string;
  }[];
}

export default async function RunReview({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { session, blocked } = await payrollPage('payroll:read', 'Payroll run');
  if (blocked) return blocked;
  const run = await apiGet<Run>(`/payroll/runs/${id}`);
  if (!run) notFound();
  const manage = can(session, 'payroll:manage');
  const correction = run.kind === 'adjustment';
  const draft = run.status === 'draft';
  const title = `${correction ? 'Payroll correction' : 'Payroll'} for ${monthLabel(run.period)}`;
  const unpaid = run.slips.filter((s) => s.netMinor > 0 && !s.paidOn);
  const noAccount = run.slips.filter((s) => s.netMinor > 0 && !s.hasAccount).length;
  const staff =
    correction && draft
      ? ((await apiGet<{ profiles: { userId: string; name: string }[] }>('/payroll/profiles'))
          ?.profiles ?? [])
      : [];
  // A correction's lines are what it is made of, so a draft one lists them with a Remove button.
  const details =
    correction && draft
      ? await Promise.all(
          run.slips.map(async (s) => ({
            s,
            d: await apiGet<SlipDetail>(`/payroll/runs/${id}/slips/${s.id}`),
          })),
        )
      : [];

  return (
    <div className="stack">
      <PageHead
        title={title}
        sub={`${run.campusName}${run.note ? ` · ${run.note}` : ''}`}
        actions={
          <>
            <StatusPill status={run.status} />
            <ActionLink href="/payroll/runs">All runs</ActionLink>
          </>
        }
      />
      {draft && run.rejectedReason && (
        <p className="alert" role="status">
          Sent back by the approver: {run.rejectedReason}
        </p>
      )}
      <dl className="stats">
        <Stat label="Payslips" value={run.staffCount} icon="staff" hue="blue" />
        <Stat label="Gross pay" value={pkr(run.grossMinor)} icon="fees" hue="green" />
        <Stat label="Deductions" value={pkr(run.deductionsMinor)} icon="fees" hue="orange" />
        <Stat label="Net pay" value={pkr(run.netMinor)} icon="fees" hue="teal" />
        <Stat label="Income tax withheld" value={pkr(run.taxMinor)} icon="fees" hue="yellow" />
      </dl>

      {manage && draft && (
        <Card title="Next step">
          <div className="row">
            {!correction && (
              <ActionButton label="Recalculate" endpoint={`/payroll/runs/${id}/recalculate`} />
            )}
            <ActionButton
              label="Send for approval"
              endpoint={`/payroll/runs/${id}/submit`}
              confirm="Send this payroll for approval? You cannot change it while it is waiting."
            />
            <ActionButton
              label="Discard this draft"
              endpoint={`/payroll/runs/${id}`}
              method="DELETE"
              tone="danger"
              confirm="Discard this draft? You can start the month again."
              redirectTo="/payroll/runs"
            />
          </div>
          <p className="hint">
            Check every payslip below. Pay is worked out from the profile in force on the last day
            of the month, so recalculate after changing a profile, attendance or a loan.
          </p>
        </Card>
      )}
      {run.status === 'submitted' && (
        <p className="notice-ok" role="status">
          This run is waiting for approval. People who can approve payroll will find it in their
          Approvals. It cannot be changed meanwhile.
        </p>
      )}
      {run.status === 'approved' && manage && (
        <Card title="Pay the staff">
          {noAccount > 0 && (
            <p className="hint">
              {noAccount} people have no bank account on their salary profile. They are left out of
              the bank file; pay them by cash or cheque.
            </p>
          )}
          <DataForm
            endpoint={`/payroll/runs/${id}/pay`}
            submit={`Record payment of ${unpaid.length} payslips`}
            done="Payment recorded. The run is paid and one entry was added to Income & Expenses under Salaries."
            extra={{ idempotencyKey: newKey() }}
            fields={[
              {
                name: 'method',
                label: 'How was it paid',
                type: 'select',
                required: true,
                options: [
                  { value: 'bank_transfer', label: 'Bank transfer' },
                  { value: 'cash', label: 'Cash' },
                  { value: 'cheque', label: 'Cheque' },
                  { value: 'mobile_wallet', label: 'Mobile wallet' },
                  { value: 'other', label: 'Other' },
                ],
              },
              {
                name: 'reference',
                label: 'Reference (batch number, cheque number)',
                maxLength: 100,
              },
              {
                name: 'paidOn',
                label: 'Paid on',
                type: 'date',
                required: true,
                defaultValue: todayPk(),
              },
            ]}
          />
        </Card>
      )}
      {(run.status === 'approved' || run.status === 'paid') && (
        <Card title="Downloads">
          <div className="row">
            {manage && (
              <a
                className="btn small secondary"
                href={`/api/payroll/runs/${id}/bank-file`}
                download
              >
                Bank transfer file (CSV)
              </a>
            )}
            <a className="btn small secondary" href={`/api/payroll/runs/${id}/register`} download>
              Payroll register (Excel)
            </a>
          </div>
        </Card>
      )}
      {manage && !correction && (run.status === 'approved' || run.status === 'paid') && (
        <Card title="Something wrong?">
          <p className="hint">
            An approved run never changes. Start an adjustment run to pay a shortfall or add a
            missed item; it goes through approval like any other run.
          </p>
          <DataForm
            endpoint="/payroll/runs"
            submit="Start an adjustment run"
            goto="/payroll/runs/{id}"
            extra={{
              period: run.period,
              kind: 'adjustment',
              adjustsRunId: id,
              campusId: run.campusId,
              idempotencyKey: newKey(),
            }}
            fields={[]}
          />
        </Card>
      )}

      {correction && draft && manage && (
        <>
          <Card title="Add to this correction">
            <DataForm
              endpoint={`/payroll/runs/${id}/adjustments`}
              submit="Add"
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
                    { value: 'earning', label: 'Pay them (earning)' },
                    { value: 'deduction', label: 'Take from their pay (deduction)' },
                  ],
                },
                {
                  name: 'label',
                  label: 'What it is for',
                  required: true,
                  placeholder: 'e.g. Missed overtime',
                },
                {
                  name: 'amountMinor',
                  label: 'Amount (PKR)',
                  type: 'number',
                  money: true,
                  required: true,
                  min: 0.01,
                  step: '0.01',
                },
                { name: 'reason', label: 'Reason', required: true, hint: 'Shown on the payslip' },
              ]}
            />
          </Card>
          <Card title="Lines in this correction">
            {details.length === 0 ? (
              <p className="empty">Nothing added yet.</p>
            ) : (
              details.map(({ s, d }) => (
                <div key={s.id}>
                  <h3>{s.name}</h3>
                  <Table
                    rows={d?.lines ?? []}
                    id={(l) => l.id}
                    empty="No lines."
                    cols={[
                      { h: 'Type', r: (l) => (l.kind === 'earning' ? 'Pay' : 'Deduction') },
                      { h: 'For', r: (l) => l.label },
                      { h: 'Amount', r: (l) => pkr(l.amountMinor) },
                      { h: 'Reason', r: (l) => l.explanation },
                      {
                        h: '',
                        right: true,
                        r: (l) => (
                          <ActionButton
                            label="Remove"
                            endpoint={`/payroll/runs/${id}/adjustments/${l.id}`}
                            method="DELETE"
                            tone="danger"
                          />
                        ),
                      },
                    ]}
                  />
                </div>
              ))
            )}
          </Card>
        </>
      )}

      {!!run.basis.excluded?.length && (
        <Card title="Left out of this run">
          <ul className="plain-list">
            {run.basis.excluded.map((e) => (
              <li key={e.userId}>
                {e.name}: {e.reason}
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Table
        title="Payslips"
        unit={['payslip', 'payslips']}
        rows={run.slips}
        id={(s) => s.id}
        empty={
          correction
            ? 'No lines added yet.'
            : 'No staff are on payroll for this campus yet. Set up salary profiles first.'
        }
        cols={[
          {
            h: 'Staff',
            r: (s) => (
              <Link href={`/payroll/runs/${id}/slips/${s.id}`}>
                {s.name}
                {s.employeeId ? <span className="muted"> · {s.employeeId}</span> : null}
              </Link>
            ),
          },
          ...(correction ? [] : [{ h: 'Basic', r: (s: Slip) => pkr(s.basicMinor) }]),
          { h: 'Gross', r: (s) => pkr(s.grossMinor) },
          { h: 'Deductions', r: (s) => pkr(s.deductionsMinor) },
          { h: 'Net pay', r: (s) => <strong>{pkr(s.netMinor)}</strong> },
          ...(correction
            ? []
            : [
                {
                  h: 'Last month',
                  r: (s: Slip) =>
                    s.previousNetMinor === null ? (
                      <span className="muted">New</span>
                    ) : (
                      pkr(s.previousNetMinor)
                    ),
                },
              ]),
          {
            h: 'Check',
            r: (s) => (
              <>
                {s.warnings.map((w) => (
                  <Pill key={w} tone={WARNINGS[w]?.tone ?? 'warn'}>
                    {WARNINGS[w]?.label ?? w}
                  </Pill>
                ))}
                {s.basicChanged && <Pill tone="warn">Basic changed</Pill>}
                {s.netMinor > 0 && !s.hasAccount && <Pill>No bank account</Pill>}
              </>
            ),
          },
          { h: 'Paid', r: (s) => (s.paidOn ? `${s.paidOn}` : s.netMinor > 0 ? 'Not yet' : '-') },
        ]}
      />
    </div>
  );
}
