import { notFound } from 'next/navigation';
import { fmtDate, pkr } from '../../../../../lib/format';
import { apiGet, requirePermission } from '../../../../../lib/session';
import { PrintButton } from '../../../people-ui';

export const metadata = { title: 'Receipt' };

export default async function Receipt({ params }: { params: Promise<{ id: string }> }) {
  await requirePermission('fees:read');
  const r = await apiGet<{
    id: string;
    amountMinor: number;
    receivedOn: string;
    method: string;
    reference: string | null;
    collector: string;
    voucherTitle: string;
    student: string;
    balanceMinor: number;
    school: { name: string; address: string | null; phone: string | null };
  }>(`/finance/receipts/${(await params).id}`);
  if (!r) notFound();
  return (
    <div className="stack narrow-page">
      <section className="card card-body">
        <h1>{r.school.name}</h1>
        <p className="muted">{[r.school.address, r.school.phone].filter(Boolean).join(' · ')}</p>
        <h2>Fee receipt</h2>
        <dl className="creds">
          <div>
            <dt>Receipt no.</dt>
            <dd>{r.id.slice(-8).toUpperCase()}</dd>
          </div>
          <div>
            <dt>Date</dt>
            <dd>{fmtDate(r.receivedOn)}</dd>
          </div>
          <div>
            <dt>Student</dt>
            <dd>{r.student}</dd>
          </div>
          <div>
            <dt>For</dt>
            <dd>{r.voucherTitle}</dd>
          </div>
          <div>
            <dt>Amount received</dt>
            <dd>
              <strong>{pkr(r.amountMinor)}</strong>
            </dd>
          </div>
          <div>
            <dt>Method</dt>
            <dd>
              {r.method.replace('_', ' ')}
              {r.reference ? ` (${r.reference})` : ''}
            </dd>
          </div>
          <div>
            <dt>Balance still due</dt>
            <dd>{pkr(r.balanceMinor)}</dd>
          </div>
          <div>
            <dt>Received by</dt>
            <dd>{r.collector}</dd>
          </div>
        </dl>
      </section>
      <div className="row no-print">
        <PrintButton />
      </div>
    </div>
  );
}
