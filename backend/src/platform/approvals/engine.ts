import { sql } from 'drizzle-orm';
import { notifyUsers } from '../../modules/communications/application/notify.js';
import { recordAudit } from '../audit/audit.js';
import type { Actor } from '../authz/actor.js';
import type { Tx } from '../db/db.js';
import { inList } from '../db/in-list.js';
import { iso, isoOrNull } from '../db/iso.js';
import { AppError, invalid } from '../errors/app-error.js';
import {
  type ApprovalPolicy,
  type ApprovalRequest,
  type ApprovalStatus,
  type ApprovalStep,
  approvalKind,
  policyProblem,
} from './registry.js';

/** The person acting on a request. `permissions` are the ones their session holds (AuthContext.permissions). */
export interface ApprovalActor extends Actor {
  permissions: ReadonlySet<string>;
}

const TODAY = sql`(now() at time zone 'Asia/Karachi')::date`;
const MIN_REASON = 3;

type ReqRow = {
  id: string;
  kind: string;
  subject_id: string;
  summary: string;
  amount_minor: string | null;
  status: ApprovalStatus;
  current_step: number;
  steps: ApprovalStep[];
  campus_id: string;
  requested_by: string;
  created_at: Date | string;
  decided_at: Date | string | null;
  allow_same_approver: boolean;
  escalate_after_days: number | null;
};

export const mapRequest = (r: ReqRow): ApprovalRequest => ({
  id: r.id,
  kind: r.kind,
  subjectId: r.subject_id,
  summary: r.summary,
  amountMinor: r.amount_minor === null ? null : Number(r.amount_minor),
  status: r.status,
  currentStep: r.current_step,
  steps: r.steps,
  campusId: r.campus_id,
  requestedBy: r.requested_by,
  createdAt: iso(r.created_at),
  decidedAt: isoOrNull(r.decided_at),
});

const REQ_COLS = sql.raw(
  `r.id, r.kind, r.subject_id, r.summary, r.amount_minor, r.status, r.current_step, r.steps, r.campus_id,
   r.requested_by, r.created_at, r.decided_at, r.allow_same_approver, r.escalate_after_days`,
);

/** SQL: does user `u` hold `perm` at campus `campus` (org-wide role, or a role scoped to that campus)? */
export const holdsSql = (
  u: ReturnType<typeof sql>,
  perm: ReturnType<typeof sql>,
  campus: ReturnType<typeof sql>,
) => sql`exists (
  select 1 from memberships hm
  join membership_roles hmr on hmr.institution_id = hm.institution_id and hmr.membership_id = hm.id
  join role_permissions hrp on hrp.institution_id = hmr.institution_id and hrp.role_id = hmr.role_id
  where hm.user_id = ${u} and hm.status = 'active' and hrp.permission_key = ${perm}
    and (hmr.campus_id is null or hmr.campus_id = ${campus}))`;

/** Active members holding `permission` at the campus. */
export async function holdersOf(tx: Tx, permission: string, campusId: string): Promise<string[]> {
  const r = await tx.execute<{ user_id: string }>(sql`
    select distinct m.user_id from memberships m
    join membership_roles mr on mr.institution_id = m.institution_id and mr.membership_id = m.id
    join role_permissions rp on rp.institution_id = mr.institution_id and rp.role_id = mr.role_id
    where m.status = 'active' and rp.permission_key = ${permission}
      and (mr.campus_id is null or mr.campus_id = ${campusId}::uuid)`);
  return r.rows.map((x) => x.user_id);
}

const stepsFor = (steps: ApprovalStep[], amountMinor: number | null) =>
  steps.filter((s) => s.minAmountMinor === undefined || (amountMinor ?? 0) >= s.minAmountMinor);

export interface EffectivePolicy extends ApprovalPolicy {
  escalateAfterDays: number | null;
  allowSameApprover: boolean;
  active: boolean;
  /** true when the institute edited it; false = the default the kind declares in code. */
  custom: boolean;
}

