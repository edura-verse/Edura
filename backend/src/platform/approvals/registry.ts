import type { Actor } from '../authz/actor.js';
import { isPermission, type Permission } from '../authz/permissions.js';
import type { Tx } from '../db/db.js';

/** One step: a holder of `permission` decides. Skipped when the request's amount is below `minAmountMinor`. */
export interface ApprovalStep {
  permission: Permission;
  minAmountMinor?: number;
}

export interface ApprovalPolicy {
  steps: ApprovalStep[];
  /** Days a step may wait before the daily escalation job flags it. null = never. */
  escalateAfterDays?: number | null;
  /** true = one person may approve several steps. Default false: each step needs a different approver. */
  allowSameApprover?: boolean;
}

export type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';

/** A request as modules see it. */
export interface ApprovalRequest {
  id: string;
  kind: string;
  subjectId: string;
  summary: string;
  amountMinor: number | null;
  status: ApprovalStatus;
  currentStep: number;
  steps: ApprovalStep[];
  campusId: string;
  requestedBy: string;
  createdAt: string;
  decidedAt: string | null;
}

export interface ApprovalHookContext {
  /** The transaction of the decision. Throw to roll the whole decision back. */
  tx: Tx;
  /** Who decided (for cancel: who cancelled). */
  actor: Actor;
  request: ApprovalRequest;
  note?: string;
}

export interface ApprovalKindDef {
  /** snake_case, owned by one module: 'fee_refund'. Plain string, checked against this registry. */
  kind: string;
  /** Shown to people: "Fee refund". */
  title: string;
  defaultPolicy: ApprovalPolicy;
  /** Runs in the SAME transaction as the final approval. Apply the change here. */
  onApproved(ctx: ApprovalHookContext): Promise<void>;
  /** Runs in the same transaction as the rejection. Put the subject back (e.g. status "rejected"). */
  onRejected(ctx: ApprovalHookContext): Promise<void>;
  /** Optional: the requester or an approvals manager withdrew the request. */
  onCancelled?(ctx: ApprovalHookContext): Promise<void>;
  /**
   * Optional: what the approver is deciding, read live from the subject for the detail page.
   * `link` is a web path to the subject (`/finance/refunds/…`). A failure here never breaks the page.
   */
  summarize?(ctx: {
    tx: Tx;
    request: ApprovalRequest;
  }): Promise<{ details?: { label: string; value: string }[]; link?: string } | undefined>;
}

const KIND_RE = /^[a-z][a-z0-9_]{1,40}$/;
const kinds = new Map<string, ApprovalKindDef>();

/** Why a policy is unusable, or null. Used for defaults at registration and for edits on the Rules page. */
export function policyProblem(p: ApprovalPolicy): string | null {
  if (!p.steps.length || p.steps.length > 5) return 'a policy needs 1 to 5 steps';
  for (const s of p.steps) {
    if (!isPermission(s.permission)) return `unknown permission "${s.permission}"`;
    if (
      s.minAmountMinor !== undefined &&
      !(Number.isSafeInteger(s.minAmountMinor) && s.minAmountMinor >= 0)
    )
      return 'minAmountMinor must be a whole number of paisa, 0 or more';
  }
  // Without this a small amount could skip every step and need no approval at all.
  if (!p.steps.some((s) => s.minAmountMinor === undefined))
    return 'at least one step must apply to every amount (no minimum)';
  if (
    p.escalateAfterDays != null &&
    !(Number.isInteger(p.escalateAfterDays) && p.escalateAfterDays > 0)
  )
    return 'escalateAfterDays must be a whole number of days';
  return null;
}

/** Call at module load (modules/<name>/register.ts). A bad definition fails the boot, never a request. */
export function registerApprovalKind(def: ApprovalKindDef): void {
  if (!KIND_RE.test(def.kind)) throw new Error(`approval kind "${def.kind}" must be snake_case`);
  const bad = policyProblem(def.defaultPolicy);
  if (bad) throw new Error(`approval kind "${def.kind}": ${bad}`);
  const have = kinds.get(def.kind);
  if (have === def) return; // the same module imported twice
  if (have) throw new Error(`approval kind "${def.kind}" is already registered`);
  kinds.set(def.kind, def);
}

export const approvalKind = (kind: string): ApprovalKindDef | undefined => kinds.get(kind);
export const approvalKinds = (): ApprovalKindDef[] => [...kinds.values()];
/** Tests only: start from an empty registry. */
export const clearApprovalKinds = (): void => kinds.clear();
