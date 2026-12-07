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
    ? await apiGet<{ hasLogo: boolean; bankAccountNo: string | null }>('/settings')
    : null;
  const missing = set
    ? [!set.hasLogo && 'logo', !set.bankAccountNo && 'bank details'].filter((x): x is string =>
        Boolean(x),
      )
    : [];
  return (
    <div className="stack narrow-page">
      <div className="page-head">
        <h1>Create fee vouchers</h1>
        <p>One voucher is created for each student. Only active students can be billed.</p>
      </div>
      {missing.length > 0 && (
        <p className="notice">
          Vouchers print without the school's {missing.join(' and ')}.{' '}
          {can(session, 'settings:manage') ? (
            <Link href="/admin/settings">Add them in Settings</Link>
          ) : (
            'Ask an administrator to add them in Settings.'
          )}
        </p>
      )}
      <VoucherForm students={students.filter((s) => s.status === 'active')} />
    </div>
  );
}
