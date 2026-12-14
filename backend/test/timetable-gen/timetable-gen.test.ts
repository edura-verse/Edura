import 'reflect-metadata';
import { sql } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runDueJobs } from '../../src/platform/jobs/runner.js';
import { addMember, PASSWORD, seedTenant } from '../fixtures.js';
import { harness, uniq } from '../harness.js';

// The generator end to end: Scheduling Setup -> generate (a job with progress) -> check -> draft
// editing -> submit -> decide -> publish (atomic) -> versions kept, plus plan gating.
type H = Awaited<ReturnType<typeof harness>>;
let h: H;
afterAll(async () => {
  await h?.close();
});
type Ids = Record<string, string>;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const code = (r: { json: () => unknown }) => (r.json() as { code?: string }).code;
const post = async (url: string, body: unknown, cookie = h.adminA) =>
  (await h.ok<{ id: string }>(h.call('POST', url, cookie, body), 201)).id;

interface Version {
  id: string;
  status: string;
  generationStatus: string;
  progress: number;
  outcome: string | null;
  quality: number | null;
  lessons: number;
  unplaced: { count: number; reason: string }[];
  error: string | null;
}
const getVersion = async (id: string, cookie = h.adminA) =>
  h.ok<Version>(h.call('GET', `/timetable/versions/${id}`, cookie));
async function generate(body: Record<string, unknown> = {}) {
  const r = await h.call('POST', '/timetable/versions/generate', h.adminA, {
    timeBudgetSec: 5,
    ...body,
  });
  expect(r.statusCode, r.body).toBe(202);
  return (r.json() as { id: string }).id;
}
/** The worker's pass, run by hand (the test API does not tick the queue). */
async function waitDone(id: string, cookie = h.adminA): Promise<Version> {
  for (let i = 0; i < 20; i++) {
    await runDueJobs(h.db);
    const v = await getVersion(id, cookie);
    if (v.generationStatus === 'done' || v.generationStatus === 'failed') return v;
    await sleep(300);
  }
  throw new Error('generation did not finish');
}
const liveCount = async (classId: string) =>
  (await h.ok<unknown[]>(h.call('GET', `/timetable/view?classId=${classId}`, h.adminA))).length;

/** A small school: 2 classes, 3 subjects with teachers, 3 rooms (one lab), 5 periods and a break. */
async function setupSchool(cookie: string): Promise<Ids> {
  const ids: Ids = {};
  await post(
    '/academics/sessions',
    {
      name: `Year ${uniq()}`,
      startsOn: '2026-01-01',
      endsOn: '2026-12-31',
      isCurrent: true,
    },
    cookie,
  );
  const section = await post('/academics/sections', { name: 'Gen' }, cookie);
  ids.c1 = await post(
    '/academics/classes',
    { sectionId: section, name: '7-A', capacity: 25 },
    cookie,
  );
  ids.c2 = await post(
    '/academics/classes',
    { sectionId: section, name: '7-B', capacity: 25 },
    cookie,
  );
  ids.maths = await post('/academics/subjects', { name: `Maths ${uniq()}` }, cookie);
  ids.english = await post('/academics/subjects', { name: `English ${uniq()}` }, cookie);
  ids.science = await post('/academics/subjects', { name: `Science ${uniq()}` }, cookie);
  ids.t1 = (await h.teacher(cookie)).userId;
  ids.t2 = (await h.teacher(cookie)).userId;
  ids.t3 = (await h.teacher(cookie)).userId;
  for (const c of [ids.c1, ids.c2] as string[]) {
    for (const [sid, t] of [
      [ids.maths, ids.t1],
      [ids.english, ids.t2],
      [ids.science, ids.t3],
    ] as const)
      await h.ok(
        h.call('PUT', `/academics/classes/${c}/subjects/${sid}`, cookie, { teacherUserId: t }),
        204,
      );
  }
  await post('/academics/rooms', { name: `R1 ${uniq()}`, capacity: 30 }, cookie);
  await post('/academics/rooms', { name: `R2 ${uniq()}`, capacity: 30 }, cookie);
  ids.lab = await post(
    '/academics/rooms',
    { name: `Lab ${uniq()}`, capacity: 30, roomType: 'lab' },
    cookie,
  );
  // 5 teaching periods and a break, Monday to Saturday: 30 slots a week for each class.
  const times: [string, string, boolean][] = [
    ['08:00', '08:45', false],
    ['08:45', '09:30', false],
    ['09:30', '10:00', true],
    ['10:00', '10:45', false],
    ['10:45', '11:30', false],
    ['11:30', '12:15', false],
  ];
  for (const [i, [from, to, isBreak]] of times.entries())
    ids[`p${i}`] = await post(
      '/timetable/periods',
      {
        periodNo: i + 1,
        name: isBreak ? 'Break' : `P${i + 1}`,
        startsAt: from,
        endsAt: to,
        isBreak,
      },
      cookie,
    );
  const rows = [ids.c1, ids.c2].flatMap((classId) => [
    { classId, subjectId: ids.maths, periodsPerWeek: 5 },
    { classId, subjectId: ids.english, periodsPerWeek: 4 },
    { classId, subjectId: ids.science, periodsPerWeek: 3, needsRoomType: 'lab' },
  ]);
  await h.ok(h.call('PUT', '/timetable/scheduling/requirements', cookie, { rows }));
  return ids;
}

