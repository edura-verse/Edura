import { apiGet, requirePermission } from '../../../../lib/session';
import { VoucherForm } from './voucher-form';

export const metadata = { title: 'Create vouchers' };

export default async function NewVoucherPage() {
  await requirePermission('fees:manage');
  const students =
    (await apiGet<
      {
        userId: string;
        name: string;
        username: string | null;
        status: string;
        className: string | null;
        sectionName: string | null;
        gender: string | null;
      }[]
    >('/people/students')) ?? [];
  return (
    <div className="stack narrow-page">
      <div className="page-head">
        <h1>Create fee vouchers</h1>
        <p>One voucher is created for each student. Only active students can be billed.</p>
      </div>
      <VoucherForm students={students.filter((s) => s.status === 'active')} />
    </div>
  );
}
