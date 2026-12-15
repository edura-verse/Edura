import Link from 'next/link';
import { fmtDate, pkr } from '../../../../lib/format';
import { apiGet, can, requireSession } from '../../../../lib/session';
import { PageHead, Table } from '../../ui';

export const metadata = { title: 'Receipts' };

interface Row {
  id: string;
  receiptNo: number;
  studentName: string;
  totalMinor: number;
  receivedOn: string;
  method: string;
  reference: string | null;
  source: string;
}
const METHOD: Record<string, string> = {
  cash: 'Cash',
  bank_transfer: 'Bank transfer',
  mobile_wallet: 'Mobile wallet',
  cheque: 'Cheque',
  online: 'Online',
  other: 'Other',
};

/** Every payment received, numbered. A family sees its own children's; staff see the organization's. */
export default async function Receipts() {
  const s = await requireSession();
  const staff = can(s, 'fees:read');
  const rows = (await apiGet<Row[]>(staff ? '/fees/receipts' : '/me/receipts')) ?? [];
  const base = staff ? '/api/fees' : '/api/me';
  return (
    <div className="stack">
      <PageHead
        title="Receipts"
        sub={
          staff
            ? 'Every payment received, newest first. One receipt can cover several vouchers.'
            : 'Your payment history. Open a receipt to see what it paid, or download it as a PDF.'
        }
      />
      <Table
        rows={rows}
        id={(r) => r.id}
        empty="No payments yet."
        cols={[
          {
            h: 'Receipt',
            r: (r) => <Link href={`/fees/receipts/${r.receiptNo}`}>No. {r.receiptNo}</Link>,
          },
          { h: 'Date', r: (r) => fmtDate(r.receivedOn) },
          { h: 'Student', r: (r) => r.studentName },
          { h: 'Amount', r: (r) => pkr(r.totalMinor) },
          {
            h: 'Method',
            r: (r) => `${METHOD[r.method] ?? r.method}${r.reference ? ` (${r.reference})` : ''}`,
          },
          {
            h: 'PDF',
            r: (r) => (
              <a href={`${base}/receipts/${r.receiptNo}/pdf`} download>
                Download PDF
              </a>
            ),
          },
        ]}
      />
    </div>
  );
}
