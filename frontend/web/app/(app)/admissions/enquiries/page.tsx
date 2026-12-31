import Link from 'next/link';
import { apiGet, requirePermission } from '../../../../lib/session';
import { PageHead, Pill, Table } from '../../ui';
import styles from '../admissions.module.css';
import {
  ChildLink,
  Contact,
  type Enquiry,
  FollowUp,
  type Paged,
  type Stage,
  StagePill,
} from '../ui';

export const metadata = { title: 'Enquiries' };

type Q = Record<string, string | undefined>;
const KEYS = ['view', 'stage', 'campus', 'owner', 'source', 'followUp', 'q', 'sort', 'dir', 'page'];

export default async function EnquiriesPage({ searchParams }: { searchParams: Promise<Q> }) {
  const session = await requirePermission('admissions:read');
  const q = await searchParams;
  const qs = (over: Q = {}) => {
    const p = new URLSearchParams();
    for (const k of KEYS) {
      const v = k in over ? over[k] : q[k];
      if (v) p.set(k, v);
    }
    return p.toString();
  };
  const [list, settings, officers] = await Promise.all([
    apiGet<Paged<Enquiry>>(`/admissions/enquiries?${qs()}`),
    apiGet<{ stages: Stage[]; sources: string[] }>('/admissions/settings'),
    apiGet<{ userId: string; name: string }[]>('/admissions/officers'),
  ]);
  const manage = session.permissions.includes('admissions:manage');
  const page = list?.page ?? 1;
  const pages = list ? Math.max(1, Math.ceil(list.total / list.pageSize)) : 1;
  return (
    <div className="stack">
      <PageHead
        title="Enquiries"
        sub="Every family that asked about a place, with who follows them up next."
        actions={
          <>
            <a
              className="btn secondary"
              href={`/api/admissions/enquiries/export?${qs({ page: undefined })}`}
            >
              Export CSV
            </a>
            {manage && (
              <Link className="btn" href="/admissions/enquiries/new">
                Add enquiry
              </Link>
            )}
          </>
        }
      />
      <form className="form card card-body" method="get">
        <div className={`row wrap ${styles.filters}`}>
          <label>
            Search
            <input
              name="q"
              defaultValue={q.q ?? ''}
              maxLength={100}
              placeholder="Child, guardian, phone, B-form or ENQ-…"
            />
          </label>
          <label>
            Show
            <select name="view" defaultValue={q.view ?? 'open'}>
              <option value="open">Open enquiries</option>
              <option value="closed">Decided and closed</option>
              <option value="all">All</option>
            </select>
          </label>
          <label>
            Stage
            <select name="stage" defaultValue={q.stage ?? ''}>
              <option value="">Any stage</option>
              {(settings?.stages ?? []).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Source
            <select name="source" defaultValue={q.source ?? ''}>
              <option value="">Any source</option>
              {(settings?.sources ?? []).map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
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
          <label>
            Follow-up
            <select name="followUp" defaultValue={q.followUp ?? ''}>
              <option value="">Any</option>
              <option value="overdue">Overdue</option>
              <option value="today">Due today</option>
              <option value="week">Next 7 days</option>
              <option value="none">None set</option>
            </select>
          </label>
          {session.campuses.length > 1 && (
            <label>
              Campus
              <select name="campus" defaultValue={q.campus ?? ''}>
                <option value="">All campuses</option>
                {session.campuses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label>
            Sort by
            <select name="sort" defaultValue={q.sort ?? 'created'}>
              <option value="created">Newest</option>
              <option value="name">Child name</option>
              <option value="followUp">Follow-up date</option>
              <option value="stage">Stage</option>
            </select>
          </label>
          <label>
            Order
            <select name="dir" defaultValue={q.dir ?? 'desc'}>
              <option value="desc">Descending</option>
              <option value="asc">Ascending</option>
            </select>
          </label>
          <button type="submit" className="btn secondary">
            Apply
          </button>
        </div>
      </form>
      {!list ? (
        <p className="empty-state card" role="alert">
          The enquiries could not be loaded. Check the filters and try again.
        </p>
      ) : (
        <>
          <Table
            rows={list.rows}
            id={(r) => r.id}
            empty="No enquiries match. Add one, or share your enquiry form link from Admission Settings."
            cols={[
              { h: 'Child', r: (r) => <ChildLink e={r} /> },
              { h: 'Wants', r: (r) => r.desiredClass ?? '—' },
              {
                h: 'Guardian',
                r: (r) => (
                  <>
                    {r.guardianName}
                    <br />
                    <Contact phone={r.guardianPhone} />
                  </>
                ),
              },
              { h: 'Stage', r: (r) => <StagePill e={r} /> },
              { h: 'Officer', r: (r) => r.ownerName ?? <Pill tone="warn">Not assigned</Pill> },
              { h: 'Next follow-up', r: (r) => <FollowUp e={r} /> },
              ...(session.campuses.length > 1
                ? [{ h: 'Campus', r: (r: Enquiry) => r.campusName ?? '' }]
                : []),
              { h: 'Source', r: (r) => r.source },
            ]}
          />
          <nav className="row" aria-label="Pages">
            <span className="muted">
              {list.total} enquir{list.total === 1 ? 'y' : 'ies'} · page {page} of {pages}
            </span>
            {page > 1 && (
              <Link
                className="btn secondary small"
                href={`/admissions/enquiries?${qs({ page: String(page - 1) })}`}
              >
                Previous
              </Link>
            )}
            {page < pages && (
              <Link
                className="btn secondary small"
                href={`/admissions/enquiries?${qs({ page: String(page + 1) })}`}
              >
                Next
              </Link>
            )}
          </nav>
        </>
      )}
    </div>
  );
}
