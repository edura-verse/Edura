import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { sql } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { requestApproval } from '../src/platform/approvals/engine.js';
import { INSTITUTE_ADMIN, PERMISSIONS, ROLE_TEMPLATES } from '../src/platform/authz/permissions.js';
import { ALL_CAMPUSES } from '../src/platform/db/db.js';
import { addMember, PASSWORD, seedTenant } from './fixtures.js';
import { harness } from './harness.js';

type H = Awaited<ReturnType<typeof harness>>;
let h: H;
const cookies: Record<string, string> = {};
const ids: Record<string, string> = {};
const mk = async (label: string, perms: (typeof PERMISSIONS)[number][]) => {
  const m = await addMember(h.db, h.A, label, perms);
  ids[label] = m.userId;
  cookies[label] = (await h.login({ email: m.email, password: PASSWORD })).cookie;
};
const ctxA = (userId?: string) => ({
  tenantId: h.A.institutionId,
  actorUserId: userId,
  campus: { campusId: h.A.campusId },
});
const ask = (by: string, o: { summary?: string; amount?: number } = {}) => {
  const actor = {
    institutionId: h.A.institutionId,
    userId: ids[by] as string,
    campus: { campusId: h.A.campusId },
  };
  return h.db.withTenant(ctxA(actor.userId), (tx) =>
    requestApproval(tx, actor, {
      kind: 'demo',
      subjectId: randomUUID(),
      summary: o.summary ?? 'Demo request',
      amountMinor: o.amount ?? 2500,
    }),
  );
};
type Page = {
  items: {
    id: string;
    summary: string;
    status: string;
    amountMinor: number | null;
    kindTitle: string;
    waitingFor: string | null;
  }[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
};

beforeAll(async () => {
  h = await harness();
  await mk('requester', []);
  await mk('fin', ['finance:manage']);
  await mk('fin2', ['finance:manage']);
  await mk('mgr', ['approvals:manage']);
  await mk('nobody', []);
  ids.owner = h.A.ownerUserId;
});
afterAll(async () => {
  await h.close();
});

describe('lists', () => {
  it('the queue shows only what the person can decide; mine shows what they asked for', async () => {
    const r = await ask('requester', { summary: 'Queue test one' });
    const queue = await h.ok<Page>(h.call('GET', '/approvals?view=queue', cookies.fin as string));
    expect(queue.items.map((x) => x.id)).toContain(r.id);
    expect(queue.items.find((x) => x.id === r.id)).toMatchObject({
      kindTitle: 'Demo request',
      waitingFor: 'finance:manage',
      status: 'pending',
      amountMinor: 2500,
    });
    expect(
      (await h.ok<Page>(h.call('GET', '/approvals', cookies.mgr as string))).items.map((x) => x.id),
    ).not.toContain(r.id);
    expect(
      (await h.ok<Page>(h.call('GET', '/approvals?view=queue', cookies.nobody as string))).total,
    ).toBe(0);
    expect(
      (
        await h.ok<Page>(h.call('GET', '/approvals?view=queue', cookies.requester as string))
      ).items.map((x) => x.id),
    ).not.toContain(r.id); // never their own
    expect(
      (
        await h.ok<Page>(h.call('GET', '/approvals?view=mine', cookies.requester as string))
      ).items.map((x) => x.id),
    ).toContain(r.id);
    expect(
      (await h.ok<Page>(h.call('GET', '/approvals?view=mine', cookies.fin as string))).items.map(
        (x) => x.id,
      ),
    ).not.toContain(r.id);
  });

  it('pages, sorts, filters and searches with the standard envelope', async () => {
    for (let i = 0; i < 7; i++)
      await ask('requester', {
        summary: `Paging ${i} ${i % 2 ? 'odd' : 'even'}`,
        amount: 100 * (i + 1),
      });
    const p1 = await h.ok<Page>(
      h.call(
        'GET',
        '/approvals?view=mine&pageSize=3&sort=amount&q=Paging',
        cookies.requester as string,
      ),
    );
    expect(p1).toMatchObject({ page: 1, pageSize: 3, total: 7, totalPages: 3 });
    expect(p1.items.map((x) => x.amountMinor)).toEqual([100, 200, 300]);
    const p3 = await h.ok<Page>(
      h.call(
        'GET',
        '/approvals?view=mine&pageSize=3&page=3&sort=-amount&q=Paging',
        cookies.requester as string,
      ),
    );
    expect(p3.items.map((x) => x.amountMinor)).toEqual([100]);
    const odd = await h.ok<Page>(
      h.call('GET', '/approvals?view=mine&q=odd', cookies.requester as string),
    );
    expect(odd.total).toBe(3);
    // a LIKE wildcard typed by a person is just text
    expect(
      (await h.ok<Page>(h.call('GET', '/approvals?view=mine&q=%25', cookies.requester as string)))
        .total,
    ).toBe(0);
    expect(
      (
        await h.ok<Page>(
          h.call('GET', '/approvals?view=mine&status=approved', cookies.requester as string),
        )
      ).items.every((x) => x.status === 'approved'),
    ).toBe(true);
  });

  it('refuses a sort, view, page size or status it does not know', async () => {
    for (const q of [
      'sort=password',
      'sort=constructor',
      'pageSize=1000',
      'page=0',
      'status=weird',
      'view=everything',
      "kind=x'; drop table jobs; --",
      'format=pdf',
    ]) {
      const res = await h.call('GET', `/approvals?${q}`, cookies.fin as string);
      expect(res.statusCode, q).toBe(400);
      expect(res.json().code).toBe('VALIDATION_FAILED');
    }
    expect((await h.call('GET', '/approvals', '')).statusCode).toBe(401);
  });

  it('exports CSV and XLSX of the same list, with formulas defused', async () => {
    await ask('requester', { summary: '=HYPERLINK("http://evil.example","click")', amount: 12345 });
    const csv = await h.call('GET', '/approvals?view=mine&format=csv', cookies.requester as string);
    expect(csv.statusCode).toBe(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.headers['content-disposition']).toMatch(
      /attachment; filename="approvals-\d{4}-\d{2}-\d{2}\.csv"/,
    );
    expect(
      csv.body.startsWith('﻿Request,Type,Amount (PKR),Status,Requested by,Requested,Decided'),
    ).toBe(true);
    expect(csv.body).toContain(`"'=HYPERLINK(""http://evil.example"",""click"")"`);
    expect(csv.body).toContain(',123.45,');
    const xlsx = await h.call(
      'GET',
      '/approvals?view=mine&format=xlsx',
      cookies.requester as string,
    );
    expect(xlsx.headers['content-type']).toContain('spreadsheetml');
    expect(xlsx.rawPayload.subarray(0, 2).toString()).toBe('PK');
  });
});

describe('deciding over HTTP', () => {
  it('detail shows steps, timeline and whether the viewer can decide', async () => {
    const r = await ask('requester', { summary: 'Detail test', amount: 900_000 });
    const asFin = await h.ok<Record<string, unknown>>(
      h.call('GET', `/approvals/${r.id}`, cookies.fin as string),
    );
    expect(asFin).toMatchObject({
      id: r.id,
      summary: 'Detail test',
      canDecide: true,
      cannotDecide: null,
      canCancel: false,
      link: '/approvals',
    });
    expect((asFin.steps as { state: string }[]).map((s) => s.state)).toEqual([
      'current',
      'waiting',
    ]);
    const asRequester = await h.ok<Record<string, unknown>>(
      h.call('GET', `/approvals/${r.id}`, cookies.requester as string),
    );
    expect(asRequester).toMatchObject({
      canDecide: false,
      cannotDecide: 'APPROVAL_OWN_REQUEST',
      canCancel: true,
    });
    // a signed-in colleague with no part in it does not even learn that it exists
    expect((await h.call('GET', `/approvals/${r.id}`, cookies.nobody as string)).statusCode).toBe(
      404,
    );
    // the other holder of the first step may read it (and cannot decide only if they already did)
    expect(
      await h.ok<Record<string, unknown>>(
        h.call('GET', `/approvals/${r.id}`, cookies.fin2 as string),
      ),
    ).toMatchObject({ canDecide: true });
    // an approvals manager may read every request
    await h.ok(h.call('GET', `/approvals/${r.id}`, cookies.mgr as string));
    expect((await h.call('GET', `/approvals/${r.id}`, h.adminB)).statusCode).toBe(404); // another institute
    expect(
      (await h.call('GET', `/approvals/${randomUUID()}`, cookies.fin as string)).statusCode,
    ).toBe(404);
    expect((await h.call('GET', '/approvals/not-a-uuid', cookies.fin as string)).statusCode).toBe(
      400,
    );
  });

  it('approve, reject (reason required), comment and cancel', async () => {
    const r = await ask('requester', { summary: 'HTTP flow', amount: 900_000 });
    expect(
      (await h.call('POST', `/approvals/${r.id}/approve`, cookies.nobody as string, {})).json()
        .code,
    ).toBe('APPROVAL_NOT_ELIGIBLE');
    expect(
      (await h.call('POST', `/approvals/${r.id}/approve`, cookies.requester as string, {})).json()
        .code,
    ).toBe('APPROVAL_OWN_REQUEST');
    expect(
      (await h.call('POST', `/approvals/${r.id}/reject`, cookies.fin as string, {})).statusCode,
    ).toBe(400);
    expect(
      (await h.call('POST', `/approvals/${r.id}/reject`, cookies.fin as string, { reason: 'x' }))
        .statusCode,
    ).toBe(400);
    await h.ok(
      h.call('POST', `/approvals/${r.id}/comment`, cookies.fin as string, {
        note: 'checking the receipts',
      }),
      204,
    );
    const s1 = await h.ok<{ status: string; currentStep: number }>(
      h.call('POST', `/approvals/${r.id}/approve`, cookies.fin as string, { note: 'looks fine' }),
    );
    expect(s1).toMatchObject({ status: 'pending', currentStep: 1 });
    expect(
      (await h.call('POST', `/approvals/${r.id}/approve`, cookies.fin2 as string, {})).json().code,
    ).toBe('APPROVAL_NOT_ELIGIBLE');
    const s2 = await h.ok<{ status: string }>(
      h.call('POST', `/approvals/${r.id}/approve`, cookies.mgr as string, {}),
    );
    expect(s2.status).toBe('approved');
    const detail = await h.ok<{
      timeline: { action: string; actor: string; note: string | null }[];
    }>(h.call('GET', `/approvals/${r.id}`, cookies.fin as string));
    expect(detail.timeline.map((t) => t.action)).toEqual(['comment', 'approve', 'approve']);
    expect(detail.timeline[1]?.note).toBe('looks fine');
    expect(
      (await h.call('POST', `/approvals/${r.id}/approve`, cookies.mgr as string, {})).json().code,
    ).toBe('APPROVAL_NOT_PENDING');
    const rej = await ask('requester', { summary: 'HTTP reject' });
    const done = await h.ok<{ status: string }>(
      h.call('POST', `/approvals/${rej.id}/reject`, cookies.fin as string, {
        reason: 'Receipt is missing',
      }),
    );
    expect(done.status).toBe('rejected');
    const can = await ask('requester', { summary: 'HTTP cancel' });
    expect(
      (await h.call('POST', `/approvals/${can.id}/cancel`, cookies.fin as string, {})).json().code,
    ).toBe('APPROVAL_NOT_ELIGIBLE');
    expect(
      (
        await h.ok<{ status: string }>(
          h.call('POST', `/approvals/${can.id}/cancel`, cookies.requester as string, {
            note: 'mistake',
          }),
        )
      ).status,
    ).toBe('cancelled');
  });

  it('two people approving at the same moment over HTTP: one wins', async () => {
    const r = await ask('requester', { summary: 'HTTP race' });
    const rs = await Promise.all([
      h.call('POST', `/approvals/${r.id}/approve`, cookies.fin as string, {}),
      h.call('POST', `/approvals/${r.id}/approve`, cookies.fin2 as string, {}),
      h.call('POST', `/approvals/${r.id}/approve`, h.adminA, {}),
    ]);
    expect(rs.map((x) => x.statusCode).sort()).toEqual([200, 409, 409]);
  });

  it('approvals work on the Basic plan (every plan)', async () => {
    const T = await seedTenant(h.db, 'basic-plan', { plan: 'basic' });
    const c = (await h.login({ email: T.ownerEmail, password: PASSWORD })).cookie;
    const res = await h.call('GET', '/approvals', c);
    expect(res.statusCode).toBe(200);
    expect((await h.call('GET', '/jobs', c)).statusCode).toBe(200);
    expect((await h.call('GET', '/approvals/rules', c)).statusCode).toBe(200);
  });
});

describe('approval rules', () => {
  it('only approvals:manage may read or change them; changes are audited and reset works', async () => {
    expect((await h.call('GET', '/approvals/rules', cookies.fin as string)).statusCode).toBe(403);
    expect(
      (await h.call('GET', '/approvals/rules/permissions', cookies.fin as string)).statusCode,
    ).toBe(403);
    const catalog = await h.ok<string[]>(
      h.call('GET', '/approvals/rules/permissions', cookies.mgr as string),
    );
    expect(catalog).toContain('finance:manage');
    expect(
      (
        await h.call('PUT', '/approvals/rules/demo', cookies.fin as string, {
          steps: [{ permission: 'finance:manage' }],
        })
      ).statusCode,
    ).toBe(403);
    const rules = await h.ok<
      {
        kind: string;
        title: string;
        custom?: boolean;
        policy: { custom: boolean; steps: unknown[] };
        default: { steps: unknown[] };
      }[]
    >(h.call('GET', '/approvals/rules', h.adminA));
    const demo = rules.find((x) => x.kind === 'demo');
    expect(demo).toMatchObject({
      title: 'Demo request',
      policy: { custom: false },
      default: {
        steps: [
          { permission: 'finance:manage' },
          { permission: 'approvals:manage', minAmountMinor: 500000 },
        ],
      },
    });
    const saved = await h.ok<{
      custom: boolean;
      steps: { permission: string }[];
      escalateAfterDays: number;
    }>(
      h.call('PUT', '/approvals/rules/demo', h.adminA, {
        steps: [{ permission: 'approvals:manage' }],
        escalateAfterDays: 3,
        allowSameApprover: false,
        active: true,
      }),
    );
    expect(saved).toMatchObject({
      custom: true,
      escalateAfterDays: 3,
      steps: [{ permission: 'approvals:manage' }],
    });
    // a request made now follows the new rule
    const r = await ask('requester', { summary: 'Under the edited rule', amount: 100 });
    expect(
      (await h.call('POST', `/approvals/${r.id}/approve`, cookies.fin as string, {})).json().code,
    ).toBe('APPROVAL_NOT_ELIGIBLE');
    expect(
      (await h.call('POST', `/approvals/${r.id}/approve`, cookies.mgr as string, {})).statusCode,
    ).toBe(200);
    const audit = await h.db.withTenant(
      ctxA(),
      async (tx) =>
        (
          await tx.execute<{ meta: { before: { steps: unknown[] }; after: { steps: unknown[] } } }>(
            sql`select meta from audit_log where action = 'approval.policy_changed' and entity_id = 'demo'`,
          )
        ).rows,
    );
    expect(audit.length).toBeGreaterThanOrEqual(1);
    expect(audit.at(-1)?.meta.before.steps).toHaveLength(2);
    expect(audit.at(-1)?.meta.after.steps).toHaveLength(1);
    const reset = await h.ok<{ custom: boolean; steps: unknown[] }>(
      h.call('DELETE', '/approvals/rules/demo', h.adminA),
    );
    expect(reset).toMatchObject({ custom: false });
    expect(reset.steps).toHaveLength(2);
  });

  it('refuses nonsense policies with a field error', async () => {
    for (const body of [
      { steps: [] },
      { steps: [{ permission: 'nope' }] },
      { steps: [{ permission: 'finance:manage', minAmountMinor: 5 }] },
      { steps: [{ permission: 'finance:manage' }], escalateAfterDays: 0 },
      { steps: Array(6).fill({ permission: 'finance:manage' }) },
      {},
    ]) {
      const res = await h.call('PUT', '/approvals/rules/demo', h.adminA, body);
      expect(res.statusCode, JSON.stringify(body)).toBe(400);
    }
    expect(
      (
        await h.call('PUT', '/approvals/rules/ghost_kind', h.adminA, {
          steps: [{ permission: 'finance:manage' }],
        })
      ).json().code,
    ).toBe('APPROVAL_KIND_UNKNOWN');
    expect((await h.call('DELETE', '/approvals/rules/ghost_kind', h.adminA)).json().code).toBe(
      'APPROVAL_KIND_UNKNOWN',
    );
  });
});

describe('delegations over HTTP', () => {
  it('create, list and end; the delegate then sees the request in their queue', async () => {
    const from = new Date().toISOString().slice(0, 10);
    const to = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
    const delegates = await h.ok<{ userId: string; name: string }[]>(
      h.call('GET', '/approvals/delegates', cookies.mgr as string),
    );
    expect(delegates.some((d) => d.userId === ids.mgr)).toBe(false); // not themselves
    const r = await ask('requester', { summary: 'Delegated queue' });
    expect(
      (
        await h.ok<Page>(h.call('GET', '/approvals?view=queue', cookies.nobody as string))
      ).items.map((x) => x.id),
    ).not.toContain(r.id);
    expect((await h.call('GET', `/approvals/${r.id}`, cookies.nobody as string)).statusCode).toBe(
      404,
    );
    const d = await h.ok<{ id: string }>(
      h.call('POST', '/approvals/delegations', cookies.fin as string, {
        toUserId: ids.nobody,
        fromDate: from,
        toDate: to,
      }),
      201,
    );
    expect(
      (
        await h.ok<Page>(h.call('GET', '/approvals?view=queue', cookies.nobody as string))
      ).items.map((x) => x.id),
    ).toContain(r.id);
    // the delegate may now open it too (their delegator could decide it); before, it did not exist for them
    await h.ok(h.call('GET', `/approvals/${r.id}`, cookies.nobody as string));
    const mine = await h.ok<{ given: { id: string; active: boolean }[]; received: unknown[] }>(
      h.call('GET', '/approvals/delegations', cookies.fin as string),
    );
    expect(mine.given.find((x) => x.id === d.id)?.active).toBe(true);
    const theirs = await h.ok<{ received: { id: string; fromName: string }[] }>(
      h.call('GET', '/approvals/delegations', cookies.nobody as string),
    );
    expect(theirs.received.find((x) => x.id === d.id)?.fromName).toBe('fin');
    expect(
      (await h.call('DELETE', `/approvals/delegations/${d.id}`, cookies.fin2 as string)).statusCode,
    ).toBe(403);
    await h.ok(h.call('DELETE', `/approvals/delegations/${d.id}`, cookies.fin as string), 204);
    expect(
      (
        await h.ok<Page>(h.call('GET', '/approvals?view=queue', cookies.nobody as string))
      ).items.map((x) => x.id),
    ).not.toContain(r.id);
    expect(
      (
        await h.call('POST', '/approvals/delegations', cookies.fin as string, {
          toUserId: ids.fin,
          fromDate: from,
          toDate: to,
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await h.call('POST', '/approvals/delegations', cookies.fin as string, {
          toUserId: ids.nobody,
          fromDate: 'tomorrow',
          toDate: to,
        })
      ).statusCode,
    ).toBe(400);
  });
});

describe('Background Tasks over HTTP', () => {
  const dead = async (label: string, status: 'dead' | 'failed' | 'done' | 'queued' = 'dead') =>
    h.db.withTenant(
      { tenantId: h.A.institutionId, campus: ALL_CAMPUSES },
      async (tx) =>
        (
          await tx.execute<{ id: string }>(
            sql`insert into jobs (institution_id, kind, status, attempts, max_attempts, last_error) values (${h.A.institutionId}, 'approvals.escalate', ${status}, 6, 6, ${label}) returning id`,
          )
        ).rows[0]?.id as string,
    );
  type JobPage = Page & {
    items: { id: string; status: string; lastError: string | null; title: string }[];
    counts: Record<string, number>;
  };

  it('lists what needs attention, with counts, and retry puts it back', async () => {
    const d = await dead('Connection refused');
    const done = await dead('fine', 'done');
    const list = await h.ok<JobPage>(h.call('GET', '/jobs', h.adminA));
    expect(list.items.map((x) => x.id)).toContain(d);
    expect(list.items.map((x) => x.id)).not.toContain(done); // "attention" = failed and dead only
    expect(list.items.find((x) => x.id === d)).toMatchObject({
      status: 'dead',
      lastError: 'Connection refused',
      title: 'Escalate overdue approvals',
    });
    expect(list.counts.dead).toBeGreaterThanOrEqual(1);
    expect(
      (await h.ok<JobPage>(h.call('GET', '/jobs?status=all', h.adminA))).items.map((x) => x.id),
    ).toContain(done);
    expect(
      (await h.ok<JobPage>(h.call('GET', '/jobs?status=done&q=fine', h.adminA))).items.map(
        (x) => x.id,
      ),
    ).toEqual([done]);
    expect(await h.ok(h.call('POST', `/jobs/${d}/retry`, h.adminA))).toEqual({
      id: d,
      status: 'queued',
    });
    const after = await h.db.withTenant(
      { tenantId: h.A.institutionId, campus: ALL_CAMPUSES },
      async (tx) =>
        (
          await tx.execute<{ status: string; attempts: number }>(
            sql`select status, attempts from jobs where id = ${d}`,
          )
        ).rows[0],
    );
    expect(after).toMatchObject({ status: 'queued', attempts: 0 });
    expect((await h.call('POST', `/jobs/${d}/retry`, h.adminA)).json().code).toBe(
      'JOB_NOT_RETRYABLE',
    );
    expect((await h.call('POST', `/jobs/${done}/retry`, h.adminA)).json().code).toBe(
      'JOB_NOT_RETRYABLE',
    );
    expect((await h.call('POST', `/jobs/${randomUUID()}/retry`, h.adminA)).statusCode).toBe(404);
    const audit = await h.db.withTenant(
      ctxA(),
      async (tx) =>
        (
          await tx.execute(
            sql`select 1 from audit_log where action = 'job.retried' and entity_id = ${d}`,
          )
        ).rows.length,
    );
    expect(audit).toBe(1);
  });

  it("needs settings:manage, and never shows another institute's tasks", async () => {
    const d = await dead('mine');
    for (const who of ['fin', 'mgr', 'nobody']) {
      expect((await h.call('GET', '/jobs', cookies[who] as string)).statusCode, who).toBe(403);
      expect(
        (await h.call('POST', `/jobs/${d}/retry`, cookies[who] as string)).statusCode,
        who,
      ).toBe(403);
    }
    expect(
      (await h.ok<JobPage>(h.call('GET', '/jobs?status=all', h.adminB))).items.map((x) => x.id),
    ).not.toContain(d);
    expect((await h.call('POST', `/jobs/${d}/retry`, h.adminB)).statusCode).toBe(404);
    for (const q of ['status=zzz', 'sort=payload', 'kind=Bad Kind!'])
      expect((await h.call('GET', `/jobs?${q}`, h.adminA)).statusCode, q).toBe(400);
  });
});

describe('permissions and database rules', () => {
  it('approvals:manage is in the catalog, owner and institute admin hold it, other templates do not', async () => {
    expect(PERMISSIONS).toContain('approvals:manage');
    expect(INSTITUTE_ADMIN.permissions).toContain('approvals:manage');
    for (const t of ROLE_TEMPLATES) expect(t.permissions, t.key).not.toContain('approvals:manage');
    const roles = await h.ok<{ key: string; permissions: string[] }[]>(
      h.call('GET', '/roles', h.adminA),
    );
    expect(roles.find((r) => r.key === 'owner')?.permissions).toContain('approvals:manage');
  });

  it('the migration backfills approvals:manage for owner and institute_admin only, per institution', async () => {
    const T = await seedTenant(h.db, 'backfill');
    await h.db.withPlatform(
      { actor: 'test', action: 'test.backfill', reason: 'fixture' },
      async (tx) => {
        await tx.execute(
          sql`delete from role_permissions where institution_id = ${T.institutionId} and permission_key = 'approvals:manage'`,
        );
        const r = await tx.execute<{ id: string }>(
          sql`insert into roles (institution_id, key, name) values (${T.institutionId}, 'institute_admin', 'Institute Administrator') returning id`,
        );
        await tx.execute(
          sql`insert into role_permissions (institution_id, role_id, permission_key) values (${T.institutionId}, ${r.rows[0]?.id as string}, 'people:read')`,
        );
        await tx.execute(
          sql`insert into roles (institution_id, key, name) values (${T.institutionId}, 'administrator', 'Administrator')`,
        );
      },
    );
    const file = readFileSync(
      new URL('../../database/migrations/0059_os1_foundations.sql', import.meta.url),
      'utf8',
    );
    const block = file.slice(file.indexOf('DO $do$'), file.lastIndexOf('$do$;') + 5);
    const c = new pg.Client({ connectionString: process.env.TEST_MIGRATOR_DATABASE_URL });
    await c.connect();
    try {
      await c.query(block);
    } finally {
      await c.end();
    }
    const got = await h.db.withTenant(
      { tenantId: T.institutionId, campus: ALL_CAMPUSES },
      async (tx) =>
        (
          await tx.execute<{ key: string }>(
            sql`select r.key from role_permissions rp join roles r on r.id = rp.role_id where rp.permission_key = 'approvals:manage' order by r.key`,
          )
        ).rows.map((x) => x.key),
    );
    expect(got).toEqual(['institute_admin', 'owner']);
  });

  it('the new tables are tenant-isolated for the runtime role, and the trail is append-only', async () => {
    await h.db.withTenant({ tenantId: h.A.institutionId, campus: ALL_CAMPUSES }, (tx) =>
      tx.execute(
        sql`insert into jobs (institution_id, kind) values (${h.A.institutionId}, 'approvals.escalate')`,
      ),
    );
    for (const t of [
      'approval_policies',
      'approval_requests',
      'approval_actions',
      'approval_delegations',
      'jobs',
      'provider_credentials',
      'provider_webhook_events',
    ]) {
      const own = await h.db.withTenant(
        { tenantId: h.A.institutionId, campus: ALL_CAMPUSES },
        async (tx) =>
          Number(
            (await tx.execute<{ n: string }>(sql.raw(`select count(*) as n from ${t}`))).rows[0]?.n,
          ),
      );
      const other = await h.db.withTenant(
        { tenantId: h.B.institutionId, campus: ALL_CAMPUSES },
        async (tx) =>
          Number(
            (await tx.execute<{ n: string }>(sql.raw(`select count(*) as n from ${t}`))).rows[0]?.n,
          ),
      );
      const none = await h.db.global(async (tx) =>
        Number(
          (await tx.execute<{ n: string }>(sql.raw(`select count(*) as n from ${t}`))).rows[0]?.n,
        ),
      );
      expect(none, `${t} without a tenant`).toBe(0);
      if (['approval_requests', 'approval_actions', 'jobs'].includes(t))
        expect(own, t).toBeGreaterThan(0);
      expect(other, `${t} as institute B`).toBe(0);
    }
    for (const stmt of ["update approval_actions set note = 'x'", 'delete from approval_actions']) {
      await expect(
        h.db.withTenant({ tenantId: h.A.institutionId, campus: ALL_CAMPUSES }, (tx) =>
          tx.execute(sql.raw(stmt)),
        ),
      ).rejects.toMatchObject({ cause: { message: expect.stringMatching(/permission denied/) } });
    }
  });
});
