import { readFileSync } from 'node:fs';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PromotionsService } from '../src/modules/academics/application/promotions.service.js';
import { harness } from './harness.js';

type H = Awaited<ReturnType<typeof harness>>;
let h: H;
type Kid = Awaited<ReturnType<H['student']>>;

const id = (r: { id: string }) => r.id;
async function year(
  cookie: string,
  name: string,
  startsOn: string,
  endsOn: string,
  isCurrent = false,
) {
  return id(
    await h.ok(
      h.call('POST', '/academics/sessions', cookie, { name, startsOn, endsOn, isCurrent }),
      201,
    ),
  );
}
async function klass(cookie: string, sectionId: string, name: string, level?: number) {
  return id(
    await h.ok(
      h.call('POST', '/academics/classes', cookie, {
        sectionId,
        name,
        ...(level === undefined ? {} : { level }),
      }),
      201,
    ),
  );
}
const enrol = (cookie: string, classId: string, kids: Kid[]) =>
  h.ok(
    h.call('POST', `/academics/classes/${classId}/students`, cookie, {
      studentUserIds: kids.map((k) => k.userId),
    }),
  );
const classesOf = (cookie: string, sessionId: string) =>
  h.ok<{ id: string; name: string; level: number | null; sectionName: string }[]>(
    h.call('GET', `/academics/classes?sessionId=${sessionId}`, cookie),
  );
const membersOf = async (cookie: string, classId: string) =>
  (
    await h.ok<{ students: { userId: string; status: string }[] }>(
      h.call('GET', `/academics/classes/${classId}`, cookie),
    )
  ).students
    .filter((s) => s.status === 'enrolled')
    .map((s) => s.userId)
    .sort();

beforeAll(async () => {
  h = await harness({
    RATE_LIMIT_IP_PER_MINUTE: '1000000',
    RATE_LIMIT_USER_PER_MINUTE: '1000000',
    RATE_LIMIT_TENANT_PER_MINUTE: '1000000',
  });
}, 240_000);
afterAll(async () => {
  await h.close();
});

