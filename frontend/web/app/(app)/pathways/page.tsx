import Link from 'next/link';
import { apiGet, can, requirePermission } from '../../../lib/session';
import { PageHead, Pill } from '../ui';
import { NewPathway } from './new-pathway';

export const metadata = { title: 'Pathways' };

interface P {
  id: string;
  title: string;
  status: string;
  courses: number;
  students: number;
  certificates: number;
}

export default async function PathwaysPage() {
  const session = await requirePermission('assessments:read');
  const list = (await apiGet<P[]>('/pathways')) ?? [];
  return (
    <div className="stack">
      <PageHead
        title="Pathways"
        sub="A pathway puts several courses in order for students, tracks their progress and grade, and ends with a certificate."
      />
      {can(session, 'assessments:manage') && <NewPathway />}
      <section className="card">
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Pathway</th>
                <th>Courses</th>
                <th>Students</th>
                <th>Certificates</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {list.length === 0 && (
                <tr>
                  <td colSpan={5} className="muted">
                    No pathways yet.
                  </td>
                </tr>
              )}
              {list.map((p) => (
                <tr key={p.id}>
                  <td>
                    <Link href={`/pathways/${p.id}`}>
                      <strong>{p.title}</strong>
                    </Link>
                  </td>
                  <td>{p.courses}</td>
                  <td>{p.students}</td>
                  <td>{p.certificates}</td>
                  <td>
                    <Pill tone={p.status === 'published' ? 'ok' : 'warn'}>
                      {p.status === 'published' ? 'Published' : 'Draft'}
                    </Pill>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
