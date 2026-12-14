import { Injectable } from '@nestjs/common';
import { isApprovalRequired, requestApproval } from '../../../platform/approvals/engine.js';
import type { Actor } from '../../../platform/authz/actor.js';
import type { Tx } from '../../../platform/db/db.js';

/** The approval kinds the fees module registers (spec 4.3); see ../register.ts. */
export type FeeApprovalKind = 'fee_refund' | 'fee_concession' | 'fee_adjustment_high';

export interface ApprovalAsk {
  kind: FeeApprovalKind;
  subjectId: string;
  summary: string;
  amountMinor: number;
  campusId?: string;
}

/** What the fees module needs from the approvals engine (platform/approvals, Stage 1). A port so services stay easy to test. */
export interface ApprovalsPort {
  /** Has the institute left approval on for this kind? (false: apply the change at once.) */
  required(tx: Tx, kind: FeeApprovalKind): Promise<boolean>;
  /** Opens a request in the caller's transaction; it always waits for a person (the engine never auto-approves). */
  request(tx: Tx, who: Actor, ask: ApprovalAsk): Promise<{ status: 'pending' }>;
}

export const APPROVALS = Symbol('FEES_APPROVALS');

@Injectable()
export class EngineApprovals implements ApprovalsPort {
  required(tx: Tx, kind: FeeApprovalKind) {
    return isApprovalRequired(tx, kind);
  }
  async request(tx: Tx, who: Actor, ask: ApprovalAsk) {
    await requestApproval(tx, who, ask);
    return { status: 'pending' as const };
  }
}
