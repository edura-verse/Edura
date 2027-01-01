import { sql } from 'drizzle-orm';
import type { Tx } from '../../../../platform/db/db.js';
import { EXTERNAL_CHANNELS, type ExternalChannel } from '../../domain/delivery.js';
import type { SecretsPort } from '../ports.js';
import { resendAdapter, resendConfig } from './resend.js';
import { sandboxAdapter, sandboxConfig } from './sandbox.js';
import type { ChannelAdapter, FetchLike } from './types.js';
import { whatsappAdapter, whatsappConfig } from './whatsapp.js';

/** Which providers can carry each channel, the credentials each needs, and the shape of its settings. */
export const PROVIDERS = {
  email: {
    resend: { secrets: ['api_key', 'webhook_secret'], required: ['api_key'], config: resendConfig },
    sandbox: { secrets: [], required: [], config: sandboxConfig },
  },
  whatsapp: {
    meta: {
      secrets: ['access_token', 'app_secret', 'verify_token'],
      required: ['access_token'],
      config: whatsappConfig,
    },
    sandbox: { secrets: [], required: [], config: sandboxConfig },
  },
  // No SMS provider has been chosen yet (docs/integrations/sms.md): only the sandbox exists.
  sms: {
    sandbox: { secrets: [], required: [], config: sandboxConfig },
  },
} as const;

export type ProviderName = string;
export const providersOf = (channel: ExternalChannel): string[] => Object.keys(PROVIDERS[channel]);

export interface AdapterEnv {
  nodeEnv: string;
  fetch?: FetchLike;
}

export interface ChannelState {
  channel: ExternalChannel;
  provider: string | null;
  enabled: boolean;
  config: Record<string, unknown>;
  /** A message could be sent right now. */
  ready: boolean;
  sandbox: boolean;
  /** Why not, in words a person can act on. */
  problem?: string;
}

type SettingRow = {
  channel: ExternalChannel;
  provider: string;
  enabled: boolean;
  config: Record<string, unknown>;
};

export async function settingsRows(tx: Tx): Promise<SettingRow[]> {
  return (
    await tx.execute<SettingRow>(
      sql`select channel, provider, enabled, config from comms_channel_settings`,
    )
  ).rows;
}

// What a person reads on screen: no provider code names (QA round 2, issue 28).
const SERVICE: Record<string, string> = { resend: 'Resend', meta: 'WhatsApp' };
const CREDENTIAL: Record<string, string> = { api_key: 'API key', access_token: 'access token' };
const CHANNEL: Record<ExternalChannel, string> = {
  email: 'Email',
  sms: 'SMS',
  whatsapp: 'WhatsApp',
};

/** False when the only way to "send" is the test provider, which the live service refuses. */
export const supported = (channel: ExternalChannel, env: AdapterEnv) =>
  env.nodeEnv !== 'production' || providersOf(channel).some((p) => p !== 'sandbox');

/** Builds the adapter for one channel from the institute's settings and stored credentials. */
export async function buildAdapter(
  tx: Tx,
  secrets: SecretsPort,
  env: AdapterEnv,
  institutionId: string,
  row: SettingRow,
): Promise<{ adapter?: ChannelAdapter; problem?: string }> {
  if (!row.enabled) return { problem: 'This channel is switched off.' };
  const channel = row.channel;
  const def = (PROVIDERS[channel] as Record<string, { required: readonly string[] }>)[row.provider];
  if (!def) return { problem: `Unknown provider "${row.provider}".` };
  if (row.provider === 'sandbox') {
    if (env.nodeEnv === 'production')
      return { problem: 'Test mode cannot send on the live service.' };
    return { adapter: sandboxAdapter(channel, row.config) };
  }
  for (const name of def.required)
    if (!(await secrets.get(tx, institutionId, row.provider, name)))
      return {
        problem: `The ${SERVICE[row.provider] ?? row.provider} ${CREDENTIAL[name] ?? name.replace('_', ' ')} has not been entered.`,
      };
  try {
    if (row.provider === 'resend') {
      const key = (await secrets.get(tx, institutionId, 'resend', 'api_key')) as string;
      return { adapter: resendAdapter(key, row.config, env.fetch) };
    }
    if (row.provider === 'meta') {
      const token = (await secrets.get(tx, institutionId, 'meta', 'access_token')) as string;
      return { adapter: whatsappAdapter(token, row.config, env.fetch) };
    }
  } catch {
    return { problem: 'The provider settings are incomplete.' };
  }
  return { problem: 'No adapter for this provider.' };
}

export async function resolveAdapter(
  tx: Tx,
  secrets: SecretsPort,
  env: AdapterEnv,
  institutionId: string,
  channel: ExternalChannel,
): Promise<{ adapter?: ChannelAdapter; problem?: string }> {
  const row = (await settingsRows(tx)).find((r) => r.channel === channel);
  if (!row) return { problem: 'No provider is set up for this channel.' };
  return buildAdapter(tx, secrets, env, institutionId, row);
}

/** All three channels, for the Provider Settings page and the Compose page. */
export async function channelStates(
  tx: Tx,
  secrets: SecretsPort,
  env: AdapterEnv,
  institutionId: string,
): Promise<ChannelState[]> {
  const rows = await settingsRows(tx);
  const out: ChannelState[] = [];
  for (const channel of EXTERNAL_CHANNELS) {
    const row = rows.find((r) => r.channel === channel);
    const none = supported(channel, env)
      ? undefined
      : `Edura cannot send ${CHANNEL[channel]} yet, so ${CHANNEL[channel]} messages are not delivered.`;
    if (!row) {
      out.push({
        channel,
        provider: null,
        enabled: false,
        config: {},
        ready: false,
        sandbox: false,
        problem: none ?? 'No provider is set up for this channel.',
      });
      continue;
    }
    const r = await buildAdapter(tx, secrets, env, institutionId, row);
    out.push({
      channel,
      provider: row.provider,
      enabled: row.enabled,
      config: row.config,
      ready: Boolean(r.adapter),
      sandbox: row.provider === 'sandbox',
      problem: none ?? r.problem,
    });
  }
  return out;
}

/** The channels that can carry a message right now (used when queuing deliveries). */
export async function readyChannels(
  tx: Tx,
  secrets: SecretsPort,
  env: AdapterEnv,
  institutionId: string,
): Promise<Set<ExternalChannel>> {
  return new Set(
    (await channelStates(tx, secrets, env, institutionId))
      .filter((c) => c.ready)
      .map((c) => c.channel),
  );
}
