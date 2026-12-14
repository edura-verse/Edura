import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Actor } from '../../../platform/authz/actor.js';
import { Db } from '../../../platform/db/db.js';
import { TenantService } from '../../../platform/db/tenant-service.js';
import { EXTERNAL_CHANNELS, type ExternalChannel } from '../domain/delivery.js';

/** A person's own choice, per outside channel. In-app messages always arrive. */
@Injectable()
export class PreferencesService extends TenantService {
  constructor(@Inject(Db) db: Db) {
    super(db);
  }

  mine(a: Actor) {
    return this.tenant(a, async (tx) => {
      const out = new Set(
        (
          await tx.execute<{ channel: string }>(
            sql`select channel from comms_preferences where user_id = ${a.userId} and opted_out`,
          )
        ).rows.map((r) => r.channel),
      );
      const enabled = new Set(
        (
          await tx.execute<{ channel: string }>(
            sql`select channel from comms_channel_settings where enabled`,
          )
        ).rows.map((r) => r.channel),
      );
      const c = (
        await tx.execute<{ email: boolean; phone: boolean }>(sql`
          select (coalesce(u.email, '') <> '') as email,
            (coalesce((select nullif(phone, '') from guardians g where g.user_id = u.id),
                      (select nullif(phone, '') from students s where s.user_id = u.id),
                      (select nullif(phone, '') from staff_profiles p where p.user_id = u.id)) is not null) as phone
          from users u where u.id = ${a.userId}`)
      ).rows[0];
      return {
        inApp: 'always' as const,
        channels: EXTERNAL_CHANNELS.map((ch) => ({
          channel: ch,
          optedOut: out.has(ch),
          /** The organization has switched this channel on. Until then nothing is sent on it anyway. */
          available: enabled.has(ch),
          contactOnFile: ch === 'email' ? Boolean(c?.email) : Boolean(c?.phone),
        })),
      };
    });
  }

  set(a: Actor, channel: ExternalChannel, optedOut: boolean) {
    return this.tenant(a, async (tx) => {
      await tx.execute(sql`
        insert into comms_preferences (institution_id, user_id, channel, opted_out)
        values (${a.institutionId}, ${a.userId}, ${channel}, ${optedOut})
        on conflict (institution_id, user_id, channel) do update set opted_out = excluded.opted_out, updated_at = now()`);
      await this.audit(tx, a, 'comms.preference_changed', 'user', a.userId, { channel, optedOut });
    });
  }
}
