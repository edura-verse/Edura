import Link from 'next/link';
import { apiGet, can, requirePermission } from '../../../../lib/session';
import { VoucherForm } from './voucher-form';

export const metadata = { title: 'Create vouchers' };

export default async function NewVoucherPage() {
  const session = await requirePermission('fees:manage');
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
  const set = can(session, 'settings:read')
    ? await apiGet<{ hasLogo: boolean; hasPaymentDetails: boolean }>('/settings')
    : null;
  return (
    <div className="stack narrow-page">
      <div className="page-head">
        <h1>Create fee vouchers</h1>
        <p>One voucher is created for each student. Only active students can be billed.</p>
      </div>
      {set && !set.hasLogo && (
        <p className="notice">
          Vouchers print without the school's logo.{' '}
          {can(session, 'settings:manage') ? (
            <Link href="/admin/settings">Add it in Settings</Link>
          ) : (
            'Ask an administrator to add it in Settings.'
          )}
        </p>
      )}
      {set && !set.hasPaymentDetails && (
        <p className="notice">
          Vouchers do not say where to pay yet, so they tell families to pay at the school office.{' '}
          {can(session, 'billing:manage') ? (
            <Link href="/admin/organization#payment">Set where families pay</Link>
          ) : (
            'Ask a Super Admin to set it in Admin, Organization.'
          )}
        </p>
      )}
      <VoucherForm students={students.filter((s) => s.status === 'active')} />
    </div>
  );
}
