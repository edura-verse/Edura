import { fmtDay } from '../../../../lib/format';
import { apiGet, requirePermission } from '../../../../lib/session';
import { Card, PageHead } from '../../ui';

export const metadata = { title: 'Policies' };

interface Policy {
  id: string;
  title: string;
  body: string;
  createdAt: string;
}

/** os-s10: the policy documents head office copied into this institute. */
export default async function Policies() {
  await requirePermission('settings:read');
  const list = (await apiGet<Policy[]>('/policies')) ?? [];
  return (
    <div className="stack narrow-page">
      <PageHead
        title="Policies"
        sub="Policy documents your head office shared with this institute, for example the conduct, fee or attendance policy."
      />
      {!list.length && (
        <p className="empty-state card">
          Head office has not shared any policy with this institute yet.
        </p>
      )}
      {list.map((p) => (
        <Card key={p.id} title={p.title}>
          <p className="hint">Received {fmtDay(p.createdAt)}</p>
          <div>
            {p.body.split(/\n{2,}/).map((para) => (
              <p key={para}>{para}</p>
            ))}
          </div>
        </Card>
      ))}
    </div>
  );
}
