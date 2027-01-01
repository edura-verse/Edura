import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ALL_CAMPUSES } from '../src/platform/db/db.js';
import { addCampus, addMember, PASSWORD } from './fixtures.js';
import { harness, uniq } from './harness.js';
import { startMockS3 } from './mock-s3.js';

// biome-ignore lint/suspicious/noExplicitAny: JSON from the API under test, asserted field by field
type Json = any;

type H = Awaited<ReturnType<typeof harness>>;
let h: H;
let mock: Awaited<ReturnType<typeof startMockS3>>;
let south: string;
let main: { cookie: string; userId: string };
let southOfficer: { cookie: string; userId: string };
let teacher: { cookie: string };

const P = { actor: 'test-suite', action: 'test.fixture', reason: 'fixture' };
const ORIGIN = { origin: 'http://localhost:3000' };
const phoneOf = () => `0300${String(1_000_000 + Math.floor(Math.random() * 8_999_999))}`;
const bform = () =>
  `${String(10000 + Math.floor(Math.random() * 89999))}-${String(1000000 + Math.floor(Math.random() * 8999999))}-1`;
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(120, 7),
]);
const code = (r: { json(): unknown }) => (r.json() as { code?: string }).code;

const body = (over: Record<string, unknown> = {}) => ({
  childName: `Child ${uniq()}`,
  source: 'Walk-in',
  guardianName: 'Guardian Person',
  guardianPhone: phoneOf(),
  ...over,
});
/** Creates an enquiry as `cookie` (campusId only matters for the org-level owner). */
async function mk(cookie: string, over: Record<string, unknown> = {}, campusId?: string) {
  const r = await h.call('POST', '/admissions/enquiries', cookie, { ...body(over), campusId });
  expect(r.statusCode, r.body).toBe(201);
  return r.json() as { id: string; ref: string; duplicates: number; replay: boolean };
}
const get = async (cookie: string, id: string) =>
  (await h.ok(h.call('GET', `/admissions/enquiries/${id}`, cookie))) as Record<string, Json>;
const stages = async (cookie: string) =>
  ((await h.ok(h.call('GET', '/admissions/settings', cookie))) as Json).stages as {
    id: string;
    key: string;
    kind: string;
    name: string;
  }[];
const stageId = async (key: string) =>
  (await stages(h.adminA)).find((s) => s.key === key)?.id as string;
/** A follow-up cannot be set in the past; one becomes overdue with time, so move it there directly. */
const overdue = (id: string, day: string) =>
  h.db.withPlatform(P, (tx) =>
    tx.execute(sql`update enquiries set next_follow_up_on = ${day}::date where id = ${id}::uuid`),
  );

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
  south = await addCampus(h.db, h.A, 'South Campus');
  const scoped = async (
    label: string,
    campusId: string,
    perms: Parameters<typeof addMember>[3],
  ) => {
    const m = await addMember(h.db, h.A, label, perms);
    await h.db.withPlatform(P, (tx) =>
      tx.execute(
        sql`update membership_roles set campus_id = ${campusId}::uuid where membership_id = ${m.membershipId}::uuid`,
      ),
    );
    return { ...m, cookie: (await h.login({ email: m.email, password: PASSWORD })).cookie };
  };
  main = await scoped('main-officer', h.A.campusId, [
    'admissions:read',
    'admissions:manage',
    'academics:read',
  ]);
  southOfficer = await scoped('south-officer', south, [
    'admissions:read',
    'admissions:manage',
    'academics:read',
  ]);
  const t = await addMember(h.db, h.A, 'a-teacher', ['assessments:read', 'courses:read']);
  teacher = { cookie: (await h.login({ email: t.email, password: PASSWORD })).cookie };
}, 240_000);
afterAll(async () => {
  await h.close();
  await mock.close();
});

describe('access: feature, permission, sign-in', () => {
  it('needs a session, the admissions permission and a plan that includes it', async () => {
    expect(
      (await h.app.inject({ method: 'GET', url: '/v1/admissions/enquiries', headers: ORIGIN }))
        .statusCode,
    ).toBe(401);
    const t = await h.call('GET', '/admissions/enquiries', teacher.cookie);
    expect(t.statusCode).toBe(403);
    for (const [m, u] of [
      ['GET', '/admissions/dashboard'],
      ['GET', '/admissions/pipeline'],
      ['GET', '/admissions/follow-ups'],
      ['GET', '/admissions/review'],
      ['GET', '/admissions/settings'],
      ['GET', '/admissions/officers'],
    ] as const)
      expect((await h.call(m, u, teacher.cookie)).statusCode, u).toBe(403);
    expect((await h.call('POST', '/admissions/enquiries', teacher.cookie, body())).statusCode).toBe(
      403,
    );
  });

  it('a Basic plan is refused with PLAN_FEATURE_NOT_INCLUDED', async () => {
    const { seedTenant } = await import('./fixtures.js');
    const basic = await seedTenant(h.db, 'basic', { plan: 'basic' });
    const owner = (await h.login({ email: basic.ownerEmail, password: PASSWORD })).cookie;
    const r = await h.call('GET', '/admissions/enquiries', owner);
    expect(r.statusCode).toBe(403);
    expect(code(r)).toBe('PLAN_FEATURE_NOT_INCLUDED');
  });
});

