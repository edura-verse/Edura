// A school's own approval rule, as saved before the Approval Rules page was removed (QA R2).
// The engine still honours it, so the tests that need one write the row the page used to write.
import { sql } from 'drizzle-orm';
import type { Tx } from '../src/platform/db/db.js';

export const saveRule = (
  tx: Tx,
  institutionId: string,
  by: string,
  kind: string,
  rule: {
    steps: { permission: string; minAmountMinor?: number }[];
    allowSameApprover?: boolean;
    active?: boolean;
  },
) =>
  tx.execute(sql`
    insert into approval_policies (institution_id, kind, steps, allow_same_approver, active, updated_by)
    values (${institutionId}, ${kind}, ${JSON.stringify(rule.steps)}::jsonb,
      ${rule.allowSameApprover ?? false}, ${rule.active ?? true}, ${by})`);

export const resetRule = (tx: Tx, kind: string) =>
  tx.execute(sql`delete from approval_policies where kind = ${kind}`);
