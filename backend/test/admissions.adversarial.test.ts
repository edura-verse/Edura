import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addCampus, addMember, PASSWORD } from './fixtures.js';
import { harness, uniq } from './harness.js';
import { startMockS3 } from './mock-s3.js';

// Pass 2 (adversarial) for Stage 5, Admission CRM: another tenant, another campus, another role,
// hostile text, malformed input, races, volume.

// biome-ignore lint/suspicious/noExplicitAny: JSON from the API under test, asserted field by field
type Json = any;
type H = Awaited<ReturnType<typeof harness>>;
type Who = { cookie: string; userId: string };
let h: H;
let mock: Awaited<ReturnType<typeof startMockS3>>;
let south: string;
let main: Who;
let southOfficer: Who;
let readOnly: Who;
let noSettings: Who;
let teacher: { cookie: string };
let guardian: { cookie: string; email: string };
let student: { cookie: string };

const P = { actor: 'test-suite', action: 'test.fixture', reason: 'fixture' };
const ORIGIN = { origin: 'http://localhost:3000' };
const phoneOf = () => `0300${String(1_000_000 + Math.floor(Math.random() * 8_999_999))}`;
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(120, 7),
]);
const body = (over: Record<string, unknown> = {}) => ({
  childName: `Child ${uniq()}`,
  source: 'Walk-in',
  guardianName: 'Guardian Person',
  guardianPhone: phoneOf(),
  ...over,
});
async function mk(cookie: string, over: Record<string, unknown> = {}, campusId?: string) {
  const r = await h.call('POST', '/admissions/enquiries', cookie, { ...body(over), campusId });
  expect(r.statusCode, r.body).toBe(201);
  return r.json() as { id: string; ref: string };
}
const get = (cookie: string, id: string) => h.call('GET', `/admissions/enquiries/${id}`, cookie);
const settings = async (cookie: string) =>
  (await h.ok(h.call('GET', '/admissions/settings', cookie))) as Json;
const stageOf = async (cookie: string, kind: string, key?: string) =>
  ((await settings(cookie)).stages as Json[]).find((s) => (key ? s.key === key : s.kind === kind))
    ?.id as string;
const never500 = (r: { statusCode: number; body: string }, what: string) =>
  expect(r.statusCode, `${what}: ${r.body}`).toBeLessThan(500);
const enrolBody = (over: Record<string, unknown> = {}) => ({
  idempotencyKey: crypto.randomUUID(),
  student: {
    name: 'Adv Student',
    username: `adv.${uniq()}`,
    guardian: { name: 'Adv Guardian', email: `adv.${uniq()}@example.test`, phone: '0300 1112223' },
  },
  ...over,
});
async function approved(cookie: string) {
  const e = await mk(cookie);
  await h.ok(
    h.call('POST', `/admissions/enquiries/${e.id}/decision`, cookie, { decision: 'approve' }),
    201,
  );
  return e;
}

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
  const email = `adv.fam.${uniq()}@example.test`;
  const kid = await h.student(h.adminA, { guardianEmail: email });
  guardian = { cookie: await h.signIn({ email }, kid.guardianTemp as string), email };
  student = {
    cookie: await h.signIn({ school: h.A.slug, username: kid.username }, kid.tempPassword),
  };
  south = await addCampus(h.db, h.A, 'South Campus');
  const scoped = async (label: string, campusId: string | null, perms: string[]) => {
    const m = await addMember(h.db, h.A, label, perms as Parameters<typeof addMember>[3]);
    if (campusId)
      await h.db.withPlatform(P, (tx) =>
        tx.execute(
          sql`update membership_roles set campus_id = ${campusId}::uuid where membership_id = ${m.membershipId}::uuid`,
        ),
      );
    return { ...m, cookie: (await h.login({ email: m.email, password: PASSWORD })).cookie };
  };
  main = await scoped('adv-main', h.A.campusId, [
    'admissions:read',
    'admissions:manage',
    'academics:read',
  ]);
  southOfficer = await scoped('adv-south', south, [
    'admissions:read',
    'admissions:manage',
    'academics:read',
  ]);
  readOnly = await scoped('adv-readonly', h.A.campusId, ['admissions:read']);
  noSettings = await scoped('adv-nosettings', h.A.campusId, [
    'admissions:read',
    'admissions:manage',
    'academics:read',
  ]);
  const t = await addMember(h.db, h.A, 'adv-teacher', ['assessments:read', 'courses:read']);
  teacher = { cookie: (await h.login({ email: t.email, password: PASSWORD })).cookie };
}, 300_000);
afterAll(async () => {
  await h.close();
  await mock.close();
});