describe('settings and stages', () => {
  it('seeds the default stages and sources on first use', async () => {
    const s = (await h.ok(h.call('GET', '/admissions/settings', main.cookie))) as Json;
    expect(s.stages.map((x: { key: string }) => x.key)).toEqual([
      'new',
      'contacted',
      'visit',
      'application',
      'assessment',
      'approved',
      'enrolled',
      'rejected',
      'withdrawn',
    ]);
    expect(s.sources).toContain('Walk-in');
    expect(s.decisionApproval).toBe(false);
    expect(s.publicFormEnabled).toBe(false);
  });

  it('control settings need settings:manage, which an officer does not hold', async () => {
    for (const patch of [
      { decisionApproval: true },
      { publicFormEnabled: true },
      { sources: ['A'] },
    ]) {
      expect((await h.call('PUT', '/admissions/settings', main.cookie, patch)).statusCode).toBe(
        403,
      );
    }
    expect(
      (await h.call('POST', '/admissions/stages', main.cookie, { name: 'X Stage', kind: 'open' }))
        .statusCode,
    ).toBe(403);
    await h.ok(
      h.call('PUT', '/admissions/settings', h.adminA, {
        sources: [
          'Walk-in',
          'Phone call',
          'Website form',
          'Referral',
          'Social media',
          'Event',
          'Other',
          'School fair',
        ],
      }),
      200,
    );
    const s = (await h.ok(h.call('GET', '/admissions/settings', main.cookie))) as Json;
    expect(s.sources).toContain('School fair');
  });

  it('creates, renames, reorders and archives stages with guard rails', async () => {
    const created = (await h.ok(
      h.call('POST', '/admissions/stages', h.adminA, { name: 'Interview', kind: 'open' }),
      201,
    )) as { id: string };
    await h.ok(
      h.call('PATCH', `/admissions/stages/${created.id}`, h.adminA, { name: 'Parent interview' }),
      200,
    );
    let list = await stages(h.adminA);
    expect(list.find((x) => x.id === created.id)?.name).toBe('Parent interview');
    const ids = list.map((x) => x.id);
    const reordered = [created.id, ...ids.filter((x) => x !== created.id)];
    await h.ok(h.call('PUT', '/admissions/stages/order', h.adminA, { ids: reordered }), 200);
    list = await stages(h.adminA);
    expect(list[0]?.id).toBe(created.id);
    // a list that leaves one out is refused
    expect(
      (await h.call('PUT', '/admissions/stages/order', h.adminA, { ids: reordered.slice(1) }))
        .statusCode,
    ).toBe(400);
    // the only "approved" stage cannot be archived
    const approved = list.find((x) => x.kind === 'approved')?.id;
    const r = await h.call('DELETE', `/admissions/stages/${approved}`, h.adminA);
    expect(r.statusCode).toBe(409);
    expect(code(r)).toBe('ADMISSIONS_STAGE_IN_USE');
    // an unused open stage can
    expect((await h.call('DELETE', `/admissions/stages/${created.id}`, h.adminA)).statusCode).toBe(
      204,
    );
  });
});

