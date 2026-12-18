import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { recordAudit } from '../src/platform/audit/audit.js';
import { harness } from './harness.js';

type H = Awaited<ReturnType<typeof harness>>;
let h: H;
beforeAll(async () => {
  h = await harness();
}, 120_000);
afterAll(async () => {
  await h?.close();
});

type Log = {
  rows: { id: string; text: string; area: string; at: string; entityId: string | null }[];
  next: string | null;
  areas: { key: string; label: string }[];
  actors: { id: string; name: string }[];
};

/** Writes audit rows straight to the table, in one transaction (so they share one timestamp). */
const writeRows = (
  rows: {
    actorUserId: string;
    action: string;
    entityType?: string;
    entityId?: string;
    meta?: Record<string, unknown>;
  }[],
) =>
  h.db.withTenant(
    {
      tenantId: h.A.institutionId,
      actorUserId: h.A.ownerUserId,
      campus: { campusId: h.A.campusId },
    },
    async (tx) => {
      for (const r of rows) await recordAudit(tx, { institutionId: h.A.institutionId, ...r });
    },
  );

describe('audit log API', () => {
  it('returns sentences, filters by area and pages with a cursor', async () => {
    for (let i = 0; i < 3; i++) await h.student(h.adminA);
    const p1 = await h.ok<Log>(h.call('GET', '/audit/log?area=people&limit=2', h.adminA));
    expect(p1.rows).toHaveLength(2);
    expect(p1.rows.every((r) => r.area === 'people')).toBe(true);
    expect(p1.rows[0]?.text).toMatch(/added student|updated/);
    expect(p1.next).toBeTruthy();
    const p2 = await h.ok<Log>(
      h.call(
        'GET',
        `/audit/log?area=people&limit=2&before=${encodeURIComponent(p1.next as string)}`,
        h.adminA,
      ),
    );
    expect(p2.rows[0]?.id).not.toBe(p1.rows[0]?.id);
    expect(p2.rows.some((r) => p1.rows.some((x) => x.id === r.id))).toBe(false);
    expect(new Date(p2.rows[0]?.at as string) <= new Date(p1.rows[1]?.at as string)).toBe(true);
    expect(p1.areas.map((a) => a.key)).toContain('other');
    expect(p1.actors.length).toBeGreaterThan(0);
  }, 60_000);

  it('names the person a row is about, even when the entry did not store the name', async () => {
    const k = await h.student(h.adminA);
    const log = await h.ok<Log>(h.call('GET', '/audit/log?area=people&limit=20', h.adminA));
    expect(log.rows.map((r) => r.text)).toContain(`alpha owner added student Kid ${k.username}`);
  }, 60_000);

  it('filters by person and by Pakistan-time day, and the old list route still returns an array of sentences', async () => {
    const log = await h.ok<Log>(h.call('GET', '/audit/log?limit=5', h.adminA));
    const actor = log.actors[0] as { id: string };
    const mine = await h.ok<Log>(h.call('GET', `/audit/log?actor=${actor.id}&limit=50`, h.adminA));
    expect(mine.rows.length).toBeGreaterThan(0);
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' });
    const day = await h.ok<Log>(
      h.call('GET', `/audit/log?from=${today}&to=${today}&limit=5`, h.adminA),
    );
    expect(day.rows.length).toBeGreaterThan(0);
    const none = await h.ok<Log>(
      h.call('GET', '/audit/log?from=2001-01-01&to=2001-01-02', h.adminA),
    );
    expect(none.rows).toEqual([]);
    const old = await h.ok<{ text: string; area: string; action: string }[]>(
      h.call('GET', '/audit?action=people.&limit=3', h.adminA),
    );
    expect(Array.isArray(old)).toBe(true);
    expect(old[0]?.text).toBeTruthy();
    expect(old.every((r) => r.action.startsWith('people.'))).toBe(true);
  }, 60_000);

  it('shows one record history and keeps tenants apart', async () => {
    const k = await h.student(h.adminA);
    await h.ok(
      h.call('PATCH', `/people/students/${k.userId}/profile`, h.adminA, { admissionNo: 'Z1' }),
      204,
    );
    const mine = await h.ok<{ text: string }[]>(
      h.call('GET', `/audit/record/user/${k.userId}`, h.adminA),
    );
    expect(mine.some((r) => r.text.includes('profile'))).toBe(true);
    // The entry written when the student was added points at their membership, not at them.
    expect(mine.some((r) => r.text.includes('added student'))).toBe(true);
    const other = await h.ok<unknown[]>(h.call('GET', `/audit/record/user/${k.userId}`, h.adminB));
    expect(other).toEqual([]);
  }, 60_000);

  it('names a staff attendance entry by the person, and never resolves a name from another school', async () => {
    const t = await h.teacher(h.adminA);
    const stranger = await h.student(h.adminB);
    const actorUserId = h.A.ownerUserId;
    await writeRows([
      {
        actorUserId,
        action: 'staff_attendance.recorded',
        entityType: 'staff_attendance',
        entityId: t.userId,
      },
      {
        actorUserId,
        action: 'staff_attendance.recorded',
        entityType: 'staff_attendance',
        entityId: stranger.userId,
      },
      {
        actorUserId,
        action: 'people.student_profile_updated',
        entityType: 'user',
        entityId: stranger.userId,
      },
      {
        actorUserId,
        action: 'people.student_profile_updated',
        entityType: 'student',
        entityId: stranger.userId,
      },
    ]);
    const { rows } = await h.ok<Log>(h.call('GET', '/audit/log?limit=20', h.adminA));
    expect(rows.some((r) => r.text.endsWith('recorded staff attendance for Teach Er'))).toBe(true);
    expect(
      rows.filter((r) => r.text.endsWith('recorded staff attendance for a staff member')),
    ).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain(`Kid ${stranger.username}`);
  }, 60_000);

  it('refuses bad filters and people without audit access', async () => {
    expect((await h.call('GET', '/audit/log?area=nope', h.adminA)).statusCode).toBe(400);
    expect((await h.call('GET', '/audit/log?from=2026-13-01', h.adminA)).statusCode).toBe(400);
    expect((await h.call('GET', '/audit/log?before=junk', h.adminA)).statusCode).toBe(400);
    expect((await h.call('GET', '/audit/record/widget/abc', h.adminA)).statusCode).toBe(400);
    const t = await h.teacher(h.adminA);
    expect((await h.call('GET', '/audit/log', t.cookie)).statusCode).toBe(403);
    expect((await h.call('GET', `/audit/record/user/${t.userId}`, t.cookie)).statusCode).toBe(403);
  }, 60_000);
  it('lists people who changed something, most recent first, and not people who only signed in', async () => {
    const reader = await h.student(h.adminA);
    await h.signIn({ school: h.A.slug, username: reader.username }, reader.tempPassword);
    const first = await h.student(h.adminA);
    const second = await h.student(h.adminA);
    await writeRows([{ actorUserId: first.userId, action: 'people.note_added' }]);
    await writeRows([{ actorUserId: second.userId, action: 'people.note_added' }]);
    const { actors } = await h.ok<Log>(h.call('GET', '/audit/log?limit=1', h.adminA));
    const names = actors.map((a) => a.name);
    // Signed in only (many students do): not offered.
    expect(names).not.toContain(`Kid ${reader.username}`);
    // Changed something: offered, newest activity first.
    expect(names.indexOf(`Kid ${second.username}`)).toBeGreaterThanOrEqual(0);
    expect(names.indexOf(`Kid ${second.username}`)).toBeLessThan(
      names.indexOf(`Kid ${first.username}`),
    );
    expect(names.indexOf(`Kid ${first.username}`)).toBeGreaterThanOrEqual(0);
  }, 90_000);

  it('pages through rows that share one timestamp without skipping or repeating', async () => {
    const a = await h.student(h.adminA);
    await writeRows([
      { actorUserId: a.userId, action: 'people.tied_a' },
      { actorUserId: a.userId, action: 'people.tied_a' },
      { actorUserId: a.userId, action: 'people.tied_a' },
    ]);
    const seen: string[] = [];
    let before = '';
    for (let page = 0; page < 5; page++) {
      const log = await h.ok<Log>(
        h.call('GET', `/audit/log?action=people.tied_a&limit=1${before}`, h.adminA),
      );
      seen.push(...log.rows.map((r) => r.id));
      if (!log.next) break;
      before = `&before=${encodeURIComponent(log.next)}`;
    }
    expect(seen).toHaveLength(3);
    expect(new Set(seen).size).toBe(3);
  }, 60_000);

  it('answers a bad cursor with 400, never 500', async () => {
    const id = '0198b0a0-0000-7000-8000-000000000000';
    for (const before of [
      'junk',
      `|${id}`,
      '2026-12-01 10:00:00+00|',
      `2026-13-45 10:00:00+00|${id}`,
      `2026-02-30 10:00:00+00|${id}`,
      `2026-12-01 25:00:00+00|${id}`,
      '2026-12-01 10:00:00+00|not-a-uuid-at-all-0000-000000000000',
      `2026-12-01 10:00:00+00|${id}|extra`,
    ])
      expect(
        (await h.call('GET', `/audit/log?before=${encodeURIComponent(before)}`, h.adminA))
          .statusCode,
        before,
      ).toBe(400);
    expect(
      (
        await h.call(
          'GET',
          `/audit/log?before=${encodeURIComponent(`2026-12-01 10:00:00.123456+00|${id}`)}`,
          h.adminA,
        )
      ).statusCode,
    ).toBe(200);
  }, 60_000);

  it('names classes and teachers when the entry was written without one, and survives odd entity ids', async () => {
    const c = h.adminA;
    const year = await h.ok<{ id: string }>(
      h.call('POST', '/academics/sessions', c, {
        name: 'Names year',
        startsOn: '2026-04-01',
        endsOn: '2027-03-31',
        isCurrent: true,
      }),
      201,
    );
    const sec = await h.ok<{ id: string }>(
      h.call('POST', '/academics/sections', c, { name: 'Names', sessionId: year.id }),
      201,
    );
    const klass = await h.ok<{ id: string }>(
      h.call('POST', '/academics/classes', c, { sectionId: sec.id, name: 'Reading 7' }),
      201,
    );
    const maths = await h.course(c, klass.id, 'Reading Maths');
    const teacher = await h.teacher(c);
    // Subjects are no longer assigned to classes by hand (courses carry them), but entries
    // written before that still read as a sentence.
    await writeRows([
      {
        actorUserId: h.A.ownerUserId,
        action: 'class.subject_assigned',
        entityType: 'class',
        entityId: klass.id,
        meta: { subjectId: maths.subjectId, teacherUserId: teacher.userId },
      },
    ]);
    // An entry whose entity id is not a uuid must not break the page.
    await writeRows([
      {
        actorUserId: h.A.ownerUserId,
        action: 'class.updated',
        entityType: 'class',
        entityId: 'not-a-uuid',
      },
    ]);
    // A deleted class can no longer be looked up, so its entry carries the name itself.
    const doomed = await h.ok<{ id: string }>(
      h.call('POST', '/academics/classes', c, { sectionId: sec.id, name: 'Doomed 9' }),
      201,
    );
    await h.ok(h.call('DELETE', `/academics/classes/${doomed.id}`, c), 204);
    const text = (await h.ok<Log>(h.call('GET', '/audit/log?limit=100', c))).rows.map(
      (r) => r.text,
    );
    expect(text).toContain('alpha owner created the class Reading 7');
    expect(text).toContain('alpha owner assigned Reading Maths to Reading 7 (taught by Teach Er)');
    expect(text.some((x) => x.startsWith('alpha owner updated a class'))).toBe(true);
    expect(text).toContain('alpha owner deleted the class Doomed 9');
  }, 90_000);

  it("a student's history includes their vouchers: created, paid and deleted", async () => {
    const k = await h.student(h.adminA);
    const make = async (title: string) => {
      await h.ok(
        h.call('POST', '/fees/vouchers', h.adminA, {
          title,
          amountPkr: 1000,
          dueOn: '2030-01-10',
          studentUserIds: [k.userId],
        }),
        201,
      );
      return (
        await h.ok<{ id: string; title: string; studentUserId: string }[]>(
          h.call('GET', '/fees/vouchers', h.adminA),
        )
      ).find((v) => v.studentUserId === k.userId && v.title === title) as { id: string };
    };
    const paid = await make('History paid');
    const gone = await make('History gone');
    await h.ok(
      h.call('POST', `/fees/vouchers/${paid.id}/payments`, h.adminA, {
        amountPkr: 500,
        receivedOn: '2026-12-01',
        method: 'cash',
      }),
      201,
    );
    await h.ok(h.call('DELETE', `/fees/vouchers/${gone.id}`, h.adminA), 204);
    const mine = (
      await h.ok<{ text: string }[]>(h.call('GET', `/audit/record/user/${k.userId}`, h.adminA))
    ).map((r) => r.text);
    // The deleted voucher's creation can no longer be matched to them; its deletion is listed instead.
    expect(mine.filter((x) => x === 'alpha owner created 1 fee voucher')).toHaveLength(1);
    expect(
      mine.some((x) => x.startsWith('alpha owner recorded a payment of PKR 500 on voucher')),
    ).toBe(true);
    expect(mine).toContain('alpha owner deleted 1 fee voucher');
    // One voucher's own page: its creation and payment, not the other voucher's.
    const one = (
      await h.ok<{ text: string }[]>(
        h.call('GET', `/audit/record/fee_voucher/${paid.id}`, h.adminA),
      )
    ).map((r) => r.text);
    expect(one.filter((x) => x === 'alpha owner created 1 fee voucher')).toHaveLength(1);
    expect(one.some((x) => x.includes('recorded a payment'))).toBe(true);
    const deleted = (
      await h.ok<{ text: string }[]>(
        h.call('GET', `/audit/record/fee_voucher/${gone.id}`, h.adminA),
      )
    ).map((r) => r.text);
    expect(deleted).toContain('alpha owner deleted 1 fee voucher');
  }, 90_000);
});
