import 'reflect-metadata';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AccessCache } from '../src/modules/identity/application/sessions.service.js';
import { addCampus, addMember, PASSWORD } from './fixtures.js';
import { harness } from './harness.js';
import { startMockS3 } from './mock-s3.js';

/** Pass 2 for Stage 3 (HR): hostile and awkward use of leave, records, exit and appraisals. */
type H = Awaited<ReturnType<typeof harness>>;
let h: H;
let mock: Awaited<ReturnType<typeof startMockS3>>;
const P = { actor: 'test-suite', action: 'test.fixture', reason: 'fixture' };
const ORIGIN = { origin: 'http://localhost:3000' };

beforeAll(async () => {
  mock = await startMockS3('R2KEY');
  h = await harness({
    R2_ENDPOINT: mock.endpoint,
    R2_ACCESS_KEY_ID: 'R2KEY',
    R2_SECRET_ACCESS_KEY: 'R2SECRET',
    RATE_LIMIT_IP_PER_MINUTE: '1000000',
    RATE_LIMIT_USER_PER_MINUTE: '1000000',
    RATE_LIMIT_TENANT_PER_MINUTE: '1000000',
  });
}, 240_000);
afterAll(async () => {
  await h?.close();
  await mock?.close();
});

const uuidv4 = () => crypto.randomUUID();
const code = (r: { json(): unknown }) => (r.json() as { code?: string }).code;
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(56),
]);
const upload = (url: string, cookie: string, body: Buffer) =>
  h.app.inject({
    method: 'POST',
    url: `/v1${url}`,
    headers: { cookie, ...ORIGIN, 'content-type': 'application/octet-stream' },
    payload: body,
  });
