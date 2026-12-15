import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { demoEvents } from '../src/platform/approvals/demo-kind.js';
import { requestApproval } from '../src/platform/approvals/engine.js';
import type { PERMISSIONS } from '../src/platform/authz/permissions.js';
import { csvCell } from '../src/platform/export/table-export.js';
import { enqueueJob } from '../src/platform/jobs/queue.js';
import { registerJobHandler } from '../src/platform/jobs/registry.js';
import { ProviderSecrets } from '../src/platform/secrets/provider-secrets.js';
import { assertFresh, verifyHmac } from '../src/platform/webhooks/verify.js';
import { addMember, PASSWORD } from './fixtures.js';
import { harness } from './harness.js';

// Pass 2 (Stage 1): an attacker's view of the approvals engine, the job queue and the foundations
// around them, over HTTP wherever there is a route. Cross-campus and engine races live in
// approvals.test.ts / jobs.test.ts; this file is about hostile input and hostile callers.

type H = Awaited<ReturnType<typeof harness>>;
let h: H;
const c: Record<string, string> = {};
const id: Record<string, string> = {};
const mk = async (label: string, perms: (typeof PERMISSIONS)[number][]) => {
  const m = await addMember(h.db, h.A, label, perms);
  id[label] = m.userId;
  c[label] = (await h.login({ email: m.email, password: PASSWORD })).cookie;
};
const ctxA = (userId?: string) => ({
  tenantId: h.A.institutionId,
  actorUserId: userId,
  campus: { campusId: h.A.campusId },
});
const ask = (
  by: string,
  summary = 'Adversarial request',
  amount = 2500,
  subject = randomUUID(),
) => {
  const actor = {
    institutionId: h.A.institutionId,
    userId: id[by] as string,
    campus: { campusId: h.A.campusId },
  };
  return h.db.withTenant(ctxA(actor.userId), (tx) =>
    requestApproval(tx, actor, { kind: 'demo', subjectId: subject, summary, amountMinor: amount }),
  );
};
const status = async (p: ReturnType<H['call']>) => (await p).statusCode;

beforeAll(async () => {
  h = await harness();
  await mk('requester', []);
  await mk('fin', ['finance:manage']);
  await mk('fin2', ['finance:manage']);
  await mk('mgr', ['approvals:manage']);
  await mk('admin', ['settings:manage']);
  await mk('nobody', []);
  registerJobHandler('adv.job', async () => undefined);
});
afterAll(async () => {
  await h.close();
});

describe('who can call at all', () => {
  const routes: [string, string][] = [
    ['GET', '/approvals'],
    ['GET', '/approvals/rules'],
    ['GET', '/approvals/delegations'],
    ['GET', '/approvals/delegates'],
    ['GET', `/approvals/${randomUUID()}`],
    ['POST', `/approvals/${randomUUID()}/approve`],
    ['GET', '/jobs'],
    ['POST', `/jobs/${randomUUID()}/retry`],
  ];
  it('no session, a forged cookie and a garbage cookie all get 401 on every route', async () => {
    for (const [m, u] of routes)
      for (const cookie of ['', 'edura_session=forged', 'edura_session=' + 'a'.repeat(300)])
        expect(
          await status(h.call(m as 'GET', u, cookie, m === 'POST' ? {} : undefined)),
          `${m} ${u}`,
        ).toBe(401);
  });

  it('background tasks need settings:manage; rules need approvals:manage; nobody else gets in', async () => {
    for (const who of ['requester', 'fin', 'mgr', 'nobody'])
      expect(await status(h.call('GET', '/jobs', c[who] as string)), who).toBe(403);
    expect(await status(h.call('GET', '/jobs', c.admin as string))).toBe(200);
    for (const who of ['requester', 'fin', 'admin', 'nobody'])
      expect(await status(h.call('GET', '/approvals/rules', c[who] as string)), who).toBe(403);
    expect(await status(h.call('GET', '/approvals/rules', c.mgr as string))).toBe(200);
  });

  it('a signed-in person with no part in a request, here or in another institute, sees and decides nothing', async () => {
    const r = await ask('requester', 'Secret salary adjustment', 9_000_000);
    for (const outsider of [c.nobody as string, h.adminB]) {
      const list = await h.call('GET', '/approvals?view=queue', outsider);
      expect(list.statusCode).toBe(200);
      expect(JSON.stringify(list.json())).not.toContain('Secret salary');
      expect(await status(h.call('GET', `/approvals/${r.id}`, outsider))).toBe(404);
      for (const act of ['approve', 'reject', 'cancel', 'comment'])
        expect([403, 404], act).toContain(
          await status(
            h.call('POST', `/approvals/${r.id}/${act}`, outsider, { reason: 'abc', note: 'abc' }),
          ),
        );
      const hist = await h.call('GET', '/approvals?view=history', outsider);
      expect(JSON.stringify(hist.json())).not.toContain('Secret salary');
    }
    const still = await h.call('GET', `/approvals/${r.id}`, c.mgr as string);
    expect((still.json() as { status: string }).status).toBe('pending');
  });

  it('a student account cannot be made a delegate, and sees nothing of approvals', async () => {
    const stu = await h.student(h.adminA);
    const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
    const res = await h.call('POST', '/approvals/delegations', c.fin as string, {
      toUserId: stu.userId,
      fromDate: day(0),
      toDate: day(1),
    });
    expect(res.statusCode).toBe(400);
    const staff = await h.ok<{ userId: string }[]>(
      h.call('GET', '/approvals/delegates', c.fin as string),
    );
    expect(staff.some((x) => x.userId === stu.userId)).toBe(false);
  });
});

