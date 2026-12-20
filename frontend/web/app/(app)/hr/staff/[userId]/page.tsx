import Link from 'next/link';
import { notFound } from 'next/navigation';
import { fmtDate, fmtDay, todayPk } from '../../../../../lib/format';
import { apiGet, can } from '../../../../../lib/session';
import { ActionButton, DataForm } from '../../../kit';
import { type LetterRow, LettersPanel } from '../../../letters-panel';
import { Card, PageHead, SideCard, Table } from '../../../ui';
import { UploadDocument } from '../../client';
import {
  CONTRACT_LABEL,
  daysText,
  EmploymentPill,
  LeavePill,
  requireHr,
  scoreText,
  Tabs,
  UpgradeNotice,
} from '../../hr-ui';

export const metadata = { title: 'Staff HR record' };

interface Profile {
  userId: string;
  name: string;
  email: string | null;
  employeeId: string | null;
  designation: string | null;
  department: string | null;
  joinedOn: string | null;
  archivedAt: string | null;
  employment: {
    status: string;
    recorded: boolean;
    contractType: string | null;
    contractStart: string | null;
    contractEnd: string | null;
    probationEnd: string | null;
    reportingManager: { userId: string; name: string | null } | null;
    exitKind: string | null;
    exitReason: string | null;
    noticeGivenOn: string | null;
    lastWorkingDay: string | null;
    exitedOn: string | null;
    finalSettlement: boolean;
  };
  designationHistory: {
    designation: string | null;
    department: string | null;
    effectiveFrom: string;
    recordedBy: string;
  }[];
  emergencyContacts: { id: string; name: string; relationship: string; phone: string }[];
  documents: {
    id: string;
    docType: string;
    title: string;
    uploadedAt: string;
    uploadedBy: string;
  }[];
}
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
const DOC_TYPE: Record<string, string> = {
  cnic: 'CNIC',
  degree: 'Degree or certificate',
  contract: 'Contract',
  other: 'Other',
};
const EXIT_KIND: Record<string, string> = {
  resignation: 'Resignation',
  termination: 'Termination',
  retirement: 'Retirement',
  end_of_contract: 'End of contract',
};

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
            {manage && (e.status === 'active' || e.status === 'probation') && (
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
      {tab === 'documents' && (
        <div className={manage ? 'page-split' : undefined}>
          <Table
            title="Documents"
            unit={['document', 'documents']}
            rows={p.documents}
            id={(d) => d.id}
            empty="No documents yet."
            cols={[
              {
                h: 'Document',
                r: (d) => <a href={`/api/hr/documents/${d.id}/file`}>{d.title}</a>,
              },
              { h: 'Type', r: (d) => DOC_TYPE[d.docType] ?? d.docType },
              { h: 'Added', r: (d) => `${fmtDay(d.uploadedAt)} by ${d.uploadedBy}` },
              {
                h: '',
                right: true,
                r: (d) =>
                  manage && (
                    <ActionButton
                      label="Remove"
                      tone="danger"
                      method="DELETE"
                      endpoint={`${base}/documents/${d.id}`}
                      confirm={`Remove ${d.title}?`}
                    />
                  ),
              },
            ]}
          />
          {manage && (
            <div className="side-stack">
              <SideCard icon="clipboard" title="Add a document">
                <UploadDocument userId={userId} />
              </SideCard>
            </div>
          )}
        </div>
      )}
      {tab === 'emergency' && (
        <div className={manage && p.emergencyContacts.length < 5 ? 'page-split' : undefined}>
          <Table
            title="Emergency contacts"
            unit={['contact', 'contacts']}
            rows={p.emergencyContacts}
            id={(c) => c.id}
            empty="No emergency contacts yet."
            cols={[
              { h: 'Name', r: (c) => c.name },
              { h: 'Relationship', r: (c) => c.relationship },
              { h: 'Phone', r: (c) => <a href={`tel:${c.phone}`}>{c.phone}</a> },
              {
                h: '',
                right: true,
                r: (c) =>
                  manage && (
                    <ActionButton
                      label="Remove"
                      tone="danger"
                      method="DELETE"
                      endpoint={`${base}/emergency-contacts/${c.id}`}
                      confirm={`Remove ${c.name}?`}
                    />
                  ),
              },
            ]}
          />
          {manage && p.emergencyContacts.length < 5 && (
            <div className="side-stack">
              <SideCard icon="user" title="Add a contact">
                <DataForm
                  endpoint={`${base}/emergency-contacts`}
                  submit="+ Add contact"
                  fields={[
                    { name: 'name', label: 'Name', required: true, maxLength: 100 },
                    { name: 'relationship', label: 'Relationship', required: true, maxLength: 40 },
                    {
                      name: 'phone',
                      label: 'Mobile number',
                      type: 'tel',
                      required: true,
                      placeholder: '0300 1234567',
                    },
                  ]}
                />
              </SideCard>
            </div>
          )}
        </div>
      )}
      {tab === 'leave' && <LeaveTab userId={userId} year={year} manage={manage} />}
      {tab === 'appraisals' && <AppraisalsTab userId={userId} />}
      {tab === 'letters' && <LettersTab userId={userId} canIssue={can(s, 'letters:issue')} />}
    </div>
  );
}

