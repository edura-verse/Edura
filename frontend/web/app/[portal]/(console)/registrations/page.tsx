import { redirect } from 'next/navigation';
import { fmtDate } from '../../../../lib/format';
import { PORTAL_PATH, portalGet } from '../../../../lib/portal';

export const metadata = { title: 'Registrations · Edura internal' };

interface Registration {
  institutionId: string;
  name: string;
  type: string;
  schoolCode: string;
  status: string;
  registeredAt: string;
  plan: string | null;
  planPicked: string | null;
  city: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  students: number | null;
  teachers: number | null;
  ownerName: string | null;
  ownerEmail: string | null;
}

const TYPES: Record<string, string> = { tuition_center: 'Tuition center' };
const typeLabel = (t: string) => TYPES[t] ?? t.charAt(0).toUpperCase() + t.slice(1);
const dash = (v: string | number | null) => (v === null || v === '' ? '—' : v);

/**
 * Every registered organization, newest first, with what it gave at registration (owner request
 * 2026-12-09). Read-only. Organizations from before then have no city and may lack the rest.
 */
export default async function PortalRegistrations() {
  const rows = await portalGet<Registration[]>('/registrations');
  if (!rows) redirect(`/${PORTAL_PATH}`);
  return (
    <div className="stack">
      <div className="page-head">
        <h1>Registrations</h1>
        <p>
          Every organization registered on Edura, newest first: {rows.length} in all. "Chose" is the
          plan picked at registration; a bigger plan waits under Plan requests until approved.
        </p>
      </div>
      {rows.length === 0 ? (
        <p className="empty-state card">No organization has registered yet.</p>
      ) : (
        <section className="card">
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Registered</th>
                  <th>Organization</th>
                  <th>Plan</th>
                  <th>City and address</th>
                  <th>Contact</th>
                  <th>Students / teachers</th>
                  <th>Owner</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.institutionId}>
                    <td>{fmtDate(r.registeredAt.slice(0, 10))}</td>
                    <td className="cell-stack">
                      <strong>{r.name}</strong>
                      <small>
                        {typeLabel(r.type)} · {r.schoolCode}
                        {r.status !== 'active' && ` · ${r.status}`}
                      </small>
                    </td>
                    <td className="cell-stack">
                      <span>{dash(r.plan)}</span>
                      {r.planPicked && <small>chose {r.planPicked}</small>}
                    </td>
                    <td className="cell-stack">
                      <span>{dash(r.city)}</span>
                      <small>{dash(r.address)}</small>
                    </td>
                    <td className="cell-stack">
                      <span>{dash(r.phone)}</span>
                      <small>{dash(r.email)}</small>
                    </td>
                    <td>{r.students === null ? '—' : `${r.students} / ${r.teachers ?? '—'}`}</td>
                    <td className="cell-stack">
                      <span>{dash(r.ownerName)}</span>
                      <small>{dash(r.ownerEmail)}</small>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