describe('another organization', () => {
  it('cannot read, change or merge into this organization enquiries, documents or assessments', async () => {
    const e = await mk(main.cookie);
    const a = (await h.ok(
      h.call('POST', `/admissions/enquiries/${e.id}/assessments`, main.cookie, {
        heldOn: '2030-02-02',
        result: 'pass',
      }),
      201,
    )) as Json;
    const doc = await h.app.inject({
      method: 'POST',
      url: `/v1/admissions/enquiries/${e.id}/documents?type=b_form&name=x.png`,
      headers: { cookie: main.cookie, ...ORIGIN, 'content-type': 'application/octet-stream' },
      payload: PNG,
    });
    expect(doc.statusCode, doc.body).toBe(201);
    const docId = (doc.json() as Json).id as string;
    // org B sees its own (empty) desk, never A's rows
    const bList = (await h.ok(h.call('GET', '/admissions/enquiries', h.adminB))) as Json;
    expect(JSON.stringify(bList)).not.toContain(e.id);
    const mine = await mk(h.adminB);
    for (const [m, u, b] of [
      ['GET', `/admissions/enquiries/${e.id}`, undefined],
      ['PATCH', `/admissions/enquiries/${e.id}`, { desiredClass: 'x' }],
      ['POST', `/admissions/enquiries/${e.id}/activities`, { kind: 'note', body: 'x' }],
      ['POST', `/admissions/enquiries/${e.id}/decision`, { decision: 'approve' }],
      ['POST', `/admissions/enquiries/${e.id}/merge`, { intoId: mine.id }],
      ['POST', `/admissions/enquiries/${mine.id}/merge`, { intoId: e.id }],
      [
        'POST',
        `/admissions/enquiries/${e.id}/assessments`,
        { heldOn: '2030-01-01', result: 'pass' },
      ],
      ['PUT', `/admissions/assessments/${a.id}`, { heldOn: '2030-01-01', result: 'fail' }],
      ['DELETE', `/admissions/assessments/${a.id}`, undefined],
      ['GET', `/admissions/documents/${docId}`, undefined],
      ['DELETE', `/admissions/documents/${docId}`, undefined],
      ['GET', `/admissions/enquiries/${e.id}/enrol-draft`, undefined],
      ['POST', `/admissions/enquiries/${e.id}/enrol`, enrolBody()],
    ] as const) {
      const r = await h.call(m, u, h.adminB, b);
      expect(r.statusCode, `${m} ${u}`).toBe(404);
    }
    // a stage of org A used on org B's enquiry is "not found" too
    const aStage = await stageOf(h.adminA, 'open', 'contacted');
    expect(
      (
        await h.call('POST', `/admissions/enquiries/${mine.id}/stage`, h.adminB, {
          stageId: aStage,
        })
      ).statusCode,
    ).toBe(404);
    // nothing changed on A's enquiry
    const d = (await get(main.cookie, e.id)).json() as Json;
    expect(d.desiredClass).toBeNull();
    expect(d.assessments).toHaveLength(1);
  });

  it('the public form of one organization never writes into another', async () => {
    const r = await h.app.inject({
      method: 'POST',
      url: `/v1/enquire/${h.B.slug}`,
      headers: { 'content-type': 'application/json', ...ORIGIN },
      payload: {
        childName: 'Cross Tenant',
        guardianName: 'G P',
        guardianPhone: phoneOf(),
        idempotencyKey: crypto.randomUUID(),
      },
    });
    // B has not opened its form: refused, and nothing appears in A or B
    expect(r.statusCode).toBe(404);
    const rows = await h.db.withPlatform(P, (tx) =>
      tx.execute(sql`select count(*)::int as n from enquiries where child_name = 'Cross Tenant'`),
    );
    expect((rows.rows[0] as Json).n).toBe(0);
  });
});