/** The policy in force for a kind: the institute's edited one, else the kind's default. */
export async function effectivePolicy(tx: Tx, kind: string): Promise<EffectivePolicy> {
  const def = approvalKind(kind);
  if (!def) throw new AppError('APPROVAL_KIND_UNKNOWN');
  const r = await tx.execute<{
    steps: ApprovalStep[];
    escalate_after_days: number | null;
    allow_same_approver: boolean;
    active: boolean;
  }>(
    sql`select steps, escalate_after_days, allow_same_approver, active from approval_policies where kind = ${kind}`,
  );
  const row = r.rows[0];
  if (row)
    return {
      steps: row.steps,
      escalateAfterDays: row.escalate_after_days,
      allowSameApprover: row.allow_same_approver,
      active: row.active,
      custom: true,
    };
  return {
    steps: def.defaultPolicy.steps,
    escalateAfterDays: def.defaultPolicy.escalateAfterDays ?? null,
    allowSameApprover: def.defaultPolicy.allowSameApprover ?? false,
    active: true,
    custom: false,
  };
}

/** false = this institute switched approval off for the kind: the module applies the change at once. */
export async function isApprovalRequired(tx: Tx, kind: string): Promise<boolean> {
  return (await effectivePolicy(tx, kind)).active;
}

export interface RequestInput {
  kind: string;
  /** The thing being approved (a refund id, a leave application id). One open request per (kind, subject). */
  subjectId: string;
  /** One line a person can decide on: "Refund PKR 5,000 to Ali Raza (voucher 1042)". */
  summary: string;
  /** Paisa. Decides which steps apply. */
  amountMinor?: number;
  /** Required at organization level; inside a campus it defaults to that campus. */
  campusId?: string;
}

/** Asks for approval, inside the caller's transaction (so the subject and its request commit together). */
export async function requestApproval(
  tx: Tx,
  actor: Actor,
  input: RequestInput,
): Promise<ApprovalRequest> {
  const def = approvalKind(input.kind);
  if (!def) throw new AppError('APPROVAL_KIND_UNKNOWN');
  const summary = input.summary.trim();
  if (!summary || summary.length > 300) throw invalid('summary', 'must be 1 to 300 characters');
  const amount = input.amountMinor ?? null;
  if (amount !== null && !(Number.isSafeInteger(amount) && amount >= 0))
    throw invalid('amountMinor', 'must be a whole number of paisa, 0 or more');
  const campusId =
    input.campusId ?? ('campusId' in actor.campus ? actor.campus.campusId : undefined);
  if (!campusId) throw invalid('campusId', 'is required at organization level');
  const policy = await effectivePolicy(tx, input.kind);
  if (!policy.active) throw new AppError('APPROVAL_DISABLED');
  const steps = stepsFor(policy.steps, amount);
  const made = await tx.execute<ReqRow>(sql`
    insert into approval_requests as r (institution_id, campus_id, kind, subject_id, summary, amount_minor, steps,
      allow_same_approver, escalate_after_days, requested_by)
    values (${actor.institutionId}, ${campusId}, ${input.kind}, ${input.subjectId}, ${summary}, ${amount},
      ${JSON.stringify(steps)}::jsonb, ${policy.allowSameApprover}, ${policy.escalateAfterDays}, ${actor.userId})
    on conflict (institution_id, kind, subject_id) where status = 'pending' do nothing
    returning ${REQ_COLS}`);
  const row = made.rows[0];
  if (!row) throw new AppError('APPROVAL_ALREADY_PENDING');
  const request = mapRequest(row);
  await recordAudit(tx, {
    institutionId: actor.institutionId,
    actorUserId: actor.userId,
    action: 'approval.requested',
    entityType: 'approval_request',
    entityId: request.id,
    meta: { kind: input.kind, subjectId: input.subjectId, amountMinor: amount },
  });
  await notifyStep(tx, actor.institutionId, request, `Approval needed: ${def.title}`);
  return request;
}

/** Tells the holders of the request's current step (never the requester) that it is waiting. */
async function notifyStep(tx: Tx, institutionId: string, req: ApprovalRequest, title: string) {
  const step = req.steps[req.currentStep];
  if (!step) return;
  const to = (await holdersOf(tx, step.permission, req.campusId)).filter(
    (u) => u !== req.requestedBy,
  );
  await notifyUsers(tx, institutionId, to, {
    kind: 'approval',
    title,
    body: req.summary,
    link: `/approvals/${req.id}`,
    campusId: req.campusId,
  });
}