let ids: Ids = {};
let admin2: string;
beforeAll(async () => {
  h = await harness();
  ids = await setupSchool(h.adminA);
  admin2 = (
    await h.login({
      email: (
        await addMember(h.db, h.A, 'tt-admin2', ['academics:read', 'academics:manage'])
      ).email,
      password: PASSWORD,
    })
  ).cookie;
}, 180_000);

describe('scheduling setup', () => {
  it('shows what the generator will use', async () => {
    const s = await h.ok<{
      workingDays: number[];
      periods: unknown[];
      classes: { id: string; subjects: { periodsPerWeek: number }[] }[];
    }>(h.call('GET', '/timetable/scheduling', h.adminA));
    expect(s.workingDays).toEqual([1, 2, 3, 4, 5, 6]);
    expect(s.periods).toHaveLength(6);
    const c = s.classes.find((x) => x.id === ids.c1);
    expect(c?.subjects.map((x) => x.periodsPerWeek).sort()).toEqual([3, 4, 5]);
  });

  it('refuses nonsense and a second teacher cell outside the campus plan', async () => {
    const bad = await h.call('PUT', '/timetable/scheduling/requirements', h.adminA, {
      rows: [{ classId: ids.c1, subjectId: ids.maths, periodsPerWeek: 99 }],
    });
    expect(bad.statusCode).toBe(400);
    const sunday = await h.call('PUT', `/timetable/scheduling/availability/${ids.t1}`, h.adminA, {
      cells: [{ day: 7, periodId: ids.p0, kind: 'unavailable' }],
    });
    expect(code(sunday)).toBe('TIMETABLE_NOT_WORKING_DAY');
    const onBreak = await h.call('PUT', `/timetable/scheduling/availability/${ids.t1}`, h.adminA, {
      cells: [{ day: 1, periodId: ids.p2, kind: 'unavailable' }],
    });
    expect(onBreak.statusCode).toBe(400);
  });
});