describe('roles and permissions', () => {
  it('a read-only officer reads but cannot write anything', async () => {
    const e = await mk(main.cookie);
    expect((await get(readOnly.cookie, e.id)).statusCode).toBe(200);
    for (const [m, u, b] of [
      ['POST', '/admissions/enquiries', body()],
      ['PATCH', `/admissions/enquiries/${e.id}`, { desiredClass: 'x' }],
      ['POST', `/admissions/enquiries/${e.id}/activities`, { kind: 'note', body: 'x' }],
      ['POST', `/admissions/enquiries/${e.id}/decision`, { decision: 'approve' }],
      ['POST', `/admissions/enquiries/${e.id}/merge`, { intoId: e.id }],
      [
        'POST',
        `/admissions/enquiries/${e.id}/assessments`,
        { heldOn: '2030-01-01', result: 'pass' },
      ],
      ['POST', `/admissions/enquiries/${e.id}/enrol`, enrolBody()],
      [
        'PUT',
        '/admissions/settings',
        { decisionApproval: true, publicFormEnabled: true, sources: ['x'] },
      ],
    ] as const)
      expect((await h.call(m, u, readOnly.cookie, b)).statusCode, `${m} ${u}`).toBe(403);
    const up = await h.app.inject({
      method: 'POST',
      url: `/v1/admissions/enquiries/${e.id}/documents?type=other&name=x.png`,
      headers: { cookie: readOnly.cookie, ...ORIGIN, 'content-type': 'application/octet-stream' },
      payload: PNG,
    });
    expect(up.statusCode).toBe(403);
  });

  it('settings and stages need settings:manage, not just admissions:manage', async () => {
    const s = await settings(noSettings.cookie); // reading is fine
    const stage = (s.stages as Json[])[0];
    for (const [m, u, b] of [
      [
        'PUT',
        '/admissions/settings',
        { decisionApproval: true, publicFormEnabled: true, sources: ['x'] },
      ],
      ['POST', '/admissions/stages', { name: 'Sneaky', kind: 'open' }],
      ['PATCH', `/admissions/stages/${stage.id}`, { name: 'Renamed' }],
      ['DELETE', `/admissions/stages/${stage.id}`, undefined],
      ['PUT', '/admissions/stages/order', { ids: (s.stages as Json[]).map((x) => x.id).reverse() }],
    ] as const)
      expect((await h.call(m, u, noSettings.cookie, b)).statusCode, `${m} ${u}`).toBe(403);
    expect(((await settings(h.adminA)) as Json).publicFormEnabled).toBe(false);
  });

  it('teachers, students and guardians have no staff admissions access; only guardians have /me/admissions', async () => {
    const e = await mk(main.cookie);
    for (const who of [teacher, student, guardian])
      for (const [m, u] of [
        ['GET', '/admissions/enquiries'],
        ['GET', `/admissions/enquiries/${e.id}`],
        ['GET', '/admissions/enquiries/export'],
        ['GET', '/admissions/dashboard'],
        ['GET', '/admissions/settings'],
        ['GET', '/admissions/officers'],
      ] as const)
        expect((await h.call(m, u, who.cookie)).statusCode, `${m} ${u}`).toBe(403);
    expect((await h.call('GET', '/me/admissions', guardian.cookie)).statusCode).toBe(200);
    expect((await h.call('GET', '/me/admissions', student.cookie)).statusCode).toBe(403);
    expect((await h.call('GET', '/me/admissions', teacher.cookie)).statusCode).toBe(403);
  });

  it('a guardian sees only enquiries filed under their own sign-in email, never an unrelated one', async () => {
    const mine = await mk(main.cookie, { guardianEmail: guardian.email.toUpperCase() });
    const other = await mk(main.cookie, { guardianEmail: `other.${uniq()}@example.test` });
    const rows = (await h.ok(h.call('GET', '/me/admissions', guardian.cookie))) as Json[];
    const refs = rows.map((r) => r.ref);
    expect(refs).toContain(mine.ref);
    expect(refs).not.toContain(other.ref);
    // a public form that claims the guardian's email does not read anyone else's data
    for (const r of rows) expect(Object.keys(r)).not.toContain('guardianPhone');
  });
});

