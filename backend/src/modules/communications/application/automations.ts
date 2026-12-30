import { sql } from 'drizzle-orm';
import type { Tx } from '../../../platform/db/db.js';
import { type ExternalChannel, isExternal } from '../domain/delivery.js';
import { render } from '../domain/placeholders.js';
import { type Recipient, renderContexts } from './audience.js';
import { guardiansOf, notifyUsers, type PerUserText } from './notify.js';

/**
 * Tells the guardians of newly absent students. In-app at once; the outside channels the institute
 * chose go through the dispatcher queue. The in-app wording is unchanged from before.
 */
export async function absenceAlerts(
  tx: Tx,
  institutionId: string,
  absent: { studentId: string; name: string }[],
  date: string,
  link: string,
) {
  const s = (
    await tx.execute<{ absence_channels: string[]; absence_whatsapp_template_id: string | null }>(
      sql`select absence_channels, absence_whatsapp_template_id from comms_settings`,
    )
  ).rows[0];
  const channels = (s?.absence_channels ?? []).filter(isExternal) as ExternalChannel[];
  const wa =
    channels.includes('whatsapp') && s?.absence_whatsapp_template_id
      ? (
          await tx.execute<{
            provider_template: string;
            language: string;
            body: string;
            variables: string[];
          }>(sql`
          select provider_template, language, body, variables from message_templates
          where id = ${s.absence_whatsapp_template_id} and provider_status = 'approved' and archived_at is null`)
        ).rows[0]
      : undefined;
  for (const kid of absent) {
    const guardians = await guardiansOf(tx, [kid.studentId]);
    if (!guardians.length) continue;
    let texts: Map<string, PerUserText> | undefined;
    if (wa) {
      const rec: Recipient[] = guardians.map((g) => ({
        userId: g,
        kind: 'guardian',
        children: [kid.studentId],
        campusId: null,
      }));
      const ctx = await renderContexts(tx, rec, [wa.body], undefined, date, {});
      texts = new Map(
        guardians.map((g) => [
          g,
          {
            title: `${kid.name} was absent`,
            body: `Marked absent on ${date}.`,
            waParams: wa.variables.map((n) => render(`{${n}}`, ctx.get(g) ?? {}) || '-'),
          },
        ]),
      );
    }
    await notifyUsers(tx, institutionId, guardians, {
      kind: 'attendance_alert',
      title: `${kid.name} was absent`,
      body: `Marked absent on ${date}.`,
      link,
      channels: channels.filter((c) => c !== 'whatsapp' || wa),
      texts,
      whatsapp: wa ? { name: wa.provider_template, language: wa.language } : undefined,
    });
  }
}