describe('year-end promotion', () => {
  // Years that have not ended yet, so the automatic trigger leaves this school alone.
  let y1: string;
  let y2: string;
  let g9: string;
  let kids: { a: Kid; b: Kid; held: Kid; top: Kid; custom: Kid };

  beforeAll(async () => {
    const c = h.adminA;
    y1 = await year(c, '2026-27', '2026-04-01', '2027-03-31', true);
    y2 = await year(c, '2027-28', '2027-04-01', '2028-03-31');
    const sec = id(
      await h.ok(h.call('POST', '/academics/sections', c, { name: 'A', sessionId: y1 }), 201),
    );
    g9 = await klass(c, sec, 'Grade 9', 11);
    const g10 = await klass(c, sec, 'Grade 10', 12);
    const hifz = await klass(c, sec, 'Hifz');
    kids = {
      a: await h.student(c),
      b: await h.student(c),
      held: await h.student(c),
      top: await h.student(c),
      custom: await h.student(c),
    };
    await enrol(c, g9, [kids.a, kids.b, kids.held]);
    await enrol(c, g10, [kids.top]);
    await enrol(c, hifz, [kids.custom]);
    await h.ok(
      h.call('PUT', '/promotions/hold', c, {
        sessionId: y1,
        studentUserId: kids.held.userId,
        holdBack: true,
        note: 'weak',
      }),
      204,
    );
  }, 120_000);

  it('previews without changing anything', async () => {
    const p = await h.ok<Record<string, unknown>>(
      h.call('GET', `/promotions/rollover/preview?fromSessionId=${y1}`, h.adminA),
    );
    expect(p).toMatchObject({
      nextYear: '2027-28',
      copiesStructure: true,
      promoted: 2,
      repeated: 1,
      graduated: 1,
    });
    expect((p.unresolved as { userId: string }[]).map((u) => u.userId)).toEqual([
      kids.custom.userId,
    ]);
    expect(await membersOf(h.adminA, g9)).toHaveLength(3);
  });

  it('promotes, repeats the held-back student with the newcomers, graduates the top class', async () => {
    const billBefore = (
      await h.ok<{ usage: { activeStudents: number } }>(h.call('GET', '/billing', h.adminA))
    ).usage;
    const r = await h.ok<Record<string, unknown>>(
      h.call('POST', '/promotions/rollover', h.adminA, { fromSessionId: y1 }),
    );
    expect(r).toMatchObject({ promoted: 2, repeated: 1, graduated: 1, madeCurrent: true });

    const next = await classesOf(h.adminA, y2);
    const n9 = next.find((x) => x.name === 'Grade 9' && x.level === 11);
    const n10 = next.find((x) => x.name === 'Grade 10' && x.level === 12);
    if (!n9 || !n10) throw new Error('structure was not copied');
    expect(await membersOf(h.adminA, n10.id)).toEqual([kids.a.userId, kids.b.userId].sort());
    expect(await membersOf(h.adminA, n9.id)).toEqual([kids.held.userId]);
    // The custom class's student is left where they were, for a manual decision.
    const sessions = await h.ok<{ id: string; isCurrent: boolean }[]>(
      h.call('GET', '/academics/sessions', h.adminA),
    );
    expect(sessions.find((s) => s.isCurrent)?.id).toBe(y2);

    const alumni = await h.ok<{ userId: string; year: string; lastClass: string }[]>(
      h.call('GET', '/promotions/alumni', h.adminA),
    );
    expect(alumni).toEqual([
      expect.objectContaining({ userId: kids.top.userId, year: '2026-27', lastClass: 'Grade 10' }),
    ]);
    const billAfter = (
      await h.ok<{ usage: { activeStudents: number } }>(h.call('GET', '/billing', h.adminA))
    ).usage;
    expect(billAfter.activeStudents).toBe(billBefore.activeStudents - 1);
  });

  it('changes nothing when run again', async () => {
    const r = await h.ok(h.call('POST', '/promotions/rollover', h.adminA, { fromSessionId: y1 }));
    expect(r).toMatchObject({ promoted: 0, repeated: 0, graduated: 0, madeCurrent: false });
  });

  it('lets a graduate and their guardian look but not change anything', async () => {
    const me = await h.signIn(
      { school: h.A.slug, username: kids.top.username },
      kids.top.tempPassword,
    );
    expect(
      (await h.ok<{ userId: string }[]>(h.call('GET', '/me/students', me))).map((s) => s.userId),
    ).toEqual([kids.top.userId]);
    await h.ok(h.call('GET', '/me/results', me));
    const write = await h.call('POST', '/messages/threads', me, {
      subject: 'hi',
      body: 'x',
      recipientUserIds: [],
    });
    expect(write.statusCode).toBe(403);
    expect((await h.call('POST', '/auth/logout', me)).statusCode).toBeLessThan(300);

    const parent = await h.signIn(
      { email: kids.top.guardianEmail },
      kids.top.guardianTemp as string,
    );
    expect(
      (await h.ok<{ userId: string }[]>(h.call('GET', '/me/students', parent))).map(
        (s) => s.userId,
      ),
    ).toContain(kids.top.userId);
  });

  it('runs by itself after the year ends, once the next year exists', async () => {
    const c = h.adminB;
    const old = await year(c, '2020', '2020-01-01', '2020-12-31', true);
    const sec = id(
      await h.ok(h.call('POST', '/academics/sections', c, { name: 'Blue', sessionId: old }), 201),
    );
    const g1 = await klass(c, sec, 'Grade 1', 3);
    await klass(c, sec, 'Grade 2', 4);
    const kid = await h.student(c);
    await enrol(c, g1, [kid]);
    const svc = h.app.get(PromotionsService);
    const clearThrottle = () =>
      (svc as unknown as { lastAutoCheck: Map<string, number> }).lastAutoCheck.clear();

    clearThrottle();
    await svc.autoRollover(h.B.institutionId); // no next year yet: nothing moves, a banner says why
    expect(await membersOf(c, g1)).toEqual([kid.userId]);
    expect(await h.ok(h.call('GET', '/promotions/ended-years', c))).toEqual([
      expect.objectContaining({ id: old, nextYear: null }),
    ]);

    const next = await year(c, '2021', '2021-01-01', '2021-12-31');
    clearThrottle();
    await svc.autoRollover(h.B.institutionId);
    const g2 = (await classesOf(c, next)).find((x) => x.level === 4);
    expect(g2 && (await membersOf(c, g2.id))).toEqual([kid.userId]);
    const hist = await h.ok<{ action: string; note: string | null }[]>(
      h.call('GET', '/promotions/history', c),
    );
    expect(hist[0]).toMatchObject({ action: 'promoted', note: 'Automatic year-end promotion' });
    // 2021 is now current and has ended too, with no year after it yet: the banner moves on to it.
    expect(await h.ok(h.call('GET', '/promotions/ended-years', c))).toEqual([
      expect.objectContaining({ id: next, nextYear: null }),
    ]);
  });

  it('keeps parallel classes apart across year groups (Grade 8 A -> Grade 9 A)', async () => {
    const c = h.adminB;
    const from = await year(c, '2030', '2030-01-01', '2030-12-31');
    const to = await year(c, '2031', '2031-01-01', '2031-12-31');
    const groups = async (y: string) => ({
      pri: id(
        await h.ok(
          h.call('POST', '/academics/sections', c, { name: 'Primary', sessionId: y }),
          201,
        ),
      ),
      sec: id(
        await h.ok(
          h.call('POST', '/academics/sections', c, { name: 'Secondary', sessionId: y }),
          201,
        ),
      ),
    });
    const f = await groups(from);
    const t = await groups(to);
    const a8 = await klass(c, f.pri, 'Grade 8 A', 10);
    const b8 = await klass(c, f.pri, 'Grade 8 B', 10);
    await klass(c, f.sec, 'Grade 9 A', 11);
    await klass(c, f.sec, 'Grade 9 B', 11);
    await klass(c, t.sec, 'Grade 9 A', 11);
    await klass(c, t.sec, 'Grade 9 B', 11);
    await enrol(c, a8, [await h.student(c)]);
    await enrol(c, b8, [await h.student(c), await h.student(c)]);
    const p = await h.ok<{ flows: { label: string; count: number }[]; unresolved: unknown[] }>(
      h.call('GET', `/promotions/rollover/preview?fromSessionId=${from}`, c),
    );
    expect(p.unresolved).toEqual([]);
    expect(p.flows).toEqual([
      { label: 'Grade 8 A (Primary) → Grade 9 A (Secondary)', count: 1 },
      { label: 'Grade 8 B (Primary) → Grade 9 B (Secondary)', count: 2 },
    ]);
  });

  it('keeps the hold-back and rollover for administrators only', async () => {
    const t = await h.teacher(h.adminA);
    expect(
      (await h.call('POST', '/promotions/rollover', t.cookie, { fromSessionId: y1 })).statusCode,
    ).toBe(403);
    expect(
      (
        await h.call('PUT', '/promotions/hold', t.cookie, {
          sessionId: y1,
          studentUserId: kids.a.userId,
          holdBack: true,
        })
      ).statusCode,
    ).toBe(403);
    // Another school cannot read this school's year.
    expect(
      (await h.call('GET', `/promotions/rollover/preview?fromSessionId=${y1}`, h.adminB))
        .statusCode,
    ).toBe(404);
  });
});