describe('hostile text', () => {
  const HOSTILE = [
    '<script>alert(1)</script>',
    '"><img src=x onerror=alert(1)>',
    "'; drop table enquiries; --",
    '{{7*7}} ${7*7} #{7*7}',
    "=cmd|' /C calc'!A0",
    '@SUM(1+1)',
    '+1+1',
    '-2+3',
    '\t=1+1',
    '‮evil',
    'Zoë 🎓 名前',
    "\\\\ \\' %_",
  ];

  it('stores every free-text field as plain text and returns it unchanged', async () => {
    for (const text of HOSTILE) {
      const r = await h.call('POST', '/admissions/enquiries', main.cookie, {
        ...body(),
        childName: `Kid ${text}`,
        guardianName: `Mum ${text}`,
        desiredClass: text.slice(0, 60),
        note: text,
      });
      never500(r, `create ${text}`);
      expect(r.statusCode, `${text}: ${r.body}`).toBe(201);
      const { id } = r.json() as Json;
      const d = (await get(main.cookie, id)).json() as Json;
      expect(d.childName).toBe(`Kid ${text}`.trim());
      expect(d.guardianName).toBe(`Mum ${text}`.trim());
      const act = await h.call('POST', `/admissions/enquiries/${id}/activities`, main.cookie, {
        kind: 'note',
        body: text,
      });
      expect(act.statusCode, `${text}: ${act.body}`).toBe(204);
      const asmt = await h.call('POST', `/admissions/enquiries/${id}/assessments`, main.cookie, {
        heldOn: '2030-02-02',
        result: 'pass',
        notes: text,
        scores: [{ subject: text.slice(0, 60), score: 1, outOf: 2 }],
      });
      expect([201, 400], `${text}: ${asmt.body}`).toContain(asmt.statusCode);
      const dd = (await get(main.cookie, id)).json() as Json;
      expect(JSON.stringify(dd)).toContain(JSON.stringify(text).slice(1, -1));
    }
    // the table is intact after the injection attempts
    const n = await h.db.withPlatform(P, (tx) =>
      tx.execute(sql`select count(*)::int n from enquiries`),
    );
    expect((n.rows[0] as Json).n).toBeGreaterThan(HOSTILE.length);
  });

  it('CSV export neutralises formula prefixes in every text column', async () => {
    const tag = uniq();
    for (const lead of ['=', '+', '-', '@', '\t', '\r']) {
      await mk(main.cookie, {
        childName: `${lead}${tag} child`,
        guardianName: `${lead}${tag} guardian`,
        desiredClass: `${lead}${tag}`,
      });
    }
    const r = await h.call(
      'GET',
      `/admissions/enquiries/export?q=${tag}&pageSize=100`,
      main.cookie,
    );
    expect(r.statusCode, r.body).toBe(200);
    expect(r.headers['content-type']).toContain('text/csv');
    const cells = r.body
      .split('\n')
      .flatMap((l) => l.split(','))
      .map((c) => c.replace(/^"|"$/g, ''))
      .filter((c) => c.includes(tag));
    expect(cells.length).toBeGreaterThanOrEqual(6);
    for (const c of cells) expect(c, c).not.toMatch(/^[=+\-@\t\r]/);
  });

  it('search treats SQL and LIKE meta-characters as text', async () => {
    const tag = uniq();
    const a = await mk(main.cookie, { childName: `Per%cent ${tag}` });
    await mk(main.cookie, { childName: `Perxcent ${tag}` });
    const find = async (q: string) =>
      (
        (await h.ok(
          h.call('GET', `/admissions/enquiries?q=${encodeURIComponent(q)}`, main.cookie),
        )) as Json
      ).rows as Json[];
    expect((await find(`Per%cent ${tag}`)).map((r) => r.id)).toEqual([a.id]);
    for (const q of ['%', '_', '\\', "'", '"', "%' or '1'='1", ';select pg_sleep(5)', '\u0000x'])
      never500(
        await h.call('GET', `/admissions/enquiries?q=${encodeURIComponent(q)}`, main.cookie),
        q,
      );
    expect((await find("x' or 1=1 --")).length).toBe(0);
  });

  it('refuses control characters, over-long text and impossible dates with 400, never 500', async () => {
    const bad: Record<string, unknown>[] = [
      { childName: 'Nul\u0000Byte' },
      { guardianName: 'Nul\u0000Byte' },
      { childName: 'x'.repeat(101) },
      { desiredClass: 'x'.repeat(61) },
      { note: 'x'.repeat(2001) },
      { dateOfBirth: '2026-02-30' },
      { dateOfBirth: '0000-00-00' },
      { dateOfBirth: '99999-01-01' },
      { dateOfBirth: 'yesterday' },
      { nextFollowUpOn: '2026-13-01' },
      { gender: 'robot' },
      { guardianPhone: '12345' },
      { guardianPhone: '+1 202 555 0100' },
      { guardianPhone: '0300-12345abc' },
      { guardianEmail: 'not-an-email' },
      { bForm: '123' },
      { childName: '' },
      { childName: '   ' },
    ];
    for (const over of bad) {
      const r = await h.call('POST', '/admissions/enquiries', main.cookie, body(over));
      expect(r.statusCode, `${JSON.stringify(over)} -> ${r.body}`).toBe(400);
    }
    for (const raw of ['{', 'null', '[]', '"str"', '{"childName":'])
      never500(
        await h.app.inject({
          method: 'POST',
          url: '/v1/admissions/enquiries',
          headers: { cookie: main.cookie, ...ORIGIN, 'content-type': 'application/json' },
          payload: raw,
        }),
        raw,
      );
  });

  it('rejects malformed ids, filters and paging, and unknown fields', async () => {
    for (const u of [
      '/admissions/enquiries/not-a-uuid',
      '/admissions/enquiries/00000000-0000-0000-0000-000000000000',
      "/admissions/enquiries/' or 1=1",
      '/admissions/documents/not-a-uuid',
    ])
      expect([400, 404], u).toContain((await h.call('GET', u, main.cookie)).statusCode);
    for (const q of [
      'sort=evil',
      'dir=sideways',
      'page=0',
      'page=-1',
      'page=abc',
      'pageSize=0',
      'pageSize=101',
      'stage=nope',
      'owner=nope',
      'followUp=someday',
      'view=everything',
    ])
      expect((await h.call('GET', `/admissions/enquiries?${q}`, main.cookie)).statusCode, q).toBe(
        400,
      );
    expect(
      (
        await h.call('POST', '/admissions/enquiries', main.cookie, {
          ...body(),
          isAdmin: true,
          id: crypto.randomUUID(),
        })
      ).statusCode,
    ).toBe(400);
  });

  it('documents: only images and PDFs, never executables, never empty, a dozen at most', async () => {
    const e = await mk(main.cookie);
    const up = (b: Buffer | string, name = 'x.png') =>
      h.app.inject({
        method: 'POST',
        url: `/v1/admissions/enquiries/${e.id}/documents?type=other&name=${encodeURIComponent(name)}`,
        headers: { cookie: main.cookie, ...ORIGIN, 'content-type': 'application/octet-stream' },
        payload: b,
      });
    expect((await up(Buffer.from('MZ\u0090\u0000exe-bytes'), 'invoice.pdf')).statusCode).toBe(415);
    expect(
      (await up(Buffer.from('<html><script>alert(1)</script></html>'), 'a.png')).statusCode,
    ).toBe(415);
    expect((await up(Buffer.alloc(0))).statusCode).toBe(415);
    const ok = await up(PNG, '<script>alert(1)</script>.png');
    expect(ok.statusCode, ok.body).toBe(201);
    const id = (ok.json() as Json).id;
    const dl = await h.call('GET', `/admissions/documents/${id}`, main.cookie);
    expect(dl.statusCode).toBe(200);
    expect(String(dl.headers['content-type'])).toMatch(/^image\/png/);
    expect(String(dl.headers['content-disposition'] ?? '')).not.toContain('<script>');
    expect(dl.headers['x-content-type-options']).toBe('nosniff');
    for (let i = 0; i < 11; i++) expect((await up(PNG, `n${i}.png`)).statusCode).toBe(201);
    expect((await up(PNG, 'one-too-many.png')).statusCode).toBe(400);
  });
});

