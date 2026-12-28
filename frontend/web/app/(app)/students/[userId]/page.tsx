import Link from 'next/link';
import { notFound } from 'next/navigation';
import { hint, hintProps } from '../../../../lib/hints';
import { apiGet, can, requirePermission } from '../../../../lib/session';
import { CustomValues, customFormFields, type Def } from '../../custom-values';
import { HistoryPanel } from '../../history-panel';
import { InfoHint } from '../../info-hint';
import { ActionButton, DataForm } from '../../kit';
import { AwardForm } from '../../learning/award-form';
import { type LetterRow, LettersPanel } from '../../letters-panel';
import { Card, Mail, PageHead, Pill, Table, Tel } from '../../ui';
import { PendingStudent } from '../pending-actions';
import { type Family, FamilyPanel } from './family-panel';
import { type Note, NotesPanel } from './notes-panel';
import { SignInCard } from './sign-in-card';

export const metadata = { title: 'Student' };

interface S {
  membershipId: string;
  userId: string;
  name: string;
  username: string | null;
  /** The address the student added at first sign-in; not a sign-in email. */
  contactEmail: string | null;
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
  quote: { id: string; label: string } | null;
  guardians: {
    name: string;
    email: string | null;
    phone: string | null;
    username: string | null;
  }[];
  custom: Record<string, unknown>;
}

interface Enrolment {
  sessionId: string;
  session: string;
  classId: string;
  className: string;
  section: string;
  rollNo: string | null;
  status: 'enrolled' | 'completed' | 'transferred_out';
  decision: string | null;
  movedTo: string | null;
  attendancePercent: number | null;
}
const YEAR_END: Record<string, string> = {
  enrolled: 'In this class',
  completed: 'Moved on',
  transferred_out: 'Left',
};
const DECISION: Record<string, string> = {
  promoted: 'Promoted',
  repeated: 'Repeated the year',
  transferred: 'Transferred',
  left: 'Left the institution',
};
const ACCOUNT: Record<string, [string, 'ok' | 'warn']> = {
  active: ['Active', 'ok'],
  pending_payment: ['Pending payment', 'warn'],
  suspended: ['Deactivated', 'warn'],
};

