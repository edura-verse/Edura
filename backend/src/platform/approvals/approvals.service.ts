import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { recordAudit } from '../audit/audit.js';
import { isPermission } from '../authz/permissions.js';
import { Db, type Tx } from '../db/db.js';
import { inList } from '../db/in-list.js';
import { iso, isoOrNull } from '../db/iso.js';
import { TenantService } from '../db/tenant-service.js';
import { AppError, invalid } from '../errors/app-error.js';
import {
  containsPattern,
  envelope,
  type ListParams,
  type ListSpec,
  limitOffset,
  orderBy,
} from '../http/list-query.js';
import {
  type ApprovalActor,
  cancelApproval,
  canDecide,
  commentOnApproval,
  createDelegation,
  type DelegationInput,
  decideApproval,
  type EffectivePolicy,
  effectivePolicy,
  holdsSql,
  mapRequest,
  revokeDelegation,
} from './engine.js';
import {
  type ApprovalPolicy,
  type ApprovalStatus,
  approvalKind,
  approvalKinds,
  policyProblem,
} from './registry.js';

export type ApprovalView = 'queue' | 'mine' | 'history';

export const APPROVAL_LIST: ListSpec = {
  sorts: {
    createdAt: 'r.created_at',
    amount: 'r.amount_minor',
    kind: 'r.kind',
    status: 'r.status',
    decidedAt: 'r.decided_at',
  },
  defaultSort: '-createdAt',
  tiebreak: 'r.id',
};

const policyBody = z.object({
  steps: z
    .array(
      z.object({
        permission: z.string(),
        minAmountMinor: z.number().int().min(0).max(9_000_000_000_000).optional(),
      }),
    )
    .min(1)
    .max(5),
  escalateAfterDays: z.number().int().min(1).max(60).nullable().default(null),
  allowSameApprover: z.boolean().default(false),
  active: z.boolean().default(true),
});

const TODAY = sql`(now() at time zone 'Asia/Karachi')::date`;

@Injectable()
export class ApprovalsService extends TenantService {
  constructor(@Inject(Db) db: Db) {
    super(db);
  }

  /** What a person can decide, what they asked for, or what has been decided (paged, sorted, filtered). */
  list(
    a: ApprovalActor,
    view: ApprovalView,
    p: ListParams<{ kind?: string; status?: ApprovalStatus }>,
  ) {
    return this.tenant(a, async (tx) => {
      const where = [sql`true`];
      if (p.filters.kind) where.push(sql`r.kind = ${p.filters.kind}`);
      if (p.q) where.push(sql`r.summary ilike ${containsPattern(p.q)}`);
      if (view === 'queue') {
        where.push(sql`r.status = 'pending' and r.requested_by <> ${a.userId}`);
        where.push(sql`(
          (r.steps -> r.current_step ->> 'permission') in (${inList([...a.permissions])})
          or exists (select 1 from approval_delegations d
            where d.to_user_id = ${a.userId} and d.revoked_at is null and ${TODAY} between d.from_date and d.to_date
              and d.from_user_id <> r.requested_by
              and exists (select 1 from memberships hm
                join membership_roles hmr on hmr.institution_id = hm.institution_id and hmr.membership_id = hm.id
                join role_permissions hrp on hrp.institution_id = hmr.institution_id and hrp.role_id = hmr.role_id
                where hm.user_id = d.from_user_id and hm.status = 'active'
                  and hrp.permission_key = (r.steps -> r.current_step ->> 'permission')
                  and (hmr.campus_id is null or hmr.campus_id = r.campus_id))))`);
        where.push(sql`(r.allow_same_approver or not exists (select 1 from approval_actions x
          where x.request_id = r.id and x.action = 'approve' and (x.actor_user_id = ${a.userId} or x.on_behalf_of = ${a.userId})))`);
      } else if (view === 'mine') {
        where.push(sql`r.requested_by = ${a.userId}`);
        if (p.filters.status) where.push(sql`r.status = ${p.filters.status}`);
      } else {
        where.push(sql`r.status <> 'pending'`);
        if (p.filters.status) where.push(sql`r.status = ${p.filters.status}`);
        if (!a.permissions.has('approvals:manage'))
          where.push(sql`(r.requested_by = ${a.userId} or exists (select 1 from approval_actions x
            where x.request_id = r.id and (x.actor_user_id = ${a.userId} or x.on_behalf_of = ${a.userId})))`);
      }
      const cond = sql.join(where, sql` and `);
      const total = Number(
        (
          await tx.execute<{ n: string }>(
            sql`select count(*) as n from approval_requests r where ${cond}`,
          )
        ).rows[0]?.n ?? 0,
      );
      const rows = await tx.execute<ListRow>(sql`
        select r.id, r.kind, r.summary, r.amount_minor, r.status, r.current_step, r.steps, r.requested_by,
          u.display_name as requester, r.created_at, r.decided_at
        from approval_requests r join users u on u.id = r.requested_by
        where ${cond} order by ${orderBy(p, APPROVAL_LIST)} ${limitOffset(p)}`);
      return envelope(rows.rows.map(listItem), total, p);
    });
  }