describe('enquiries', () => {
  it('validates, stores the phone and B-form sealed, and is idempotent', async () => {
    expect(
      (await h.call('POST', '/admissions/enquiries', main.cookie, body({ guardianPhone: '12345' })))
        .statusCode,
    ).toBe(400);
    expect(
      (await h.call('POST', '/admissions/enquiries', main.cookie, body({ bForm: '123' })))
        .statusCode,
    ).toBe(400);
    expect(
      (
        await h.call(
          'POST',
          '/admissions/enquiries',
          main.cookie,
          body({ dateOfBirth: '2999-01-01' }),
        )
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await h.call(
          'POST',
          '/admissions/enquiries',
          main.cookie,
          body({ source: 'Carrier pigeon' }),
        )
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await h.call(
          'POST',
          '/admissions/enquiries',
          main.cookie,
          body({ guardianEmail: 'not-an-email' }),
        )
      ).statusCode,
    ).toBe(400);

    const key = crypto.randomUUID();
    const b = bform();
    const phone = phoneOf();
    const first = await mk(main.cookie, {
      bForm: b,
      guardianPhone: phone,
      idempotencyKey: key,
      dateOfBirth: '2018-05-01',
      gender: 'female',
      note: 'Met at the fair',
    });
    const again = await mk(main.cookie, { bForm: b, guardianPhone: phone, idempotencyKey: key });
    expect(again.id).toBe(first.id);
    expect(again.replay).toBe(true);

    const d = await get(main.cookie, first.id);
    expect(d.ref).toMatch(/^ENQ-[0-9A-F]{6}$/);
    expect(d.guardianPhone).toBe(`+92${phone.slice(-10)}`);
    expect(d.bForm).toBe(b);
    expect(d.stageName).toBe('New enquiry');
    expect(d.activities.map((x: { kind: string }) => x.kind)).toEqual(['note', 'created']);

    const raw = (
      await h.db.withPlatform(P, (tx) =>
        tx.execute<{ guardian_phone: string; b_form: string; guardian_phone_hash: string }>(
          sql`select guardian_phone, b_form, guardian_phone_hash from enquiries where id = ${first.id}`,
        ),
      )
    ).rows[0];
    expect(raw?.guardian_phone).toMatch(/^v1\./);
    expect(raw?.b_form).toMatch(/^v1\./);
    expect(raw?.guardian_phone).not.toContain(phone.slice(-7));
    expect(raw?.guardian_phone_hash).toMatch(/^[0-9a-f]{64}$/);
    const rows = (
      await h.db.withPlatform(P, (tx) =>
        tx.execute<{ n: number }>(
          sql`select count(*)::int as n from enquiries where idempotency_key = ${key}`,
        ),
      )
    ).rows;
    expect(rows[0]?.n).toBe(1);
  });

  it('lists with search, filters, sort and pages; export escapes formulas', async () => {
    const tag = `Zed${uniq()}`;
    for (let i = 0; i < 3; i++)
      await mk(main.cookie, {
        childName: `${tag} Kid${i}`,
        source: i === 0 ? 'Referral' : 'Walk-in',
      });
    const evil = await mk(main.cookie, { childName: `=HYPERLINK("http://x")${tag}` });
    const list = (await h.ok(
      h.call(
        'GET',
        `/admissions/enquiries?q=${tag}&sort=name&dir=asc&pageSize=2&page=1`,
        main.cookie,
      ),
    )) as Json;
    expect(list.total).toBe(4);
    expect(list.rows).toHaveLength(2);
    const p2 = (await h.ok(
      h.call(
        'GET',
        `/admissions/enquiries?q=${tag}&sort=name&dir=asc&pageSize=2&page=2`,
        main.cookie,
      ),
    )) as Json;
    expect(p2.rows).toHaveLength(2);
    const ref = (await h.ok(
      h.call('GET', `/admissions/enquiries?source=Referral&q=${tag}`, main.cookie),
    )) as Json;
    expect(ref.total).toBe(1);
    // ENQ reference search
    const byRef = (await h.ok(
      h.call('GET', `/admissions/enquiries?q=${evil.ref}`, main.cookie),
    )) as Json;
    expect(byRef.rows.map((x: { id: string }) => x.id)).toContain(evil.id);
    // SQL meta-characters are only text
    const odd = await h.call(
      'GET',
      `/admissions/enquiries?q=${encodeURIComponent("'; drop table enquiries; --%_")}`,
      main.cookie,
    );
    expect(odd.statusCode).toBe(200);
    expect((odd.json() as Json).total).toBe(0);
    expect(
      (await h.call('GET', '/admissions/enquiries?pageSize=500', main.cookie)).statusCode,
    ).toBe(400);
    expect(
      (await h.call('GET', '/admissions/enquiries?sort=password', main.cookie)).statusCode,
    ).toBe(400);

    const csv = await h.call('GET', `/admissions/enquiries/export?q=${tag}`, main.cookie);
    expect(csv.statusCode).toBe(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.body).toContain(`'=HYPERLINK`);
    expect(csv.body.split('\n')[0]).toContain('Guardian phone');
    expect(csv.body).not.toMatch(/(^|,)=HYPERLINK/m);
  });

  it('edits fields, rejects bad owners, and records a follow-up in the timeline', async () => {
    const e = await mk(main.cookie);
    await h.ok(
      h.call('PATCH', `/admissions/enquiries/${e.id}`, main.cookie, {
        desiredClass: 'Grade 4',
        guardianEmail: 'Fam@Example.test',
        nextFollowUpOn: '2030-01-15',
      }),
      200,
    );
    const d = await get(main.cookie, e.id);
    expect(d.desiredClass).toBe('Grade 4');
    expect(d.guardianEmail).toBe('fam@example.test');
    expect(d.nextFollowUpOn).toBe('2030-01-15');
    expect(d.activities[0].kind).toBe('follow_up');
    const ownerOk = await h.call('PATCH', `/admissions/enquiries/${e.id}`, main.cookie, {
      ownerUserId: h.A.ownerUserId,
    });
    expect(ownerOk.statusCode).toBe(200); // the owner holds admissions:manage, so is a valid officer
    const notOfficer = await h.call('PATCH', `/admissions/enquiries/${e.id}`, main.cookie, {
      ownerUserId: crypto.randomUUID(),
    });
    expect(notOfficer.statusCode).toBe(400);
    const officers = (await h.ok(h.call('GET', '/admissions/officers', main.cookie))) as {
      userId: string;
    }[];
    expect(officers.map((o) => o.userId)).toContain(main.userId);
    expect(officers.map((o) => o.userId)).not.toContain(southOfficer.userId); // other campus
  });

  it('finds duplicates by B-form or by phone + name + date of birth, and merges', async () => {
    const b = bform();
    const phone = phoneOf();
    const a1 = await mk(main.cookie, {
      childName: 'Hira Khan',
      dateOfBirth: '2017-03-03',
      guardianPhone: phone,
      bForm: b,
    });
    const a2 = await mk(main.cookie, {
      childName: '  hira   KHAN ',
      dateOfBirth: '2017-03-03',
      guardianPhone: phone,
      guardianEmail: 'hira.parent@example.test',
    });
    expect(a2.duplicates).toBe(1);
    const sib = await mk(main.cookie, {
      childName: 'Hira Khan',
      dateOfBirth: '2019-04-04',
      guardianPhone: phone,
    });
    expect(sib.duplicates).toBe(0); // same family, different child
    const byB = await mk(main.cookie, { childName: 'Somebody Else', bForm: b });
    expect(byB.duplicates).toBe(1);
    const d = await get(main.cookie, a2.id);
    expect(d.duplicates.map((x: { id: string }) => x.id)).toEqual([a1.id]);
    expect(d.duplicates[0].reason).toBe('phone_name_dob');

    // documents and assessments move with a merge; blanks are filled from the merged one
    await h.ok(
      h.call('POST', `/admissions/enquiries/${a2.id}/assessments`, main.cookie, {
        heldOn: '2030-02-02',
        result: 'pass',
        scores: [{ subject: 'Maths', score: 8, outOf: 10 }],
      }),
      201,
    );
    expect(
      (await h.call('POST', `/admissions/enquiries/${a2.id}/merge`, main.cookie, { intoId: a2.id }))
        .statusCode,
    ).toBe(400);
    await h.ok(
      h.call('POST', `/admissions/enquiries/${a2.id}/merge`, main.cookie, { intoId: a1.id }),
      204,
    );
    const target = await get(main.cookie, a1.id);
    expect(target.guardianEmail).toBe('hira.parent@example.test');
    expect(target.assessments).toHaveLength(1);
    expect(target.mergedFrom.map((x: { id: string }) => x.id)).toEqual([a2.id]);
    expect(target.activities[0].kind).toBe('merge');
    const merged = await get(main.cookie, a2.id);
    expect(merged.merged).toBe(true);
    const listed = (await h.ok(
      h.call('GET', `/admissions/enquiries?view=all&q=${a2.ref}`, main.cookie),
    )) as Json;
    expect(listed.rows).toHaveLength(0); // hidden from lists
    // a merged enquiry is history: nothing changes on it, and it cannot be merged again
    const r = await h.call('PATCH', `/admissions/enquiries/${a2.id}`, main.cookie, {
      desiredClass: 'x',
    });
    expect(r.statusCode).toBe(409);
    expect(code(r)).toBe('ADMISSIONS_CLOSED');
    expect(
      (await h.call('POST', `/admissions/enquiries/${a2.id}/merge`, main.cookie, { intoId: a1.id }))
        .statusCode,
    ).toBe(409);
  });

  it('moves between stages, keeps history, and refuses to skip a decision', async () => {
    const e = await mk(main.cookie);
    const contacted = await stageId('contacted');
    await h.ok(
      h.call('POST', `/admissions/enquiries/${e.id}/stage`, main.cookie, {
        stageId: contacted,
        note: 'Phoned',
      }),
      204,
    );
    const d = await get(main.cookie, e.id);
    expect(d.stageName).toBe('Contacted');
    expect(d.activities[0]).toMatchObject({
      kind: 'stage_change',
      fromStage: 'New enquiry',
      toStage: 'Contacted',
      body: 'Phoned',
    });
    for (const key of ['approved', 'rejected', 'enrolled']) {
      const r = await h.call('POST', `/admissions/enquiries/${e.id}/stage`, main.cookie, {
        stageId: await stageId(key),
      });
      expect(r.statusCode, key).toBe(400);
    }
    await h.ok(
      h.call('POST', `/admissions/enquiries/${e.id}/stage`, main.cookie, {
        stageId: await stageId('withdrawn'),
      }),
      204,
    );
    await h.ok(
      h.call('POST', `/admissions/enquiries/${e.id}/stage`, main.cookie, {
        stageId: await stageId('new'),
      }),
      204,
    );
    expect((await get(main.cookie, e.id)).stageName).toBe('New enquiry');
  });

  it('refuses a date of birth no child could have, and a follow-up in the past', async () => {
    const day = (years: number, days = 0) => {
      const d = new Date();
      d.setUTCFullYear(d.getUTCFullYear() - years);
      d.setUTCDate(d.getUTCDate() - days);
      return d.toISOString().slice(0, 10);
    };
    for (const over of [
      { dateOfBirth: day(0, 8) },
      { dateOfBirth: day(30) },
      { nextFollowUpOn: day(0, 3) },
    ]) {
      const r = await h.call('POST', '/admissions/enquiries', main.cookie, body(over));
      expect(r.statusCode, JSON.stringify(over)).toBe(400);
      expect((r.json() as Json).detail[0].path).toBe(Object.keys(over)[0]);
    }
    const e = await mk(main.cookie, { dateOfBirth: day(6) });
    const patch = (over: Record<string, unknown>) =>
      h.call('PATCH', `/admissions/enquiries/${e.id}`, main.cookie, over);
    expect((await patch({ dateOfBirth: day(0, 8) })).statusCode).toBe(400);
    expect((await patch({ nextFollowUpOn: day(0, 3) })).statusCode).toBe(400);
    // A follow-up that has become overdue does not stop other changes that resend it.
    await overdue(e.id, day(0, 30));
    expect((await patch({ desiredClass: 'Grade 1', nextFollowUpOn: day(0, 30) })).statusCode).toBe(
      200,
    );
    await h.ok(
      h.call('POST', `/admissions/enquiries/${e.id}/activities`, main.cookie, {
        kind: 'note',
        body: 'Still overdue',
        nextFollowUpOn: day(0, 30),
      }),
      204,
    );
  });

  it('logs calls and notes and finds follow-ups due', async () => {
    const e = await mk(main.cookie);
    const f = await mk(main.cookie, { nextFollowUpOn: '2099-01-01' });
    await h.ok(
      h.call('POST', `/admissions/enquiries/${e.id}/activities`, main.cookie, {
        kind: 'call',
        body: 'Spoke to mother',
        nextFollowUpOn: '2098-01-02',
      }),
      204,
    );
    await overdue(e.id, '2020-01-02');
    expect(
      (await get(main.cookie, e.id)).activities.map((x: { kind: string }) => x.kind).slice(0, 2),
    ).toEqual(['follow_up', 'call']);
    const over = (await h.ok(
      h.call('GET', '/admissions/enquiries?followUp=overdue&owner=me', main.cookie),
    )) as Json;
    expect(over.rows.map((x: { id: string }) => x.id)).toContain(e.id);
    expect(over.rows.map((x: { id: string }) => x.id)).not.toContain(f.id);
    expect(over.rows.find((x: { id: string }) => x.id === e.id).overdue).toBe(true);
    const cal = (await h.ok(
      h.call('GET', '/admissions/follow-ups?from=2020-01-01&to=2020-01-07', main.cookie),
    )) as Json;
    expect(cal.days).toContainEqual({ date: '2020-01-02', count: 1 });
    expect(
      (
        await h.call('POST', `/admissions/enquiries/${e.id}/activities`, main.cookie, {
          kind: 'stage_change',
          body: 'x',
        })
      ).statusCode,
    ).toBe(400);
  });

  it('history rows cannot be edited or deleted by the application, even by SQL', async () => {
    const e = await mk(main.cookie);
    for (const stmt of [
      sql`update enquiry_activities set body = 'tampered' where enquiry_id = ${e.id}`,
      sql`delete from enquiry_activities where enquiry_id = ${e.id}`,
    ])
      await expect(
        h.db.withTenant({ tenantId: h.A.institutionId, campus: ALL_CAMPUSES }, (tx) =>
          tx.execute(stmt),
        ),
      ).rejects.toMatchObject({ cause: { code: '42501' } }); // insufficient_privilege
  });
});

