import Link from 'next/link';
import { notFound } from 'next/navigation';
import { pkr, todayPk } from '../../../../../lib/format';
import { apiGet, requirePermission } from '../../../../../lib/session';
import { classLabel, type FeeStudent } from '../../../fees/shared';
import { CollectForm } from './collect-form';

export const metadata = { title: 'Collect from a student' };

/** One amount from a family, spread over the student's oldest open vouchers, under one receipt. */
export default async function CollectStudent({
  params,
}: {
  params: Promise<{ studentId: string }>;
}) {
  await requirePermission('fees:manage');
  const { studentId } = await params;
  if (!/^[0-9a-f-]{36}$/.test(studentId)) notFound();
  const r = await apiGet<{ student: FeeStudent & { name: string }; totals: { dueMinor: number } }>(
    `/fees/students/${studentId}`,
  );
  if (!r) notFound();
  return (
    <div className="stack narrow-page">
      <div className="page-head">
        <p>
          <Link href="/finance/collect">← Collect fee</Link>
        </p>
        <h1>Collect from {r.student.name}</h1>
        <p>
          {classLabel(r.student) || 'No class'} · owes {pkr(r.totals.dueMinor)} across open
          vouchers. Type what the family paid; it is applied to the oldest vouchers first, and one
          receipt is made.
        </p>
      </div>
      {r.totals.dueMinor > 0 ? (
        <CollectForm studentId={studentId} dueMinor={r.totals.dueMinor} today={todayPk()} />
      ) : (
        <p className="notice">Nothing is due for this student.</p>
      )}
    </div>
  );
}