async function lockRequest(tx: Tx, id: string): Promise<ReqRow> {
  const r = await tx.execute<ReqRow>(
    sql`select ${REQ_COLS} from approval_requests r where r.id = ${id} for update`,
  );
  const row = r.rows[0];
  if (!row) throw new AppError('RESOURCE_NOT_FOUND');
  return row;
}

async function addAction(
  tx: Tx,
  req: ReqRow,
  a: {
    action: 'approve' | 'reject' | 'comment' | 'delegate' | 'escalate' | 'cancel';
    actor: string | null;
    onBehalfOf?: string | null;
    target?: string | null;
    note?: string | null;
  },
) {
  await tx.execute(sql`
    insert into approval_actions (institution_id, campus_id, request_id, action, step, actor_user_id, on_behalf_of, target_user_id, note)
    values (current_setting('app.tenant_id')::uuid, ${req.campus_id}, ${req.id}, ${a.action}, ${req.current_step},
      ${a.actor}, ${a.onBehalfOf ?? null}, ${a.target ?? null}, ${a.note ?? null})`);
}

/**
 * Who may decide the current step, and whose authority is used: their own (a holder of the step's
 * permission) or a delegator's. Several delegations may apply; the first one whose owner has not
 * already approved this request is used, so a delegate never stands in for someone twice.
 */
async function assertCanDecide(
  tx: Tx,
  actor: ApprovalActor,
  row: ReqRow,
  action: 'approve' | 'reject',
): Promise<{ onBehalfOf: string | null }> {
  if (row.status !== 'pending') throw new AppError('APPROVAL_NOT_PENDING');
  if (row.requested_by === actor.userId) throw new AppError('APPROVAL_OWN_REQUEST');
  const step = row.steps[row.current_step];
  if (!step) throw new AppError('APPROVAL_NOT_ELIGIBLE');
  const direct = actor.permissions.has(step.permission);
  let delegators: string[] = [];
  if (!direct) {
    const d = await tx.execute<{ from_user_id: string }>(sql`
      select d.from_user_id from approval_delegations d
      where d.to_user_id = ${actor.userId} and d.revoked_at is null
        and ${TODAY} between d.from_date and d.to_date and d.from_user_id <> ${row.requested_by}
        and ${holdsSql(sql`d.from_user_id`, sql`${step.permission}`, sql`${row.campus_id}::uuid`)}
      order by d.created_at`);
    delegators = d.rows.map((x) => x.from_user_id);
    if (!delegators.length) throw new AppError('APPROVAL_NOT_ELIGIBLE');
  }
  if (action === 'reject' || row.allow_same_approver) return { onBehalfOf: delegators[0] ?? null };
  const prior = new Set<string>();
  const done = await tx.execute<{ actor_user_id: string | null; on_behalf_of: string | null }>(sql`
    select actor_user_id, on_behalf_of from approval_actions where request_id = ${row.id} and action = 'approve'`);
  for (const x of done.rows) {
    if (x.actor_user_id) prior.add(x.actor_user_id);
    if (x.on_behalf_of) prior.add(x.on_behalf_of);
  }
  if (prior.has(actor.userId)) throw new AppError('APPROVAL_SAME_APPROVER');
  if (direct) return { onBehalfOf: null };
  const free = delegators.find((u) => !prior.has(u));
  if (!free) throw new AppError('APPROVAL_SAME_APPROVER');
  return { onBehalfOf: free };
}

/** Can this person approve the request right now? Same rules as deciding, but changes nothing. */
export async function canDecide(
  tx: Tx,
  actor: ApprovalActor,
  requestId: string,
): Promise<{ ok: true } | { ok: false; code: string }> {
  const r = await tx.execute<ReqRow>(
    sql`select ${REQ_COLS} from approval_requests r where r.id = ${requestId}`,
  );
  const row = r.rows[0];
  if (!row) return { ok: false, code: 'RESOURCE_NOT_FOUND' };
  try {
    await assertCanDecide(tx, actor, row, 'approve');
    return { ok: true };
  } catch (e) {
    if (e instanceof AppError) return { ok: false, code: e.code };
    throw e;
  }
}

