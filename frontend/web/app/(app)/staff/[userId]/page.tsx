import Link from 'next/link';
import { notFound } from 'next/navigation';
import { apiGet, can, hasFeature, requirePermission } from '../../../../lib/session';
import { CustomValues, customFormFields, type Def } from '../../custom-values';
import { HistoryPanel } from '../../history-panel';
import { ActionButton, DataForm } from '../../kit';
import { type LetterRow, LettersPanel } from '../../letters-panel';
import { Card, campusLabel, PageHead } from '../../ui';

export const metadata = { title: 'Staff member' };

interface S {
  userId: string;
  name: string;
  email: string | null;
  /** Staff added without an email sign in with this. */
  username: string | null;
  role: string;
  employeeId: string | null;
  designation: string | null;
  department: string | null;
  phone: string | null;
  qualifications: string | null;
  joinedOn: string | null;
  salaryMinor: number | null;
  specialization: string | null;
  custom: Record<string, unknown>;
  subjects: { id: string; name: string }[];
  /** Where their staff roles apply; null = every campus. */
  campusIds: (string | null)[] | null;
}

export default async function StaffMember({ params }: { params: Promise<{ userId: string }> }) {
  const { userId } = await params;
  const s = await requirePermission('people:read');
  const [staff, defs, subjects] = await Promise.all([
    apiGet<S[]>('/people/staff'),
    apiGet<Def[]>('/custom-fields?audience=staff'),
    can(s, 'academics:read')
      ? apiGet<{ id: string; name: string; code: string | null }[]>('/academics/subjects')
      : Promise.resolve(null),
  ]);
  const x = (staff ?? []).find((r) => r.userId === userId);
  if (!x) notFound();
  const manage = can(s, 'people:manage');
  // Face check-in data: only the Owner (faces:manage) sees and changes it.
  const face = can(s, 'faces:manage')
    ? await apiGet<{ enrolled: boolean; enrolledAt: string | null; rescanAllowed: boolean }>(
        `/staff-attendance/faces/${userId}`,
      )
    : null;
  const letters = can(s, 'letters:issue')
    ? {
        list: (await apiGet<LetterRow[]>(`/letters?userId=${userId}`)) ?? [],
      }
    : null;
  const campusIds = x.campusIds ?? [];
  const everywhere = campusIds.includes(null);
  const where = everywhere
    ? s.campuses.length > 1
      ? 'All campuses'
      : (s.campuses[0]?.name ?? s.campus?.name ?? null)
    : campusIds.map((c) => campusLabel(c, s.campuses)).join(', ') || null;
  // Moving between campuses changes their roles: organization level, never the owner.
  const canMove =
    s.orgLevel && s.campuses.length > 1 && can(s, 'members:manage') && x.role !== 'owner';
  return (
    <div className="stack">
      <PageHead
        title={x.name}
        sub={[x.employeeId, x.role, x.email, x.username, where].filter(Boolean).join(' · ')}
        actions={
          <>
            {/* os-s3: the HR record (employment, leave, appraisals, exit) for HR staff on a plan with HR */}
            {hasFeature(s, 'hr') && can(s, 'hr:read') && (
              <Link className="btn secondary" href={`/hr/staff/${x.userId}`}>
                HR record
              </Link>
            )}
            <Link className="btn secondary" href="/staff">
              Back
            </Link>
          </>
        }
      />
      {manage && (
        <Card title="Account">
          <DataForm
            method="PATCH"
            endpoint={`/people/${x.userId}/account`}
            submit="Save account"
            reset={false}
            errors={{
              AUTHZ_PERMISSION_DENIED: 'You cannot change this person’s account.',
              PEOPLE_ACCOUNT_SHARED:
                'This account is also used at another institute, so it cannot be changed here.',
            }}
            fields={[
              { name: 'name', label: 'Full name', required: true, defaultValue: x.name },
              ...(s.roles.includes('owner') && x.userId !== s.userId
                ? [
                    {
                      name: 'email',
                      label: 'Email',
                      type: 'email' as const,
                      required: Boolean(x.email),
                      defaultValue: x.email ?? '',
                      hint: 'Only the Super Admin can change an email. They confirm it again with a code.',
                    },
                  ]
                : []),
            ]}
          />
          {x.role !== 'owner' && can(s, 'members:manage') && (
            <p>
              <Link href="/people/users">Change role</Link>
            </p>
          )}
        </Card>
      )}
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
                hint: 'Given automatically when they were added; change it if you use your own numbers.',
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
              {
                name: 'phone',
                label: 'Phone',
                type: 'tel',
                defaultValue: x.phone ?? '',
                placeholder: '0300 1234567',
                hint: 'A Pakistani mobile number.',
              },
              {
                name: 'qualifications',
                label: 'Qualifications',
                type: 'textarea',
                defaultValue: x.qualifications ?? '',
                maxLength: 300,
              },
              {
                name: 'specialization',
                label: 'Specialization',
                defaultValue: x.specialization ?? '',
                maxLength: 200,
                placeholder: 'e.g. Physics, O-level Mathematics',
              },
              ...(subjects?.length
                ? [
                    {
                      name: 'subjectIds',
                      label: 'Subjects they teach',
                      type: 'checks' as const,
                      options: subjects.map((j) => ({
                        value: j.id,
                        label: j.code ? `${j.name} (${j.code})` : j.name,
                      })),
                      defaultValue: x.subjects.map((j) => j.id),
                    },
                  ]
                : []),
              {
                name: 'joinedOn',
                label: 'Joining date',
                type: 'date',
                defaultValue: x.joinedOn ?? '',
              },
              {
                name: 'salaryMinor',
                label: 'Monthly salary (PKR)',
                type: 'number',
                money: true,
                min: 0,
                // Compulsory for staff; the owner (super admin) may have none.
                required: x.role !== 'owner',
                defaultValue: x.salaryMinor === null ? '' : x.salaryMinor / 100,
              },
              ...customFormFields(defs ?? [], x.custom, { edit: true }),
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
          {(x.specialization || x.subjects.length > 0) && (
            <p className="muted">
              {[x.specialization, x.subjects.map((j) => j.name).join(', ')]
                .filter(Boolean)
                .join(' · ')}
            </p>
          )}
        </Card>
      )}
      {!manage && <CustomValues defs={defs ?? []} values={x.custom} />}
      {manage && !canMove && (
        <Card title="Campus">
          <p>
            Works at: <strong>{where ?? 'No campus yet'}</strong>
          </p>
          <p className="muted">
            {s.campuses.length < 2 ? (
              <>
                Your organization has one campus, so there is nowhere to move {x.name} yet.
                {can(s, 'campuses:manage') && (
                  <>
                    {' '}
                    Add a campus under <Link href="/admin/campuses">Admin, Campuses</Link>; then you
                    can move staff and choose the campus when adding them.
                  </>
                )}
              </>
            ) : x.role === 'owner' ? (
              'The owner works at every campus.'
            ) : (
              <>
                To move {x.name} to another campus, switch to <strong>Whole organization</strong>{' '}
                from the campus menu at the top, then open this page again.
              </>
            )}
          </p>
        </Card>
      )}
      {canMove && (
        <Card title="Campuses">
          <p className="muted">
            Where {x.name} works. Moving them changes where they can sign in and teach; their class
            teacher and subject assignments in a campus they leave stay until you change them.
          </p>
          <DataForm
            method="PUT"
            endpoint={`/members/${x.userId}/campuses`}
            submit="Save campuses"
            reset={false}
            done="Saved. They work at the ticked campuses from their next page load."
            fields={[
              {
                name: 'campusIds',
                label: 'Works at',
                type: 'checks',
                options: s.campuses.map((c) => ({ value: c.id, label: c.name })),
                defaultValue: everywhere
                  ? s.campuses.map((c) => c.id)
                  : campusIds.filter((c): c is string => Boolean(c)),
              },
            ]}
          />
        </Card>
      )}
      {letters && (
        <Card title="Letters">
          <LettersPanel letters={letters.list} issueHref={`/staff/${userId}/letter`} />
        </Card>
      )}
      {face && (
        <Card title="Face check-in">
          {face.enrolled ? (
            <>
              <p>
                Face set up on{' '}
                {new Date(face.enrolledAt ?? '').toLocaleDateString('en-GB', {
                  timeZone: 'Asia/Karachi',
                })}
                . It is locked: {x.name} cannot change it unless you allow one re-scan.
                {face.rescanAllowed && ' A re-scan is allowed and waiting for them.'}
              </p>
              <div className="row">
                {!face.rescanAllowed && (
                  <ActionButton
                    label="Allow one face re-scan"
                    endpoint={`/staff-attendance/faces/${x.userId}/rescan`}
                  />
                )}
                <ActionButton
                  label="Delete face data"
                  method="DELETE"
                  endpoint={`/staff-attendance/faces/${x.userId}`}
                  confirm={`Delete ${x.name}'s face template and photo? They will set it up again at their next check-in.`}
                  tone="danger"
                />
              </div>
            </>
          ) : (
            <p className="muted">
              {x.name} has not set up face check-in. Edura asks them when face check-in is on for
              their campus.
            </p>
          )}
        </Card>
      )}
      {can(s, 'audit:read') && <HistoryPanel type="user" id={userId} />}
    </div>
  );
}
