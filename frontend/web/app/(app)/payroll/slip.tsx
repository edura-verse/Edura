import { pkr } from '../../../lib/format';
import { Card, Pill, Stat, Table } from '../ui';
import { WARNINGS } from './shared';

// os-s4: the payslip body, shared by the run-review viewer and the staff member's own page.

export interface SlipLine {
  id: string;
  kind: string;
  label: string;
  amountMinor: number;
  explanation: string;
}
export interface SlipView {
  id: string;
  name: string;
  campusName: string;
  bankName: string | null;
  ibanMasked: string | null;
  periodLabel: string;
  kind: string;
  runStatus: string;
  grossMinor: number;
  deductionsMinor: number;
  netMinor: number;
  taxMinor: number;
  warnings: string[];
  paid: { on: string; method: string; reference: string | null } | null;
  lines: SlipLine[];
}

const lineCols = [
  { h: 'Item', r: (l: SlipLine) => l.label },
  {
    h: 'How it was worked out',
    r: (l: SlipLine) => <span className="muted">{l.explanation}</span>,
  },
  { h: 'Amount', r: (l: SlipLine) => pkr(l.amountMinor) },
];

export function SlipBody({ s, showWarnings }: { s: SlipView; showWarnings: boolean }) {
  const part = (kind: string) => s.lines.filter((l) => l.kind === kind);
  return (
    <>
      <dl className="stats">
        <Stat label="Gross pay" value={pkr(s.grossMinor)} icon="fees" hue="green" />
        <Stat label="Deductions" value={pkr(s.deductionsMinor)} icon="fees" hue="orange" />
        <Stat label="Net pay" value={pkr(s.netMinor)} icon="fees" hue="teal" />
      </dl>
      {showWarnings && s.warnings.length > 0 && (
        <p>
          {s.warnings.map((w) => (
            <Pill key={w} tone={WARNINGS[w]?.tone ?? 'warn'}>
              {WARNINGS[w]?.label ?? w}
            </Pill>
          ))}
        </p>
      )}
      <Card title="Earnings">
        <Table rows={part('earning')} id={(l) => l.id} empty="No earnings." cols={lineCols} />
      </Card>
      <Card title="Deductions">
        <Table
          rows={part('deduction')}
          id={(l) => l.id}
          empty="No deductions this month."
          cols={lineCols}
        />
      </Card>
      <p className="hint">
        {s.bankName || s.ibanMasked
          ? `Bank account: ${[s.bankName, s.ibanMasked].filter(Boolean).join(' ')}. `
          : 'No bank account on file. '}
        {s.paid
          ? `Paid on ${s.paid.on} by ${s.paid.method.replace('_', ' ')}${s.paid.reference ? ` (${s.paid.reference})` : ''}.`
          : 'Not paid yet.'}
      </p>
    </>
  );
}
