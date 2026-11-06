import Link from 'next/link';
import { notFound } from 'next/navigation';
import { apiGet, can, requirePermission } from '../../../../lib/session';
import { ActionButton, DataForm } from '../../kit';
import { Card, PageHead } from '../../ui';

export const metadata = { title: 'Staff member' };

interface S {
  userId: string;
  name: string;
  email: string | null;
  role: string;
  employeeId: string | null;
  designation: string | null;
  department: string | null;
  phone: string | null;
  qualifications: string | null;
  joinedOn: string | null;
}

export default async function StaffMember({ params }: { params: Promise<{ userId: string }> }) {
  const { userId } = await params;
  const s = await requirePermission('people:read');
  const x = ((await apiGet<S[]>('/people/staff')) ?? []).find((r) => r.userId === userId);
  if (!x) notFound();
  const manage = can(s, 'people:manage');
  return (
    <div className="stack">
      <PageHead
        title={x.name}
        sub={`${x.role}${x.email ? ` · ${x.email}` : ''}`}
        actions={
          <Link className="btn secondary" href="/staff">
            Back
          </Link>
        }
      />
      {manage ? (
        <Card title="Employment details">
          <DataForm
            method="PATCH"
            endpoint={`/people/staff/${x.userId}/profile`}
            submit="Save"
            reset={false}
            fields={[
              {
                name: 'employeeId',
                label: 'Employee ID',
                defaultValue: x.employeeId ?? '',
                maxLength: 30,
              },
              {
                name: 'designation',
                label: 'Designation',
                defaultValue: x.designation ?? '',
                maxLength: 100,
              },
              {
                name: 'department',
                label: 'Department',
                defaultValue: x.department ?? '',
                maxLength: 100,
              },
              { name: 'phone', label: 'Phone', type: 'tel', defaultValue: x.phone ?? '' },
              {
                name: 'qualifications',
                label: 'Qualifications',
                type: 'textarea',
                defaultValue: x.qualifications ?? '',
                maxLength: 300,
              },
              {
                name: 'joinedOn',
                label: 'Joining date',
                type: 'date',
                defaultValue: x.joinedOn ?? '',
              },
            ]}
          />
          {x.role !== 'owner' && (
            <ActionButton
              label="Archive staff member"
              tone="danger"
              endpoint={`/people/staff/${x.userId}/archive`}
              confirm={`Archive ${x.name}? They will not be able to sign in.`}
            />
          )}
        </Card>
      ) : (
        <Card>
          <p>
            {x.designation ?? 'No designation'} · {x.department ?? 'No department'}
          </p>
        </Card>
      )}
    </div>
  );
}