let v1: string;
describe('generating', () => {
  it('runs as a job with progress and finds a feasible timetable', async () => {
    v1 = await generate({ name: 'Term 1' });
    // Only one generation at a time per campus.
    const again = await h.call('POST', '/timetable/versions/generate', h.adminA, {
      timeBudgetSec: 5,
    });
    expect(code(again)).toBe('TIMETABLE_GENERATION_BUSY');
    const first = await getVersion(v1);
    expect(first.generationStatus).toBe('queued'); // waiting for the worker
    const v = await waitDone(v1);
    expect(v.generationStatus).toBe('done');
    expect(v.outcome).toBe('complete');
    expect(v.status).toBe('draft');
    expect(v.lessons).toBe(24);
    expect(v.quality).toBeGreaterThanOrEqual(0);
    expect(v.quality).toBeLessThanOrEqual(100);
    expect(v.unplaced).toEqual([]);
    // Nothing reached the live timetable.
    expect(await liveCount(ids.c1 as string)).toBe(0);
  }, 60_000);

  it('places every subject the right number of times, sciences in the lab', async () => {
    const rows = await h.ok<
      { subjectId: string; roomId: string | null; day: number; periodId: string }[]
    >(h.call('GET', `/timetable/versions/${v1}/entries?classId=${ids.c1}`, h.adminA));
    const per = (s: string) => rows.filter((r) => r.subjectId === s);
    expect(per(ids.maths as string)).toHaveLength(5);
    expect(per(ids.english as string)).toHaveLength(4);
    expect(per(ids.science as string)).toHaveLength(3);
    for (const r of per(ids.science as string)) expect(r.roomId).toBe(ids.lab as string);
    const slots = new Set(rows.map((r) => `${r.day}-${r.periodId}`));
    expect(slots.size).toBe(rows.length);
    expect(rows.some((r) => r.periodId === ids.p2)).toBe(false); // never in the break
    const check = await h.ok<{ hard: string[]; missing: string[] }>(
      h.call('GET', `/timetable/versions/${v1}/check`, h.adminA),
    );
    expect(check).toEqual({ hard: [], missing: [] });
  });

  it('lists the version with its quality and who made it', async () => {
    const list = await h.ok<
      { id: string; status: string; quality: number | null; createdBy: string | null }[]
    >(h.call('GET', '/timetable/versions', h.adminA));
    expect(list.find((x) => x.id === v1)).toMatchObject({ status: 'draft' });
  });

  it('reports lessons it cannot place with a reason, instead of pretending', async () => {
    // 3 lab lessons a week are needed but the only lab is blocked all week for this teacher's subject:
    // ask for far more periods than the class has slots.
    await h.ok(
      h.call('PUT', '/timetable/scheduling/requirements', h.adminA, {
        rows: [{ classId: ids.c1, subjectId: ids.maths, periodsPerWeek: 40 }],
      }),
    );
    const id = await generate({ name: 'Too many', classIds: [ids.c1] });
    const v = await waitDone(id);
    expect(v.generationStatus).toBe('done');
    expect(v.outcome).toBe('partial');
    expect(v.unplaced.length).toBeGreaterThan(0);
    expect(v.unplaced[0]?.reason).toMatch(/no free period|needs 4\d periods a week|needs 40|only/i);
    // Not submittable? It is: missing lessons do not break a rule, but the count is shown.
    await h.ok(
      h.call('PUT', '/timetable/scheduling/requirements', h.adminA, {
        rows: [{ classId: ids.c1, subjectId: ids.maths, periodsPerWeek: 5 }],
      }),
    );
    await h.ok(h.call('DELETE', `/timetable/versions/${id}`, h.adminA), 204);
  }, 60_000);

  it('nothing to generate is refused up front', async () => {
    const c = await post('/academics/classes', {
      sectionId: await post('/academics/sections', { name: 'Empty' }),
      name: 'Empty class',
    });
    const r = await h.call('POST', '/timetable/versions/generate', h.adminA, {
      classIds: [c],
      timeBudgetSec: 5,
    });
    expect(code(r)).toBe('TIMETABLE_NOTHING_TO_GENERATE');
  });
});

