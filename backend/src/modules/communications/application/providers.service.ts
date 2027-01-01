import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Actor } from '../../../platform/authz/actor.js';
import type { Env } from '../../../platform/config/env.js';
import { ENV } from '../../../platform/config/tokens.js';
import { Db } from '../../../platform/db/db.js';
import { TenantService } from '../../../platform/db/tenant-service.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { EXTERNAL_CHANNELS, type ExternalChannel } from '../domain/delivery.js';
import { channelStates, PROVIDERS } from './channels/registry.js';
import { COMMS_SECRETS, type CommsSecrets } from './tokens.js';

export const providerInput = z.object({
  provider: z.string().min(2).max(30),
  enabled: z.boolean(),
  config: z.record(z.string(), z.unknown()).default({}),
  /** Only the secrets being set or replaced. An empty string removes one. Never returned. */
  secrets: z.record(z.string(), z.string().max(2000)).default({}),
});

@Injectable()
export class ProvidersService extends TenantService {
  constructor(
    @Inject(Db) db: Db,
    @Inject(ENV) private readonly env: Env,
    @Inject(COMMS_SECRETS) private readonly secrets: CommsSecrets,
  ) {
    super(db);
  }

  /** Each channel: chosen provider, whether it can send now, and which credentials are set (last 4 only). */
  list(a: Actor) {
    return this.tenant(a, async (tx) => {
      const states = await channelStates(
        tx,
        this.secrets,
        { nodeEnv: this.env.NODE_ENV },
        a.institutionId,
      );
      const out = [];
      for (const s of states) {
        const options = Object.entries(PROVIDERS[s.channel])
          .filter(([name]) => name !== 'sandbox' || this.env.NODE_ENV !== 'production')
          .map(([name, d]) => ({ name, secrets: [...d.secrets], required: [...d.required] }));
        const stored = s.provider ? await this.secrets.status(tx, a.institutionId, s.provider) : [];
        out.push({
          channel: s.channel,
          provider: s.provider,
          enabled: s.enabled,
          config: s.config,
          ready: s.ready,
          sandbox: s.sandbox,
          problem: s.problem,
          options,
          credentials: stored.map((c) => ({ keyName: c.keyName, set: c.set, last4: c.last4 })),
        });
      }
      return {
        channels: out,
        // Push has no provider (no Firebase project): shown so nobody wonders where it is.
        push: {
          available: false,
          reason: 'Push notifications need a Firebase project, which has not been set up.',
        },
      };
    });
  }

  async save(a: Actor, channel: ExternalChannel, raw: unknown) {
    if (!EXTERNAL_CHANNELS.includes(channel)) throw new AppError('RESOURCE_NOT_FOUND');
    const input = providerInput.parse(raw);
    const defs = PROVIDERS[channel] as Record<
      string,
      { secrets: readonly string[]; config: z.ZodType }
    >;
    const def = defs[input.provider];
    if (!def)
      throw new AppError('VALIDATION_FAILED', [
        { path: 'provider', message: 'Unknown provider for this channel.' },
      ]);
    if (input.provider === 'sandbox' && this.env.NODE_ENV === 'production')
      throw new AppError('COMMS_SANDBOX_REFUSED');
    const cfg = def.config.safeParse(input.config);
    if (!cfg.success)
      throw new AppError(
        'VALIDATION_FAILED',
        cfg.error.issues.map((i) => ({ path: `config.${i.path.join('.')}`, message: i.message })),
      );
    for (const name of Object.keys(input.secrets))
      if (!def.secrets.includes(name))
        throw new AppError('VALIDATION_FAILED', [
          { path: `secrets.${name}`, message: 'Unknown credential.' },
        ]);
    return await this.tenant(a, async (tx) => {
      const before = (
        await tx.execute<{ provider: string }>(
          sql`select provider from comms_channel_settings where channel = ${channel}`,
        )
      ).rows[0];
      await tx.execute(sql`
        insert into comms_channel_settings (institution_id, channel, provider, enabled, config, updated_by)
        values (${a.institutionId}, ${channel}, ${input.provider}, ${input.enabled}, ${JSON.stringify(cfg.data)}::jsonb, ${a.userId})
        on conflict (institution_id, channel) do update set provider = excluded.provider, enabled = excluded.enabled,
          config = excluded.config, updated_by = excluded.updated_by, updated_at = now()`);
      const changed: string[] = [];
      for (const [name, value] of Object.entries(input.secrets)) {
        if (value === '')
          await this.secrets.remove(tx, a.institutionId, input.provider, name, a.userId);
        else
          await this.secrets.put(tx, a.institutionId, input.provider, name, value.trim(), a.userId);
        changed.push(name);
      }
      // Never the values: only which credentials changed.
      await this.audit(tx, a, 'comms.provider_saved', 'comms_channel', undefined, {
        channel,
        provider: input.provider,
        previousProvider: before?.provider,
        enabled: input.enabled,
        credentialsChanged: changed,
      });
    });
  }
}
