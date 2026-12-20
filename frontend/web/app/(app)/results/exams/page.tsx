import Link from 'next/link';
import { apiClasses, apiGet, can, requirePermission } from '../../../../lib/session';
import { PageHead, Pill, Table } from '../../ui';
import { STATUS } from '../status';
import { AnnounceButton } from './announce-button';

export const metadata = { title: 'Results' };

interface Ex {
  id: string;
  name: string;
  type: string;
  status: string;
  className: string;
  sessionName: string;
  papers: number;
}

interface Pending {
  batchId: string;
  name: string;
  classes: number;
}

export default async function ExamsPage({
  searchParams,
}: {
  searchParams: Promise<{ scheduled?: string; told?: string; announced?: string }>;
}) {
  const q = await searchParams;
  const s = await requirePermission('results:read');
  const manage = can(s, 'results:manage');
  const [exams, classes, pending] = await Promise.all([
    apiGet<Ex[]>('/results/exams'),
    manage ? apiClasses() : Promise.resolve(null),
    manage ? apiGet<Pending[]>('/results/schedule/pending') : Promise.resolve(null),
  ]);
  return (
    <div className="stack">
      <PageHead
        title="Results"
        sub="Examinations, marks, grades and the review-and-publish workflow."
      />
      {q.scheduled && (
        <p role="status" className="notice success">
          {q.told !== undefined
            ? `Exam dates announced for ${q.scheduled} classes. ${q.told} people were told.`
            : `Exam dates saved for ${q.scheduled} classes. Announce them when you are ready.`}
        </p>
      )}
      {q.announced && (
        <p role="status" className="notice success">
          Exam dates announced: {q.announced}.
        </p>
      )}
      {(pending ?? []).map((b) => (
        <div className="notice warn row" key={b.batchId}>
          <span>
            {b.name}: dates saved for {b.classes} {b.classes === 1 ? 'class' : 'classes'}, not
            announced yet.
          </span>
          <AnnounceButton batchId={b.batchId} name={b.name} />
        </div>
      ))}
      <Table
        rows={exams ?? []}
        id={(e) => e.id}
        empty="No exams yet."
        cols={[
          { h: 'Exam', r: (e) => <Link href={`/results/exams/${e.id}`}>{e.name}</Link> },
          { h: 'Class', r: (e) => e.className },
          { h: 'Session', r: (e) => e.sessionName },
          { h: 'Type', r: (e) => e.type },
          { h: 'Subjects', r: (e) => e.papers },
          {
            h: 'Status',
            r: (e) => <Pill tone={STATUS[e.status]?.[1]}>{STATUS[e.status]?.[0] ?? e.status}</Pill>,
          },
        ]}
      />
      {manage && (
        <>
          <h2>Schedule an exam</h2>
          <div className="sx-options">
            <form
              method="get"
              action="/results/exams/new"
              className="sx-option form card card-body"
            >
              <p className="mono-label">ONE CLASS</p>
              <h3>Single class</h3>
              <p>Set the subjects, marks and dates for one class.</p>
              <label>
                Class
                <select name="classId" defaultValue="" required>
                  <option value="">Choose…</option>
                  {(classes ?? []).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
              <div className="row">
                <button className="btn" type="submit">
                  Continue
                </button>
              </div>
            </form>
            <div className="sx-option many card card-body">
              <p className="mono-label">
                SEVERAL CLASSES <span className="sx-tag">NEW</span>
              </p>
              <h3>Many classes at once</h3>
              <p>
                Pick grades and sections together, let Edura draw up the date sheet, edit it, then
                announce it to every student in one go.
              </p>
              <p className="sx-flow" aria-hidden>
                <span>1 CLASSES</span>›<span>2 DATE SHEET</span>›<span>3 EDIT</span>›
                <span>4 ANNOUNCE</span>
              </p>
              <div className="row">
                <Link className="btn" href="/results/exams/schedule">
                  Schedule for several classes →
                </Link>
              </div>
              <p className="note-pen">no more one class at a time</p>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