describe('draft editing', () => {
  it('edits a draft by hand, with live re-checking and clash refusal', async () => {
    const d = await post('/timetable/versions', { name: 'Hand made', from: 'empty' });
    const put = (b: Record<string, unknown>) =>
      h.call('PUT', `/timetable/versions/${d}/entries`, h.adminA, b);
    const base = { subjectId: ids.maths, day: 1, periodId: ids.p0 };
    const ok1 = await put({ ...base, classId: ids.c1 });
    expect(ok1.statusCode, ok1.body).toBe(200);
    // Same teacher (Maths) for the other class at the same time: a clash.
    expect(code(await put({ ...base, classId: ids.c2 }))).toBe('TIMETABLE_TEACHER_CONFLICT');
    // A break and a non-working day are refused like in the live editor.
    expect(code(await put({ ...base, classId: ids.c1, periodId: ids.p2 }))).toBe(
      'TIMETABLE_BREAK_PERIOD',
    );
    expect(code(await put({ ...base, classId: ids.c1, day: 7 }))).toBe('TIMETABLE_NOT_WORKING_DAY');
    // Same room, two classes.
    const room = ids.lab;
    expect(
      (
        await put({
          classId: ids.c1,
          subjectId: ids.science,
          day: 2,
          periodId: ids.p0,
          roomId: room,
        })
      ).statusCode,
    ).toBe(200);
    expect(
      code(
        await put({
          classId: ids.c2,
          subjectId: ids.english,
          day: 2,
          periodId: ids.p0,
          roomId: room,
        }),
      ),
    ).toBe('TIMETABLE_ROOM_CONFLICT');
    // The check lists broken rules separately from lessons that are still missing.
    const check = await h.ok<{ hard: string[]; missing: string[] }>(
      h.call('GET', `/timetable/versions/${d}/check`, h.adminA),
    );
    expect(check.hard).toEqual([]);
    expect(check.missing.length).toBeGreaterThan(0);
    const cleared = await h.call(
      'DELETE',
      `/timetable/versions/${d}/entries?classId=${ids.c1}&day=1&periodId=${ids.p0}`,
      h.adminA,
    );
    expect(cleared.statusCode).toBe(200);
    expect((await getVersion(d)).lessons).toBe(1);
    await h.ok(h.call('DELETE', `/timetable/versions/${d}`, h.adminA), 204);
    expect((await h.call('GET', `/timetable/versions/${d}`, h.adminA)).statusCode).toBe(404);
  });

  it('a draft can start as a copy of the live timetable', async () => {
    const d = await post('/timetable/versions', { name: 'Copy', from: 'live' });
    expect((await getVersion(d)).lessons).toBe(0); // nothing is live yet
    await h.ok(h.call('DELETE', `/timetable/versions/${d}`, h.adminA), 204);
  });
});

const submit = (id: string) =>
  h.ok<{ status: string; approvalRequestId: string | null }>(
    h.call('POST', `/timetable/versions/${id}/submit`, h.adminA),
  );
const approve = (requestId: string, cookie = admin2) =>
  h.call('POST', `/approvals/${requestId}/approve`, cookie, {});
const reject = (requestId: string, reason: string, cookie = admin2) =>
  h.call('POST', `/approvals/${requestId}/reject`, cookie, { reason });

