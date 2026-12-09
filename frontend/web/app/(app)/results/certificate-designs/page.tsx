import { apiGet, requirePermission } from '../../../../lib/session';
import { PageHead } from '../../ui';
import type { Template } from '../template-grid';
import { DefaultTemplate, type Design, Designs } from './designer';

export const metadata = { title: 'Certificate designs' };

export default async function CertificateDesignsPage() {
  await requirePermission('results:manage');
  const [designs, templates, settings] = await Promise.all([
    apiGet<Design[]>('/certificates/designs'),
    apiGet<Template[]>('/certificates/templates'),
    apiGet<{ defaultTemplate: string }>('/certificates/settings'),
  ]);
  return (
    <div className="stack">
      <PageHead
        title="Certificate designs"
        sub="Upload your own certificate picture and place the words on it, or pick the look for pathway certificates."
      />
      <Designs designs={designs ?? []} />
      <section className="card">
        <header className="card-head">
          <h2>Pathway certificates</h2>
        </header>
        <div className="card-body">
          <DefaultTemplate templates={templates ?? []} value={settings?.defaultTemplate ?? ''} />
        </div>
      </section>
    </div>
  );
}
