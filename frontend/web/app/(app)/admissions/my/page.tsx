import { forbidden } from 'next/navigation';
import { fmtDate, fmtDay } from '../../../../lib/format';
import { apiGet, requireSession } from '../../../../lib/session';
import { Card, PageHead } from '../../ui';

export const metadata = { title: 'Application Status' };

interface Row {
  ref: string;
  childName: string;
  desiredClass: string | null;
  campusName: string;
  status: string;
  assessmentOn: string | null;
  updatedAt: string;
}

/** A guardian's view of the applications they made: a plain status and nothing else. */
export default async function MyApplications() {
  const session = await requireSession();
  if (!session.roles.includes('guardian')) forbidden();
  const rows = (await apiGet<Row[]>('/me/admissions')) ?? [];
  return (
    <div className="stack">
      <PageHead title="Application Status" sub="Where your child's application to join is up to." />
      {rows.length === 0 && (
        <p className="empty-state card">
          There is no application on file for your email address yet.
        </p>
      )}
      {rows.map((r) => (
        <Card key={r.ref} title={r.childName}>
          <dl className="kv">
            <dt>Reference</dt>
            <dd>{r.ref}</dd>
            <dt>Class</dt>
            <dd>{r.desiredClass ?? '—'}</dd>
            <dt>Campus</dt>
            <dd>{r.campusName}</dd>
            <dt>Status</dt>
            <dd>
              <strong>{r.status}</strong>
            </dd>
            {r.assessmentOn && (
              <>
                <dt>Assessment on</dt>
                <dd>{fmtDate(r.assessmentOn)}</dd>
              </>
            )}
            <dt>Last updated</dt>
            <dd>{fmtDay(r.updatedAt)}</dd>
          </dl>
        </Card>
      ))}
    </div>
  );
}