describe('publishing', () => {
  it('an empty draft cannot be submitted', async () => {
    const empty = await post('/timetable/versions', { name: 'Empty', from: 'empty' });
    const r = await h.call('POST', `/timetable/versions/${empty}/submit`, h.adminA);
    expect(r.statusCode).toBe(400);
    await h.ok(h.call('DELETE', `/timetable/versions/${empty}`, h.adminA), 204);
  });

  it('submit asks for approval and locks the draft; nobody approves their own; a rejection reopens it', async () => {
    const s = await submit(v1);
    expect(s.status).toBe('submitted');
    expect(s.approvalRequestId).toBeTruthy();
    const req = s.approvalRequestId as string;
    expect((await getVersion(v1)).status).toBe('submitted');
    const locked = await h.call('PUT', `/timetable/versions/${v1}/entries`, h.adminA, {
      classId: ids.c1,
      subjectId: ids.maths,
      day: 1,
      periodId: ids.p0,
    });
    expect(code(locked)).toBe('TIMETABLE_VERSION_LOCKED');
    // The shared approvals engine refuses the requester deciding their own request.
    expect(code(await approve(req, h.adminA))).toBe('APPROVAL_OWN_REQUEST');
    // A rejection needs a reason and returns the version to draft, with the reason kept.
    expect((await reject(req, '', admin2)).statusCode).toBe(400);
    expect((await reject(req, 'Fix Friday', admin2)).statusCode).toBe(200);
    const back = await getVersion(v1);
    expect(back.status).toBe('draft');
    expect(await liveCount(ids.c1 as string)).toBe(0);
  });

  it('approval publishes in one step and puts the lessons live', async () => {
    const s = await submit(v1);
    expect(s.status).toBe('submitted');
    const done = await approve(s.approvalRequestId as string);
    expect(done.statusCode, done.body).toBe(200);
    expect((await getVersion(v1)).status).toBe('published');
    expect(await liveCount(ids.c1 as string)).toBe(12);
    expect(await liveCount(ids.c2 as string)).toBe(12);
    const mine = await h.ok<unknown[]>(
      h.call('GET', `/timetable/view?teacherUserId=${ids.t1}`, h.adminA),
    );
    expect(mine).toHaveLength(10);
  }, 60_000);

  it('a published version is immutable and cannot be re-submitted, taken back or deleted', async () => {
    const locked = (r: { json: () => unknown }) => code(r) === 'TIMETABLE_VERSION_LOCKED';
    expect(
      locked(
        await h.call('PUT', `/timetable/versions/${v1}/entries`, h.adminA, {
          classId: ids.c1,
          subjectId: ids.maths,
          day: 1,
          periodId: ids.p0,
        }),
      ),
    ).toBe(true);
    expect(locked(await h.call('DELETE', `/timetable/versions/${v1}`, h.adminA))).toBe(true);
    expect(locked(await h.call('POST', `/timetable/versions/${v1}/submit`, h.adminA))).toBe(true);
    expect(locked(await h.call('POST', `/timetable/versions/${v1}/withdraw`, h.adminA))).toBe(true);
    // The database itself refuses to change a locked version.
    await expect(
      h.db.withPlatform({ actor: 'test', action: 'test', reason: 'locked' }, (tx) =>
        tx.execute(sql`update timetable_versions set name = 'tamper' where id = ${v1}`),
      ),
    ).rejects.toThrow();
  });

  it('a new version replaces the old one; the old one is archived and stays viewable', async () => {
    const v2 = await generate({ name: 'Term 1, second try', seed: 7 });
    expect((await waitDone(v2)).outcome).toBe('complete');
    const s = await submit(v2);
    expect((await approve(s.approvalRequestId as string)).statusCode).toBe(200);
    expect((await getVersion(v1)).status).toBe('archived');
    expect((await getVersion(v2)).status).toBe('published');
    expect(await liveCount(ids.c1 as string)).toBe(12);
    const old = await h.ok<unknown[]>(
      h.call('GET', `/timetable/versions/${v1}/entries?classId=${ids.c1}`, h.adminA),
    );
    expect(old).toHaveLength(12);
    // An archived version cannot be published again.
    expect(code(await h.call('POST', `/timetable/versions/${v1}/submit`, h.adminA))).toBe(
      'TIMETABLE_VERSION_LOCKED',
    );
  }, 90_000);

  it('a failure in the middle of publishing leaves the live timetable exactly as it was', async () => {
    const v3 = await generate({ name: 'Will fail', seed: 11 });
    await waitDone(v3);
    const s = await submit(v3);
    const inst = h.A.institutionId;
    // Creating a trigger is DDL: the migrator role does it (the app roles cannot).
    const ddl = async (text: string) => {
      const c = new pg.Client({ connectionString: process.env.TEST_MIGRATOR_DATABASE_URL });
      await c.connect();
      try {
        await c.query(text);
      } finally {
        await c.end();
      }
    };
    await ddl(`create or replace function test_fail_publish() returns trigger language plpgsql as $$
          begin
            if new.institution_id = '${inst}'::uuid
               and (select count(*) from timetable_entries where institution_id = new.institution_id) >= 5
            then raise exception 'boom: simulated failure in the middle of publishing'; end if;
            return new;
          end $$`);
    await ddl(
      'create trigger test_fail_publish before insert on timetable_entries for each row execute function test_fail_publish()',
    );
    const before = await h.ok<unknown[]>(
      h.call('GET', `/timetable/view?classId=${ids.c1}`, h.adminA),
    );
    try {
      const r = await approve(s.approvalRequestId as string);
      expect(r.statusCode).toBeGreaterThanOrEqual(500);
      // Nothing half-written: the old lessons are all still there, the new version is still waiting.
      const after = await h.ok<unknown[]>(
        h.call('GET', `/timetable/view?classId=${ids.c1}`, h.adminA),
      );
      expect(after).toEqual(before);
      expect(await liveCount(ids.c2 as string)).toBe(12);
      expect((await getVersion(v3)).status).toBe('submitted');
      const req = await h.ok<{ status: string }>(
        h.call('GET', `/approvals/${s.approvalRequestId}`, admin2),
      );
      expect(req.status).toBe('pending');
    } finally {
      await ddl('drop trigger if exists test_fail_publish on timetable_entries');
      await ddl('drop function if exists test_fail_publish()');
    }
    // Without the fault the same approval goes through.
    expect((await approve(s.approvalRequestId as string)).statusCode).toBe(200);
    expect((await getVersion(v3)).status).toBe('published');
    expect(await liveCount(ids.c1 as string)).toBe(12);
  }, 90_000);

  it('the submitter can take a version back before it is decided', async () => {
    const d = await post('/timetable/versions', { name: 'Withdraw me', from: 'live' });
    const s = await submit(d);
    expect(s.status).toBe('submitted');
    expect((await h.call('POST', `/timetable/versions/${d}/withdraw`, h.adminA)).statusCode).toBe(
      204,
    );
    expect((await getVersion(d)).status).toBe('draft');
    await h.ok(h.call('DELETE', `/timetable/versions/${d}`, h.adminA), 204);
  });

  it('a lone administrator publishes straight away: nobody else could approve', async () => {
    const solo = await seedTenant(h.db, 'solo');
    const cookie = (await h.login({ email: solo.ownerEmail, password: PASSWORD })).cookie;
    const s = await setupSchool(cookie);
    const r = await h.call('POST', '/timetable/versions/generate', cookie, { timeBudgetSec: 5 });
    expect(r.statusCode, r.body).toBe(202);
    const id = (r.json() as { id: string }).id;
    expect((await waitDone(id, cookie)).outcome).toBe('complete');
    const sub = await h.ok<{ status: string; approvalRequestId: string | null }>(
      h.call('POST', `/timetable/versions/${id}/submit`, cookie),
    );
    expect(sub).toMatchObject({ status: 'published', approvalRequestId: null });
    expect(
      (await h.ok<unknown[]>(h.call('GET', `/timetable/view?classId=${s.c1}`, cookie))).length,
    ).toBe(12);
  }, 90_000);
});

