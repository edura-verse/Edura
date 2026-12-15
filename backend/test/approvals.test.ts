import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { notifications } from '../src/modules/communications/infrastructure/schema.js';
import { ApprovalsService } from '../src/platform/approvals/approvals.service.js';
import { demoEvents, registerDemoKind } from '../src/platform/approvals/demo-kind.js';
import {
  type ApprovalActor,
  approvalStatusOf,
  cancelApproval,
  canDecide,
  commentOnApproval,
  createDelegation,
  decideApproval,
  effectivePolicy,
  escalateOverdue as escalate,
  escalateOverdue,
  isApprovalRequired,
  requestApproval,
  revokeDelegation,
} from '../src/platform/approvals/engine.js';
import { PERMISSIONS } from '../src/platform/authz/permissions.js';
import { ALL_CAMPUSES, type Db } from '../src/platform/db/db.js';
import { registerJobHandler } from '../src/platform/jobs/registry.js';
import { JobRunner, runDueJobs } from '../src/platform/jobs/runner.js';
import { addCampus, addMember, newDb, seedTenant, type Tenant } from './fixtures.js';

registerDemoKind();
registerJobHandler(
  'approvals.escalate',
  async (ctx) => {
    await ctx.run((tx) => escalate(tx));
  },
  { schedule: 'daily' },
);

let db: Db;
let A: Tenant;
let B: Tenant;
const people: Record<string, { userId: string }> = {};
const perms: Record<string, string[]> = {
  requester: [],
  fin: ['finance:manage'],
  fin2: ['finance:manage'],
  mgr: ['approvals:manage'],
  mgr2: ['approvals:manage'],
  nobody: [],
  both: ['finance:manage', 'approvals:manage'],
};
const who = (k: string, t: Tenant = A): ApprovalActor => ({
  institutionId: t.institutionId,
  userId: k === 'owner' ? t.ownerUserId : (people[k]?.userId as string),
  campus: { campusId: t.campusId },
  permissions: new Set(k === 'owner' ? PERMISSIONS : (perms[k] as string[])),
});
const ctx = (t: Tenant, userId?: string) => ({
  tenantId: t.institutionId,
  actorUserId: userId,
  campus: { campusId: t.campusId },
});
const inTx = <T>(
  a: ApprovalActor,
  fn: Parameters<Db['withTenant']>[1] extends (tx: infer X) => infer R ? (tx: X) => R : never,
) =>
  db.withTenant(
    ctx(a.institutionId === A.institutionId ? A : B, a.userId),
    fn as never,
  ) as Promise<T>;
const uid = () => crypto.randomUUID();
const request = (
  by: string,
  o: { amount?: number; summary?: string; subject?: string; kind?: string } = {},
) => {
  const a = who(by);
  return inTx<Awaited<ReturnType<typeof requestApproval>>>(a, (tx) =>
    requestApproval(tx, a, {
      kind: o.kind ?? 'demo',
      subjectId: o.subject ?? uid(),
      summary: o.summary ?? 'Demo request',
      amountMinor: o.amount ?? 1000,
    }),
  );
};
const decide = (by: string, id: string, action: 'approve' | 'reject', note?: string) => {
  const a = who(by);
  return inTx<Awaited<ReturnType<typeof decideApproval>>>(a, (tx) =>
    decideApproval(tx, a, id, { action, note }),
  );
};
const row = (id: string) =>
  db.withTenant(
    ctx(A),
    async (tx) =>
      (
        await tx.execute<{ status: string; current_step: number }>(
          sql`select status, current_step from approval_requests where id = ${id}`,
        )
      ).rows[0],
  );
const actions = (id: string) =>
  db.withTenant(
    ctx(A),
    async (tx) =>
      (
        await tx.execute<{
          action: string;
          actor_user_id: string | null;
          on_behalf_of: string | null;
        }>(
          sql`select action, actor_user_id, on_behalf_of from approval_actions where request_id = ${id} order by created_at, id`,
        )
      ).rows,
  );
const today = async (plusDays = 0) =>
  (
    await db.global(
      async (tx) =>
        (
          await tx.execute<{ d: string }>(
            sql`select ((now() at time zone 'Asia/Karachi')::date + ${plusDays}::int)::text as d`,
          )
        ).rows[0],
    )
  )?.d as string;