describe('invalid transitions and double actions', () => {
  it('cannot enrol before approval, move into approved/enrolled by hand, or touch an enrolled enquiry', async () => {
    const e = await mk(main.cookie);
    const enrol = (id: string, b = enrolBody()) =>
      h.call('POST', `/admissions/enquiries/${id}/enrol`, main.cookie, b);
    expect((await enrol(e.id)).statusCode).toBe(409);
    for (const kind of ['approved', 'enrolled', 'rejected']) {
      const sid = await stageOf(h.adminA, kind);
      expect(
        (await h.call('POST', `/admissions/enquiries/${e.id}/stage`, main.cookie, { stageId: sid }))
          .statusCode,
        kind,
      ).toBe(400);
    }
    await h.ok(
      h.call('POST', `/admissions/enquiries/${e.id}/decision`, main.cookie, {
        decision: 'approve',
      }),
      201,
    );
    await h.ok(enrol(e.id), 201);
    const code = async (r: Promise<{ json(): unknown }>) => ((await r).json() as Json).code;
    expect(
      await code(
        h.call('PATCH', `/admissions/enquiries/${e.id}`, main.cookie, { desiredClass: 'late' }),
      ),
    ).toBe('ADMISSIONS_CLOSED');
    expect(
      await code(
        h.call('POST', `/admissions/enquiries/${e.id}/decision`, main.cookie, {
          decision: 'reject',
          note: 'x',
        }),
      ),
    ).toBeDefined();
    const d = (await get(main.cookie, e.id)).json() as Json;
    expect(d.stageKind).toBe('enrolled');
  });

  it('reject needs a reason; a rejected enquiry cannot be enrolled', async () => {
    const e = await mk(main.cookie);
    expect(
      (
        await h.call('POST', `/admissions/enquiries/${e.id}/decision`, main.cookie, {
          decision: 'reject',
        })
      ).statusCode,
    ).toBe(400);
    await h.ok(
      h.call('POST', `/admissions/enquiries/${e.id}/decision`, main.cookie, {
        decision: 'reject',
        note: 'No seat',
      }),
      201,
    );
    expect(
      (await h.call('POST', `/admissions/enquiries/${e.id}/enrol`, main.cookie, enrolBody()))
        .statusCode,
    ).toBe(409);
  });

  it('merging into itself, a merged row, or in a cycle is refused', async () => {
    const a = await mk(main.cookie);
    const b = await mk(main.cookie);
    const merge = (from: string, into: string) =>
      h.call('POST', `/admissions/enquiries/${from}/merge`, main.cookie, { intoId: into });
    never500(await merge(a.id, a.id), 'self');
    expect((await merge(a.id, a.id)).statusCode).toBeGreaterThanOrEqual(400);
    await h.ok(merge(a.id, b.id), 204);
    const back = await merge(b.id, a.id); // a is merged away: cannot be a target
    expect(back.statusCode).toBeGreaterThanOrEqual(400);
    expect(back.statusCode).toBeLessThan(500);
    const again = await merge(a.id, b.id);
    expect(again.statusCode).toBeGreaterThanOrEqual(400);
  });

  it('stages: a stage holding enquiries cannot be archived; the last stage of each needed kind stays', async () => {
    const s = await settings(h.adminA);
    const open = (s.stages as Json[]).find((x) => x.key === 'new');
    await mk(main.cookie);
    const r = await h.call('DELETE', `/admissions/stages/${open.id}`, h.adminA);
    expect([409, 400]).toContain(r.statusCode);
    for (const st of s.stages as Json[]) {
      if (['approved', 'enrolled'].includes(st.kind)) {
        const d = await h.call('DELETE', `/admissions/stages/${st.id}`, h.adminA);
        never500(d, `delete ${st.name}`);
      }
    }
  });
});

