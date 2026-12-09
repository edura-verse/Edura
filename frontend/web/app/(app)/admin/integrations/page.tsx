import Link from 'next/link';
import { apiGet, hasFeature, requirePermission } from '../../../../lib/session';
import { PageHead } from '../../ui';
import { type ApiKey, Keys } from './keys';
import { type Webhook, Webhooks } from './webhooks';

export const metadata = { title: 'Integrations' };

export default async function IntegrationsPage() {
  const session = await requirePermission('integrations:manage');
  const head = (
    <PageHead
      title="Integrations"
      sub="Connect your organization's own systems to Edura: read data with an API key, and get told about changes with webhooks."
    />
  );
  if (!hasFeature(session, 'integrations'))
    return (
      <div className="stack narrow">
        {head}
        <section className="card card-body">
          <p>Integrations are part of Enterprise.</p>
          <Link className="btn" href="/admin/subscription">
            See plans
          </Link>
        </section>
      </div>
    );
  const [keys, hooks] = await Promise.all([
    apiGet<ApiKey[]>('/integrations/keys'),
    apiGet<Webhook[]>('/integrations/webhooks'),
  ]);
  return (
    <div className="stack">
      {head}
      <Keys initial={keys ?? []} />
      <Webhooks initial={hooks ?? []} />
    </div>
  );
}
