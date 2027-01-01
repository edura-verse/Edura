import { apiGet, requirePermission } from '../../../../lib/session';
import { PageHead } from '../../ui';
import styles from '../admissions.module.css';
import type { Enquiry } from '../ui';
import { Board } from './board';

export const metadata = { title: 'Pipeline' };

export default async function PipelinePage({
  searchParams,
}: {
  searchParams: Promise<{ owner?: string; q?: string }>;
}) {
  const session = await requirePermission('admissions:read');
  const q = await searchParams;
  const qs = new URLSearchParams(
    Object.entries(q).filter(([, v]) => v) as [string, string][],
  ).toString();
  const [data, officers] = await Promise.all([
    apiGet<{
      stages: {
        id: string;
        name: string;
        kind: Enquiry['stageKind'];
        total: number;
        cards: Enquiry[];
      }[];
    }>(`/admissions/pipeline${qs ? `?${qs}` : ''}`),
    apiGet<{ userId: string; name: string }[]>('/admissions/officers'),
  ]);
  return (
    <div className="stack">
      <PageHead
        title="Pipeline"
        sub="Every enquiry in its stage. Drag a card, or use its Move to list. Approved and Not offered record a decision, Enrolled opens the enrolment form, and moving a decided enquiry back cancels the decision."
      />
      <form className="form card card-body" method="get">
        <div className={`row wrap ${styles.filters}`}>
          <label>
            Search
            <input
              name="q"
              defaultValue={q.q ?? ''}
              maxLength={100}
              placeholder="Child or guardian"
            />
          </label>
          <label>
            Officer
            <select name="owner" defaultValue={q.owner ?? ''}>
              <option value="">Anyone</option>
              <option value="me">Me</option>
              <option value="none">Not assigned</option>
              {(officers ?? []).map((o) => (
                <option key={o.userId} value={o.userId}>
                  {o.name}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className="btn secondary">
            Apply
          </button>
        </div>
      </form>
      {data ? (
        <Board columns={data.stages} manage={session.permissions.includes('admissions:manage')} />
      ) : (
        <p className="empty-state card">The pipeline could not be loaded.</p>
      )}
    </div>
  );
}