  /** One request with its steps, timeline and what the approver is deciding. */
  detail(a: ApprovalActor, id: string) {
    return this.tenant(a, async (tx) => {
      const r = await tx.execute<DetailRow>(sql`
        select r.id, r.kind, r.subject_id, r.summary, r.amount_minor, r.status, r.current_step, r.steps, r.campus_id,
          r.requested_by, r.created_at, r.decided_at, r.allow_same_approver, r.escalate_after_days,
          u.display_name as requester
        from approval_requests r join users u on u.id = r.requested_by where r.id = ${id}`);
      const row = r.rows[0];
      if (!row) throw new AppError('RESOURCE_NOT_FOUND');
      const request = mapRequest(row);
      const acts = await tx.execute<{
        id: string;
        action: string;
        step: number;
        actor: string | null;
        on_behalf: string | null;
        target: string | null;
        note: string | null;
        created_at: Date | string;
        actor_id: string | null;
      }>(sql`
        select x.id, x.action, x.step, x.actor_user_id as actor_id, au.display_name as actor, ou.display_name as on_behalf,
          tu.display_name as target, x.note, x.created_at
        from approval_actions x
        left join users au on au.id = x.actor_user_id
        left join users ou on ou.id = x.on_behalf_of
        left join users tu on tu.id = x.target_user_id
        where x.request_id = ${id} order by x.created_at, x.id`);
      // Not everyone in the campus may read a request: its amount and summary can be about a person.
      // The requester, holders of any step's permission, anyone who already acted, a current
      // delegate and approvals managers may; for everybody else it does not exist (404, no leak).
      const delegate = await tx.execute(sql`
        select 1 from approval_delegations d
        where d.to_user_id = ${a.userId} and d.revoked_at is null and ${TODAY} between d.from_date and d.to_date
          and d.from_user_id <> ${row.requested_by}
          and ${holdsSql(sql`d.from_user_id`, sql`${row.steps[row.current_step]?.permission ?? ''}`, sql`${row.campus_id}::uuid`)}
        limit 1`);
      const allowed =
        row.requested_by === a.userId ||
        a.permissions.has('approvals:manage') ||
        row.steps.some((s) => a.permissions.has(s.permission)) ||
        acts.rows.some((x) => x.actor_id === a.userId) ||
        delegate.rows.length > 0;
      if (!allowed) throw new AppError('RESOURCE_NOT_FOUND');
      const def = approvalKind(row.kind);
      let extra: { details?: { label: string; value: string }[]; link?: string } | undefined;
      try {
        extra = await def?.summarize?.({ tx, request });
      } catch {
        extra = undefined; // a broken summary must never hide the request itself
      }
      const decision =
        row.status === 'pending'
          ? await canDecide(tx, a, id)
          : ({ ok: false, code: 'APPROVAL_NOT_PENDING' } as const);
      const approvedBy = (step: number) =>
        acts.rows.find((x) => x.action === 'approve' && x.step === step);
      return {
        ...listItem({ ...row, requester: row.requester }),
        subjectId: row.subject_id,
        campusId: row.campus_id,
        allowSameApprover: row.allow_same_approver,
        escalateAfterDays: row.escalate_after_days,
        steps: row.steps.map((s, i) => ({
          index: i,
          permission: s.permission,
          minAmountMinor: s.minAmountMinor ?? null,
          state:
            row.status === 'approved' || i < row.current_step
              ? 'approved'
              : i === row.current_step && row.status === 'pending'
                ? 'current'
                : row.status === 'rejected' && i === row.current_step
                  ? 'rejected'
                  : 'waiting',
          approvedBy: approvedBy(i)?.actor ?? null,
        })),
        timeline: acts.rows.map((x) => ({
          id: x.id,
          action: x.action,
          step: x.step,
          actor: x.actor,
          onBehalfOf: x.on_behalf,
          target: x.target,
          note: x.note,
          at: iso(x.created_at),
        })),
        details: extra?.details ?? [],
        link: extra?.link ?? null,
        canDecide: decision.ok,
        cannotDecide: decision.ok ? null : decision.code,
        canCancel:
          row.status === 'pending' &&
          (row.requested_by === a.userId || a.permissions.has('approvals:manage')),
      };
    });
  }