export default async function StudentPage({ params }: { params: Promise<{ userId: string }> }) {
  const { userId } = await params;
  const s = await requirePermission('people:read');
  const [students, defs] = await Promise.all([
    apiGet<S[]>('/people/students'),
    apiGet<Def[]>('/custom-fields?audience=student'),
  ]);
  const all = students ?? [];
  const x = all.find((r) => r.userId === userId);
  if (!x) notFound();
  const manage = can(s, 'people:manage');
  const history = can(s, 'academics:read')
    ? ((await apiGet<Enrolment[]>(`/academics/students/${userId}/classes`)) ?? [])
    : [];
  const family = await apiGet<Family>(`/student-tools/students/${userId}/family`);
  const notes = manage
    ? ((await apiGet<Note[]>(`/student-tools/students/${userId}/notes`)) ?? [])
    : null;
  const issuer = can(s, 'letters:issue');
  const letters = issuer
    ? {
        list: (await apiGet<LetterRow[]>(`/letters?userId=${userId}`)) ?? [],
      }
    : null;
  const [accountLabel, accountTone] = ACCOUNT[x.status] ?? [x.status, 'warn' as const];
  return (
    <div className="stack">
      <PageHead
        title={x.name}
        sub={`${x.username ? `@${x.username} · ` : ''}${x.className ? `${x.className}${x.rollNo ? `, roll ${x.rollNo}` : ''}` : 'No class yet'}`}
        actions={
          <>
            {x.status === 'active' && (
              <Link
                className="btn secondary"
                href={`/students/${userId}/preview`}
                {...hintProps('students.view_as')}
              >
                View as student
              </Link>
            )}
            <Link className="btn secondary" href="/students" {...hintProps('common.back')}>
              Back
            </Link>
          </>
        }
      />
      {manage && x.status === 'pending_payment' && (
        <Card title="Pending payment">
          <p className="muted">
            {x.quote
              ? `${x.name} is on quote ${x.quote.label}. Edit or delete the quote to change this student.`
              : `${x.name} was added before the Student Store and is on no quote, so they can never be paid for. Delete them, then enrol them again from the Student Store.`}
          </p>
          <PendingStudent userId={x.userId} name={x.name} quote={x.quote} after="/students" />
        </Card>
      )}
      <div className="grid-2">
        <Card title="Guardians and emergency contact">
          <ul className="todo">
            {x.guardians.map((g) => (
              <li key={`${g.name}-${g.phone}`}>
                <span>
                  {g.name}
                  {g.phone && (
                    <>
                      {' · '}
                      <Tel n={g.phone} />
                    </>
                  )}
                  {g.email && (
                    <>
                      {' · '}
                      <Mail to={g.email} />
                    </>
                  )}
                </span>
              </li>
            ))}
          </ul>
          {x.contactEmail && (
            <p>
              Student&apos;s email: <Mail to={x.contactEmail} />
            </p>
          )}
          <p>
            Status: <Pill tone={accountTone}>{accountLabel}</Pill>
          </p>
          <p className="muted">
            Fee and results history are in their own modules; every class they have been in is
            listed below.
          </p>
          {manage && (
            <>
              <ActionButton
                label="Archive student"
                hint={hint('students.archive')}
                tone="danger"
                endpoint={`/people/student/${x.userId}/archive`}
                confirm={`Archive ${x.name}? They will not be able to sign in. Records are kept.`}
              />
              <InfoHint id="students.archive" />
            </>
          )}
        </Card>
        {manage && (
          <Card title="Profile">
            <DataForm
              method="PATCH"
              endpoint={`/people/students/${x.userId}/profile`}
              submit="Save profile"
              hint={hint('students.save_profile')}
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
                ...customFormFields(defs ?? [], x.custom, { edit: true }),
              ]}
            />
          </Card>
        )}
      </div>
      {!manage && <CustomValues defs={defs ?? []} values={x.custom} />}
      {manage && (
        <Card title="Sign-in details">
          <SignInCard
            userId={x.userId}
            membershipId={x.membershipId}
            name={x.name}
            schoolCode={s.institutionSlug ?? ''}
            username={x.username}
            parentLogin={x.guardians[0]?.email ?? x.guardians[0]?.username ?? null}
          />
        </Card>
      )}
      <div className="grid-2">
        {family && (
          <Card title="Family">
            <FamilyPanel studentId={userId} family={family} canManage={manage} />
          </Card>
        )}
        {notes && (
          <Card title="Notes (private to staff)">
            <NotesPanel studentId={userId} notes={notes} />
          </Card>
        )}
      </div>
      {letters && (
        <Card title="Letters">
          <LettersPanel letters={letters.list} issueHref={`/students/${userId}/letter`} />
        </Card>
      )}
      {x.status === 'active' && can(s, 'assessments:manage') && <AwardForm studentId={userId} />}
      {can(s, 'academics:read') && (
        <section className="stack-sm">
          <Table
            title="Class history"
            unit={['year', 'years']}
            rows={history}
            id={(e) => `${e.sessionId}-${e.classId}`}
            empty="Not in any class yet."
            cols={[
              { h: 'Academic year', r: (e) => e.session },
              {
                h: 'Class',
                r: (e) => (
                  <Link href={`/academics/classes/${e.classId}`}>
                    {e.className} · {e.section}
                  </Link>
                ),
              },
              { h: 'Roll no.', r: (e) => e.rollNo ?? '—' },
              {
                h: 'How the year ended',
                r: (e) =>
                  e.decision
                    ? `${DECISION[e.decision] ?? e.decision}${e.movedTo ? ` → ${e.movedTo}` : ''}`
                    : YEAR_END[e.status],
              },
              {
                h: 'Attendance',
                r: (e) => (e.attendancePercent === null ? '—' : `${e.attendancePercent}%`),
              },
            ]}
          />
        </section>
      )}
      {can(s, 'audit:read') && <HistoryPanel type="user" id={userId} />}
    </div>
  );
}
