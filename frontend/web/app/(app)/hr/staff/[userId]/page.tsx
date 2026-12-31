import Link from 'next/link';
import { notFound } from 'next/navigation';
import { fmtDate, todayPk } from '../../../../../lib/format';
import { apiGet, can } from '../../../../../lib/session';
import { ActionButton, DataForm } from '../../../kit';
import { type LetterRow, LettersPanel } from '../../../letters-panel';
import { Card, PageHead, Table } from '../../../ui';
import {
  daysText,
  EmploymentPill,
  LeavePill,
  requireHr,
  scoreText,
  Tabs,
  UpgradeNotice,
} from '../../hr-ui';
import { ContactsTab, DocumentsTab, EmploymentTab, type Profile } from '../../record';

export const metadata = { title: 'Staff HR record' };

interface Balance {
  leaveTypeId: string;
  name: string;
  entitled: number;
  taken: number;
  adjusted: number;
  balance: number;
  pending: number;
  annualDays: number | null;
}
interface App {
  id: string;
  typeName: string;
  from: string;
  to: string;
  days: number;
  status: string;
  reason: string | null;
}
interface Appraisal {
  id: string;
  cycleName: string;
  periodStart: string;
  status: string;
  cycleStatus: string;
  reviewer: string | null;
  scoreBps: number | null;
}

const TABS = [
  { key: 'employment', label: 'Employment' },
  { key: 'documents', label: 'Documents' },
  { key: 'emergency', label: 'Emergency contacts' },
  { key: 'leave', label: 'Leave' },
  { key: 'appraisals', label: 'Appraisals' },
  { key: 'letters', label: 'Letters' },
];
export default async function StaffHrRecord({
  params,
  searchParams,
}: {
  params: Promise<{ userId: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  const { userId } = await params;
  const asked = (await searchParams).tab;
  const tab = TABS.some((t) => t.key === asked) ? (asked as string) : 'employment';
  const s = await requireHr('hr:read');
  if (!s) return <UpgradeNotice what="HR" />;
  const p = await apiGet<Profile>(`/hr/staff/${userId}`);
  if (!p) notFound();
  const manage = can(s, 'hr:manage');
  const e = p.employment;
  const year = Number(todayPk().slice(0, 4));
  const base = `/hr/staff/${userId}`;

  return (
    <div className="stack">
      <PageHead
        title={p.name}
        sub={[p.designation, p.department, p.employeeId && `ID ${p.employeeId}`]
          .filter(Boolean)
          .join(' · ')}
        actions={
          <>
            <EmploymentPill status={e.status} />
            {manage &&
              userId !== s.userId &&
              (e.status === 'active' || e.status === 'probation') && (
                <Link className="btn secondary" href={`${base}/exit`}>
                  Start exit
                </Link>
              )}
            {manage && e.status === 'notice' && (
              <Link className="btn secondary" href={`${base}/exit`}>
                Exit checklist
              </Link>
            )}
            {manage && e.status === 'exited' && (
              <ActionButton
                label="Rehire"
                endpoint={`${base}/rehire`}
                confirm={`Rehire ${p.name}? They will be able to sign in again.`}
              />
            )}
          </>
        }
      />
      <Tabs tabs={TABS} current={tab} base={base} />
      {tab === 'employment' && <EmploymentTab p={p} manage={manage} />}
      {tab === 'documents' && <DocumentsTab p={p} manage={manage} />}
      {tab === 'emergency' && <ContactsTab p={p} manage={manage} />}
      {tab === 'leave' && <LeaveTab userId={userId} year={year} manage={manage} />}
      {tab === 'appraisals' && <AppraisalsTab userId={userId} />}
      {tab === 'letters' && <LettersTab userId={userId} canIssue={can(s, 'letters:issue')} />}
    </div>
  );
}

async function LeaveTab({
  userId,
  year,
  manage,
}: {
  userId: string;
  year: number;
  manage: boolean;
}) {
  const [balances, apps] = await Promise.all([
    apiGet<Balance[]>(`/leave/balances/${userId}?year=${year}`),
    apiGet<{ items: App[] }>(`/leave/applications?userId=${userId}&pageSize=50`),
  ]);
  return (
    <>
      <Table
        title={`Balance for ${year}`}
        unit={['leave type', 'leave types']}
        rows={balances ?? []}
        id={(b) => b.leaveTypeId}
        empty="No leave types are set up yet. Add them under Leave Types."
        cols={[
          { h: 'Leave type', r: (b) => b.name },
          { h: 'Entitled', r: (b) => (b.annualDays === null ? 'No limit' : daysText(b.entitled)) },
          { h: 'Taken', r: (b) => daysText(b.taken) },
          { h: 'Adjusted', r: (b) => daysText(b.adjusted) },
          { h: 'Waiting for approval', r: (b) => daysText(b.pending) },
          { h: 'Left', r: (b) => (b.annualDays === null ? '—' : daysText(b.balance)) },
        ]}
      />
      {manage && (balances ?? []).some((b) => b.annualDays !== null) && (
        <>
          <h2>Adjust a balance</h2>
          <DataForm
            endpoint="/leave/adjustments"
            submit="Add adjustment"
            extra={{ userId, year }}
            fields={[
              {
                name: 'leaveTypeId',
                label: 'Leave type',
                type: 'select',
                required: true,
                options: (balances ?? [])
                  .filter((b) => b.annualDays !== null)
                  .map((b) => ({ value: b.leaveTypeId, label: b.name })),
              },
              {
                name: 'days',
                label: 'Days to add (use a minus sign to take away)',
                type: 'number',
                required: true,
                min: -366,
                max: 366,
                step: '0.5',
              },
              { name: 'note', label: 'Reason', required: true, maxLength: 300 },
            ]}
          />
        </>
      )}
      <Table
        title="Applications"
        unit={['application', 'applications']}
        rows={apps?.items ?? []}
        id={(a) => a.id}
        empty="No leave applications."
        cols={[
          { h: 'Leave', r: (a) => a.typeName },
          {
            h: 'Dates',
            r: (a) =>
              a.from === a.to ? fmtDate(a.from) : `${fmtDate(a.from)} to ${fmtDate(a.to)}`,
          },
          { h: 'Days', r: (a) => daysText(a.days) },
          { h: 'Status', r: (a) => <LeavePill status={a.status} /> },
        ]}
      />
    </>
  );
}

async function AppraisalsTab({ userId }: { userId: string }) {
  const rows = (await apiGet<Appraisal[]>(`/hr/staff/${userId}/appraisals`)) ?? [];
  return (
    <Table
      rows={rows}
      id={(a) => a.id}
      empty="No appraisals yet."
      cols={[
        { h: 'Cycle', r: (a) => <Link href={`/appraisals/review/${a.id}`}>{a.cycleName}</Link> },
        { h: 'Reviewer', r: (a) => a.reviewer ?? 'Not assigned' },
        { h: 'Progress', r: (a) => a.status.replace('_', ' ') },
        { h: 'Score', r: (a) => scoreText(a.scoreBps) },
      ]}
    />
  );
}

async function LettersTab({ userId, canIssue }: { userId: string; canIssue: boolean }) {
  if (!canIssue) return <p className="empty-state card">You cannot issue letters.</p>;
  const list = await apiGet<LetterRow[]>(`/letters?userId=${userId}`);
  return (
    <Card title="Letters">
      <LettersPanel letters={list ?? []} issueHref={`/staff/${userId}/letter`} />
    </Card>
  );
}
