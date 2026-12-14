import { apiGet, forbiddenUnless, hasFeature, requirePermission } from '../../../../lib/session';
import { Card, PageHead, Pill } from '../../ui';
import { HubTabs, SandboxBanner } from '../hub-ui';
import { AutomationForm } from './automation-form';
import { ProviderForm } from './provider-form';

export const metadata = { title: 'Provider settings' };

export interface Provider {
  channel: 'email' | 'sms' | 'whatsapp';
  provider: string | null;
  enabled: boolean;
  config: Record<string, unknown>;
  ready: boolean;
  sandbox: boolean;
  problem?: string;
  options: { name: string; secrets: string[]; required: string[] }[];
  credentials: { keyName: string; set: boolean; last4: string | null }[];
}

const NAME = { email: 'Email', sms: 'SMS', whatsapp: 'WhatsApp' } as const;
const HELP = {
  email:
    'Email goes through Resend and needs a sending domain verified in your Resend account. See docs/integrations/email.md.',
  sms: 'No SMS provider has been chosen yet, so only the sandbox exists. See docs/integrations/sms.md for the comparison of Pakistani providers.',
  whatsapp:
    'WhatsApp uses the Meta Cloud API and only sends templates Meta approved. See docs/integrations/whatsapp.md.',
};

export default async function ProvidersPage() {
  const s = await requirePermission('comms:configure');
  forbiddenUnless(hasFeature(s, 'comms_channels'));
  const [data, auto, tpl] = await Promise.all([
    apiGet<{ channels: Provider[]; push: { available: boolean; reason: string } }>(
      '/communications/providers',
    ),
    apiGet<{
      feeBeforeDays: number[];
      feeAfterDays: number[];
      feeChannels: string[];
      absenceChannels: string[];
      feeWhatsappTemplateId: string | null;
      absenceWhatsappTemplateId: string | null;
      reminderHour: number;
    }>('/communications/automations'),
    apiGet<{
      templates: { id: string; channel: string; name: string; providerStatus: string | null }[];
    }>('/communications/templates'),
  ]);
  const wa = (tpl?.templates ?? []).filter(
    (t) => t.channel === 'whatsapp' && t.providerStatus === 'approved',
  );
  return (
    <div className="stack narrow-page">
      <PageHead
        title="Provider settings"
        sub="Connect the services that carry email, SMS and WhatsApp. Passwords and tokens are stored encrypted and are never shown again."
      />
      <HubTabs configure />
      {data?.channels.some((c) => c.sandbox) && <SandboxBanner />}
      {(data?.channels ?? []).map((c) => (
        <Card key={c.channel} title={NAME[c.channel]}>
          <p>
            {c.ready ? (
              <Pill tone="ok">Ready to send{c.sandbox ? ' (sandbox)' : ''}</Pill>
            ) : (
              <Pill tone="warn">Not ready</Pill>
            )}{' '}
            {!c.ready && c.problem && <span className="muted">{c.problem}</span>}
          </p>
          <p className="muted">{HELP[c.channel]}</p>
          <ProviderForm p={c} />
        </Card>
      ))}
      <Card title="Push notifications">
        <p>
          <Pill tone="warn">Not available</Pill> {data?.push.reason}
        </p>
      </Card>
      <Card title="Automatic messages">
        <AutomationForm initial={auto} whatsapp={wa.map((t) => ({ id: t.id, name: t.name }))} />
      </Card>
    </div>
  );
}