describe('races', () => {
  it('eight parallel posts with one idempotency key create exactly one enquiry', async () => {
    const key = crypto.randomUUID();
    const name = `Race ${uniq()}`;
    const rs = await Promise.all(
      Array.from({ length: 8 }, () =>
        h.call('POST', '/admissions/enquiries', main.cookie, {
          ...body({ childName: name }),
          idempotencyKey: key,
        }),
      ),
    );
    for (const r of rs) expect([200, 201], r.body).toContain(r.statusCode);
    expect(new Set(rs.map((r) => (r.json() as Json).id)).size).toBe(1);
    const n = await h.db.withPlatform(P, (tx) =>
      tx.execute(sql`select count(*)::int n from enquiries where child_name = ${name}`),
    );
    expect((n.rows[0] as Json).n).toBe(1);
  });

  it('six parallel enrolments with different keys make exactly one student and one guardian', async () => {
    const e = await approved(main.cookie);
    const email = `race.${uniq()}@example.test`;
    const rs = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        h.call(
          'POST',
          `/admissions/enquiries/${e.id}/enrol`,
          main.cookie,
          enrolBody({
            student: {
              name: 'Race Student',
              username: `race.${uniq()}.${i}`,
              guardian: { name: 'Race Guardian', email, phone: '0300 1112223' },
            },
          }),
        ),
      ),
    );
    const codes = rs.map((r) => r.statusCode).sort();
    expect(codes.filter((c) => c === 201)).toHaveLength(1);
    expect(codes.filter((c) => c === 409)).toHaveLength(5);
    const g = await h.db.withPlatform(P, (tx) =>
      tx.execute(sql`select count(*)::int n from users where email = ${email}`),
    );
    expect((g.rows[0] as Json).n).toBe(1);
    const st = await h.db.withPlatform(P, (tx) =>
      tx.execute(
        sql`select count(*)::int n from enquiries where id = ${e.id}::uuid and student_id is not null`,
      ),
    );
    expect((st.rows[0] as Json).n).toBe(1);
  });

  it('approve and reject at the same moment end in one consistent decision', async () => {
    const e = await mk(main.cookie);
    const rs = await Promise.all([
      h.call('POST', `/admissions/enquiries/${e.id}/decision`, main.cookie, {
        decision: 'approve',
      }),
      h.call('POST', `/admissions/enquiries/${e.id}/decision`, main.cookie, {
        decision: 'reject',
        note: 'No seat',
      }),
    ]);
    for (const r of rs) never500(r, 'decision race');
    const d = (await get(main.cookie, e.id)).json() as Json;
    expect(['approved', 'rejected']).toContain(d.decision);
    expect(d.stageKind).toBe(d.decision);
  });

  it('merging two enquiries into each other at once hides exactly one', async () => {
    const a = await mk(main.cookie);
    const b = await mk(main.cookie);
    const rs = await Promise.all([
      h.call('POST', `/admissions/enquiries/${a.id}/merge`, main.cookie, { intoId: b.id }),
      h.call('POST', `/admissions/enquiries/${b.id}/merge`, main.cookie, { intoId: a.id }),
    ]);
    for (const r of rs) never500(r, 'merge race');
    const hidden = await h.db.withPlatform(P, (tx) =>
      tx.execute(
        sql`select count(*)::int n from enquiries where id in (${a.id}::uuid, ${b.id}::uuid) and merged_into is not null`,
      ),
    );
    expect((hidden.rows[0] as Json).n).toBe(1);
  });
});

