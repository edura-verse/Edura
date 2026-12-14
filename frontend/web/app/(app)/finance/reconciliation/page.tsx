import Link from 'next/link';
import { fmtDateTime } from '../../../../lib/format';
import { apiGet, can, requirePermission } from '../../../../lib/session';
import { PageHead, Table } from '../../ui';

export const metadata = { title: 'Bank Reconciliation' };

interface St {
  id: string;
  filename: string;
  lineCount: number;
  importedBy: string;
  createdAt: string;
  confirmed: number;
  open: number;
}

/** Bank statements matched against the payments recorded in Edura. A person confirms every match. */
export default async function Reconciliation() {
  const s = await requirePermission('finance:read');
  const rows = (await apiGet<St[]>('/fees/reconciliation/statements')) ?? [];
  return (
    <div className="stack">
      <PageHead
        title="Bank Reconciliation"
        sub="Upload the bank's statement (CSV). Money-in lines are matched to recorded payments by the voucher number in the narration, or by amount and date. Nothing is recorded or changed until you confirm a match."
        actions={
          can(s, 'finance:manage') ? (
            <Link className="btn small" href="/finance/reconciliation/new">
              Upload a statement
            </Link>
          ) : undefined
        }
      />
      <Table
        rows={rows}
        id={(r) => r.id}
        empty="No statements uploaded yet."
        cols={[
          {
            h: 'File',
            r: (r) => <Link href={`/finance/reconciliation/${r.id}`}>{r.filename}</Link>,
          },
          { h: 'Uploaded', r: (r) => fmtDateTime(r.createdAt) },
          { h: 'By', r: (r) => r.importedBy },
          { h: 'Money-in lines', r: (r) => r.lineCount },
          { h: 'Confirmed', r: (r) => r.confirmed },
          { h: 'Still open', r: (r) => r.open },
        ]}
      />
    </div>
  );
}
