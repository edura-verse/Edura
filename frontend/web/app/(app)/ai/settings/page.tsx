import { apiGet, hasFeature, requirePermission } from '../../../../lib/session';
import { PageHead } from '../../ui';
import { NotInPlan } from '../ai-bits';
import { type AiSettings, SettingsForm } from './settings-form';

export const metadata = { title: 'AI Settings' };

export default async function AiSettingsPage() {
  const s = await requirePermission('settings:manage');
  const head = (
    <PageHead
      title="AI Settings"
      sub="Switch the AI tools on or off, set how many generations a month, and choose which roles may use them."
    />
  );
  if (!hasFeature(s, 'ai_teacher')) return <NotInPlan head={head} />;
  const data = await apiGet<AiSettings>('/ai-tools/settings');
  return (
    <div className="stack narrow-wide">
      {head}
      {data && !data.providerConfigured && (
        <p className="alert">
          The AI service is not connected on this server yet, so generating will fail until it is.
        </p>
      )}
      {data ? (
        <SettingsForm initial={data} />
      ) : (
        <p className="alert">Could not load the settings.</p>
      )}
    </div>
  );
}
