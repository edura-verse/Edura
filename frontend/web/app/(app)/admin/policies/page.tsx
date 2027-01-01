import { fmtDay } from '../../../../lib/format';
import { apiGet, requireSession } from '../../../../lib/session';
import { Card, PageHead, Pill } from '../../ui';
import { type Policy, PolicyActions, PolicyForm, type Role } from './policy-forms';

export const metadata = { title: 'Policies' };

interface List {
  /** May add, replace and remove policies. */
  manage: boolean;
  roles: Role[];
  policies: Policy[];
}

/** The institute's policy documents: its own, and copies head office shared. */
export default async function Policies() {
  await requireSession();
  const data = (await apiGet<List>('/policies')) ?? { manage: false, roles: [], policies: [] };
  const name = new Map(data.roles.map((r) => [r.key, r.name]));
  return (
    <div className="stack narrow-page">
      <PageHead
        title="Policies"
        sub="The school's policy documents, for example the conduct, fee or attendance policy."
      />
      {!data.policies.length && (
        <div className="empty-state card">
          <h2>No policies yet</h2>
          <p>
            {data.manage
              ? 'Add one: write it here, or attach a PDF or Word file.'
              : 'Nothing has been shared with you.'}
          </p>
        </div>
      )}
      {data.policies.map((p) => (
        <Card key={p.id} title={p.title}>
          <div className="stack-sm">
            <p className="row wrap">
              <span className="hint">
                Version {p.version} · {fmtDay(p.createdAt)}
              </span>
              {data.manage &&
                (p.roles.length ? (
                  p.roles.map((k) => <Pill key={k}>{name.get(k) ?? k}</Pill>)
                ) : (
                  <Pill>All staff</Pill>
                ))}
            </p>
            {p.body && <p className="policy-text">{p.body}</p>}
            {p.fileName && (
              <p>
                <a className="btn small secondary" href={`/api/policies/${p.id}/file`} download>
                  Open file
                </a>{' '}
                <span className="hint">{p.fileName}</span>
              </p>
            )}
            {data.manage && <PolicyActions policy={p} roles={data.roles} />}
          </div>
        </Card>
      ))}
      {data.manage && (
        <Card title="Add a policy">
          <PolicyForm roles={data.roles} />
        </Card>
      )}
    </div>
  );
}
