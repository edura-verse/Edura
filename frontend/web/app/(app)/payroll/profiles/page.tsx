import Link from 'next/link';
import { pkr } from '../../../../lib/format';
import { apiGet, can } from '../../../../lib/session';
import { ActionLink, Card, campusCol, PageHead, Pill, Table } from '../../ui';
import { payrollPage } from '../shared';

export const metadata = { title: 'Salary Profiles' };

interface Profile {
  userId: string;
  name: string;
  employeeId: string | null;
  designation: string | null;
  department: string | null;
  campusId: string;
  structureName: string | null;
  basicMinor: number;
  bankName: string | null;
  ibanMasked: string | null;
  effectiveFrom: string;
  upcomingChangeOn: string | null;
}
interface Missing {
  userId: string;
  name: string;
  employeeId: string | null;
  designation: string | null;
}

export default async function Profiles() {
  const { session, blocked } = await payrollPage('payroll:read', 'Salary Profiles');
  if (blocked) return blocked;
  const data = await apiGet<{ profiles: Profile[]; withoutProfile: Missing[] }>(
    '/payroll/profiles',
  );
  const manage = can(session, 'payroll:manage');
  return (
    <div className="stack">
      <PageHead
        title="Salary Profiles"
        sub="What each staff member is paid: basic pay, structure and bank account. A change of pay is a new profile from a date; the old ones are kept as history."
      />
      {!!data?.withoutProfile.length && (
        <Card title={`${data.withoutProfile.length} staff without a salary profile`}>
          <p className="hint">They are not paid by payroll until they have one.</p>
          <ul className="plain-list">
            {data.withoutProfile.map((m) => (
              <li key={m.userId}>
                {manage ? <Link href={`/payroll/profiles/${m.userId}`}>{m.name}</Link> : m.name}
                {m.designation ? <span className="muted"> · {m.designation}</span> : null}
              </li>
            ))}
          </ul>
        </Card>
      )}
      <Table
        rows={data?.profiles ?? []}
        id={(p) => p.userId}
        empty="No salary profiles yet. Give each staff member one so payroll can pay them."
        cols={[
          ...campusCol<Profile>(session.campuses),
          {
            h: 'Staff',
            r: (p) => (
              <Link href={`/payroll/profiles/${p.userId}`}>
                {p.name}
                {p.employeeId ? <span className="muted"> · {p.employeeId}</span> : null}
              </Link>
            ),
          },
          { h: 'Role', r: (p) => [p.designation, p.department].filter(Boolean).join(' · ') || '-' },
          {
            h: 'Structure',
            r: (p) => p.structureName ?? <span className="muted">Basic only</span>,
          },
          { h: 'Basic pay', r: (p) => pkr(p.basicMinor) },
          {
            h: 'Bank account',
            r: (p) => [p.bankName, p.ibanMasked].filter(Boolean).join(' ') || <Pill>None</Pill>,
          },
          {
            h: 'Since',
            r: (p) => (
              <>
                {p.effectiveFrom}
                {p.upcomingChangeOn && <Pill tone="warn">Changes {p.upcomingChangeOn}</Pill>}
              </>
            ),
          },
          {
            h: '',
            right: true,
            r: (p) => (
              <ActionLink href={`/payroll/profiles/${p.userId}`}>
                {manage ? 'Open' : 'History'}
              </ActionLink>
            ),
          },
        ]}
      />
    </div>
  );
}