  decide(a: ApprovalActor, id: string, action: 'approve' | 'reject', note?: string) {
    return this.tenant(a, (tx) => decideApproval(tx, a, id, { action, note }));
  }

  cancel(a: ApprovalActor, id: string, reason?: string) {
    return this.tenant(a, (tx) => cancelApproval(tx, a, id, reason));
  }

  comment(a: ApprovalActor, id: string, note: string) {
    return this.tenant(a, (tx) => commentOnApproval(tx, a, id, note));
  }

  // ── Rules ────────────────────────────────────────────────────────────────

  rules(a: ApprovalActor) {
    return this.tenant(a, async (tx) =>
      Promise.all(
        approvalKinds().map(async (k) => ({
          kind: k.kind,
          title: k.title,
          default: normalise(k.defaultPolicy),
          policy: await effectivePolicy(tx, k.kind),
        })),
      ),
    );
  }

  async saveRule(a: ApprovalActor, kind: string, raw: unknown) {
    const def = approvalKind(kind);
    if (!def) throw new AppError('APPROVAL_KIND_UNKNOWN');
    const parsed = policyBody.safeParse(raw);
    if (!parsed.success)
      throw invalid(parsed.error.issues[0]?.path.join('.') ?? 'body', 'is not valid');
    const b = parsed.data;
    for (const s of b.steps)
      if (!isPermission(s.permission))
        throw invalid('steps', `unknown permission "${s.permission}"`);
    const policy = b as unknown as ApprovalPolicy;
    const bad = policyProblem(policy);
    if (bad) throw invalid('steps', bad);
    return this.tenant(a, async (tx) => {
      const before = await effectivePolicy(tx, kind);
      await tx.execute(sql`
        insert into approval_policies (institution_id, kind, steps, escalate_after_days, allow_same_approver, active, updated_by)
        values (${a.institutionId}, ${kind}, ${JSON.stringify(b.steps)}::jsonb, ${b.escalateAfterDays}, ${b.allowSameApprover}, ${b.active}, ${a.userId})
        on conflict (institution_id, kind) do update set steps = excluded.steps, escalate_after_days = excluded.escalate_after_days,
          allow_same_approver = excluded.allow_same_approver, active = excluded.active, updated_by = excluded.updated_by, updated_at = now()`);
      await recordAudit(tx, {
        institutionId: a.institutionId,
        actorUserId: a.userId,
        action: 'approval.policy_changed',
        entityType: 'approval_policy',
        entityId: kind,
        meta: { before: slim(before), after: b },
      });
      return effectivePolicy(tx, kind);
    });
  }

  resetRule(a: ApprovalActor, kind: string) {
    if (!approvalKind(kind)) throw new AppError('APPROVAL_KIND_UNKNOWN');
    return this.tenant(a, async (tx) => {
      await tx.execute(sql`delete from approval_policies where kind = ${kind}`);
      await recordAudit(tx, {
        institutionId: a.institutionId,
        actorUserId: a.userId,
        action: 'approval.policy_reset',
        entityType: 'approval_policy',
        entityId: kind,
      });
      return effectivePolicy(tx, kind);
    });
  }