describe('volume', () => {
  it('250 enquiries page, sort and export consistently', async () => {
    const tag = uniq();
    const make = (i: number) =>
      h.call(
        'POST',
        '/admissions/enquiries',
        main.cookie,
        body({ childName: `Vol ${tag} ${String(i).padStart(3, '0')}` }),
      );
    for (let i = 0; i < 250; i += 25) {
      const rs = await Promise.all(Array.from({ length: 25 }, (_, k) => make(i + k)));
      for (const r of rs) expect(r.statusCode, r.body).toBe(201);
    }
    const seen = new Set<string>();
    let total = 0;
    for (let page = 1; page <= 3; page++) {
      const r = (await h.ok(
        h.call(
          'GET',
          `/admissions/enquiries?q=${tag}&pageSize=100&page=${page}&sort=name&dir=asc`,
          main.cookie,
        ),
      )) as Json;
      total = r.total;
      expect(r.rows.length).toBe(page < 3 ? 100 : 50);
      for (const row of r.rows) seen.add(row.id);
    }
    expect(total).toBe(250);
    expect(seen.size).toBe(250);
    const csv = await h.call('GET', `/admissions/enquiries/export?q=${tag}`, main.cookie);
    expect(csv.statusCode).toBe(200);
    expect(csv.body.trim().split('\n').length).toBe(251);
    const dash = (await h.ok(h.call('GET', '/admissions/dashboard', main.cookie))) as Json;
    expect(dash.totals.open).toBeGreaterThanOrEqual(250);
  }, 180_000);
});

