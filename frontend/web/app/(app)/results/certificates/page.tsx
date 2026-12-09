import Link from 'next/link';
import { apiGet, can, forbiddenUnless, requireSession } from '../../../../lib/session';
import { PageHead } from '../../ui';
import { type Cert, CertificatesTable } from './certs-table';

export const metadata = { title: 'Certificates' };

export default async function CertificatesPage({
  searchParams,
}: {
  searchParams: Promise<{ classId?: string; new?: string }>;
}) {
  const session = await requireSession();
  forbiddenUnless(can(session, 'results:enter') || can(session, 'results:manage'));
  const q = await searchParams;
  const [classes, rows] = await Promise.all([
    apiGet<{ id: string; name: string }[]>('/results/leaderboard/classes'),
    apiGet<Cert[]>(`/certificates${q.classId ? `?classId=${encodeURIComponent(q.classId)}` : ''}`),
  ]);
  return (
    <div className="stack">
      <PageHead
        title="Certificates"
        sub="Certificates issued to your students. Each one downloads as a PDF."
        actions={
          <Link className="btn" href="/results/certificates/new">
            Issue certificates
          </Link>
        }
      />
      <form method="get" className="inline-form form card card-body">
        <label>
          Class
          <select name="classId" defaultValue={q.classId ?? ''}>
            <option value="">All classes</option>
            {(classes ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <button className="btn secondary" type="submit">
          Show
        </button>
      </form>
      <CertificatesTable rows={rows ?? []} fresh={q.new?.split(',').filter(Boolean) ?? []} />
    </div>
  );
}