/**
 * The latest request of each subject, for a module's own list page ("Pending approval", "Approved
 * by ...", "Rejected"). One query for the whole page; subjects with no request are left out of the map.
 * Reads under the caller's campus scope like any other approval query.
 */
export async function approvalStatusOf(
  tx: Tx,
  kind: string,
  subjectIds: string[],
): Promise<Map<string, ApprovalRequest>> {
  const out = new Map<string, ApprovalRequest>();
  if (!subjectIds.length) return out;
  const r = await tx.execute<ReqRow>(sql`
    select distinct on (r.subject_id) ${REQ_COLS} from approval_requests r
    where r.kind = ${kind} and r.subject_id in (${inList(subjectIds)})
    order by r.subject_id, r.created_at desc, r.id desc`);
  for (const row of r.rows) out.set(row.subject_id, mapRequest(row));
  return out;
}

export interface Decision {
  action: 'approve' | 'reject';
  /** Required (3+ characters) for a rejection. */
  note?: string;
}

/**
 * Approves or rejects the current step, in the caller's transaction. The request row is locked, so
 * two people deciding at the same moment are handled one after the other. The final approval, or a
 * rejection, runs the kind's hook in this same transaction: if the hook throws, nothing is saved.
 */
export async function decideApproval(
  tx: Tx,
  actor: ApprovalActor,
  requestId: string,
  decision: Decision,
): Promise<ApprovalRequest> {
  const note = decision.note?.trim() || undefined;
  if (decision.action === 'reject' && (!note || note.length < MIN_REASON))
    throw invalid('reason', `a reason of at least ${MIN_REASON} characters is required`);
  if (note && note.length > 500) throw invalid('note', 'must be at most 500 characters');
  const row = await lockRequest(tx, requestId);
  const { onBehalfOf } = await assertCanDecide(tx, actor, row, decision.action);
  await addAction(tx, row, { action: decision.action, actor: actor.userId, onBehalfOf, note });
  const def = approvalKind(row.kind);
  if (!def) throw new AppError('APPROVAL_KIND_UNKNOWN');
  const last = row.current_step >= row.steps.length - 1;
  const finishing = decision.action === 'reject' || last;
  const status: ApprovalStatus =
    decision.action === 'reject' ? 'rejected' : last ? 'approved' : 'pending';
  const updated = await tx.execute<ReqRow>(sql`
    update approval_requests r set status = ${status},
      current_step = ${finishing ? row.current_step : row.current_step + 1},
      step_started_at = case when ${finishing} then step_started_at else now() end,
      escalated_at = case when ${finishing} then escalated_at else null end,
      decided_at = case when ${finishing} then now() else null end
    where r.id = ${row.id} returning ${REQ_COLS}`);
  const request = mapRequest(updated.rows[0] as ReqRow);
  await recordAudit(tx, {
    institutionId: actor.institutionId,
    actorUserId: actor.userId,
    action: decision.action === 'approve' ? 'approval.approved' : 'approval.rejected',
    entityType: 'approval_request',
    entityId: request.id,
    meta: { kind: row.kind, step: row.current_step, finished: finishing, onBehalfOf },
  });
  if (finishing) {
    const ctx = {
      tx,
      actor: { institutionId: actor.institutionId, userId: actor.userId, campus: actor.campus },
      request,
      note,
    };
    await (decision.action === 'approve' ? def.onApproved(ctx) : def.onRejected(ctx));
    await notifyUsers(tx, actor.institutionId, [request.requestedBy], {
      kind: 'approval',
      title: `${def.title} ${status}`,
      body: decision.action === 'reject' ? `${request.summary}. Reason: ${note}` : request.summary,
      link: `/approvals/${request.id}`,
      campusId: request.campusId,
    });
  } else {
    await notifyStep(tx, actor.institutionId, request, `Approval needed: ${def.title}`);
  }
  return request;
}

