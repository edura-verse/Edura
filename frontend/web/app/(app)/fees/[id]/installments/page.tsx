import Link from 'next/link';
import { notFound } from 'next/navigation';
import { fmtDate, pkr, todayPk } from '../../../../../lib/format';
import { apiGet, requirePermission } from '../../../../../lib/session';
import type { Voucher } from '../../shared';
import { InstallmentForm } from './installment-form';

export const metadata = { title: 'Split into installments' };

/** One voucher becomes several smaller ones with their own due dates; the original stays as the record. */
export default async function Installments({ params }: { params: Promise<{ id: string }> }) {
  await requirePermission('fees:manage');
  const { id } = await params;
  const v = await apiGet<Voucher & { isSplit?: boolean; installment?: unknown }>(
    `/fees/vouchers/${id}`,
  );
  if (!v) notFound();
  const blocked = v.isSplit || v.installment || v.balanceMinor <= 0;
  return (
    <div className="stack narrow-page">
      <div className="page-head">
        <p>
          <Link href={`/fees/${id}`}>← Back to the voucher</Link>
        </p>
        <h1>Split into installments</h1>
        <p>
          Voucher {v.voucherNo} · {v.studentName} · {v.title}. Still due {pkr(v.balanceMinor)},
          originally due {fmtDate(v.dueOn)}.
        </p>
      </div>
      {blocked ? (
        <p role="alert" className="alert">
          This voucher cannot be split: it is already split, is itself an installment, or nothing is
          due on it.
        </p>
      ) : (
        <InstallmentForm id={id} balanceMinor={v.balanceMinor} today={todayPk()} />
      )}
    </div>
  );
}
