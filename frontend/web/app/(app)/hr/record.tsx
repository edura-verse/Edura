import { fmtDate, fmtDay } from '../../../lib/format';
import { apiGet } from '../../../lib/session';
import { ActionButton, DataForm } from '../kit';
import { Card, SideCard, Table } from '../ui';
import { UploadDocument } from './client';
import { CONTRACT_LABEL, EmploymentPill } from './hr-ui';

/** A person's HR record as HR sees it, used on the staff page and on a manager's own My HR Record. */
export interface Profile {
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

export async function EmploymentTab({ p, manage }: { p: Profile; manage: boolean }) {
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

export function DocumentsTab({ p, manage }: { p: Profile; manage: boolean }) {
  const userId = p.userId;
  const api = `/hr/staff/${userId}`;
  return (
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
                  endpoint={`${api}/documents/${d.id}`}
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
  );
}

export function ContactsTab({ p, manage }: { p: Profile; manage: boolean }) {
  const api = `/hr/staff/${p.userId}`;
  return (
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
                  endpoint={`${api}/emergency-contacts/${c.id}`}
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
              endpoint={`${api}/emergency-contacts`}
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
  );
}