/** The requester, or a holder of approvals:manage, withdraws a request that is still pending. */
export async function cancelApproval(
  tx: Tx,
  actor: ApprovalActor,
  requestId: string,
  reason?: string,
) {
  const row = await lockRequest(tx, requestId);
  if (row.status !== 'pending') throw new AppError('APPROVAL_NOT_PENDING');
  if (row.requested_by !== actor.userId && !actor.permissions.has('approvals:manage'))
    throw new AppError('APPROVAL_NOT_ELIGIBLE');
  await addAction(tx, row, { action: 'cancel', actor: actor.userId, note: reason?.trim() || null });
  const updated = await tx.execute<ReqRow>(sql`
    update approval_requests r set status = 'cancelled', decided_at = now() where r.id = ${row.id} returning ${REQ_COLS}`);
  const request = mapRequest(updated.rows[0] as ReqRow);
  await recordAudit(tx, {
    institutionId: actor.institutionId,
    actorUserId: actor.userId,
    action: 'approval.cancelled',
    entityType: 'approval_request',
    entityId: request.id,
    meta: { kind: row.kind },
  });
  await approvalKind(row.kind)?.onCancelled?.({ tx, actor, request, note: reason });
  return request;
}

/** A note on the timeline: the requester, any approver of any step, or an approvals manager. */
export async function commentOnApproval(
  tx: Tx,
  actor: ApprovalActor,
  requestId: string,
  note: string,
) {
  const text = note.trim();
  if (!text || text.length > 500) throw invalid('note', 'must be 1 to 500 characters');
  const row = await lockRequest(tx, requestId);
  if (row.status !== 'pending') throw new AppError('APPROVAL_NOT_PENDING');
  const allowed =
    row.requested_by === actor.userId ||
    actor.permissions.has('approvals:manage') ||
    row.steps.some((s) => actor.permissions.has(s.permission));
  if (!allowed) throw new AppError('APPROVAL_NOT_ELIGIBLE');
  await addAction(tx, row, { action: 'comment', actor: actor.userId, note: text });
}

export interface DelegationInput {
  toUserId: string;
  fromDate: string;
  toDate: string;
}

/** "While I am away, they may decide what I could decide." Self only; at most 90 days. */
export async function createDelegation(
  tx: Tx,
  actor: Actor,
  input: DelegationInput,
): Promise<{ id: string }> {
  if (input.toUserId === actor.userId) throw invalid('toUserId', 'choose someone else');
  const days = (Date.parse(input.toDate) - Date.parse(input.fromDate)) / 86_400_000;
  if (!(days >= 0)) throw invalid('toDate', 'must not be before the start date');
  if (days > 90) throw invalid('toDate', 'a delegation lasts at most 90 days');
  const today = (await tx.execute<{ d: string }>(sql`select ${TODAY}::text as d`)).rows[0]
    ?.d as string;
  if (input.toDate < today) throw invalid('toDate', 'is already in the past');
  // Staff only: a student or guardian account must never decide on someone's behalf.
  const member = await tx.execute(sql`
    select 1 from memberships m where m.user_id = ${input.toUserId} and m.status = 'active'
      and exists (select 1 from membership_roles mr join roles r on r.id = mr.role_id and r.institution_id = mr.institution_id
        where mr.membership_id = m.id and r.key not in ('student', 'guardian'))`);
  if (!member.rows.length) throw invalid('toUserId', 'is not a staff member of this organization');
  const made = await tx.execute<{ id: string }>(sql`
    insert into approval_delegations (institution_id, from_user_id, to_user_id, from_date, to_date)
    values (${actor.institutionId}, ${actor.userId}, ${input.toUserId}, ${input.fromDate}, ${input.toDate}) returning id`);
  const id = made.rows[0]?.id as string;
  // Show it on the timeline of every request waiting on the delegator right now.
  await tx.execute(sql`
    insert into approval_actions (institution_id, campus_id, request_id, action, step, actor_user_id, target_user_id, note)
    select r.institution_id, r.campus_id, r.id, 'delegate', r.current_step, ${actor.userId}, ${input.toUserId},
      ${`Delegated ${input.fromDate} to ${input.toDate}`}
    from approval_requests r
    where r.status = 'pending' and r.requested_by <> ${input.toUserId}
      and ${holdsSql(sql`${actor.userId}::uuid`, sql`(r.steps -> r.current_step ->> 'permission')`, sql`r.campus_id`)}`);
  await recordAudit(tx, {
    institutionId: actor.institutionId,
    actorUserId: actor.userId,
    action: 'approval.delegated',
    entityType: 'approval_delegation',
    entityId: id,
    meta: { ...input },
  });
  await notifyUsers(tx, actor.institutionId, [input.toUserId], {
    kind: 'approval',
    title: 'Approvals delegated to you',
    body: `From ${input.fromDate} to ${input.toDate} you can decide the approvals waiting on a colleague.`,
    link: '/approvals',
    campusId: 'campusId' in actor.campus ? actor.campus.campusId : undefined,
  });
  return { id };
}