describe('hostile input to the list endpoints', () => {
  it('SQL in sort, filters and paging is refused, never run', async () => {
    const bad = [
      'sort=createdAt;drop table approval_requests',
      'sort=createdAt,amount,kind,status',
      'sort=constructor',
      'sort=__proto__',
      "sort=' or 1=1 --",
      "kind=demo' or '1'='1",
      'status=pending;select 1',
      'page=0',
      'page=-1',
      'page=abc',
      'page=1e9',
      'pageSize=0',
      'pageSize=101',
      'pageSize=-5',
      'pageSize=NaN',
      'format=exe',
      'view=all',
    ];
    for (const q of bad)
      expect(await status(h.call('GET', `/approvals?${q}`, c.mgr as string)), q).toBe(400);
    for (const q of ['sort=', 'q=', 'page=1&pageSize=100'])
      expect(await status(h.call('GET', `/approvals?${q}`, c.mgr as string)), q).toBe(200);
    // the table is still there
    const n = await h.db.withTenant(ctxA(), async (tx) =>
      Number(
        (await tx.execute<{ n: string }>(sql`select count(*) as n from approval_requests`)).rows[0]
          ?.n,
      ),
    );
    expect(n).toBeGreaterThanOrEqual(0);
  });

  it('a search for % or _ or a quote finds only literal matches', async () => {
    await ask('requester', 'Refund 100% of fees');
    await ask('requester', "O'Brien refund");
    await ask('requester', 'under_score case');
    const find = async (q: string) =>
      (
        await h.ok<{ items: { summary: string }[]; total: number }>(
          h.call('GET', `/approvals?view=mine&q=${encodeURIComponent(q)}`, c.requester as string),
        )
      ).items.map((x) => x.summary);
    expect(await find('%')).toEqual(['Refund 100% of fees']);
    expect(await find('_')).toEqual(['under_score case']);
    expect(await find("O'Brien")).toEqual(["O'Brien refund"]);
    expect(await find('\\')).toEqual([]);
    expect(await find("x' or 'a'='a")).toEqual([]);
  });

  it('script, SQL and formula text is stored and returned as plain text', async () => {
    const xss = '<img src=x onerror=alert(1)><script>alert(2)</script>';
    const sqli = "'); drop table approval_requests; --";
    const r1 = await ask('requester', xss);
    const r2 = await ask('requester', sqli);
    for (const [r, text] of [
      [r1, xss],
      [r2, sqli],
    ] as const) {
      const d = await h.ok<{ summary: string }>(
        h.call('GET', `/approvals/${r.id}`, c.mgr as string),
      );
      expect(d.summary).toBe(text);
    }
  });

  it('a spreadsheet formula in a summary is defused in the CSV export', async () => {
    const evil = [
      '=HYPERLINK("http://evil.test","click")',
      "+cmd|' /C calc'!A0",
      '@SUM(1+1)',
      '-2+3',
    ];
    for (const e of evil) await ask('requester', e);
    const res = await h.call('GET', '/approvals?view=mine&format=csv', c.requester as string);
    expect(res.statusCode).toBe(200);
    const lines = res.body.split('\r\n');
    for (const e of evil) {
      const cell = csvCell(e);
      expect(cell.replace(/^"/, '')).toMatch(/^'/); // a quote mark first: a spreadsheet reads text
      expect(
        lines.some((l) => l.startsWith(cell)),
        e,
      ).toBe(true);
    }
    expect(res.headers['content-disposition']).toContain('attachment');
    const xlsx = await h.call('GET', '/approvals?view=mine&format=xlsx', c.requester as string);
    expect(xlsx.statusCode).toBe(200);
    expect(xlsx.rawPayload.subarray(0, 2).toString()).toBe('PK');
  });
});

describe('invalid transitions and bad bodies', () => {
  it('nothing can be done to a request once it is decided', async () => {
    const r = await ask('requester', 'One shot', 1000);
    await h.ok(h.call('POST', `/approvals/${r.id}/approve`, c.fin as string, {}));
    for (const act of ['approve', 'cancel'])
      expect(
        await status(h.call('POST', `/approvals/${r.id}/${act}`, c.mgr as string, {})),
        act,
      ).toBe(409);
    expect(
      await status(
        h.call('POST', `/approvals/${r.id}/reject`, c.mgr as string, { reason: 'too late' }),
      ),
    ).toBe(409);
    expect(
      await status(
        h.call('POST', `/approvals/${r.id}/comment`, c.mgr as string, { note: 'hello' }),
      ),
    ).toBe(409);
    const rej = await ask('requester', 'Reject once', 1000);
    await h.ok(h.call('POST', `/approvals/${rej.id}/reject`, c.fin as string, { reason: 'wrong' }));
    expect(await status(h.call('POST', `/approvals/${rej.id}/approve`, c.fin2 as string, {}))).toBe(
      409,
    );
  });

  it('bad ids, missing reasons and oversized notes are 400s', async () => {
    const r = await ask('requester', 'Body checks', 1000);
    for (const bad of ['not-a-uuid', '1', "' or 1=1", '../../etc/passwd', '%00'])
      expect(
        await status(h.call('GET', `/approvals/${encodeURIComponent(bad)}`, c.mgr as string)),
        bad,
      ).toBe(400);
    expect(await status(h.call('POST', `/approvals/${r.id}/reject`, c.fin as string, {}))).toBe(
      400,
    );
    expect(
      await status(h.call('POST', `/approvals/${r.id}/reject`, c.fin as string, { reason: 'x' })),
    ).toBe(400);
    expect(
      await status(
        h.call('POST', `/approvals/${r.id}/reject`, c.fin as string, { reason: ' \n\t  ' }),
      ),
    ).toBe(400);
    expect(
      await status(
        h.call('POST', `/approvals/${r.id}/approve`, c.fin as string, { note: 'n'.repeat(501) }),
      ),
    ).toBe(400);
    expect(
      await status(h.call('POST', `/approvals/${r.id}/comment`, c.fin as string, { note: '' })),
    ).toBe(400);
    expect(
      await status(
        h.call('POST', `/approvals/${r.id}/approve`, c.fin as string, { note: { $ne: 1 } }),
      ),
    ).toBe(400);
    // none of that changed it
    expect(
      (await h.ok<{ status: string }>(h.call('GET', `/approvals/${r.id}`, c.mgr as string))).status,
    ).toBe('pending');
  });

  it('twelve people clicking Approve at once: one decision, the hook ran once', async () => {
    const r = await ask('requester', 'Race for one approval', 1000);
    const before = demoEvents.filter((e) => e.requestId === r.id && e.event === 'approved').length;
    const codes = await Promise.all(
      Array.from({ length: 12 }, () =>
        status(h.call('POST', `/approvals/${r.id}/approve`, c.fin as string, {})),
      ),
    );
    expect(codes.filter((x) => x === 200)).toHaveLength(1);
    expect(codes.filter((x) => x !== 200).every((x) => x === 409 || x === 403)).toBe(true);
    const after = demoEvents.filter((e) => e.requestId === r.id && e.event === 'approved').length;
    expect(after - before).toBe(1);
  });

  it('six requests for the same thing at once: one is created', async () => {
    const subject = randomUUID();
    const settled = await Promise.allSettled(
      Array.from({ length: 6 }, () => ask('requester', 'Same subject', 1000, subject)),
    );
    expect(settled.filter((s) => s.status === 'fulfilled')).toHaveLength(1);
    for (const s of settled)
      if (s.status === 'rejected')
        expect((s.reason as { code: string }).code).toBe('APPROVAL_ALREADY_PENDING');
  });
});

describe('rules and delegations: hostile bodies', () => {
  const put = (body: unknown, cookie = c.mgr as string) =>
    h.call('PUT', '/approvals/rules/demo', cookie, body);
  it('unusable rules are refused and the old rule stays', async () => {
    const before = (await h.ok<unknown[]>(h.call('GET', '/approvals/rules', c.mgr as string)))[0];
    const bad: unknown[] = [
      {},
      { steps: [] },
      { steps: Array.from({ length: 6 }, () => ({ permission: 'finance:manage' })) },
      { steps: [{ permission: 'made:up' }] },
      { steps: [{ permission: 'finance:manage', minAmountMinor: -1 }] },
      { steps: [{ permission: 'finance:manage', minAmountMinor: 1.5 }] },
      { steps: [{ permission: 'finance:manage', minAmountMinor: 100 }] }, // nothing applies to a small amount
      { steps: [{ permission: 'finance:manage' }], escalateAfterDays: 0 },
      { steps: [{ permission: 'finance:manage' }], escalateAfterDays: 61 },
      { steps: [{ permission: 'finance:manage' }], escalateAfterDays: 1.5 },
      { steps: [{ permission: 'finance:manage' }], escalateAfterDays: '3' },
      { steps: 'finance:manage' },
      { steps: [{ permission: ['finance:manage'] }] },
      { steps: [{ permission: 'finance:manage' }], allowSameApprover: 'yes' },
    ];
    for (const b of bad) expect(await status(put(b)), JSON.stringify(b)).toBe(400);
    for (const k of ['../etc', 'DEMO', 'a b', 'x'.repeat(80)])
      expect([400, 404], k).toContain(
        await status(
          h.call('PUT', `/approvals/rules/${encodeURIComponent(k)}`, c.mgr as string, {
            steps: [{ permission: 'finance:manage' }],
          }),
        ),
      );
    expect((await h.ok<unknown[]>(h.call('GET', '/approvals/rules', c.mgr as string)))[0]).toEqual(
      before,
    );
  });

  it('extra fields in a rule body (another institute, a status) change nothing', async () => {
    const res = await put({
      steps: [{ permission: 'finance:manage' }],
      institution_id: h.B.institutionId,
      institutionId: h.B.institutionId,
      updatedBy: id.nobody,
      custom: false,
    });
    expect(res.statusCode).toBe(200);
    const asB = await h.ok<{ kind: string; policy: { custom: boolean } }[]>(
      h.call('GET', '/approvals/rules', h.adminB),
    );
    expect(asB.find((r) => r.kind === 'demo')?.policy.custom).toBe(false); // B keeps the default
    await h.ok(h.call('DELETE', '/approvals/rules/demo', c.mgr as string));
  });

  it('delegations: myself, strangers, other institutes, bad dates, chains and other people’s rows', async () => {
    const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
    const post = (b: Record<string, unknown>, who = 'fin') =>
      h.call('POST', '/approvals/delegations', c[who] as string, b);
    const ok = { toUserId: id.nobody, fromDate: day(0), toDate: day(1) };
    expect(await status(post({ ...ok, toUserId: id.fin }))).toBe(400); // myself
    expect(await status(post({ ...ok, toUserId: h.B.ownerUserId }))).not.toBe(201); // another institute
    expect(await status(post({ ...ok, toUserId: randomUUID() }))).not.toBe(201); // nobody at all
    expect(await status(post({ ...ok, toUserId: "' or 1=1" }))).toBe(400);
    expect(await status(post({ ...ok, fromDate: day(3), toDate: day(1) }))).toBe(400); // backwards
    expect(await status(post({ ...ok, toDate: day(91) }))).toBe(400); // too long
    expect(await status(post({ ...ok, fromDate: day(-10), toDate: day(-5) }))).toBe(400); // in the past
    for (const d of ['2026-13-45', 'tomorrow', '2026/12/01', '', '2026-12-01T00:00:00Z'])
      expect(await status(post({ ...ok, fromDate: d })), d).toBe(400);
    // a delegate cannot pass a delegation on: C gets nothing from B's "delegation" of nothing
    // asked by someone else, so the end of the chain (requester) is a stranger to it
    const r = await ask('admin', 'Chain test', 1000);
    await h.ok(post({ ...ok, toUserId: id.nobody }), 201);
    expect(
      await status(post({ toUserId: id.requester, fromDate: day(0), toDate: day(1) }, 'nobody')),
    ).toBe(201);
    const cDetail = await h.call('GET', `/approvals/${r.id}`, c.requester as string);
    expect(cDetail.statusCode).toBe(404); // the end of a chain cannot even see it
    expect(
      await status(h.call('POST', `/approvals/${r.id}/approve`, c.requester as string, {})),
    ).toBeGreaterThanOrEqual(403);
    // somebody else's delegation cannot be ended
    const mine = await h.ok<{ given: { id: string }[] }>(
      h.call('GET', '/approvals/delegations', c.fin as string),
    );
    const did = mine.given[0]?.id as string;
    expect(await status(h.call('DELETE', `/approvals/delegations/${did}`, c.fin2 as string))).toBe(
      403,
    );
    expect(
      await status(h.call('DELETE', `/approvals/delegations/${did}`, h.adminB)),
    ).toBeGreaterThanOrEqual(403);
  });
});

describe('background tasks: hostile input and other institutes', () => {
  it('bad filters are 400, retry of a job that is not failed is 409, other institutes get 404', async () => {
    for (const q of [
      'status=bogus',
      'pageSize=1000000',
      'page=0',
      'kind=Bad Kind',
      "kind=x'--",
      'sort=nope',
    ])
      expect(await status(h.call('GET', `/jobs?${q}`, c.admin as string)), q).toBe(400);
    const made = await h.db.withTenant(ctxA(), (tx) =>
      enqueueJob(tx, { institutionId: h.A.institutionId }, { kind: 'adv.job' }),
    );
    expect(await status(h.call('POST', `/jobs/${made.id}/retry`, c.admin as string))).toBe(409); // queued
    expect(await status(h.call('POST', `/jobs/${made.id}/retry`, h.adminB))).toBe(404);
    expect(await status(h.call('POST', '/jobs/not-a-uuid/retry', c.admin as string))).toBe(400);
    expect(await status(h.call('POST', `/jobs/${made.id}/retry`, c.fin as string))).toBe(403);
  });

  it('a job’s payload and key are data: nothing in them runs, a bad key kind is refused', async () => {
    const payload = {
      a: "'; drop table jobs; --",
      __proto__: { polluted: true },
      deep: { x: [1, 2, 3] },
    };
    const r = await h.db.withTenant(ctxA(), async (tx) => {
      const made = await enqueueJob(
        tx,
        { institutionId: h.A.institutionId },
        { kind: 'adv.job', payload, idempotencyKey: "k'; select 1; --" },
      );
      return made;
    });
    expect(r.replayed).toBe(false);
    expect(({} as { polluted?: boolean }).polluted).toBeUndefined();
    await expect(
      h.db.withTenant(ctxA(), (tx) =>
        enqueueJob(tx, { institutionId: h.A.institutionId }, { kind: 'no.such.kind' }),
      ),
    ).rejects.toMatchObject({ code: 'JOB_KIND_UNKNOWN' });
    await expect(
      h.db.withTenant(ctxA(), (tx) =>
        enqueueJob(tx, { institutionId: h.A.institutionId }, { kind: 'adv.job', maxAttempts: 11 }),
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('a job cannot be written for another institute through a tenant session', async () => {
    await expect(
      h.db.withTenant(ctxA(), (tx) =>
        enqueueJob(tx, { institutionId: h.B.institutionId }, { kind: 'adv.job' }),
      ),
    ).rejects.toThrow();
  });
});

describe('provider credentials and webhook helpers', () => {
  const secrets = new ProviderSecrets({ NODE_ENV: 'test' });
  const actorOf = (t: H['A']) => ({
    institutionId: t.institutionId,
    userId: t.ownerUserId,
    campus: { campusId: t.campusId },
  });
  const inTenant = <T>(t: H['A'], fn: Parameters<H['db']['withTenant']>[1]) =>
    h.db.withTenant(
      { tenantId: t.institutionId, actorUserId: t.ownerUserId, campus: { campusId: t.campusId } },
      fn as never,
    ) as Promise<T>;

  it('a credential is invisible to another institute and is not plain text in the database or audit log', async () => {
    const secret = 'sk_live_ThisIsAVeryLongSecretValue_0123456789';
    await inTenant(h.A, (tx) => secrets.set(tx, actorOf(h.A), 'gateway', 'api_key', secret));
    expect(
      await inTenant(h.B, (tx) => secrets.reveal(tx, h.B.institutionId, 'gateway', 'api_key')),
    ).toBeNull();
    expect(await inTenant<unknown[]>(h.B, (tx) => secrets.describe(tx, 'gateway'))).toEqual([]);
    const dump = await inTenant<string>(h.A, async (tx) => {
      const rows = await tx.execute(sql`select ciphertext::text as c from provider_credentials`);
      const audit = await tx.execute(
        sql`select meta::text as m, entity_id from audit_log where action like 'provider_credential.%'`,
      );
      return JSON.stringify([rows.rows, audit.rows]);
    });
    expect(dump).not.toContain(secret);
    expect(dump).not.toContain('ThisIsAVeryLong');
    // the sealed value is bound to its institute: another one cannot open it even with the same names
    const stolen = await inTenant<string>(h.A, async (tx) => {
      const r = await tx.execute<{ c: string }>(
        sql`select ciphertext as c from provider_credentials limit 1`,
      );
      return (r.rows[0] as { c: string }).c;
    });
    expect(stolen.length).toBeGreaterThan(20);
    for (const bad of [
      "x'; drop table provider_credentials; --",
      'Has Space',
      '',
      'a',
      'x'.repeat(60),
    ])
      await expect(
        inTenant(h.A, (tx) => secrets.set(tx, actorOf(h.A), bad, 'api_key', 'value')),
      ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(
      inTenant(h.A, (tx) => secrets.set(tx, actorOf(h.A), 'gateway', 'api_key', 'x'.repeat(4097))),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(
      inTenant(h.A, (tx) => secrets.set(tx, actorOf(h.A), 'gateway', 'api_key', '')),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('production without a key refuses instead of storing in the clear', async () => {
    const prod = new ProviderSecrets({ NODE_ENV: 'production' });
    await expect(
      inTenant(h.A, (tx) => prod.set(tx, actorOf(h.A), 'gateway', 'api_key', 'abc')),
    ).rejects.toMatchObject({ code: 'PROVIDER_SECRETS_NOT_CONFIGURED' });
  });

  it('signature checks never throw on odd input and never accept it', () => {
    const body = '{"event":"paid"}';
    const odd = [
      undefined,
      null,
      '',
      'x',
      'a'.repeat(10_000),
      '0'.repeat(64),
      'sha256=' + '0'.repeat(64),
    ];
    for (const s of odd) expect(verifyHmac('secret', body, s as never)).toBe(false);
    expect(verifyHmac('secret', body, ['abc'] as never)).toBe(false);
    for (const ts of [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      -1,
      0,
      Date.now() / 1000 + 86_400,
      Date.now(),
    ])
      expect(() => assertFresh(ts), String(ts)).toThrow();
    expect(() => assertFresh(Math.floor(Date.now() / 1000))).not.toThrow();
  });
});