describe('migration 0034 level backfill', () => {
  it('reads the level from clear class names only', async () => {
    const file = readFileSync(
      new URL('../../database/migrations/0034_m26_promotion_alumni.sql', import.meta.url),
      'utf8',
    );
    const expr = /SET level = (CASE[\s\S]*?END)\s*WHERE/.exec(file)?.[1];
    if (!expr) throw new Error('CASE not found');
    const names = [
      'PG',
      'Play Group',
      'Nursery',
      'KG',
      'Prep',
      'Grade 1',
      'Class 5-A',
      'grade 10',
      'Grade 12',
      'Grade 13',
      'Hifz',
      'Grade 1A',
      'O-Level',
    ];
    const rows = await h.db.global(
      async (tx) =>
        (
          await tx.execute<{ name: string; level: number | null }>(
            sql.raw(
              `select name, ${expr} as level from unnest(array[${names.map((n) => `'${n}'`).join(',')}]) as name`,
            ),
          )
        ).rows,
    );
    expect(Object.fromEntries(rows.map((r) => [r.name, r.level]))).toEqual({
      PG: 0,
      'Play Group': 0,
      Nursery: 1,
      KG: 2,
      Prep: 2,
      'Grade 1': 3,
      'Class 5-A': 7,
      'grade 10': 12,
      'Grade 12': 14,
      'Grade 13': null,
      Hifz: null,
      'Grade 1A': null,
      'O-Level': null,
    });
  });
});