describe('assessments and documents', () => {
  it('records scores, computes the percentage in basis points, and validates', async () => {
    const e = await mk(main.cookie);
    expect(
      (
        await h.call('POST', `/admissions/enquiries/${e.id}/assessments`, main.cookie, {
          heldOn: '2030-02-02',
          result: 'pass',
          scores: [{ subject: 'Maths', score: 11, outOf: 10 }],
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await h.call('POST', `/admissions/enquiries/${e.id}/assessments`, main.cookie, {
          heldOn: '2030-02-30',
          result: 'pass',
        })
      ).statusCode,
    ).toBe(400);
    const a = (await h.ok(
      h.call('POST', `/admissions/enquiries/${e.id}/assessments`, main.cookie, {
        heldOn: '2030-02-02',
        result: 'waitlist',
        notes: 'Shy but bright',
        scores: [
          { subject: 'Maths', score: 17, outOf: 20 },
          { subject: 'English', score: 12, outOf: 20 },
        ],
      }),
      201,
    )) as { id: string };
    let d = await get(main.cookie, e.id);
    expect(d.assessments[0].percentBps).toBe(7250); // 29/40 = 72.50%
    await h.ok(
      h.call('PUT', `/admissions/assessments/${a.id}`, main.cookie, {
        heldOn: '2030-02-02',
        result: 'pass',
        scores: [{ subject: 'Maths', score: 1, outOf: 3 }],
      }),
      200,
    );
    d = await get(main.cookie, e.id);
    expect(d.assessments[0]).toMatchObject({ result: 'pass', percentBps: 3333 });
    await h.ok(h.call('DELETE', `/admissions/assessments/${a.id}`, main.cookie), 204);
    expect((await get(main.cookie, e.id)).assessments).toHaveLength(0);
  });

  it('stores scans privately: images and PDFs only, readable only through admissions', async () => {
    const e = await mk(main.cookie);
    const up = (b: Buffer, name = 'bform.png') =>
      h.app.inject({
        method: 'POST',
        url: `/v1/admissions/enquiries/${e.id}/documents?type=b_form&name=${encodeURIComponent(name)}`,
        headers: { cookie: main.cookie, ...ORIGIN, 'content-type': 'application/octet-stream' },
        payload: b,
      });
    const bad = await up(Buffer.from('<script>alert(1)</script>'), 'x.html');
    expect(bad.statusCode).toBe(415);
    const audio = await up(Buffer.concat([Buffer.from('ID3'), Buffer.alloc(40)]), 'x.mp3');
    expect(audio.statusCode).toBe(415);
    const ok = await up(PNG);
    expect(ok.statusCode, ok.body).toBe(201);
    const docId = (ok.json() as { id: string }).id;
    const d = await get(main.cookie, e.id);
    expect(d.documents).toHaveLength(1);
    expect(d.documents[0]).toMatchObject({ docType: 'b_form', kind: 'image', name: 'bform.png' });
    const dl = await h.call('GET', `/admissions/documents/${docId}`, main.cookie);
    expect(dl.statusCode).toBe(200);
    expect(dl.rawPayload.equals(PNG)).toBe(true);
    expect(dl.headers['content-disposition']).toContain('attachment');
    expect(dl.headers['x-content-type-options']).toBe('nosniff');
    // a teacher (assessments:read) cannot read it, and neither can the general Files route
    expect((await h.call('GET', `/admissions/documents/${docId}`, teacher.cookie)).statusCode).toBe(
      403,
    );
    expect((await h.call('GET', `/files/${docId}`, teacher.cookie)).statusCode).toBe(404);
    // the south officer cannot see it by id
    expect(
      (await h.call('GET', `/admissions/documents/${docId}`, southOfficer.cookie)).statusCode,
    ).toBe(404);
    expect(
      (await h.call('DELETE', `/admissions/documents/${docId}`, southOfficer.cookie)).statusCode,
    ).toBe(404);
    await h.ok(h.call('DELETE', `/admissions/documents/${docId}`, main.cookie), 204);
    expect((await get(main.cookie, e.id)).documents).toHaveLength(0);
    expect((await h.call('GET', `/admissions/documents/${docId}`, main.cookie)).statusCode).toBe(
      404,
    );
  });
});

describe('decision', () => {
  it('approves or rejects at once when decision approval is off; a reason is needed to reject', async () => {
    const e = await mk(main.cookie);
    expect(
      (
        await h.call('POST', `/admissions/enquiries/${e.id}/decision`, main.cookie, {
          decision: 'reject',
        })
      ).statusCode,
    ).toBe(400);
    const r = (await h.ok(
      h.call('POST', `/admissions/enquiries/${e.id}/decision`, main.cookie, {
        decision: 'reject',
        note: 'No seats',
      }),
      201,
    )) as Json;
    expect(r.status).toBe('decided');
    let d = await get(main.cookie, e.id);
    expect(d).toMatchObject({
      stageName: 'Not offered',
      decision: 'rejected',
      decisionNote: 'No seats',
    });
    // decided already: reopen first, and only when asked to in so many words
    const silent = await h.call('POST', `/admissions/enquiries/${e.id}/stage`, main.cookie, {
      stageId: await stageId('new'),
    });
    expect(silent.statusCode).toBe(409);
    expect(code(silent)).toBe('ADMISSIONS_REOPEN_REQUIRED');
    expect((await get(main.cookie, e.id)).decision).toBe('rejected');
    expect(
      (
        await h.call('POST', `/admissions/enquiries/${e.id}/decision`, main.cookie, {
          decision: 'approve',
        })
      ).statusCode,
    ).toBe(400);
    await h.ok(
      h.call('POST', `/admissions/enquiries/${e.id}/stage`, main.cookie, {
        stageId: await stageId('new'),
        note: 'A seat opened',
        reopen: true,
      }),
      204,
    );
    d = await get(main.cookie, e.id);
    expect(d.decision).toBeNull();
    expect(d.activities.map((x: Json) => x.body)).toContain('Refusal cancelled: A seat opened');
    await h.ok(
      h.call('POST', `/admissions/enquiries/${e.id}/decision`, main.cookie, {
        decision: 'approve',
      }),
      201,
    );
    expect((await get(main.cookie, e.id)).decision).toBe('approved');
    expect(await pendingFor(e.id)).toBeUndefined(); // approval off: nothing was asked
  });

  // The approval request for an enquiry, as the owner (a different person) sees it in the queue.
  // List rows carry the summary ("Admit <child> ..."), not the subject id, so match on the name.
  const pendingFor = async (enquiryId: string) => {
    const name = ((await get(h.adminA, enquiryId)) as Json).childName as string;
    return (
      (
        (await h.ok(
          h.call(
            'GET',
            `/approvals?view=queue&kind=admission_decision&q=${encodeURIComponent(name)}`,
            h.adminA,
          ),
        )) as Json
      ).items as Json[]
    )[0];
  };

  it('with decision approval on, only proposes: another person decides through Approvals', async () => {
    await h.ok(h.call('PUT', '/admissions/settings', h.adminA, { decisionApproval: true }), 200);
    try {
      const e = await mk(main.cookie, { desiredClass: 'Grade 2' });
      const r = (await h.ok(
        h.call('POST', `/admissions/enquiries/${e.id}/decision`, main.cookie, {
          decision: 'approve',
          note: 'Strong test',
        }),
        201,
      )) as Json;
      expect(r.status).toBe('pending_approval');
      const req = await pendingFor(e.id);
      expect(req).toMatchObject({ kind: 'admission_decision', status: 'pending' });
      let d = await get(main.cookie, e.id);
      expect(d).toMatchObject({
        stageName: 'New enquiry',
        proposedDecision: 'approve',
        decision: null,
      });
      // nothing else can happen while it waits
      expect(
        (
          await h.call('POST', `/admissions/enquiries/${e.id}/decision`, main.cookie, {
            decision: 'reject',
            note: 'x',
          })
        ).statusCode,
      ).toBe(409);
      const mv = await h.call('POST', `/admissions/enquiries/${e.id}/stage`, main.cookie, {
        stageId: await stageId('contacted'),
      });
      expect(mv.statusCode).toBe(409);
      expect(code(mv)).toBe('ADMISSIONS_DECISION_PENDING');
      const enrolNow = await h.call('POST', `/admissions/enquiries/${e.id}/enrol`, main.cookie, {
        idempotencyKey: crypto.randomUUID(),
        student: {
          name: 'A B',
          username: `ab.${uniq()}`,
          guardian: { name: 'G P', email: `g${uniq()}@example.test`, phone: '0300 1112223' },
        },
      });
      expect(enrolNow.statusCode).toBe(409);

      // The proposer cannot approve their own proposal, even holding the permission.
      const own = await h.call('POST', `/approvals/${req.id}/approve`, main.cookie, {});
      expect(own.statusCode).toBeGreaterThanOrEqual(400);
      expect(code(own)).toBe('APPROVAL_OWN_REQUEST');
      expect((await get(main.cookie, e.id)).decision).toBeNull();

      // Another person approves: the enquiry is decided in the same transaction.
      await h.ok(h.call('POST', `/approvals/${req.id}/approve`, h.adminA, {}), 200);
      d = await get(main.cookie, e.id);
      expect(d).toMatchObject({
        stageName: 'Approved',
        decision: 'approved',
        proposedDecision: null,
        decisionNote: 'Strong test',
      });

      // a rejected proposal leaves the enquiry where it was
      const f = await mk(main.cookie);
      await h.ok(
        h.call('POST', `/admissions/enquiries/${f.id}/decision`, main.cookie, {
          decision: 'approve',
        }),
        201,
      );
      const fr = await pendingFor(f.id);
      await h.ok(
        h.call('POST', `/approvals/${fr.id}/reject`, h.adminA, { reason: 'Not yet' }),
        200,
      );
      d = await get(main.cookie, f.id);
      expect(d).toMatchObject({ stageName: 'New enquiry', proposedDecision: null, decision: null });
      expect(d.activities[0].body).toContain('was not approved: Not yet');

      // a cancelled proposal is withdrawn, and the enquiry can be decided again
      const g = await mk(main.cookie);
      await h.ok(
        h.call('POST', `/admissions/enquiries/${g.id}/decision`, main.cookie, {
          decision: 'reject',
          note: 'No seat',
        }),
        201,
      );
      const gr = await pendingFor(g.id);
      await h.ok(
        h.call('POST', `/approvals/${gr.id}/cancel`, main.cookie, { note: 'Changed my mind' }),
        200,
      );
      d = await get(main.cookie, g.id);
      expect(d).toMatchObject({ stageName: 'New enquiry', proposedDecision: null, decision: null });
      expect(d.activities[0].body).toContain('was withdrawn: Changed my mind');
      await h.ok(
        h.call('POST', `/admissions/enquiries/${g.id}/decision`, main.cookie, {
          decision: 'approve',
        }),
        201,
      );
      expect(await pendingFor(g.id)).toBeDefined();
    } finally {
      await h.ok(h.call('PUT', '/admissions/settings', h.adminA, { decisionApproval: false }), 200);
    }
  });

  it('lists the application review queue', async () => {
    const e = await mk(main.cookie);
    await h.ok(
      h.call('POST', `/admissions/enquiries/${e.id}/assessments`, main.cookie, {
        heldOn: '2030-02-02',
        result: 'pass',
        scores: [{ subject: 'Maths', score: 9, outOf: 10 }],
      }),
      201,
    );
    const q = (await h.ok(h.call('GET', '/admissions/review', main.cookie))) as Json[];
    const row = q.find((x) => x.id === e.id);
    expect(row).toMatchObject({ assessmentResult: 'pass', assessmentPercentBps: 9000 });
  });
});

describe('enrol', () => {
  const studentBody = (
    name: string,
    guardianEmail: string,
    extra: Record<string, unknown> = {},
  ) => ({
    name,
    username: `kid.${uniq()}`,
    guardian: { name: 'Guardian Person', email: guardianEmail, phone: '0300 7654321' },
    ...extra,
  });
  const approve = async (cookie: string, id: string) =>
    h.ok(
      h.call('POST', `/admissions/enquiries/${id}/decision`, cookie, { decision: 'approve' }),
      201,
    );
  const countStudents = async (name: string) =>
    (
      await h.db.withPlatform(P, (tx) =>
        tx.execute<{ n: number }>(
          sql`select count(*)::int as n from users u join students s on s.user_id = u.id where u.display_name = ${name}`,
        ),
      )
    ).rows[0]?.n;

  it('an enquiry that is not approved cannot be enrolled', async () => {
    const e = await mk(main.cookie);
    const r = await h.call('POST', `/admissions/enquiries/${e.id}/enrol`, main.cookie, {
      idempotencyKey: crypto.randomUUID(),
      student: studentBody('Not Approved', `g${uniq()}@example.test`),
    });
    expect(r.statusCode).toBe(409);
    expect(code(r)).toBe('ADMISSIONS_NOT_APPROVED');
  });

  it('enquiry -> follow-up -> assessment -> approve -> enrol makes exactly one student and one guardian', async () => {
    const name = `Aisha ${uniq()}`;
    const email = `aisha.parent.${uniq()}@example.test`;
    const e = await mk(main.cookie, {
      childName: name,
      dateOfBirth: '2016-09-09',
      gender: 'female',
      desiredClass: 'Grade 3',
      guardianEmail: email,
      guardianName: 'Mrs Parent',
    });
    await h.ok(
      h.call('POST', `/admissions/enquiries/${e.id}/activities`, main.cookie, {
        kind: 'call',
        body: 'Called',
        nextFollowUpOn: '2030-03-01',
      }),
      204,
    );
    await h.ok(
      h.call('POST', `/admissions/enquiries/${e.id}/assessments`, main.cookie, {
        heldOn: '2030-03-02',
        result: 'pass',
        scores: [{ subject: 'English', score: 18, outOf: 20 }],
      }),
      201,
    );
    await approve(main.cookie, e.id);

    const draft = (await h.ok(
      h.call('GET', `/admissions/enquiries/${e.id}/enrol-draft`, main.cookie),
    )) as Json;
    expect(draft).toMatchObject({
      student: { name },
      guardian: { name: 'Mrs Parent', email },
      desiredClass: 'Grade 3',
      alreadyEnrolled: false,
    });

    const key = crypto.randomUUID();
    const r = (await h.ok(
      h.call('POST', `/admissions/enquiries/${e.id}/enrol`, main.cookie, {
        idempotencyKey: key,
        student: studentBody(name, email),
      }),
      201,
    )) as Json;
    expect(r.replay).toBe(false);
    expect(r.tempPassword).toBeTruthy();
    expect(r.guardian).toMatchObject({ email, existing: false });

    expect(await countStudents(name)).toBe(1);
    const g = (
      await h.db.withPlatform(P, (tx) =>
        tx.execute<{ n: number }>(sql`select count(*)::int as n from users where email = ${email}`),
      )
    ).rows[0]?.n;
    expect(g).toBe(1);
    const st = (
      await h.db.withPlatform(P, (tx) =>
        tx.execute<{
          status: string;
          gender: string;
          date_of_birth: string;
          campus_id: string;
        }>(sql`
        select m.status, s.gender, s.date_of_birth::text, s.campus_id from students s
        join memberships m on m.user_id = s.user_id and m.institution_id = s.institution_id where s.user_id = ${r.studentUserId}`),
      )
    ).rows[0];
    expect(st).toMatchObject({
      status: 'pending_payment',
      gender: 'female',
      date_of_birth: '2016-09-09',
      campus_id: h.A.campusId,
    });

    const d = await get(main.cookie, e.id);
    expect(d).toMatchObject({
      stageName: 'Enrolled',
      studentId: r.studentUserId,
      studentName: name,
    });
    expect(d.activities[0].kind).toBe('enrolled');

    // a repeat of the same click answers from the first result; a different click is refused
    const replay = (await h.ok(
      h.call('POST', `/admissions/enquiries/${e.id}/enrol`, main.cookie, {
        idempotencyKey: key,
        student: studentBody(name, email),
      }),
      201,
    )) as Json;
    expect(replay).toMatchObject({ replay: true, studentUserId: r.studentUserId });
    const other = await h.call('POST', `/admissions/enquiries/${e.id}/enrol`, main.cookie, {
      idempotencyKey: crypto.randomUUID(),
      student: studentBody(name, email),
    });
    expect(other.statusCode).toBe(409);
    expect(code(other)).toBe('ADMISSIONS_ALREADY_ENROLLED');
    expect(await countStudents(name)).toBe(1);
    // enrolled is final
    expect(
      (await h.call('PATCH', `/admissions/enquiries/${e.id}`, main.cookie, { desiredClass: 'x' }))
        .statusCode,
    ).toBe(409);
  });

  it('two clicks at once create one student (same key) or one student and a refusal (different keys)', async () => {
    const name = `Parallel ${uniq()}`;
    const email = `par.${uniq()}@example.test`;
    const e = await mk(main.cookie, { childName: name });
    await approve(main.cookie, e.id);
    const key = crypto.randomUUID();
    const same = await Promise.all(
      Array.from({ length: 5 }, () =>
        h.call('POST', `/admissions/enquiries/${e.id}/enrol`, main.cookie, {
          idempotencyKey: key,
          student: studentBody(name, email, { username: `par.${key.slice(0, 8)}` }),
        }),
      ),
    );
    expect(same.map((x) => x.statusCode)).toEqual([201, 201, 201, 201, 201]);
    expect(same.filter((x) => (x.json() as Json).replay === false)).toHaveLength(1);
    expect(await countStudents(name)).toBe(1);

    const name2 = `Parallel2 ${uniq()}`;
    const e2 = await mk(main.cookie, { childName: name2 });
    await approve(main.cookie, e2.id);
    const diff = await Promise.all(
      Array.from({ length: 4 }, (_, i) =>
        h.call('POST', `/admissions/enquiries/${e2.id}/enrol`, main.cookie, {
          idempotencyKey: crypto.randomUUID(),
          student: studentBody(name2, `p2.${uniq()}@example.test`, {
            username: `p2.${uniq()}${i}`,
          }),
        }),
      ),
    );
    expect(diff.filter((x) => x.statusCode === 201)).toHaveLength(1);
    expect(diff.filter((x) => x.statusCode === 409)).toHaveLength(3);
    expect(await countStudents(name2)).toBe(1);
  });

  it('reuses the guardian when the email matches (a sibling)', async () => {
    const email = `siblings.${uniq()}@example.test`;
    const n1 = `Sib One ${uniq()}`;
    const n2 = `Sib Two ${uniq()}`;
    const e1 = await mk(main.cookie, { childName: n1 });
    const e2 = await mk(main.cookie, { childName: n2 });
    await approve(main.cookie, e1.id);
    await approve(main.cookie, e2.id);
    const a = (await h.ok(
      h.call('POST', `/admissions/enquiries/${e1.id}/enrol`, main.cookie, {
        idempotencyKey: crypto.randomUUID(),
        student: studentBody(n1, email),
      }),
      201,
    )) as Json;
    const b = (await h.ok(
      h.call('POST', `/admissions/enquiries/${e2.id}/enrol`, main.cookie, {
        idempotencyKey: crypto.randomUUID(),
        student: studentBody(n2, email),
      }),
      201,
    )) as Json;
    expect(a.guardian.existing).toBe(false);
    expect(b.guardian.existing).toBe(true);
    const links = (
      await h.db.withPlatform(P, (tx) =>
        tx.execute<{ n: number; g: number }>(
          sql`select count(*)::int as n, count(distinct guardian_user_id)::int as g from guardian_links where student_user_id in (${a.studentUserId}, ${b.studentUserId})`,
        ),
      )
    ).rows[0];
    expect(links).toEqual({ n: 2, g: 1 });
  });

  it('a failed enrolment (taken username) leaves the enquiry approved and creates nothing', async () => {
    const name = `Fails ${uniq()}`;
    const e = await mk(main.cookie, { childName: name });
    await approve(main.cookie, e.id);
    const username = `taken.${uniq()}`;
    const first = await mk(main.cookie);
    await approve(main.cookie, first.id);
    await h.ok(
      h.call('POST', `/admissions/enquiries/${first.id}/enrol`, main.cookie, {
        idempotencyKey: crypto.randomUUID(),
        student: studentBody('Someone', `x${uniq()}@example.test`, { username }),
      }),
      201,
    );
    const r = await h.call('POST', `/admissions/enquiries/${e.id}/enrol`, main.cookie, {
      idempotencyKey: crypto.randomUUID(),
      student: studentBody(name, `y${uniq()}@example.test`, { username }),
    });
    expect(r.statusCode).toBe(409);
    expect(await countStudents(name)).toBe(0);
    expect((await get(main.cookie, e.id)).stageName).toBe('Approved');
  });
});

describe('campus scoping', () => {
  it('an officer at one campus cannot see or touch another campus enquiry, by id or by list', async () => {
    const e = await mk(main.cookie); // Main campus
    const s = await mk(southOfficer.cookie); // South campus
    const id = e.id;
    for (const [m, u, b] of [
      ['GET', `/admissions/enquiries/${id}`, undefined],
      ['PATCH', `/admissions/enquiries/${id}`, { desiredClass: 'x' }],
      ['POST', `/admissions/enquiries/${id}/stage`, { stageId: await stageId('contacted') }],
      ['POST', `/admissions/enquiries/${id}/activities`, { kind: 'note', body: 'x' }],
      ['POST', `/admissions/enquiries/${id}/decision`, { decision: 'approve' }],
      ['POST', `/admissions/enquiries/${id}/merge`, { intoId: s.id }],
      ['POST', `/admissions/enquiries/${id}/assessments`, { heldOn: '2030-01-01', result: 'pass' }],
      ['GET', `/admissions/enquiries/${id}/enrol-draft`, undefined],
      [
        'POST',
        `/admissions/enquiries/${id}/enrol`,
        {
          idempotencyKey: crypto.randomUUID(),
          student: {
            name: 'Xx Yy',
            username: `x.${uniq()}`,
            guardian: { name: 'G P', email: `g${uniq()}@example.test`, phone: '0300 1112223' },
          },
        },
      ],
    ] as const) {
      const r = await h.call(m, u, southOfficer.cookie, b);
      expect(r.statusCode, `${m} ${u}`).toBe(404);
    }
    // merging toward another campus's row is refused the same way
    expect(
      (
        await h.call('POST', `/admissions/enquiries/${s.id}/merge`, southOfficer.cookie, {
          intoId: id,
        })
      ).statusCode,
    ).toBe(404);
    const southList = (await h.ok(
      h.call('GET', '/admissions/enquiries?view=all&pageSize=100', southOfficer.cookie),
    )) as Json;
    expect(southList.rows.map((x: { id: string }) => x.id)).toContain(s.id);
    expect(southList.rows.map((x: { id: string }) => x.id)).not.toContain(id);
    // a campus filter cannot widen the view
    const wide = (await h.ok(
      h.call('GET', `/admissions/enquiries?view=all&campus=${h.A.campusId}`, southOfficer.cookie),
    )) as Json;
    expect(wide.total).toBe(0);
    // raw SQL as the application role scoped to South sees no Main row
    const n = await h.db.withTenant(
      { tenantId: h.A.institutionId, campus: { campusId: south } },
      async (tx) =>
        (
          await tx.execute<{ n: number }>(
            sql`select count(*)::int as n from enquiries where id = ${id}`,
          )
        ).rows[0]?.n,
    );
    expect(n).toBe(0);
    // the pipeline and dashboard only count their own campus
    const pipe = (await h.ok(h.call('GET', '/admissions/pipeline', southOfficer.cookie))) as Json;
    const ids = pipe.stages.flatMap((st: Json) => st.cards.map((c: { id: string }) => c.id));
    expect(ids).toContain(s.id);
    expect(ids).not.toContain(id);
    // the org-level owner sees both and can enrol into the enquiry's own campus
    const all = (await h.ok(
      h.call('GET', '/admissions/enquiries?view=all&pageSize=100', h.adminA),
    )) as Json;
    expect(all.rows.map((x: { id: string }) => x.id)).toEqual(expect.arrayContaining([id, s.id]));
  });

  it('an enquiry made by an org-level owner for South enrols the student into South', async () => {
    const name = `South Kid ${uniq()}`;
    const e = await mk(h.adminA, { childName: name }, south);
    expect((await get(h.adminA, e.id)).campusId).toBe(south);
    await h.ok(
      h.call('POST', `/admissions/enquiries/${e.id}/decision`, h.adminA, { decision: 'approve' }),
      201,
    );
    const r = (await h.ok(
      h.call('POST', `/admissions/enquiries/${e.id}/enrol`, h.adminA, {
        idempotencyKey: crypto.randomUUID(),
        student: {
          name,
          username: `s.${uniq()}`,
          guardian: { name: 'G P', email: `g${uniq()}@example.test`, phone: '0300 1112223' },
        },
      }),
      201,
    )) as Json;
    const campus = (
      await h.db.withPlatform(P, (tx) =>
        tx.execute<{ campus_id: string }>(
          sql`select campus_id from students where user_id = ${r.studentUserId}`,
        ),
      )
    ).rows[0]?.campus_id;
    expect(campus).toBe(south);
  });
});

describe('reports', () => {
  it('the dashboard counts what exists and converts in basis points', async () => {
    const d = (await h.ok(h.call('GET', '/admissions/dashboard', h.adminA))) as Json;
    expect(d.totals.enquiries).toBeGreaterThan(5);
    expect(d.totals.enrolled).toBeGreaterThan(0);
    expect(d.totals.conversionBps).toBe(
      Math.round((d.totals.enrolled * 10000) / d.totals.enquiries),
    );
    expect(d.trend).toHaveLength(12);
    expect(d.byCampus.map((c: { name: string }) => c.name)).toEqual(
      expect.arrayContaining(['South Campus']),
    );
    expect(
      d.bySource.find((s: { source: string }) => s.source === 'Walk-in').total,
    ).toBeGreaterThan(0);
    expect(d.officers.length).toBeGreaterThan(0);
    expect(d.byStage.reduce((n: number, s: { count: number }) => n + s.count, 0)).toBe(
      d.totals.enquiries,
    );
    const south1 = (await h.ok(
      h.call('GET', `/admissions/dashboard?campus=${south}`, h.adminA),
    )) as Json;
    expect(south1.totals.enquiries).toBeLessThan(d.totals.enquiries);
    expect(
      (await h.call('GET', '/admissions/dashboard?from=2026-13-01', h.adminA)).statusCode,
    ).toBe(400);
  });
});

describe('audit', () => {
  it('writes an audit row for the changes made above', async () => {
    const actions = (
      await h.db.withPlatform(P, (tx) =>
        tx.execute<{ action: string }>(
          sql`select distinct action from audit_log where institution_id = ${h.A.institutionId} and action like 'admissions.%'`,
        ),
      )
    ).rows.map((r) => r.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        'admissions.enquiry_created',
        'admissions.enquiry_updated',
        'admissions.stage_changed',
        'admissions.enquiry_merged',
        'admissions.assessment_saved',
        'admissions.document_added',
        'admissions.enquiry_approved',
        'admissions.enquiry_rejected',
        'admissions.decision_proposed',
        'admissions.enquiry_enrolled',
        'admissions.settings_changed',
        'admissions.stage_created',
        'admissions.exported',
      ]),
    );
  });
});