/** 2027-03-01 is a Monday; the institute works Monday to Saturday. */
const day = (n: number, base = '2027-03-01') =>
  new Date(Date.parse(`${base}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const body = (typeId: string, from: string, to: string, extra: object = {}) => ({
  leaveTypeId: typeId,
  from,
  to,
  halfDay: false,
  idempotencyKey: uuidv4(),
  ...extra,
});
async function member(label: string, perms: Parameters<typeof addMember>[3]) {
  const m = await addMember(h.db, h.A, label, perms);
  return { ...m, cookie: (await h.login({ email: m.email, password: PASSWORD })).cookie };
}
const hrUser = () =>
  member('hr', [
    'people:read',
    'hr:read',
    'hr:manage',
    'leave:approve',
    'appraisals:manage',
    'letters:issue',
  ]);
async function typeIds(cookie = h.adminA) {
  await h.ok(h.call('POST', '/leave/types/standard', cookie, {}));
  const all = await h.ok<{ id: string; key: string }[]>(h.call('GET', '/leave/types', cookie));
  return Object.fromEntries(all.map((t) => [t.key, t.id])) as Record<string, string>;
}
const ledger = (userId: string) =>
  h.db.withPlatform(P, (tx) =>
    tx.execute<{ kind: string; days: number }>(
      sql`select kind, days::float8 as days from leave_ledger where user_id = ${userId} and kind in ('used','returned') order by created_at`,
    ),
  );

// Shared between tests: the last test needs people that exist before a second campus is added.
const shared: {
  ty?: Record<string, string>;
  t1?: { userId: string; cookie: string };
  appId?: string;
} = {};

describe('IDOR: someone else’s leave, appraisal and documents', () => {
  it('a teacher cannot cancel, read, fill in or review what belongs to another teacher', async () => {
    const hr = await hrUser();
    const ty = await typeIds();
    shared.ty = ty;
    const t1 = await h.teacher(h.adminA);
    const t2 = await h.teacher(h.adminA);
    shared.t1 = t1;
    const app = await h.ok<{ id: string }>(
      h.call(
        'POST',
        '/me/leave/applications',
        t1.cookie,
        body(ty.casual as string, day(1), day(1)),
      ),
      201,
    );
    shared.appId = app.id;
    // leave: cancel through the "mine" route, through the approver route, read balances
    expect([403, 404]).toContain(
      (await h.call('POST', `/me/leave/applications/${app.id}/cancel`, t2.cookie, {})).statusCode,
    );
    expect(
      (await h.call('POST', `/leave/applications/${app.id}/cancel`, t2.cookie, {})).statusCode,
    ).toBe(403);
    expect(
      (
        await h.call('POST', `/leave/applications/${app.id}/decide`, t2.cookie, {
          decision: 'approve',
        })
      ).statusCode,
    ).toBe(403);
    expect((await h.call('GET', `/leave/balances/${t1.userId}`, t2.cookie)).statusCode).toBe(403);
    expect(
      (
        await h.call('POST', '/leave/adjustments', t2.cookie, {
          userId: t1.userId,
          leaveTypeId: ty.casual,
          year: 2027,
          days: 5,
          note: 'free days',
        })
      ).statusCode,
    ).toBe(403);
    // t2's own list never contains t1's
    const mine = await h.ok<{ id: string }[]>(h.call('GET', '/me/leave/applications', t2.cookie));
    expect(mine.some((x) => x.id === app.id)).toBe(false);
    // the document id of t1's leave cannot be attached by t2
    const doc = await upload('/me/leave/documents?name=cert.png', t1.cookie, PNG);
    const docId = (doc.json() as { id: string }).id;
    expect(
      code(
        await h.call(
          'POST',
          '/me/leave/applications',
          t2.cookie,
          body(ty.sick as string, day(8), day(12), { documentFileId: docId }),
        ),
      ),
    ).toBe('VALIDATION_FAILED');

    // appraisals
    const made = await h.ok<{ id: string }>(
      h.call('POST', '/appraisals/cycles', hr.cookie, {
        name: 'IDOR 2027',
        periodStart: '2027-01-01',
        periodEnd: '2027-12-31',
        criteria: [{ name: 'Only', weightPercent: 100 }],
      }),
      201,
    );
    await h.ok(
      h.call('POST', `/appraisals/cycles/${made.id}/open`, hr.cookie, {
        staffUserIds: [t1.userId],
        defaultReviewerUserId: hr.userId,
      }),
    );
    const detail = await h.ok<{ appraisals: { id: string }[]; criteria: { id: string }[] }>(
      h.call('GET', `/appraisals/cycles/${made.id}`, hr.cookie),
    );
    const ap = detail.appraisals[0]?.id as string;
    const crit = detail.criteria[0]?.id as string;
    expect([403, 404]).toContain(
      (await h.call('GET', `/me/appraisals/${ap}`, t2.cookie)).statusCode,
    );
    expect([403, 404]).toContain(
      (
        await h.call('PUT', `/me/appraisals/${ap}/self`, t2.cookie, {
          ratings: [{ criterionId: crit, rating: 5 }],
          submit: false,
        })
      ).statusCode,
    );
    expect([403, 404]).toContain(
      (await h.call('GET', `/appraisals/review/${ap}`, t2.cookie)).statusCode,
    );
    expect([403, 404]).toContain(
      (
        await h.call('PUT', `/appraisals/review/${ap}`, t2.cookie, {
          ratings: [{ criterionId: crit, rating: 1 }],
          complete: true,
        })
      ).statusCode,
    );
    expect((await h.call('GET', `/hr/staff/${t1.userId}/appraisals`, t2.cookie)).statusCode).toBe(
      403,
    );
    // the person never sees the reviewer's side before the review is complete
    await h.ok(
      h.call('PUT', `/me/appraisals/${ap}/self`, t1.cookie, {
        ratings: [{ criterionId: crit, rating: 4 }],
        submit: true,
      }),
    );
    await h.ok(
      h.call('PUT', `/appraisals/review/${ap}`, hr.cookie, {
        ratings: [{ criterionId: crit, rating: 2, comment: 'secret' }],
        comment: 'private note',
        complete: false,
      }),
    );
    const seen = await h.ok<{
      reviewerComment: string | null;
      scoreBps: number | null;
      criteria: { reviewer: unknown }[];
    }>(h.call('GET', `/me/appraisals/${ap}`, t1.cookie));
    expect(seen.reviewerComment).toBeNull();
    expect(seen.scoreBps).toBeNull();
    expect(seen.criteria.every((c) => c.reviewer === null)).toBe(true);
    expect(JSON.stringify(await h.ok(h.call('GET', '/me/appraisals', t1.cookie)))).not.toContain(
      'secret',
    );
  });
});

describe('privilege', () => {
  it('a permission taken away mid-session stops working on the next call', async () => {
    const hr = await hrUser();
    expect((await h.call('GET', '/hr/staff', hr.cookie)).statusCode).toBe(200);
    await h.db.withPlatform(P, (tx) =>
      tx.execute(
        sql`delete from role_permissions where role_id in (select role_id from membership_roles where membership_id = ${hr.membershipId}::uuid)`,
      ),
    );
    // A role change through the API clears the access cache; a raw delete has to do the same.
    h.app.get(AccessCache).forgetInstitution(h.A.institutionId);
    expect((await h.call('GET', '/hr/staff', hr.cookie)).statusCode).toBe(403);
    expect((await h.call('POST', '/leave/types/standard', hr.cookie, {})).statusCode).toBe(403);
  });

  it('read access is not write access: hr:read cannot change, exit or adjust anything', async () => {
    const reader = await member('reader', ['people:read', 'hr:read']);
    const t = await h.teacher(h.adminA);
    const ty = shared.ty as Record<string, string>;
    for (const [m, url, b] of [
      ['PUT', `/hr/staff/${t.userId}/employment`, { status: 'probation' }],
      ['POST', `/hr/staff/${t.userId}/exit`, { kind: 'resignation', lastWorkingDay: day(1) }],
      [
        'POST',
        `/hr/staff/${t.userId}/emergency-contacts`,
        { name: 'X', relationship: 'Y', phone: '03001234567' },
      ],
      [
        'POST',
        '/leave/adjustments',
        { userId: t.userId, leaveTypeId: ty.casual, year: 2027, days: 3, note: 'extra' },
      ],
      [
        'POST',
        '/leave/types',
        { name: 'Free', paid: true, carryForwardMax: 0, halfDayAllowed: false },
      ],
      [
        'POST',
        '/appraisals/cycles',
        {
          name: 'x',
          periodStart: '2027-01-01',
          periodEnd: '2027-02-01',
          criteria: [{ name: 'a', weightPercent: 100 }],
        },
      ],
    ] as const) {
      expect((await h.call(m, url, reader.cookie, b)).statusCode, `${m} ${url}`).toBe(403);
    }
    expect((await h.call('GET', '/hr/staff', reader.cookie)).statusCode).toBe(200);
  });

  it('an exit cannot be started on an owner, on oneself, or on someone holding powers the actor lacks', async () => {
    const hr = await hrUser();
    const boss = await member('boss', ['people:read', 'hr:manage', 'roles:manage']);
    expect([403, 404]).toContain(
      (
        await h.call('POST', `/hr/staff/${hr.userId}/exit`, hr.cookie, {
          kind: 'resignation',
          lastWorkingDay: day(3),
        })
      ).statusCode,
    );
    expect(
      (
        await h.call('POST', `/hr/staff/${boss.userId}/exit`, hr.cookie, {
          kind: 'termination',
          lastWorkingDay: day(3),
        })
      ).statusCode,
    ).toBe(403);
  });
});

describe('duplicates, races and invalid transitions in leave', () => {
  it('one idempotency key makes one application, and another user cannot reuse it', async () => {
    const ty = shared.ty as Record<string, string>;
    const a = await h.teacher(h.adminA);
    const b = await h.teacher(h.adminA);
    const one = body(ty.casual as string, day(15), day(15));
    const first = await h.ok<{ id: string; repeated: boolean }>(
      h.call('POST', '/me/leave/applications', a.cookie, one),
      201,
    );
    const again = await h.call('POST', '/me/leave/applications', a.cookie, one);
    expect((again.json() as { id: string }).id).toBe(first.id);
    const steal = await h.call('POST', '/me/leave/applications', b.cookie, one);
    expect(steal.statusCode).toBe(409);
    expect(steal.body).not.toContain(first.id);
  });

  it('deciding twice, or approving a cancelled or rejected request, is refused; two approvals at once spend once', async () => {
    const ty = shared.ty as Record<string, string>;
    const ap = await member('approver2', ['leave:approve']);
    const t = await h.teacher(h.adminA);
    const mk = async (from: string) =>
      (
        await h.ok<{ id: string }>(
          h.call('POST', '/me/leave/applications', t.cookie, body(ty.casual as string, from, from)),
          201,
        )
      ).id;
    const a1 = await mk(day(22));
    await h.ok(
      h.call('POST', `/leave/applications/${a1}/decide`, ap.cookie, { decision: 'approve' }),
    );
    expect(
      code(
        await h.call('POST', `/leave/applications/${a1}/decide`, ap.cookie, {
          decision: 'approve',
        }),
      ),
    ).toBe('LEAVE_NOT_PENDING');
    expect(
      code(
        await h.call('POST', `/leave/applications/${a1}/decide`, ap.cookie, {
          decision: 'reject',
          note: 'changed my mind',
        }),
      ),
    ).toBe('LEAVE_NOT_PENDING');
    const a2 = await mk(day(23));
    await h.ok(h.call('POST', `/me/leave/applications/${a2}/cancel`, t.cookie, {}));
    expect(
      code(
        await h.call('POST', `/leave/applications/${a2}/decide`, ap.cookie, {
          decision: 'approve',
        }),
      ),
    ).toBe('LEAVE_NOT_PENDING');
    expect(
      code(await h.call('POST', `/me/leave/applications/${a2}/cancel`, t.cookie, {})),
    ).toBeDefined();
    const a3 = await mk(day(24));
    await h.ok(
      h.call('POST', `/leave/applications/${a3}/decide`, ap.cookie, {
        decision: 'reject',
        note: 'no cover that day',
      }),
    );
    expect(
      code(
        await h.call('POST', `/leave/applications/${a3}/decide`, ap.cookie, {
          decision: 'approve',
        }),
      ),
    ).toBe('LEAVE_NOT_PENDING');
    // a race: two approvers approve the same request at once
    const a4 = await mk(day(29));
    const ap2 = await member('approver3', ['leave:approve']);
    const race = await Promise.all([
      h.call('POST', `/leave/applications/${a4}/decide`, ap.cookie, { decision: 'approve' }),
      h.call('POST', `/leave/applications/${a4}/decide`, ap2.cookie, { decision: 'approve' }),
    ]);
    expect(race.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    const used = (await ledger(t.userId)).rows;
    // a1 and a4 approved: two days used, nothing returned
    expect(used.filter((r) => r.kind === 'used').reduce((n, r) => n + r.days, 0)).toBe(-2);
    expect(used.filter((r) => r.kind === 'returned')).toHaveLength(0);
  });

  it('approve racing with cancel leaves the balance consistent either way', async () => {
    const ty = shared.ty as Record<string, string>;
    const ap = await member('approver4', ['leave:approve']);
    const t = await h.teacher(h.adminA);
    const id = (
      await h.ok<{ id: string }>(
        h.call(
          'POST',
          '/me/leave/applications',
          t.cookie,
          body(ty.casual as string, day(36), day(37)),
        ),
        201,
      )
    ).id;
    const [d, c] = await Promise.all([
      h.call('POST', `/leave/applications/${id}/decide`, ap.cookie, { decision: 'approve' }),
      h.call('POST', `/me/leave/applications/${id}/cancel`, t.cookie, {}),
    ]);
    expect([d.statusCode, c.statusCode].filter((s) => s < 300).length).toBeGreaterThanOrEqual(1);
    const rows = (await ledger(t.userId)).rows;
    const net = rows.reduce((n, r) => n + r.days, 0);
    const [final] = (
      await h.ok<{ id: string; status: string }[]>(
        h.call('GET', '/me/leave/applications', t.cookie),
      )
    ).filter((x) => x.id === id);
    // cancelled -> nothing spent; approved -> two days spent. Never a half-state.
    expect(net).toBe(final?.status === 'approved' ? -2 : 0);
    const bal = await h.ok<{ key: string; available: number }[]>(
      h.call('GET', '/me/leave/balance?year=2027', t.cookie),
    );
    expect(bal.find((b) => b.key === 'casual')?.available).toBe(
      final?.status === 'approved' ? 8 : 10,
    );
  });
});

describe('time and date edges', () => {
  it('a leap day counts; month ends, year ends, backdating and nonsense dates are handled', async () => {
    const ty = shared.ty as Record<string, string>;
    const t = await h.teacher(h.adminA);
    // 2028-02-28 is a Monday: Mon, Tue (leap day), Wed = 3 working days
    const leap = await h.ok<{ id: string }>(
      h.call(
        'POST',
        '/me/leave/applications',
        t.cookie,
        body(ty.casual as string, '2028-02-28', '2028-03-01'),
      ),
      201,
    );
    const apps = await h.ok<{ id: string; days: number }[]>(
      h.call('GET', '/me/leave/applications', t.cookie),
    );
    expect(apps.find((x) => x.id === leap.id)?.days).toBe(3);
    const bad = async (from: string, to: string, extra: object = {}) =>
      (
        await h.call(
          'POST',
          '/me/leave/applications',
          t.cookie,
          body(ty.casual as string, from, to, extra),
        )
      ).statusCode;
    expect(await bad('2027-12-30', '2028-01-03')).toBe(400); // two calendar years in one application
    expect(await bad('2027-03-10', '2027-03-09')).toBe(400); // last day before the first
    expect(await bad('2020-01-06', '2020-01-06')).toBe(400); // far in the past
    expect(await bad('2027-02-30', '2027-02-30')).toBe(400); // not a date
    expect(await bad('2029-02-29', '2029-02-29')).toBe(400); // not a leap year
    expect(await bad('2027-03-10', '2027-03-12', { halfDay: true })).toBe(400); // half day is a single day
    expect(await bad('2027-03-07', '2027-03-07')).toBe(400); // a Sunday: no working day
  });
});

describe('invalid transitions in exit and appraisals', () => {
  it('exit steps out of order are refused with their own codes', async () => {
    const hr = await hrUser();
    const t = await h.teacher(h.adminA);
    expect(code(await h.call('POST', `/hr/staff/${t.userId}/exit/complete`, hr.cookie, {}))).toBe(
      'HR_EXIT_NOT_STARTED',
    );
    expect(code(await h.call('POST', `/hr/staff/${t.userId}/exit/cancel`, hr.cookie, {}))).toBe(
      'HR_EXIT_NOT_STARTED',
    );
    expect(code(await h.call('POST', `/hr/staff/${t.userId}/rehire`, hr.cookie, {}))).toBe(
      'HR_NOT_REHIREABLE',
    );
    expect(
      (
        await h.call('POST', `/hr/staff/${uuidv4()}/exit`, hr.cookie, {
          kind: 'resignation',
          lastWorkingDay: day(2),
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await h.call('POST', `/hr/staff/${t.userId}/exit`, hr.cookie, {
          kind: 'banished',
          lastWorkingDay: day(2),
        })
      ).statusCode,
    ).toBe(400);
  });

  it('appraisals: out of order steps, double submit and a closed cycle are refused', async () => {
    const hr = await hrUser();
    const t = await h.teacher(h.adminA);
    const made = await h.ok<{ id: string }>(
      h.call('POST', '/appraisals/cycles', hr.cookie, {
        name: 'Order 2027',
        periodStart: '2027-01-01',
        periodEnd: '2027-12-31',
        criteria: [{ name: 'One', weightPercent: 100 }],
      }),
      201,
    );
    expect(
      (await h.call('POST', `/appraisals/cycles/${made.id}/close`, hr.cookie, {})).statusCode,
    ).toBeGreaterThanOrEqual(400);
    await h.ok(
      h.call('POST', `/appraisals/cycles/${made.id}/open`, hr.cookie, {
        staffUserIds: [t.userId],
        defaultReviewerUserId: hr.userId,
      }),
    );
    const d = await h.ok<{ appraisals: { id: string }[]; criteria: { id: string }[] }>(
      h.call('GET', `/appraisals/cycles/${made.id}`, hr.cookie),
    );
    const ap = d.appraisals[0]?.id as string;
    const k = d.criteria[0]?.id as string;
    // the reviewer cannot complete before the person has submitted
    expect(
      code(
        await h.call('PUT', `/appraisals/review/${ap}`, hr.cookie, {
          ratings: [{ criterionId: k, rating: 3 }],
          complete: true,
        }),
      ),
    ).toBeDefined();
    // incomplete self-assessment cannot be submitted
    expect(
      code(
        await h.call('PUT', `/me/appraisals/${ap}/self`, t.cookie, { ratings: [], submit: true }),
      ),
    ).toBe('APPRAISAL_INCOMPLETE');
    // a rating outside 1-5 and a criterion from nowhere
    expect(
      (
        await h.call('PUT', `/me/appraisals/${ap}/self`, t.cookie, {
          ratings: [{ criterionId: k, rating: 6 }],
          submit: false,
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await h.call('PUT', `/me/appraisals/${ap}/self`, t.cookie, {
          ratings: [{ criterionId: uuidv4(), rating: 3 }],
          submit: false,
        })
      ).statusCode,
    ).toBe(400);
    await h.ok(
      h.call('PUT', `/me/appraisals/${ap}/self`, t.cookie, {
        ratings: [{ criterionId: k, rating: 3 }],
        submit: true,
      }),
    );
    expect(
      code(
        await h.call('PUT', `/me/appraisals/${ap}/self`, t.cookie, {
          ratings: [{ criterionId: k, rating: 5 }],
          submit: true,
        }),
      ),
    ).toBe('APPRAISAL_CYCLE_STATE');
    await h.ok(
      h.call('PUT', `/appraisals/review/${ap}`, hr.cookie, {
        ratings: [{ criterionId: k, rating: 4 }],
        complete: true,
      }),
    );
    await h.ok(h.call('POST', `/appraisals/cycles/${made.id}/close`, hr.cookie, {}), 204);
    // locked for good, also straight in the database
    expect(
      code(
        await h.call('PUT', `/appraisals/review/${ap}`, hr.cookie, {
          ratings: [{ criterionId: k, rating: 1 }],
          complete: true,
        }),
      ),
    ).toBeDefined();
    await expect(
      h.db.withPlatform(P, (tx) =>
        tx.execute(sql`update appraisal_ratings set rating = 1 where appraisal_id = ${ap}::uuid`),
      ),
    ).rejects.toThrow();
    expect(
      (await h.call('DELETE', `/appraisals/cycles/${made.id}`, hr.cookie)).statusCode,
    ).toBeGreaterThanOrEqual(400);
  });
});

describe('hostile text and files', () => {
  const XSS = '<img src=x onerror=alert(1)><script>alert(2)</script>';
  const SQLI = "'); drop table leave_applications; --";

  it('markup and SQL in free text are stored as text, never run, and never break a page or a PDF', async () => {
    const ty = shared.ty as Record<string, string>;
    const hr = await hrUser();
    const t = await h.teacher(h.adminA);
    const app = await h.ok<{ id: string }>(
      h.call(
        'POST',
        '/me/leave/applications',
        t.cookie,
        body(ty.casual as string, day(43), day(43), { reason: XSS + SQLI }),
      ),
      201,
    );
    const mine = await h.ok<{ id: string; reason: string }[]>(
      h.call('GET', '/me/leave/applications', t.cookie),
    );
    expect(mine.find((x) => x.id === app.id)?.reason).toBe(XSS + SQLI);
    // the table is still there
    expect((await h.call('GET', '/leave/applications', hr.cookie)).statusCode).toBe(200);
    await h.ok(
      h.call('POST', `/leave/applications/${app.id}/decide`, hr.cookie, {
        decision: 'reject',
        note: XSS,
      }),
    );
    // emergency contact, document title, employment designation, exit reason: all plain text
    await h.ok(
      h.call('POST', `/hr/staff/${t.userId}/emergency-contacts`, hr.cookie, {
        name: XSS.slice(0, 90),
        relationship: SQLI.slice(0, 30),
        phone: '03001234567',
      }),
      201,
    );
    const doc = await upload(
      `/hr/staff/${t.userId}/documents?type=other&title=${encodeURIComponent(XSS)}&name=${encodeURIComponent('a<b>.png')}`,
      hr.cookie,
      PNG,
    );
    expect(doc.statusCode, doc.body).toBe(201);
    const profile = await h.ok<{ documents: { title: string }[] }>(
      h.call('GET', `/hr/staff/${t.userId}`, hr.cookie),
    );
    expect(profile.documents.map((x) => x.title)).toContain(XSS);
    // the file is served as a download of its sniffed type, never as a page
    const file = await h.call(
      'GET',
      `/hr/documents/${(doc.json() as { id: string }).id}/file`,
      hr.cookie,
    );
    expect(file.headers['content-type']).toMatch(/^image\/png/);
    expect(file.headers['content-disposition']).toContain('attachment');
    // search and filters are parameters, not SQL
    expect(
      (await h.call('GET', `/hr/staff?q=${encodeURIComponent("' or 1=1 --")}`, hr.cookie))
        .statusCode,
    ).toBe(200);
    expect(
      (
        await h.call(
          'GET',
          `/leave/applications?status=${encodeURIComponent("pending' or '1'='1")}`,
          hr.cookie,
        )
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await h.call(
          'GET',
          `/leave/applications?userId=${encodeURIComponent("x' or 1=1")}`,
          hr.cookie,
        )
      ).statusCode,
    ).toBe(400);
    expect((await h.call('GET', '/leave/applications?pageSize=100000', hr.cookie)).statusCode).toBe(
      400,
    );
    expect((await h.call('GET', '/leave/applications?page=-1', hr.cookie)).statusCode).toBe(400);
  });

  it('a letter carrying markup is issued as a real PDF', async () => {
    const hr = await hrUser();
    const t = await h.teacher(h.adminA);
    // the issuer edits the previewed text, so the markup goes into the title and the body
    const made = await h.call('POST', '/letters', hr.cookie, {
      userId: t.userId,
      templateKey: 'warning',
      title: `Notice ${XSS}`,
      body: `Dear teacher,\n${XSS}\n${SQLI}\nRef {{serial}}`,
    });
    expect(made.statusCode, made.body).toBe(201);
    const pdf = await h.call(
      'GET',
      `/letters/${(made.json() as { id: string }).id}/pdf`,
      hr.cookie,
    );
    expect(pdf.statusCode).toBe(200);
    expect(Buffer.from(pdf.rawPayload).subarray(0, 4).toString()).toBe('%PDF');
  });

  it('documents that are not pictures or PDFs are refused, whatever they are called', async () => {
    const hr = await hrUser();
    const t = await h.teacher(h.adminA);
    const url = (n: string) => `/hr/staff/${t.userId}/documents?type=other&title=x&name=${n}`;
    for (const [name, bytes] of [
      ['page.png', Buffer.from('<html><script>alert(1)</script></html>')],
      ['logo.png', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>')],
      ['run.pdf', Buffer.from('MZ\x90\x00\x03')],
      ['empty.png', Buffer.alloc(0)],
    ] as const) {
      expect((await upload(url(name), hr.cookie, bytes)).statusCode, name).toBe(415);
    }
    // the leave certificate upload judges bytes too, and only for staff
    expect(
      (await upload('/me/leave/documents?name=x.png', t.cookie, Buffer.from('<script>')))
        .statusCode,
    ).toBe(415);
    const kid = await h.student(h.adminA);
    const kidCookie = await h.signIn(
      { school: h.A.slug, username: kid.username },
      kid.tempPassword,
    );
    expect((await upload('/me/leave/documents?name=x.png', kidCookie, PNG)).statusCode).toBe(403);
  });
});

describe('another organization', () => {
  it('cannot use, change or read this organization’s HR records, leave types or appraisals', async () => {
    const ty = shared.ty as Record<string, string>;
    const t = shared.t1 as { userId: string; cookie: string };
    const adminB = h.adminB;
    for (const [m, url, b] of [
      ['PUT', `/hr/staff/${t.userId}/employment`, { status: 'probation' }],
      ['POST', `/hr/staff/${t.userId}/exit`, { kind: 'resignation', lastWorkingDay: day(2) }],
      [
        'POST',
        `/hr/staff/${t.userId}/emergency-contacts`,
        { name: 'X', relationship: 'Y', phone: '03001234567' },
      ],
      [
        'POST',
        '/leave/adjustments',
        { userId: t.userId, leaveTypeId: ty.casual, year: 2027, days: 5, note: 'cross tenant' },
      ],
      ['GET', `/leave/balances/${t.userId}`, undefined],
      [
        'PUT',
        `/leave/types/${ty.casual}`,
        { name: 'Hijacked', paid: true, carryForwardMax: 0, halfDayAllowed: false },
      ],
      ['POST', `/leave/types/${ty.casual}/archive`, {}],
    ] as const) {
      const r = await h.call(m, url, adminB, b);
      expect([403, 404], `${m} ${url} -> ${r.statusCode}`).toContain(r.statusCode);
    }
    // B's own type id cannot be used in A's application, and A's cannot be used in B's
    await h.ok(h.call('POST', '/leave/types/standard', adminB, {}));
    const bTypes = await h.ok<{ id: string }[]>(h.call('GET', '/leave/types', adminB));
    const r = await h.call(
      'POST',
      '/me/leave/applications',
      t.cookie,
      body(bTypes[0]?.id as string, day(50), day(50)),
    );
    expect(r.statusCode).toBe(400);
    // and B's list never includes A's data
    const listB = await h.ok<{ items: unknown[] }>(
      h.call('GET', '/leave/applications?pageSize=100', adminB),
    );
    expect(JSON.stringify(listB)).not.toContain(shared.appId as string);
  });
});

describe('another campus (last: it gives the organization a second campus)', () => {
  it('a South-only approver cannot read, decide, cancel or adjust anything of Main’s people', async () => {
    const t = shared.t1 as { userId: string; cookie: string };
    const south = await addCampus(h.db, h.A, 'South Adversarial');
    const sa = await addMember(h.db, h.A, 'south-adv', ['leave:approve', 'hr:read', 'people:read']);
    await h.db.withPlatform(P, (tx) =>
      tx.execute(
        sql`update membership_roles set campus_id = ${south}::uuid where membership_id = ${sa.membershipId}::uuid`,
      ),
    );
    const cookie = (await h.login({ email: sa.email, password: PASSWORD })).cookie;
    const appId = shared.appId as string;
    expect([403, 404]).toContain(
      (await h.call('POST', `/leave/applications/${appId}/decide`, cookie, { decision: 'approve' }))
        .statusCode,
    );
    expect([403, 404]).toContain(
      (await h.call('POST', `/leave/applications/${appId}/cancel`, cookie, {})).statusCode,
    );
    expect([403, 404]).toContain(
      (await h.call('GET', `/leave/balances/${t.userId}`, cookie)).statusCode,
    );
    expect([403, 404]).toContain((await h.call('GET', `/hr/staff/${t.userId}`, cookie)).statusCode);
    const calendar = await h.call('GET', '/leave/calendar?from=2027-03-01&to=2027-03-31', cookie);
    expect(JSON.stringify(calendar.json())).not.toContain(t.userId);
    const dir = await h.ok<{ items: { userId: string }[] }>(
      h.call('GET', '/hr/staff?pageSize=100', cookie),
    );
    expect(dir.items.some((x) => x.userId === t.userId)).toBe(false);
  });
});