const code = (p: Promise<unknown>, c: string) => expect(p).rejects.toMatchObject({ code: c });
const BIG = 600_000; // PKR 6,000: reaches the second step of the demo kind (min PKR 5,000)

beforeAll(async () => {
  db = newDb();
  A = await seedTenant(db, 'appr-a');
  B = await seedTenant(db, 'appr-b');
  for (const k of Object.keys(perms)) people[k] = await addMember(db, A, k, perms[k] as never);
});
afterAll(async () => {
  await db.close();
});

describe('requesting', () => {
  it('skips a step whose minimum amount is not reached', async () => {
    const small = await request('requester', { amount: 1000 });
    expect(small.steps.map((s) => s.permission)).toEqual(['finance:manage']);
    const big = await request('requester', { amount: BIG });
    expect(big.steps.map((s) => s.permission)).toEqual(['finance:manage', 'approvals:manage']);
    expect(big.status).toBe('pending');
    expect(big.currentStep).toBe(0);
    const edge = await request('requester', { amount: 500_000 });
    expect(edge.steps).toHaveLength(2); // exactly the minimum counts
    const under = await request('requester', { amount: 499_999 });
    expect(under.steps).toHaveLength(1);
  });

  it('one open request per subject; a decided subject can be asked again', async () => {
    const subject = uid();
    const first = await request('requester', { subject });
    await code(request('requester', { subject }), 'APPROVAL_ALREADY_PENDING');
    await decide('fin', first.id, 'approve');
    const again = await request('requester', { subject });
    expect(again.id).not.toBe(first.id);
  });

  it('approvalStatusOf gives the latest request per subject, in one query, and only this kind', async () => {
    const s1 = uid();
    const s2 = uid();
    const s3 = uid();
    const first = await request('requester', { subject: s1 });
    await decide('fin', first.id, 'reject', 'not now');
    const again = await request('requester', { subject: s1 });
    const other = await request('requester', { subject: s2 });
    const map = await inTx<Map<string, { id: string; status: string }>>(who('requester'), (tx) =>
      approvalStatusOf(tx, 'demo', [s1, s2, s3]),
    );
    expect(map.get(s1)).toMatchObject({ id: again.id, status: 'pending' });
    expect(map.get(s2)?.id).toBe(other.id);
    expect(map.has(s3)).toBe(false);
    const none = await inTx<Map<string, unknown>>(who('requester'), (tx) =>
      approvalStatusOf(tx, 'demo', []),
    );
    expect(none.size).toBe(0);
  });

  it('refuses an unknown kind, a bad summary, a bad amount and a missing campus', async () => {
    await code(request('requester', { kind: 'no_such_kind' }), 'APPROVAL_KIND_UNKNOWN');
    await expect(request('requester', { summary: '   ' })).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
    await expect(request('requester', { amount: -1 })).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
    await expect(request('requester', { amount: 1.5 })).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
    const a = { ...who('requester'), campus: ALL_CAMPUSES };
    await expect(
      db.withTenant(
        { tenantId: A.institutionId, actorUserId: a.userId, campus: ALL_CAMPUSES },
        (tx) => requestApproval(tx, a, { kind: 'demo', subjectId: uid(), summary: 'x' }),
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('is part of the caller transaction: rolls back with it', async () => {
    const subject = uid();
    const a = who('requester');
    await expect(
      db.withTenant(ctx(A, a.userId), async (tx) => {
        await requestApproval(tx, a, { kind: 'demo', subjectId: subject, summary: 'will vanish' });
        throw new Error('caller failed afterwards');
      }),
    ).rejects.toThrow('caller failed');
    const n = await db.withTenant(
      ctx(A),
      async (tx) =>
        (await tx.execute(sql`select 1 from approval_requests where subject_id = ${subject}`)).rows
          .length,
    );
    expect(n).toBe(0);
  });

  it('notifies the first step holders, never the requester', async () => {
    const r = await request('requester');
    const got = await db.withTenant(ctx(A), (tx) =>
      tx
        .select({ to: notifications.recipientUserId })
        .from(notifications)
        .where(eq(notifications.link, `/approvals/${r.id}`)),
    );
    const to = got.map((g) => g.to);
    expect(to).toContain(people.fin?.userId);
    expect(to).toContain(people.both?.userId);
    expect(to).toContain(A.ownerUserId);
    expect(to).not.toContain(people.requester?.userId);
    expect(to).not.toContain(people.mgr?.userId); // holds only the second step's permission
  });
});

describe('deciding', () => {
  it('nobody approves their own request, even holding the permission', async () => {
    const r = await request('fin');
    await code(decide('fin', r.id, 'approve'), 'APPROVAL_OWN_REQUEST');
    await code(decide('fin', r.id, 'reject', 'no way'), 'APPROVAL_OWN_REQUEST');
    expect((await row(r.id))?.status).toBe('pending');
  });

  it('only a holder of the current step permission may decide', async () => {
    const r = await request('requester', { amount: BIG });
    await code(decide('mgr', r.id, 'approve'), 'APPROVAL_NOT_ELIGIBLE'); // holds step 2 only
    await code(decide('nobody', r.id, 'approve'), 'APPROVAL_NOT_ELIGIBLE');
    expect(await canDecide.length).toBeGreaterThan(0);
  });

  it('walks a two-step request, runs the hook once, at the end', async () => {
    const before = demoEvents.length;
    const r = await request('requester', { amount: BIG });
    const s1 = await decide('fin', r.id, 'approve', 'ok from finance');
    expect(s1).toMatchObject({ status: 'pending', currentStep: 1 });
    expect(demoEvents.length).toBe(before);
    await code(decide('fin2', r.id, 'approve'), 'APPROVAL_NOT_ELIGIBLE'); // step 2 needs approvals:manage
    const s2 = await decide('mgr', r.id, 'approve');
    expect(s2).toMatchObject({ status: 'approved', decidedAt: expect.any(String) });
    expect(demoEvents.slice(before)).toEqual([
      { event: 'approved', requestId: r.id, note: undefined },
    ]);
    expect((await actions(r.id)).map((x) => x.action)).toEqual(['approve', 'approve']);
    await code(decide('mgr', r.id, 'approve'), 'APPROVAL_NOT_PENDING');
    // audit rows written in the same transaction
    const audits = await db.withTenant(ctx(A), async (tx) =>
      (
        await tx.execute<{ action: string }>(
          sql`select action from audit_log where entity_id = ${r.id} order by at, id`,
        )
      ).rows.map((x) => x.action),
    );
    expect(audits).toEqual([
      'approval.requested',
      'approval.approved',
      'approval.approved',
      'demo.approved',
    ]);
  });

  it('each step needs a different approver unless the policy allows it', async () => {
    const r = await request('requester', { amount: BIG });
    await decide('both', r.id, 'approve'); // holds both permissions
    await code(decide('both', r.id, 'approve'), 'APPROVAL_SAME_APPROVER');
    await decide('mgr', r.id, 'approve');
    expect((await row(r.id))?.status).toBe('approved');
    // owner holds everything too
    const o = await request('requester', { amount: BIG });
    await decide('owner', o.id, 'approve');
    await code(decide('owner', o.id, 'approve'), 'APPROVAL_SAME_APPROVER');
  });

  it('a rejection needs a reason and ends the request for good', async () => {
    const r = await request('requester');
    await code(decide('fin', r.id, 'reject'), 'VALIDATION_FAILED');
    await code(decide('fin', r.id, 'reject', 'no'), 'VALIDATION_FAILED'); // under 3 characters
    expect((await row(r.id))?.status).toBe('pending');
    const done = await decide('fin', r.id, 'reject', 'Not covered by the policy');
    expect(done.status).toBe('rejected');
    expect(demoEvents.at(-1)).toMatchObject({
      event: 'rejected',
      requestId: r.id,
      note: 'Not covered by the policy',
    });
    await code(decide('fin2', r.id, 'approve'), 'APPROVAL_NOT_PENDING');
    await code(decide('fin2', r.id, 'reject', 'again'), 'APPROVAL_NOT_PENDING');
    // the database refuses a decided request being changed, whatever the application does
    await expect(
      db.withTenant(ctx(A), (tx) =>
        tx.execute(sql`update approval_requests set status = 'approved' where id = ${r.id}`),
      ),
    ).rejects.toThrow();
    expect((await row(r.id))?.status).toBe('rejected');
  });

  it('a hook that fails rolls the whole decision back', async () => {
    const r = await request('requester', { summary: 'FAIL_ON_APPROVE please' });
    await expect(decide('fin', r.id, 'approve')).rejects.toThrow('failed on purpose');
    expect(await row(r.id)).toMatchObject({ status: 'pending', current_step: 0 });
    expect(await actions(r.id)).toEqual([]);
    const audits = await db.withTenant(
      ctx(A),
      async (tx) =>
        (
          await tx.execute(
            sql`select 1 from audit_log where entity_id = ${r.id} and action like 'approval.approved'`,
          )
        ).rows.length,
    );
    expect(audits).toBe(0);
    const rej = await request('requester', { summary: 'FAIL_ON_REJECT please' });
    await expect(decide('fin', rej.id, 'reject', 'because')).rejects.toThrow('failed on purpose');
    expect((await row(rej.id))?.status).toBe('pending');
    // still decidable once the problem is gone: it was never half-done
    const ok = await request('requester', { summary: 'fine' });
    expect((await decide('fin', ok.id, 'approve')).status).toBe('approved');
  });

  it('parallel approvals on one request: exactly one wins, the hook runs once', async () => {
    const before = demoEvents.length;
    const r = await request('requester');
    const results = await Promise.allSettled([
      decide('fin', r.id, 'approve'),
      decide('fin2', r.id, 'approve'),
      decide('both', r.id, 'approve'),
      decide('owner', r.id, 'approve'),
    ]);
    expect(results.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    for (const x of results)
      if (x.status === 'rejected') expect(x.reason).toMatchObject({ code: 'APPROVAL_NOT_PENDING' });
    expect(demoEvents.length - before).toBe(1);
    expect((await actions(r.id)).filter((x) => x.action === 'approve')).toHaveLength(1);
  });

  it('parallel approvals on a two-step request never count one step twice', async () => {
    const r = await request('requester', { amount: BIG });
    const results = await Promise.allSettled([
      decide('fin', r.id, 'approve'),
      decide('fin2', r.id, 'approve'),
    ]);
    expect(results.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    expect(await row(r.id)).toMatchObject({ status: 'pending', current_step: 1 });
    // approve and reject racing: one decision stands
    const r2 = await request('requester');
    const mix = await Promise.allSettled([
      decide('fin', r2.id, 'approve'),
      decide('fin2', r2.id, 'reject', 'changed my mind'),
    ]);
    expect(mix.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    const final = (await row(r2.id))?.status;
    expect(['approved', 'rejected']).toContain(final);
    expect(
      (await actions(r2.id)).filter((x) => ['approve', 'reject'].includes(x.action)),
    ).toHaveLength(1);
  });

  it('a policy that allows the same approver lets one person do both steps', async () => {
    const svc = new ApprovalsService(db);
    await svc.saveRule(who('owner'), 'demo', {
      steps: [
        { permission: 'finance:manage' },
        { permission: 'approvals:manage', minAmountMinor: 500_000 },
      ],
      escalateAfterDays: 1,
      allowSameApprover: true,
    });
    try {
      const r = await request('requester', { amount: BIG });
      await decide('both', r.id, 'approve');
      expect((await decide('both', r.id, 'approve')).status).toBe('approved');
    } finally {
      await svc.resetRule(who('owner'), 'demo');
    }
  });

  it('a note may be added by the requester or an approver, not by a stranger', async () => {
    const r = await request('requester');
    const run = (by: string, text: string) => {
      const a = who(by);
      return inTx<void>(a, (tx) => commentOnApproval(tx, a, r.id, text));
    };
    await run('requester', 'Please hurry');
    await run('fin', 'Looking at it');
    await code(run('nobody', 'hello'), 'APPROVAL_NOT_ELIGIBLE');
    await expect(run('fin', '  ')).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    expect((await actions(r.id)).map((x) => x.action)).toEqual(['comment', 'comment']);
  });
});

describe('cancelling', () => {
  it('the requester or an approvals manager may withdraw a pending request', async () => {
    const run = (by: string, id: string) => {
      const a = who(by);
      return inTx<Awaited<ReturnType<typeof cancelApproval>>>(a, (tx) =>
        cancelApproval(tx, a, id, 'no longer needed'),
      );
    };
    const r = await request('requester');
    await code(run('fin', r.id), 'APPROVAL_NOT_ELIGIBLE');
    expect((await run('requester', r.id)).status).toBe('cancelled');
    expect(demoEvents.at(-1)).toMatchObject({ event: 'cancelled', requestId: r.id });
    await code(run('requester', r.id), 'APPROVAL_NOT_PENDING');
    await code(decide('fin', r.id, 'approve'), 'APPROVAL_NOT_PENDING');
    const r2 = await request('requester');
    expect((await run('mgr', r2.id)).status).toBe('cancelled');
  });
});

describe('policy', () => {
  it('an institute can switch a kind off, and edits never change a request already made', async () => {
    const svc = new ApprovalsService(db);
    const inflight = await request('requester', { amount: BIG });
    await svc.saveRule(who('owner'), 'demo', {
      steps: [{ permission: 'approvals:manage' }],
      escalateAfterDays: null,
      active: false,
    });
    try {
      const a = who('requester');
      expect(await inTx<boolean>(a, (tx) => isApprovalRequired(tx, 'demo'))).toBe(false);
      await code(request('requester'), 'APPROVAL_DISABLED');
      // the request made before the edit still walks its two frozen steps
      expect(inflight.steps).toHaveLength(2);
      await decide('fin', inflight.id, 'approve');
      expect((await row(inflight.id))?.current_step).toBe(1);
    } finally {
      await svc.resetRule(who('owner'), 'demo');
    }
    const a = who('requester');
    const p = await inTx<Awaited<ReturnType<typeof effectivePolicy>>>(a, (tx) =>
      effectivePolicy(tx, 'demo'),
    );
    expect(p).toMatchObject({ custom: false, active: true });
  });

  it('refuses a policy that could be skipped entirely or names an unknown permission', async () => {
    const svc = new ApprovalsService(db);
    const owner = who('owner');
    await expect(
      svc.saveRule(owner, 'demo', {
        steps: [{ permission: 'finance:manage', minAmountMinor: 100 }],
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(
      svc.saveRule(owner, 'demo', { steps: [{ permission: 'made:up' }] }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(svc.saveRule(owner, 'demo', { steps: [] })).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
    await expect(
      svc.saveRule(owner, 'nope', { steps: [{ permission: 'finance:manage' }] }),
    ).rejects.toMatchObject({ code: 'APPROVAL_KIND_UNKNOWN' });
  });
});

describe('delegation', () => {
  it("a delegate decides with the delegator's authority inside the window, and it is recorded", async () => {
    const d = await addMember(db, A, 'delegate', []);
    people.delegate = d;
    perms.delegate = [];
    const mgr = who('mgr');
    const r = await request('requester', { amount: BIG });
    await decide('fin', r.id, 'approve');
    await code(decide('delegate', r.id, 'approve'), 'APPROVAL_NOT_ELIGIBLE');
    const made = await inTx<{ id: string }>(mgr, (tx) =>
      createDelegation(tx, mgr, {
        toUserId: d.userId,
        fromDate: '2000-01-01',
        toDate: '2000-01-02',
      }),
    ).catch((e) => e);
    expect(made).toMatchObject({ code: 'VALIDATION_FAILED' }); // already in the past
    const [from, to] = [await today(), await today(2)];
    const ok = await inTx<{ id: string }>(mgr, (tx) =>
      createDelegation(tx, mgr, { toUserId: d.userId, fromDate: from, toDate: to }),
    );
    // the timeline shows the hand-over on the request that was waiting on mgr
    expect((await actions(r.id)).map((x) => x.action)).toContain('delegate');
    const a = who('delegate');
    expect(await inTx<{ ok: boolean }>(a, (tx) => canDecide(tx, a, r.id))).toEqual({ ok: true });
    const done = await decide('delegate', r.id, 'approve', 'covering for the manager');
    expect(done.status).toBe('approved');
    const last = (await actions(r.id)).at(-1);
    expect(last).toMatchObject({ actor_user_id: d.userId, on_behalf_of: people.mgr?.userId });
    // ending it stops it
    const r2 = await request('requester', { amount: BIG });
    await decide('fin', r2.id, 'approve');
    await inTx<void>(mgr, (tx) => revokeDelegation(tx, mgr, ok.id));
    await code(decide('delegate', r2.id, 'approve'), 'APPROVAL_NOT_ELIGIBLE');
  });

  it("is limited to its dates, to the delegator's own authority, and never to their own request", async () => {
    const mgr = who('mgr');
    const d = people.delegate as { userId: string };
    const future = await inTx<{ id: string }>(mgr, async (tx) =>
      createDelegation(tx, mgr, {
        toUserId: d.userId,
        fromDate: await today(5),
        toDate: await today(6),
      }),
    );
    const r = await request('requester', { amount: BIG });
    await decide('fin', r.id, 'approve');
    await code(decide('delegate', r.id, 'approve'), 'APPROVAL_NOT_ELIGIBLE'); // not started yet
    await inTx<void>(mgr, (tx) => revokeDelegation(tx, mgr, future.id));
    // a delegation from someone who does not hold the step permission gives nothing
    const nobody = who('nobody');
    await inTx(nobody, async (tx) =>
      createDelegation(tx, nobody, {
        toUserId: d.userId,
        fromDate: await today(),
        toDate: await today(1),
      }),
    );
    await code(decide('delegate', r.id, 'approve'), 'APPROVAL_NOT_ELIGIBLE');
    // the delegator's own request cannot be decided on the delegator's authority
    await inTx(mgr, async (tx) =>
      createDelegation(tx, mgr, {
        toUserId: d.userId,
        fromDate: await today(),
        toDate: await today(1),
      }),
    );
    const own = await request('mgr', { amount: BIG });
    await decide('fin', own.id, 'approve');
    await code(decide('delegate', own.id, 'approve'), 'APPROVAL_NOT_ELIGIBLE');
  });

  it("the delegate cannot be the delegator's second pair of hands on the same request", async () => {
    const o = who('owner');
    const d2 = await addMember(db, A, 'delegate2', []);
    people.delegate2 = d2;
    perms.delegate2 = [];
    const [from, to] = [await today(), await today(1)];
    await inTx(o, (tx) =>
      createDelegation(tx, o, { toUserId: d2.userId, fromDate: from, toDate: to }),
    );
    const r = await request('requester', { amount: BIG });
    await decide('owner', r.id, 'approve'); // owner approves step 1
    await code(decide('delegate2', r.id, 'approve'), 'APPROVAL_SAME_APPROVER'); // would be the owner again
    await decide('mgr', r.id, 'approve');
    // with two delegations in force, the one that does not repeat an approver is used
    const mgr = who('mgr');
    const d = people.delegate as { userId: string };
    await inTx(mgr, (tx) =>
      createDelegation(tx, mgr, { toUserId: d2.userId, fromDate: from, toDate: to }),
    );
    const r2 = await request('requester', { amount: BIG });
    await decide('owner', r2.id, 'approve');
    expect((await decide('delegate2', r2.id, 'approve')).status).toBe('approved');
    expect((await actions(r2.id)).at(-1)).toMatchObject({ on_behalf_of: people.mgr?.userId });
    expect(d).toBeTruthy();
  });

  it('rules for creating one: yourself, strangers, long windows, backwards dates', async () => {
    const mgr = who('mgr');
    const mk = (to: string, from: string, until: string) =>
      inTx(mgr, (tx) => createDelegation(tx, mgr, { toUserId: to, fromDate: from, toDate: until }));
    await expect(mk(mgr.userId, await today(), await today(1))).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
    await expect(mk(uid(), await today(), await today(1))).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
    await expect(
      mk(people.fin?.userId as string, await today(), await today(91)),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(
      mk(people.fin?.userId as string, await today(3), await today(1)),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    const stranger = who('fin');
    const ok = (await mk(people.nobody?.userId as string, await today(), await today(1))) as {
      id: string;
    };
    await expect(
      inTx(stranger, (tx) => revokeDelegation(tx, stranger, ok.id)),
    ).rejects.toMatchObject({ code: 'AUTHZ_PERMISSION_DENIED' });
  });
});

describe('escalation', () => {
  const age = (id: string, col: 'step_started_at' | 'escalated_at', days: number) =>
    db.withPlatform({ actor: 'test', action: 'test.age', reason: 'fixture' }, (tx) =>
      tx.execute(
        sql.raw(
          `update approval_requests set ${col} = now() - interval '${days} days' where id = '${id}'`,
        ),
      ),
    );
  const run = () =>
    db.withTenant({ tenantId: A.institutionId, campus: ALL_CAMPUSES }, (tx) => escalateOverdue(tx));

  it('flags a request that waited past escalateAfterDays, once, and tells the next holders', async () => {
    const r = await request('requester', { amount: 1000 });
    expect(await run()).toBe(0); // fresh: not due
    await age(r.id, 'step_started_at', 2);
    expect(await run()).toBeGreaterThanOrEqual(1);
    const acts = await actions(r.id);
    expect(acts.map((x) => x.action)).toEqual(['escalate']);
    expect(acts[0]?.actor_user_id).toBeNull();
    const to = (
      await db.withTenant(ctx(A), (tx) =>
        tx
          .select({ to: notifications.recipientUserId })
          .from(notifications)
          .where(eq(notifications.link, `/approvals/${r.id}`)),
      )
    ).map((x) => x.to);
    expect(to).toContain(people.mgr?.userId); // approvals managers are told
    expect(to).toContain(people.fin?.userId); // so are the holders of the waiting step
    expect(to).not.toContain(people.requester?.userId);
    // not again right away, but again after another full period
    expect(await run()).toBe(0);
    await age(r.id, 'escalated_at', 2);
    expect(await run()).toBeGreaterThanOrEqual(1);
    expect((await actions(r.id)).filter((x) => x.action === 'escalate')).toHaveLength(2);
  });

  it('a decided request is never escalated; the daily job does it through the queue', async () => {
    const done = await request('requester');
    await age(done.id, 'step_started_at', 5);
    await decide('fin', done.id, 'approve');
    const waiting = await request('requester');
    await age(waiting.id, 'step_started_at', 5);
    const runner = new JobRunner(db);
    expect(await runner.scheduleDue(new Date('2031-01-05T09:00:00Z'))).toBeGreaterThanOrEqual(2); // one per institution
    // One pass works at most 100 organizations (jobs_due_institutions, by id) and this database holds
    // every organization the other test files made, so pass until this one's job has run.
    let passes = 0;
    while ((await actions(waiting.id)).length === 0 && passes++ < 50) await runDueJobs(db);
    expect((await actions(done.id)).map((x) => x.action)).toEqual(['approve']);
    expect((await actions(waiting.id)).map((x) => x.action)).toEqual(['escalate']);
  });
});

describe('isolation', () => {
  it('another institute cannot see or decide a request, even with the same permissions', async () => {
    const r = await request('requester');
    const outsider: ApprovalActor = {
      institutionId: B.institutionId,
      userId: B.ownerUserId,
      campus: { campusId: B.campusId },
      permissions: new Set(PERMISSIONS),
    };
    await expect(
      db.withTenant(ctx(B, outsider.userId), (tx) =>
        decideApproval(tx, outsider, r.id, { action: 'approve' }),
      ),
    ).rejects.toMatchObject({ code: 'RESOURCE_NOT_FOUND' });
    const n = await db.withTenant(
      ctx(B),
      async (tx) => (await tx.execute(sql`select 1 from approval_requests`)).rows.length,
    );
    expect(n).toBe(0);
    expect((await row(r.id))?.status).toBe('pending');
  });

  it("a campus-scoped approver cannot see or decide another campus's request", async () => {
    const second = await addCampus(db, A, 'Second campus');
    const owner = who('owner');
    const made = await db.withTenant(
      { tenantId: A.institutionId, actorUserId: owner.userId, campus: { campusId: second } },
      (tx) =>
        requestApproval(
          tx,
          { ...owner, campus: { campusId: second } },
          { kind: 'demo', subjectId: uid(), summary: 'Second campus request', amountMinor: 10 },
        ),
    );
    expect(made.campusId).toBe(second);
    // the first campus (where `fin` works) does not see it
    await expect(decide('fin', made.id, 'approve')).rejects.toMatchObject({
      code: 'RESOURCE_NOT_FOUND',
    });
    // organization level does
    const org = { ...owner, campus: ALL_CAMPUSES };
    const done = await db.withTenant(
      {
        tenantId: A.institutionId,
        actorUserId: 'x'.length ? people.fin?.userId : undefined,
        campus: ALL_CAMPUSES,
      },
      (tx) =>
        decideApproval(tx, { ...who('fin'), campus: org.campus }, made.id, { action: 'approve' }),
    );
    expect(done.status).toBe('approved');
  });
});