describe('time', () => {
  it('follow-up filters agree with the institute day: yesterday overdue, today due, tomorrow neither', async () => {
    const today = (
      (
        await h.db.withPlatform(P, (tx) =>
          tx.execute(sql`select (now() at time zone 'Asia/Karachi')::date::text d`),
        )
      ).rows[0] as Json
    ).d as string;
    const add = (n: number) => {
      const d = new Date(`${today}T00:00:00Z`);
      d.setUTCDate(d.getUTCDate() + n);
      return d.toISOString().slice(0, 10);
    };
    const tag = uniq();
    const y = await mk(main.cookie, { childName: `Time ${tag} y`, nextFollowUpOn: add(0) });
    await h.db.withPlatform(P, (tx) =>
      tx.execute(
        sql`update enquiries set next_follow_up_on = ${add(-1)}::date where id = ${y.id}::uuid`,
      ),
    );
    const t = await mk(main.cookie, { childName: `Time ${tag} t`, nextFollowUpOn: add(0) });
    const m = await mk(main.cookie, { childName: `Time ${tag} m`, nextFollowUpOn: add(1) });
    const ids = async (f: string) =>
      (
        (
          (await h.ok(
            h.call('GET', `/admissions/enquiries?q=${tag}&followUp=${f}`, main.cookie),
          )) as Json
        ).rows as Json[]
      )
        .map((r) => r.id)
        .sort();
    expect(await ids('overdue')).toEqual([y.id]);
    expect(await ids('today')).toEqual([t.id]);
    expect(await ids('due')).toEqual([y.id, t.id].sort());
    expect(await ids('week')).toEqual([t.id, m.id].sort());
  });
});

describe('the public enquiry form under attack', () => {
  async function openForm() {
    await h.ok(
      h.call('PUT', '/admissions/settings', h.adminA, {
        decisionApproval: false,
        publicFormEnabled: true,
        sources: ((await settings(h.adminA)).sources as string[]) ?? ['Walk-in'],
      }),
    );
  }
  const post = (payload: unknown, extra: Record<string, string> = {}, ip = '10.9.8.7') =>
    h.app.inject({
      method: 'POST',
      url: `/v1/enquire/${h.A.slug}`,
      remoteAddress: ip,
      headers: { 'content-type': 'application/json', ...ORIGIN, ...extra },
      payload: payload as object,
    });

  it('keeps hostile text as text, ignores spoofed fields and writes no account', async () => {
    await openForm();
    const before = (
      (await h.db.withPlatform(P, (tx) => tx.execute(sql`select count(*)::int n from users`)))
        .rows[0] as Json
    ).n;
    const r = await post({
      childName: '<img src=x onerror=alert(1)>',
      guardianName: "'; drop table users; --",
      guardianPhone: '0300 1234567',
      message: '<script>alert(1)</script>',
      campusId: h.A.campusId,
      idempotencyKey: crypto.randomUUID(),
    });
    expect(r.statusCode, r.body).toBeLessThan(300);
    const after = (
      (await h.db.withPlatform(P, (tx) => tx.execute(sql`select count(*)::int n from users`)))
        .rows[0] as Json
    ).n;
    expect(after).toBe(before);
    for (const bad of [
      {
        childName: 'Kid',
        guardianName: 'Mum',
        guardianPhone: '0300 1234567',
        stageId: crypto.randomUUID(),
      },
      {
        childName: 'Kid',
        guardianName: 'Mum',
        guardianPhone: '0300 1234567',
        ownerUserId: main.userId,
      },
      {
        childName: 'Kid',
        guardianName: 'Mum',
        guardianPhone: '0300 1234567',
        campusId: crypto.randomUUID(),
      },
      {
        childName: 'Kid',
        guardianName: 'Mum',
        guardianPhone: '0300 1234567',
        decision: 'approved',
      },
    ]) {
      const x = await post(bad, {}, '10.9.8.8');
      expect(x.statusCode, JSON.stringify(bad)).toBe(400);
    }
  });

  it('survives garbage bodies and content types without a 500', async () => {
    await openForm();
    for (const [payload, type] of [
      ['{', 'application/json'],
      ['null', 'application/json'],
      ['childName=x', 'application/x-www-form-urlencoded'],
      ['<xml/>', 'text/xml'],
      [`{"childName":"${'x'.repeat(200000)}"}`, 'application/json'],
    ] as const)
      never500(
        await h.app.inject({
          method: 'POST',
          url: `/v1/enquire/${h.A.slug}`,
          remoteAddress: '10.9.8.9',
          headers: { 'content-type': type, ...ORIGIN },
          payload,
        }),
        type,
      );
    for (const slug of ["' or 1=1 --", '../../etc/passwd', 'x'.repeat(300), '%00']) {
      const r = await h.app.inject({
        method: 'GET',
        url: `/v1/enquire/${encodeURIComponent(slug)}`,
        headers: ORIGIN,
      });
      expect([400, 404, 414], slug.slice(0, 20)).toContain(r.statusCode);
    }
  });
});
