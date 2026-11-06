import Link from 'next/link';
import { notFound } from 'next/navigation';
import { apiGet, can, requirePermission } from '../../../../lib/session';
import { ActionButton, DataForm } from '../../kit';
import { Card, PageHead, Pill } from '../../ui';

export const metadata = { title: 'Student' };

interface S {
  userId: string;
  name: string;
  username: string | null;
  status: string;
  admissionNo: string | null;
  gender: string | null;
  dateOfBirth: string | null;
  phone: string | null;
  address: string | null;
  emergencyName: string | null;
  emergencyPhone: string | null;
  className: string | null;
  rollNo: string | null;
  guardians: { name: string; email: string | null; phone: string }[];
}

export default async function StudentPage({ params }: { params: Promise<{ userId: string }> }) {
  const { userId } = await params;
  const s = await requirePermission('people:read');
  const all = (await apiGet<S[]>('/people/students')) ?? [];
  const x = all.find((r) => r.userId === userId);
  if (!x) notFound();
  const manage = can(s, 'people:manage');
  return (
    <div className="stack">
      <PageHead
        title={x.name}
        sub={`${x.username ? `@${x.username} · ` : ''}${x.className ? `${x.className}${x.rollNo ? `, roll ${x.rollNo}` : ''}` : 'No class yet'}`}
        actions={
          <Link className="btn secondary" href="/students">
            Back
          </Link>
        }
      />
      <div className="grid-2">
        <Card title="Guardians and emergency contact">
          <ul className="todo">
            {x.guardians.map((g) => (
              <li key={g.phone}>
                <span>
                  {g.name} · {g.phone}
                  {g.email ? ` · ${g.email}` : ''}
                </span>
              </li>
            ))}
          </ul>
          <p>
            Status:{' '}
            <Pill tone={x.status === 'active' ? 'ok' : 'warn'}>
              {x.status === 'active' ? 'Active' : 'Pending payment'}
            </Pill>
          </p>
          <p className="muted">Fee, attendance and results history are in their own modules.</p>
          {manage && (
            <ActionButton
              label="Archive student"
              tone="danger"
              endpoint={`/people/student/${x.userId}/archive`}
              confirm={`Archive ${x.name}? They will not be able to sign in. Records are kept.`}
            />
          )}
        </Card>
        {manage && (
          <Card title="Profile">
            <DataForm
              method="PATCH"
              endpoint={`/people/students/${x.userId}/profile`}
              submit="Save profile"
              reset={false}
              fields={[
                {
                  name: 'admissionNo',
                  label: 'Admission number',
                  defaultValue: x.admissionNo ?? '',
                  maxLength: 30,
                },
                {
                  name: 'gender',
                  label: 'Gender',
                  type: 'select',
                  defaultValue: x.gender ?? '',
                  options: [
                    { value: 'male', label: 'Male' },
                    { value: 'female', label: 'Female' },
                    { value: 'other', label: 'Other' },
                  ],
                },
                {
                  name: 'dateOfBirth',
                  label: 'Date of birth',
                  type: 'date',
                  defaultValue: x.dateOfBirth ?? '',
                },
                { name: 'phone', label: 'Student phone', type: 'tel', defaultValue: x.phone ?? '' },
                {
                  name: 'address',
                  label: 'Address',
                  type: 'textarea',
                  defaultValue: x.address ?? '',
                  maxLength: 300,
                },
                {
                  name: 'emergencyName',
                  label: 'Emergency contact name',
                  defaultValue: x.emergencyName ?? '',
                  maxLength: 100,
                },
                {
                  name: 'emergencyPhone',
                  label: 'Emergency contact phone',
                  type: 'tel',
                  defaultValue: x.emergencyPhone ?? '',
                },
              ]}
            />
          </Card>
        )}
      </div>
    </div>
  );
}
