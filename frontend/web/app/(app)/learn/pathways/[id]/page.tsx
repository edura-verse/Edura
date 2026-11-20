import Link from 'next/link';
import { notFound } from 'next/navigation';
import { apiGet, requireStudent } from '../../../../../lib/session';
import { Media } from '../../../media';
import { PageHead } from '../../../ui';
import { CertificateAction } from './certificate-action';

export const metadata = { title: 'Pathway' };

interface D {
  id: string;
  title: string;
  description: string | null;
  percent: number;
  doneLessons: number;
  totalLessons: number;
  grade: number | null;
  passing: number;
  eligible: boolean;
  certificate: { id: string; serial: string } | null;
  courses: { id: string; name: string; total: number; done: number }[];
  resources: { title: string; url: string | null; fileId: string | null }[];
}

export default async function PathwayPage({ params }: { params: Promise<{ id: string }> }) {
  await requireStudent();
  const p = await apiGet<D>(`/pathways/mine/${(await params).id}`);
  if (!p) notFound();
  return (
    <div className="stack narrow-page">
      <div className="page-head">
        <p>
          <Link href="/learn/pathways">← My pathways</Link>
        </p>
      </div>
      <PageHead title={p.title} sub={p.description ?? undefined} />
      <dl className="stats">
        <div className="stat">
          <dt>Lessons</dt>
          <dd>
            {p.doneLessons} of {p.totalLessons}
          </dd>
        </div>
        <div className="stat">
          <dt>Progress</dt>
          <dd>{p.percent}%</dd>
        </div>
        <div className="stat">
          <dt>Grade so far</dt>
          <dd>{p.grade === null ? 'No results yet' : `${p.grade}%`}</dd>
        </div>
        <div className="stat">
          <dt>Pass mark</dt>
          <dd>{p.passing}%</dd>
        </div>
      </dl>
      <section className="card">
        <header className="card-head">
          <h2>Courses</h2>
        </header>
        <ul className="plain-list card-body stack-sm">
          {p.courses.map((c) => (
            <li key={c.id} className="row quiz-meter">
              <Link href={`/learn/course/${c.id}`}>{c.name}</Link>
              <span className="muted">
                {c.done} of {c.total} lessons
              </span>
            </li>
          ))}
        </ul>
      </section>
      {p.resources.length > 0 && (
        <section className="card">
          <header className="card-head">
            <h2>Resources</h2>
          </header>
          <ul className="plain-list card-body stack-sm">
            {p.resources.map((r) => (
              <li key={`${r.title}${r.url ?? r.fileId}`}>
                {r.url ? (
                  <a href={r.url} target="_blank" rel="noopener noreferrer">
                    {r.title}
                  </a>
                ) : (
                  r.fileId && <Media file={{ id: r.fileId, kind: null }} caption={r.title} />
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      <CertificateAction pathwayId={p.id} eligible={p.eligible} certificate={p.certificate} />
    </div>
  );
}
