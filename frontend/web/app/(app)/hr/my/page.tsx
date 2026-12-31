import { fmtDate, fmtDay } from '../../../../lib/format';
import { apiGet, can, hasFeature, isFamily, requireSession } from '../../../../lib/session';
import { Card, PageHead, Table } from '../../ui';
import { CONTRACT_LABEL, EmploymentPill, Tabs, UpgradeNotice } from '../hr-ui';
import { ContactsTab, DocumentsTab, EmploymentTab, type Profile } from '../record';

export const metadata = { title: 'My HR Record' };

interface Mine {
  designation: string | null;
  department: string | null;
  joinedOn: string | null;
  employment: { status: string; contractType: string | null; contractEnd: string | null };
  emergencyContacts: { id: string; name: string; relationship: string; phone: string }[];
  documents: { id: string; title: string; docType: string; uploadedAt: string }[];
}

const TABS = [
  { key: 'employment', label: 'Employment' },
  { key: 'documents', label: 'Documents' },
  { key: 'emergency', label: 'Emergency contacts' },
];

/**
 * A staff member's own employment details and documents. Someone who manages HR (the Owner, an
 * administrator, an HR manager) has nobody to ask, so they change their own record here.
 */
export default async function MyHr({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const s = await requireSession();
  if (isFamily(s)) return <p className="empty-state">HR records are for staff.</p>;
  if (!hasFeature(s, 'hr')) return <UpgradeNotice what="My HR Record" />;
  const failed = <p className="empty-state">Your HR record could not be loaded.</p>;

  if (can(s, 'hr:manage') && can(s, 'hr:read')) {
    const p = await apiGet<Profile>(`/hr/staff/${s.userId}`);
    if (!p) return failed;
    const asked = (await searchParams).tab;
    const tab = TABS.some((t) => t.key === asked) ? (asked as string) : 'employment';
    return (
      <div className="stack">
        <PageHead
          title="My HR Record"
          sub="Your own employment record. You manage HR, so you can change it here."
        />
        <Tabs tabs={TABS} current={tab} base="/hr/my" />
        {tab === 'employment' && <EmploymentTab p={p} manage />}
        {tab === 'documents' && <DocumentsTab p={p} manage />}
        {tab === 'emergency' && <ContactsTab p={p} manage />}
      </div>
    );
  }

  const m = await apiGet<Mine>('/me/hr');
  if (!m) return failed;
  return (
    <div className="stack">
      <PageHead
        title="My HR Record"
        sub="What the organization holds about your employment. Ask HR to change anything."
      />
      <Card title="Employment">
        <Table
          rows={[
            { k: 'Status', v: <EmploymentPill status={m.employment.status} /> },
            { k: 'Designation', v: m.designation ?? '—' },
            { k: 'Department', v: m.department ?? '—' },
            { k: 'Joined', v: fmtDate(m.joinedOn) },
            ...(m.employment.contractType
              ? [
                  {
                    k: 'Contract',
                    v: `${CONTRACT_LABEL[m.employment.contractType] ?? m.employment.contractType}${m.employment.contractEnd ? `, until ${fmtDate(m.employment.contractEnd)}` : ''}`,
                  },
                ]
              : []),
          ]}
          id={(r) => r.k}
          empty=""
          cols={[
            { h: 'Detail', r: (r) => r.k },
            { h: 'Value', r: (r) => r.v },
          ]}
        />
      </Card>
      <h2>Documents</h2>
      <Table
        rows={m.documents}
        id={(d) => d.id}
        empty="No documents on file."
        cols={[
          { h: 'Title', r: (d) => <a href={`/api/me/hr/documents/${d.id}/file`}>{d.title}</a> },
          { h: 'Added', r: (d) => fmtDay(d.uploadedAt) },
        ]}
      />
      <h2>Emergency contacts</h2>
      <Table
        rows={m.emergencyContacts}
        id={(c) => c.id}
        empty="No emergency contacts on file. Ask HR to add one."
        cols={[
          { h: 'Name', r: (c) => c.name },
          { h: 'Relationship', r: (c) => c.relationship },
          { h: 'Phone', r: (c) => c.phone },
        ]}
      />
    </div>
  );
}