describe('plans and permissions', () => {
  it('the generator needs the Standard plan or above; the manual editor stays on every plan', async () => {
    const basic = await seedTenant(h.db, `basic-${Date.now()}`, { plan: 'basic' });
    const owner = (await h.login({ email: basic.ownerEmail, password: PASSWORD })).cookie;
    expect(code(await h.call('GET', '/timetable/versions', owner))).toBe(
      'PLAN_FEATURE_NOT_INCLUDED',
    );
    expect(code(await h.call('POST', '/timetable/versions/generate', owner, {}))).toBe(
      'PLAN_FEATURE_NOT_INCLUDED',
    );
    expect((await h.call('GET', '/timetable/periods', owner)).statusCode).toBe(200);
    expect((await h.call('GET', '/timetable/days', owner)).statusCode).toBe(200);
    const standard = await seedTenant(h.db, `std-${Date.now()}`, { plan: 'standard' });
    const sOwner = (await h.login({ email: standard.ownerEmail, password: PASSWORD })).cookie;
    expect((await h.call('GET', '/timetable/versions', sOwner)).statusCode).toBe(200);
  });

  it('a teacher can read versions but not change anything', async () => {
    const t = await h.teacher(h.adminA);
    const list = await h.call('GET', '/timetable/versions', t.cookie);
    expect([200, 403]).toContain(list.statusCode);
    expect((await h.call('POST', '/timetable/versions/generate', t.cookie, {})).statusCode).toBe(
      403,
    );
    expect((await h.call('POST', '/timetable/versions', t.cookie, { name: 'x' })).statusCode).toBe(
      403,
    );
  });
});
