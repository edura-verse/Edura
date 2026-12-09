import { fmtDate } from '../../../../lib/format';
import { apiGet, forbiddenUnless, isFamily, requireSession } from '../../../../lib/session';
import { PageHead, Table } from '../../ui';
import { KINDS } from '../certificates/shared';

export const metadata = { title: 'My certificates' };

interface Mine {
  id: string;
  kind: string;
  title: string;
  issuedOn: string;
  serial: string;
}

function List({ rows }: { rows: Mine[] }) {
  return (
    <Table
      rows={rows}
      id={(r) => r.id}
      empty="No certificates yet."
      cols={[
        { h: 'Certificate', r: (r) => <strong>{r.title}</strong> },
        { h: 'Kind', r: (r) => KINDS[r.kind]?.label ?? r.kind },
        { h: 'Issued on', r: (r) => fmtDate(r.issuedOn) },
        { h: 'Serial', r: (r) => r.serial },
        {
          h: 'Download',
          right: true,
          r: (r) => (
            <a className="btn small secondary" href={`/api/certificates/${r.id}/pdf`} download>
              Download PDF
            </a>
          ),
        },
      ]}
    />
  );
}

/** A student's certificates, or each linked child's for a guardian. */
export default async function MyCertificates() {
  const session = await requireSession();
  forbiddenUnless(isFamily(session));
  const guardian = session.roles.includes('guardian');
  const kids = guardian
    ? ((await apiGet<{ userId: string; name: string }[]>('/me/students')) ?? [])
    : [];
  const lists = guardian
    ? await Promise.all(kids.map((k) => apiGet<Mine[]>(`/certificates/mine?studentId=${k.userId}`)))
    : [await apiGet<Mine[]>('/certificates/mine')];
  return (
    <div className="stack">
      <PageHead
        title={guardian ? 'Certificates' : 'My certificates'}
        sub="Certificates from your organization. Each one downloads as a PDF to print or share."
      />
      {guardian ? (
        kids.length === 0 ? (
          <p className="empty-state card">No children are linked to your account yet.</p>
        ) : (
          kids.map((k, i) => (
            <section key={k.userId} className="stack">
              <h2>{k.name}</h2>
              <List rows={lists[i] ?? []} />
            </section>
          ))
        )
      ) : (
        <List rows={lists[0] ?? []} />
      )}
    </div>
  );
}
