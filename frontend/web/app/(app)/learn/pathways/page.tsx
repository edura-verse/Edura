import Link from 'next/link';
import { apiGet, requireStudent } from '../../../../lib/session';
import { PageHead } from '../../ui';

export const metadata = { title: 'My pathways' };

interface P {
  id: string;
  title: string;
  description: string | null;
  percent: number;
  doneLessons: number;
  totalLessons: number;
  certificate: { id: string } | null;
}

export default async function MyPathwaysPage() {
  await requireStudent();
  const list = (await apiGet<P[]>('/pathways/mine')) ?? [];
  return (
    <div className="stack narrow-page">
      <div className="page-head">
        <p>
          <Link href="/learn">← My learning</Link>
        </p>
      </div>
      <PageHead
        title="My pathways"
        sub="A pathway takes you through several courses, and ends with a certificate."
      />
      {list.length === 0 ? (
        <p className="empty-state card">No pathways yet. Your teacher can assign you one.</p>
      ) : (
        list.map((p) => (
          <section key={p.id} className="card">
            <div className="card-body stack-sm">
              <h2>
                <Link href={`/learn/pathways/${p.id}`}>{p.title}</Link>
              </h2>
              {p.description && <p className="muted">{p.description}</p>}
              <div className="row quiz-meter">
                <span className="bar" role="img" aria-label={`${p.percent}%`}>
                  <span className="bar-fill good" style={{ width: `${p.percent}%` }} />
                </span>
                <span className="muted">
                  {p.doneLessons} of {p.totalLessons} lessons
                </span>
                {p.certificate && <span className="status ok">Certificate earned</span>}
              </div>
            </div>
          </section>
        ))
      )}
    </div>
  );
}
