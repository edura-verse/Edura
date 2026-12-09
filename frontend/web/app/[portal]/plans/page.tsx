import { redirect } from 'next/navigation';
import { fmtDate } from '../../../lib/format';
import { PORTAL_PATH, portalGet } from '../../../lib/portal';
import { PlanRequestActions } from './plan-actions';

export const metadata = { title: 'Plan requests · Edura internal' };

interface PlanRequest {
  institutionId: string;
  institution: string;
  schoolCode: string;
  from: string;
  to: string;
  toKey: string;
  headcount: { students: number; teachers: number } | null;
  requestedAt: string | null;
}

/** Schools asking for a bigger plan. Nothing changes for them until it is approved here. */
export default async function PortalPlans() {
  const rows = await portalGet<PlanRequest[]>('/plan-requests');
  if (!rows) redirect(`/${PORTAL_PATH}`);
  return (
    <div className="stack">
      <div className="page-head">
        <h1>Plan requests</h1>
        <p>
          Upgrades wait here until the organization's payment is checked. Approve to move the
          organization to the new plan now, or decline with a reason the organization will see.
        </p>
      </div>
      {rows.length === 0 && <p className="empty-state card">No plan requests waiting.</p>}
      {rows.map((r) => (
        <section key={r.institutionId} className="card card-body stack-sm">
          <h2>
            {r.institution} <small className="muted">({r.schoolCode})</small>
          </h2>
          <p>
            {r.from} → <strong>{r.to}</strong> · asked {fmtDate(r.requestedAt)}
            {r.headcount &&
              ` · says ${r.headcount.students} students and ${r.headcount.teachers} teachers`}
          </p>
          <PlanRequestActions
            slug={PORTAL_PATH}
            institutionId={r.institutionId}
            planKey={r.toKey}
          />
        </section>
      ))}
    </div>
  );
}
