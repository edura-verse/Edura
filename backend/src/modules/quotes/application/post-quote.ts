import { sql } from 'drizzle-orm';
import { recordAudit } from '../../../platform/audit/audit.js';
import type { Actor } from '../../../platform/authz/actor.js';
import type { Tx } from '../../../platform/db/db.js';
import { currentPlan } from '../../billing/application/billing.service.js';
import { quoteLines, quotes } from '../infrastructure/schema.js';
import { todayPk } from './pricing.js';

export const quoteLabel = (n: number) => `Q-${n}`;

/**
 * One campus's order, with its students already on it, in the caller's transaction. The owner's
 * goes straight to Edura; anyone else's waits for the owner to send it on.
 */
export async function postQuote(
  tx: Tx,
  a: Actor,
  isOwner: boolean,
  campusId: string,
  studentUserIds: string[],
  /** How many it will hold, when the caller adds the lines itself afterwards. */
  count = studentUserIds.length,
) {
  const plan = await currentPlan(tx, a.institutionId);
  const [q] = await tx
    .insert(quotes)
    .values({
      institutionId: a.institutionId,
      campusId,
      status: isOwner ? 'submitted' : 'awaiting_owner',
      enrollmentMinor: plan.enrollmentMinor,
      monthlyMinor: plan.monthlyMinor,
      pricedOn: todayPk(),
      createdBy: a.userId,
      ...(isOwner ? { forwardedBy: a.userId, forwardedAt: sql`now()` } : {}),
    })
    .returning({ id: quotes.id, number: quotes.number, status: quotes.status });
  if (!q) throw new Error('quote insert failed');
  for (let i = 0; i < studentUserIds.length; i += 500)
    await tx.insert(quoteLines).values(
      studentUserIds.slice(i, i + 500).map((studentUserId) => ({
        institutionId: a.institutionId,
        // Set, not defaulted: at organization level there is no campus to take it from.
        campusId,
        quoteId: q.id,
        studentUserId,
      })),
    );
  await recordAudit(tx, {
    institutionId: a.institutionId,
    actorUserId: a.userId,
    action: 'quote.posted',
    entityType: 'quote',
    entityId: q.id,
    meta: { students: count },
  });
  return { id: q.id, label: quoteLabel(q.number), status: q.status, students: count };
}