async function EmploymentTab({ p, manage }: { p: Profile; manage: boolean }) {
  const e = p.employment;
  const staff = (await apiGet<{ userId: string; name: string }[]>('/people/staff')) ?? [];
  const editable = e.status === 'active' || e.status === 'probation';
  return (
    <>
      <Card title="Employment">
        <dl className="kv">
          <dt>Status</dt>
          <dd>
            <EmploymentPill status={e.status} />
          </dd>
          <dt>Contract</dt>
          <dd>
            {e.contractType ? (CONTRACT_LABEL[e.contractType] ?? e.contractType) : 'Not recorded'}
            {e.contractStart && ` from ${fmtDate(e.contractStart)}`}
            {e.contractEnd && ` to ${fmtDate(e.contractEnd)}`}
          </dd>
          <dt>Probation ends</dt>
          <dd>{fmtDate(e.probationEnd)}</dd>
          <dt>Reports to</dt>
          <dd>{e.reportingManager?.name ?? '—'}</dd>
          <dt>Joined</dt>
          <dd>{fmtDate(p.joinedOn)}</dd>
          {e.exitKind && (
            <>
              <dt>Exit</dt>
              <dd>
                {EXIT_KIND[e.exitKind] ?? e.exitKind}
                {e.exitReason && `: ${e.exitReason}`}. Notice given {fmtDate(e.noticeGivenOn)}, last
                working day {fmtDate(e.lastWorkingDay)}
                {e.exitedOn && `, left on ${fmtDate(e.exitedOn)}`}
                {e.finalSettlement && '. Final settlement is due in payroll.'}
              </dd>
            </>
          )}
        </dl>
      </Card>
      {manage && editable && (
        <>
          <h2>Change employment details</h2>
          <DataForm
            method="PUT"
            endpoint={`/hr/staff/${p.userId}/employment`}
            submit="Save"
            reset={false}
            fields={[
              {
                name: 'status',
                label: 'Status',
                type: 'select',
                required: true,
                defaultValue: e.status,
                options: [
                  { value: 'active', label: 'Active' },
                  { value: 'probation', label: 'On probation' },
                ],
              },
              {
                name: 'contractType',
                label: 'Contract type',
                type: 'select',
                defaultValue: e.contractType ?? '',
                options: [
                  { value: '', label: 'Not recorded' },
                  ...Object.entries(CONTRACT_LABEL).map(([value, label]) => ({ value, label })),
                ],
              },
              {
                name: 'contractStart',
                label: 'Contract starts',
                type: 'date',
                defaultValue: e.contractStart ?? '',
              },
              {
                name: 'contractEnd',
                label: 'Contract ends',
                type: 'date',
                defaultValue: e.contractEnd ?? '',
              },
              {
                name: 'probationEnd',
                label: 'Probation ends',
                type: 'date',
                defaultValue: e.probationEnd ?? '',
              },
              {
                name: 'reportingManagerUserId',
                label: 'Reports to',
                type: 'select',
                defaultValue: e.reportingManager?.userId ?? '',
                options: [
                  { value: '', label: 'Nobody' },
                  ...staff
                    .filter((x) => x.userId !== p.userId)
                    .map((x) => ({ value: x.userId, label: x.name })),
                ],
              },
              {
                name: 'designation',
                label: 'Designation',
                defaultValue: p.designation ?? '',
                maxLength: 100,
              },
              {
                name: 'department',
                label: 'Department',
                defaultValue: p.department ?? '',
                maxLength: 100,
              },
              {
                name: 'effectiveFrom',
                label: 'A new designation or department takes effect on',
                type: 'date',
                hint: 'Leave empty for today.',
              },
            ]}
          />
        </>
      )}
      <Table
        title="Designation history"
        unit={['change', 'changes']}
        rows={p.designationHistory}
        id={(h) => `${h.effectiveFrom}-${h.designation}-${h.department}`}
        empty="No changes recorded yet."
        cols={[
          { h: 'From', r: (h) => fmtDate(h.effectiveFrom) },
          { h: 'Designation', r: (h) => h.designation ?? '—' },
          { h: 'Department', r: (h) => h.department ?? '—' },
          { h: 'Recorded by', r: (h) => h.recordedBy },
        ]}
      />
    </>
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