/** The delegator, or an approvals manager, ends a delegation early. The row stays for history. */
export async function revokeDelegation(tx: Tx, actor: ApprovalActor, id: string): Promise<void> {
  const r = await tx.execute<{ from_user_id: string; revoked_at: Date | null }>(
    sql`select from_user_id, revoked_at from approval_delegations where id = ${id} for update`,
  );
  const d = r.rows[0];
  if (!d) throw new AppError('RESOURCE_NOT_FOUND');
  if (d.from_user_id !== actor.userId && !actor.permissions.has('approvals:manage'))
    throw new AppError('AUTHZ_PERMISSION_DENIED');
  if (d.revoked_at) return;
  await tx.execute(sql`update approval_delegations set revoked_at = now() where id = ${id}`);
  await recordAudit(tx, {
    institutionId: actor.institutionId,
    actorUserId: actor.userId,
    action: 'approval.delegation_revoked',
    entityType: 'approval_delegation',
    entityId: id,
  });
}

/**
 * Flags every pending request whose current step has waited longer than its escalateAfterDays and
 * tells the step's holders plus the approvals managers. Flags a request again only after another
 * full escalateAfterDays. Run daily by the `approvals.escalate` job; returns how many were flagged.
 */
export async function escalateOverdue(tx: Tx): Promise<number> {
  const due = await tx.execute<ReqRow>(sql`
    select ${REQ_COLS} from approval_requests r
    where r.status = 'pending' and r.escalate_after_days is not null
      and coalesce(r.escalated_at, r.step_started_at) + make_interval(days => r.escalate_after_days) <= now()
    order by r.created_at for update of r skip locked`);
  for (const row of due.rows) {
    const request = mapRequest(row);
    await addAction(tx, row, {
      action: 'escalate',
      actor: null,
      note: `No decision after ${row.escalate_after_days} day(s)`,
    });
    await tx.execute(sql`update approval_requests set escalated_at = now() where id = ${row.id}`);
    const step = row.steps[row.current_step];
    const to = new Set<string>();
    if (step) for (const u of await holdersOf(tx, step.permission, row.campus_id)) to.add(u);
    for (const u of await holdersOf(tx, 'approvals:manage', row.campus_id)) to.add(u);
    to.delete(row.requested_by);
    const title = approvalKind(row.kind)?.title ?? row.kind;
    await notifyUsers(tx, await tenantId(tx), [...to], {
      kind: 'approval',
      title: `Overdue approval: ${title}`,
      body: `${request.summary} has waited ${row.escalate_after_days} day(s) or more.`,
      link: `/approvals/${row.id}`,
      campusId: row.campus_id,
    });
    await recordAudit(tx, {
      institutionId: await tenantId(tx),
      action: 'approval.escalated',
      entityType: 'approval_request',
      entityId: row.id,
      meta: { kind: row.kind, step: row.current_step },
    });
  }
  return due.rows.length;
}

const tenantId = async (tx: Tx) =>
  (await tx.execute<{ t: string }>(sql`select current_setting('app.tenant_id') as t`)).rows[0]
    ?.t as string;

export { policyProblem };