  // ── Delegations ──────────────────────────────────────────────────────────

  delegations(a: ApprovalActor) {
    return this.tenant(a, async (tx) => {
      const rows = await tx.execute<{
        id: string;
        from_user_id: string;
        to_user_id: string;
        from_date: string;
        to_date: string;
        revoked_at: Date | null;
        from_name: string;
        to_name: string;
        active: boolean;
      }>(sql`
        select d.id, d.from_user_id, d.to_user_id, d.from_date::text, d.to_date::text, d.revoked_at,
          fu.display_name as from_name, tu.display_name as to_name,
          (d.revoked_at is null and ${TODAY} between d.from_date and d.to_date) as active
        from approval_delegations d join users fu on fu.id = d.from_user_id join users tu on tu.id = d.to_user_id
        where d.from_user_id = ${a.userId} or d.to_user_id = ${a.userId}
        order by d.created_at desc limit 100`);
      const map = (x: (typeof rows.rows)[number]) => ({
        id: x.id,
        fromUserId: x.from_user_id,
        toUserId: x.to_user_id,
        fromName: x.from_name,
        toName: x.to_name,
        fromDate: x.from_date,
        toDate: x.to_date,
        revoked: x.revoked_at !== null,
        active: x.active,
      });
      return {
        given: rows.rows.filter((x) => x.from_user_id === a.userId).map(map),
        received: rows.rows.filter((x) => x.to_user_id === a.userId).map(map),
      };
    });
  }

  /** Staff a person may hand their approvals to (everyone active who is not only a student or guardian). */
  delegates(a: ApprovalActor) {
    return this.tenant(
      a,
      async (tx) =>
        (
          await tx.execute<{ userId: string; name: string }>(sql`
          select distinct u.id as "userId", u.display_name as name from memberships m join users u on u.id = m.user_id
          where m.status = 'active' and m.user_id <> ${a.userId} and exists (
            select 1 from membership_roles mr join roles r on r.id = mr.role_id and r.institution_id = mr.institution_id
            where mr.membership_id = m.id and r.key not in ('student', 'guardian'))
          order by name limit 500`)
        ).rows,
    );
  }

  createDelegation(a: ApprovalActor, input: DelegationInput) {
    return this.tenant(a, (tx) => createDelegation(tx, a, input));
  }

  revokeDelegation(a: ApprovalActor, id: string) {
    return this.tenant(a, (tx) => revokeDelegation(tx, a, id));
  }
}

type ListRow = {
  id: string;
  kind: string;
  summary: string;
  amount_minor: string | null;
  status: ApprovalStatus;
  current_step: number;
  steps: { permission: string; minAmountMinor?: number }[];
  requested_by: string;
  requester: string;
  created_at: Date | string;
  decided_at: Date | string | null;
};
type DetailRow = ListRow &
  Parameters<typeof mapRequest>[0] & {
    allow_same_approver: boolean;
    escalate_after_days: number | null;
  };

const listItem = (r: ListRow) => ({
  id: r.id,
  kind: r.kind,
  kindTitle: approvalKind(r.kind)?.title ?? r.kind,
  summary: r.summary,
  amountMinor: r.amount_minor === null ? null : Number(r.amount_minor),
  status: r.status,
  currentStep: r.current_step,
  stepCount: r.steps.length,
  /** The permission a holder needs to decide the step it waits on (null once decided). */
  waitingFor: r.status === 'pending' ? (r.steps[r.current_step]?.permission ?? null) : null,
  requestedBy: r.requested_by,
  requester: r.requester,
  createdAt: iso(r.created_at),
  decidedAt: isoOrNull(r.decided_at),
});

const normalise = (p: ApprovalPolicy): EffectivePolicy => ({
  steps: p.steps,
  escalateAfterDays: p.escalateAfterDays ?? null,
  allowSameApprover: p.allowSameApprover ?? false,
  active: true,
  custom: false,
});
const slim = (p: EffectivePolicy) => ({
  steps: p.steps,
  escalateAfterDays: p.escalateAfterDays,
  allowSameApprover: p.allowSameApprover,
  active: p.active,
});

export type { Tx };
