import Link from 'next/link';
import { notFound } from 'next/navigation';
import { pkr } from '../../../../../lib/format';
import { apiGet, requireSession } from '../../../../../lib/session';
import { SandboxButtons } from './sandbox-buttons';

export const metadata = { title: 'Pay online' };

interface Intent {
  id: string;
  status: string;
  title: string;
  voucherNo: number;
  amountMinor: number;
  sandbox: boolean;
  receiptNo: number | null;
  failureReason: string | null;
}

/** The sandbox provider's stand-in for a checkout page. Real providers use their own hosted page. */
export default async function PayPage({ params }: { params: Promise<{ intentId: string }> }) {
  await requireSession();
  const { intentId } = await params;
  if (!/^[0-9a-f-]{36}$/.test(intentId)) notFound();
  const i = await apiGet<Intent>(`/me/payments/${intentId}`);
  if (!i) notFound();
  return (
    <div className="stack narrow-page">
      {i.sandbox && (
        <p role="note" className="alert">
          <strong>Test mode:</strong> this is a test payment page. No real money moves, and it is
          only available in testing environments.
        </p>
      )}
      <section className="card card-body stack-sm">
        <h1>Pay {pkr(i.amountMinor)}</h1>
        <p className="muted">
          {i.title} (voucher {i.voucherNo})
        </p>
        {i.status === 'pending' && i.sandbox && <SandboxButtons id={i.id} />}
        {i.status === 'succeeded' && (
          <p role="status" className="notice-ok">
            Payment received{i.receiptNo ? `: receipt no. ${i.receiptNo}` : ''}.{' '}
            {i.receiptNo && <Link href={`/fees/receipts/${i.receiptNo}`}>Open the receipt</Link>}
          </p>
        )}
        {i.status === 'failed' && (
          <p role="alert" className="alert">
            The payment did not go through{i.failureReason ? `: ${i.failureReason}` : ''}. Nothing
            was charged.
          </p>
        )}
        {(i.status === 'expired' || i.status === 'cancelled') && (
          <p role="alert" className="alert">
            This payment link is no longer open. Start again from Fees.
          </p>
        )}
        <Link href="/fees">Back to Fees</Link>
      </section>
    </div>
  );
}
