import 'reflect-metadata';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { memberships } from '../src/modules/tenancy/infrastructure/schema.js';
import { harness, uniq } from './harness.js';

/**
 * QA: timetable, calendar, fees, homework and library through their boundaries and illegal moves.
 * One school with a year, a class of three students and a teacher; each describe block uses its own
 * data so the blocks do not disturb each other.
 */
let h: Awaited<ReturnType<typeof harness>>;
let admin: string;
let classId: string;
let class2: string;
let teacher: Awaited<ReturnType<typeof h.teacher>>;
let outsider: Awaited<ReturnType<typeof h.teacher>>;
let kids: Awaited<ReturnType<typeof h.student>>[];
let maths: string;
let english: string;

const post = (url: string, body: unknown, cookie = admin) => h.call('POST', url, cookie, body);
const put = (url: string, body: unknown, cookie = admin) => h.call('PUT', url, cookie, body);
const get = <T>(url: string, cookie = admin) => h.ok<T>(h.call('GET', url, cookie));
const kidCookies = new Map<string, string>();
/** Signs a student in once; later calls reuse the session (a temporary password works only once). */
const asKid = async (k: { userId: string; username: string; tempPassword: string } | undefined) => {
  if (!k) throw new Error('no student');
  const known = kidCookies.get(k.userId);
  if (known) return known;
  const c = await h.signIn({ school: h.A.slug, username: k.username }, k.tempPassword);
  kidCookies.set(k.userId, c);
  return c;
};

beforeAll(async () => {
  h = await harness();
  admin = h.adminA;
  await h.ok(
    post('/academics/sessions', {
      name: 'QA Year',
      startsOn: '2026-01-01',
      endsOn: '2026-12-31',
      isCurrent: true,
    }),
    201,
  );
  teacher = await h.teacher(admin);
  outsider = await h.teacher(admin);
  const sec = (await h.ok<{ id: string }>(post('/academics/sections', { name: 'QA' }), 201)).id;
  const mk = async (name: string, extra: Record<string, unknown> = {}) =>
    (
      await h.ok<{ id: string }>(
        post('/academics/classes', { sectionId: sec, name, ...extra }),
        201,
      )
    ).id;
  classId = await mk('QA-1', { classTeacherUserId: teacher.userId });
  class2 = await mk('QA-2');
  maths = (await h.ok<{ id: string }>(post('/academics/subjects', { name: 'Maths' }), 201)).id;
  english = (await h.ok<{ id: string }>(post('/academics/subjects', { name: 'English' }), 201)).id;
  await h.ok(
    put(`/academics/classes/${classId}/subjects/${maths}`, { teacherUserId: teacher.userId }),
    204,
  );
  kids = [await h.student(admin), await h.student(admin), await h.student(admin)];
  await h.ok(
    post(`/academics/classes/${classId}/students`, { studentUserIds: kids.map((k) => k.userId) }),
  );
});
afterAll(() => h.close());

describe('timetable', () => {
  const period = (no: number, name: string, from: string, to: string, isBreak = false) =>
    post('/timetable/periods', { periodNo: no, name, startsAt: from, endsAt: to, isBreak });
  let p1: string;
  let p2: string;
  let brk: string;

  it('periods may not overlap, may touch, and must be valid', async () => {
    const a = await period(1, 'P1', '08:00', '08:40');
    expect(a.statusCode, a.body).toBe(201);
    p1 = a.json().id;
    expect((await period(2, 'Clash', '08:30', '09:10')).json().code).toBe(
      'ACADEMICS_PERIOD_OVERLAP',
    );
    expect((await period(2, 'Inside', '08:10', '08:20')).json().code).toBe(
      'ACADEMICS_PERIOD_OVERLAP',
    );
    const b = await period(2, 'P2', '08:40', '09:20'); // touches P1: allowed
    expect(b.statusCode).toBe(201);
    p2 = b.json().id;
    expect((await period(2, 'Dup number', '10:00', '10:40')).statusCode).toBe(409);
    expect((await period(3, 'Backwards', '11:00', '10:00')).statusCode).toBe(400);
    expect((await period(3, 'Same', '11:00', '11:00')).statusCode).toBe(400);
    expect((await period(3, 'Bad hour', '25:00', '26:00')).statusCode).toBe(400);
    expect((await period(0, 'Zero', '12:00', '12:30')).statusCode).toBe(400);
    const br = await period(3, 'Break', '09:20', '09:40', true);
    brk = br.json().id;
    expect((await get<{ minutes: number }[]>('/timetable/periods')).map((p) => p.minutes)).toEqual([
      40, 40, 20,
    ]);
  });

  it('lessons: a break holds none, a slot holds one class lesson, and the same slot is replaced', async () => {
    const entry = (extra: Record<string, unknown>) =>
      put('/timetable/entries', { classId, day: 1, periodId: p1, subjectId: maths, ...extra });
    expect((await entry({ periodId: brk })).json().code).toBe('TIMETABLE_BREAK_PERIOD');
    expect((await entry({ day: 0 })).statusCode).toBe(400);
    expect((await entry({ day: 8 })).statusCode).toBe(400);
    expect((await entry({ teacherUserId: teacher.userId })).statusCode).toBe(200);
    // Same class, same slot, another subject: replaces, never conflicts with itself.
    expect((await entry({ subjectId: english, teacherUserId: teacher.userId })).statusCode).toBe(
      200,
    );
    const view = await get<{ subject: string }[]>(`/timetable/view?classId=${classId}`);
    expect(view).toHaveLength(1);
    expect(view[0]?.subject).toBe('English');
  });

  it('a teacher cannot be in two classes at once, nor a room in two places', async () => {
    const clash = await put('/timetable/entries', {
      classId: class2,
      day: 1,
      periodId: p1,
      subjectId: maths,
      teacherUserId: teacher.userId,
    });
    expect(clash.json().code).toBe('TIMETABLE_TEACHER_CONFLICT');
    // A different slot is fine.
    expect(
      (
        await put('/timetable/entries', {
          classId: class2,
          day: 1,
          periodId: p2,
          subjectId: maths,
          teacherUserId: teacher.userId,
        })
      ).statusCode,
    ).toBe(200);
    const room = (await h.ok<{ id: string }>(post('/academics/rooms', { name: 'Lab 1' }), 201)).id;
    await h.ok(
      put('/timetable/entries', { classId, day: 2, periodId: p1, subjectId: maths, roomId: room }),
    );
    expect(
      (
        await put('/timetable/entries', {
          classId: class2,
          day: 2,
          periodId: p1,
          subjectId: maths,
          roomId: room,
        })
      ).json().code,
    ).toBe('TIMETABLE_ROOM_CONFLICT');
  });

  it('views by teacher and by student, and only managers may change it', async () => {
    const byTeacher = await get<unknown[]>(`/timetable/view?teacherUserId=${teacher.userId}`);
    expect(byTeacher).toHaveLength(2);
    const k = await asKid(kids[0]);
    const mine = await get<{ entries: { className: string }[] }[]>('/me/timetable', k);
    expect(mine[0]?.entries.every((e) => e.className === 'QA-1')).toBe(true);
    expect(mine[0]?.entries.length).toBe(2);
    expect(
      (
        await put(
          '/timetable/entries',
          { classId, day: 3, periodId: p1, subjectId: maths },
          teacher.cookie,
        )
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await post(
          '/timetable/periods',
          { periodNo: 9, name: 'x', startsAt: '15:00', endsAt: '15:30' },
          teacher.cookie,
        )
      ).statusCode,
    ).toBe(403);
  });

  it('clearing a lesson works; a period still in use cannot be deleted', async () => {
    expect((await h.call('DELETE', `/timetable/periods/${p1}`, admin)).statusCode).toBe(409);
    const q = `classId=${classId}&day=1&periodId=${p1}`;
    expect((await h.call('DELETE', `/timetable/entries?${q}`, admin)).statusCode).toBe(204);
    expect((await get<unknown[]>(`/timetable/view?classId=${classId}`)).length).toBe(1); // day 2 remains
  });
});

describe('calendar', () => {
  const ev = (extra: Record<string, unknown> = {}) =>
    post('/calendar', {
      title: `Event ${uniq()}`,
      category: 'event',
      startsOn: '2026-12-12',
      endsOn: '2026-12-12',
      ...extra,
    });
  it('refuses events that end before they start or have a bad category', async () => {
    expect((await ev({ endsOn: '2026-12-11' })).statusCode).toBe(400);
    expect((await ev({ category: 'party' })).statusCode).toBe(400);
    expect((await ev({ startsOn: '2026-13-01' })).statusCode).toBe(400);
    expect((await ev({ audience: [] })).statusCode).toBe(400);
  });

  it('drafts are private, publishing reaches the chosen audience only, unpublishing hides again', async () => {
    const kid = await asKid(kids[1]);
    const titles = async (cookie: string, q = '') =>
      (await get<{ title: string }[]>(`/calendar${q}`, cookie)).map((e) => e.title);
    const draft = await ev({ title: 'Draft party' });
    const e = draft.json().id as string;
    expect(await titles(kid)).not.toContain('Draft party');
    expect(await titles(admin)).toContain('Draft party'); // managers see drafts
    expect((await post(`/calendar/${e}/publish`, {})).statusCode).toBe(204);
    expect(await titles(kid)).toContain('Draft party');
    // Staff-only events are invisible to students.
    const staffOnly = (await ev({ title: 'Staff only', audience: ['staff'], publish: true })).json()
      .id as string;
    expect(await titles(kid)).not.toContain('Staff only');
    expect(await titles(teacher.cookie)).toContain('Staff only');
    // Changing the audience takes effect at once.
    expect(
      (await h.call('PATCH', `/calendar/${staffOnly}`, admin, { audience: ['staff', 'students'] }))
        .statusCode,
    ).toBe(204);
    expect(await titles(kid)).toContain('Staff only');
    expect((await post(`/calendar/${e}/unpublish`, {})).statusCode).toBe(204);
    expect(await titles(kid)).not.toContain('Draft party');
    // Date filters.
    await ev({
      title: 'January fair',
      startsOn: '2027-01-10',
      endsOn: '2027-01-12',
      publish: true,
    });
    expect(await titles(admin, '?from=2027-01-11&to=2027-01-31')).toContain('January fair');
    expect(await titles(admin, '?from=2027-02-01')).not.toContain('January fair');
    expect(await titles(admin, '?to=2027-01-09')).not.toContain('January fair');
    // Delete, and a teacher cannot manage events.
    expect((await h.call('DELETE', `/calendar/${staffOnly}`, admin)).statusCode).toBe(204);
    expect((await h.call('DELETE', `/calendar/${staffOnly}`, admin)).statusCode).toBe(404);
    expect((await ev({})).statusCode).toBe(201);
    expect(
      (
        await post(
          '/calendar',
          { title: 'Nope', startsOn: '2026-12-12', endsOn: '2026-12-12' },
          teacher.cookie,
        )
      ).statusCode,
    ).toBe(403);
  });
});

describe('fees', () => {
  const voucher = (extra: Record<string, unknown>) =>
    post('/fees/vouchers', {
      title: `Fee ${uniq()}`,
      amountPkr: 1000,
      dueOn: '2099-01-01',
      studentUserIds: [kids[0]?.userId],
      ...extra,
    });
  const v = (id: string) =>
    get<{ status: string; balanceMinor: number; paidMinor: number; amountMinor: number }>(
      `/fees/vouchers/${id}`,
    );
  const pay = (id: string, amountPkr: number, extra: Record<string, unknown> = {}) =>
    post(`/fees/vouchers/${id}/payments`, {
      amountPkr,
      receivedOn: '2026-11-01',
      method: 'cash',
      ...extra,
    });
  const adjust = (id: string, kind: string, amountMinor: number) =>
    post(`/finance/vouchers/${id}/adjustments`, { kind, amountMinor, reason: 'QA reason' });

  it('validates amounts, dates and who the voucher is for', async () => {
    expect((await voucher({ amountPkr: 0 })).statusCode).toBe(400);
    expect((await voucher({ amountPkr: -5 })).statusCode).toBe(400);
    expect((await voucher({ amountPkr: 10_000_001 })).statusCode).toBe(400);
    expect((await voucher({ amountPkr: 12.5 })).statusCode).toBe(400);
    expect((await voucher({ dueOn: '2026-02-30' })).statusCode).toBe(400);
    expect((await voucher({ allActive: true })).statusCode).toBe(400); // both
    expect((await voucher({ studentUserIds: undefined })).statusCode).toBe(400); // neither
    expect((await voucher({ studentUserIds: [] })).statusCode).toBe(400);
  });

  it('bills only active students: pending ones are skipped by allActive and refused when named', async () => {
    const username = `pend.${uniq()}`;
    await post('/people/students', {
      name: 'Unpaid Kid',
      username,
      guardian: { name: 'Guardian', email: `g-${uniq()}@example.test`, phone: '0300 1234567' },
    });
    const list = await get<{ userId: string; username: string }[]>('/people/students');
    const pending = list.find((s) => s.username === username)?.userId as string;
    expect((await voucher({ studentUserIds: [pending] })).json().code).toBe('STUDENT_NOT_ACTIVE');
    const all = await h.ok<{ created: number }>(
      voucher({ studentUserIds: undefined, allActive: true }),
      201,
    );
    const active = list.filter((s) => s.userId !== pending).length;
    expect(all.created).toBeGreaterThanOrEqual(3);
    expect(all.created).toBeLessThanOrEqual(active);
    const mine = await get<{ studentUserId: string }[]>('/fees/vouchers');
    expect(mine.some((x) => x.studentUserId === pending)).toBe(false);
  });

  it('payments: partial, exact, overpayment, zero; status follows the money and the due date', async () => {
    const id = (
      await h.ok<{ id: string }>(
        h.call('POST', '/finance/structures', admin, {
          name: `S ${uniq()}`,
          kind: 'other',
          amountMinor: 100000,
          studentUserId: kids[1]?.userId,
        }),
        201,
      )
    ).id;
    expect(
      (
        await h.ok<{ created: number }>(
          post(`/finance/structures/${id}/generate`, { period: '2026-11', dueOn: '2099-01-01' }),
        )
      ).created,
    ).toBe(1);
    const vid = (
      await get<{ id: string; studentUserId: string; title: string }[]>('/fees/vouchers')
    ).find((x) => x.studentUserId === kids[1]?.userId && x.title.includes('2026-11'))?.id as string;
    expect((await v(vid)).status).toBe('unpaid');
    expect((await pay(vid, 0)).statusCode).toBe(400);
    expect((await pay(vid, 1001)).json().code).toBe('FEE_OVERPAYMENT');
    expect((await pay(vid, 400)).statusCode).toBe(201);
    expect(await v(vid)).toMatchObject({
      status: 'partial',
      paidMinor: 40000,
      balanceMinor: 60000,
    });
    expect((await pay(vid, 601)).json().code).toBe('FEE_OVERPAYMENT');
    expect((await pay(vid, 600)).statusCode).toBe(201);
    expect(await v(vid)).toMatchObject({ status: 'paid', balanceMinor: 0 });
    expect((await pay(vid, 1)).json().code).toBe('FEE_OVERPAYMENT');
    // The generator never bills the same period twice.
    const again = await h.ok<{ created: number; skipped: number }>(
      post(`/finance/structures/${id}/generate`, { period: '2026-11', dueOn: '2099-01-01' }),
    );
    expect(again).toEqual({ created: 0, skipped: 1 });
    // A voucher already past its due date and unpaid is overdue; once paid in full it is paid.
    const late = await h.ok<{ created: number }>(
      voucher({ title: 'Old fee', dueOn: '2020-01-01', studentUserIds: [kids[2]?.userId] }),
      201,
    );
    expect(late.created).toBe(1);
    const lid = (await get<{ id: string; title: string }[]>('/fees/vouchers')).find(
      (x) => x.title === 'Old fee',
    )?.id as string;
    expect((await v(lid)).status).toBe('overdue');
    expect((await pay(lid, 1000)).statusCode).toBe(201);
    expect((await v(lid)).status).toBe('paid');
  });

  it('adjustments keep the balance honest: no negative fee, nothing below what was paid', async () => {
    await voucher({ title: 'Adj fee', studentUserIds: [kids[0]?.userId] });
    const vid = (await get<{ id: string; title: string }[]>('/fees/vouchers')).find(
      (x) => x.title === 'Adj fee',
    )?.id as string;
    expect((await adjust(vid, 'scholarship', 100001)).json().code).toBe('FEE_ADJUSTMENT_EXCEEDS'); // more than the fee
    expect((await adjust(vid, 'discount', 0)).statusCode).toBe(400);
    expect((await adjust(vid, 'scholarship', 30000)).statusCode).toBe(201);
    expect((await v(vid)).amountMinor).toBe(70000);
    expect((await pay(vid, 500)).statusCode).toBe(201);
    // 700 due, 500 paid: a further 300 discount would drop it below what was paid.
    expect((await adjust(vid, 'waiver', 30000)).json().code).toBe('FEE_ADJUSTMENT_EXCEEDS');
    expect((await adjust(vid, 'waiver', 20000)).statusCode).toBe(201);
    expect(await v(vid)).toMatchObject({ amountMinor: 50000, paidMinor: 50000, status: 'paid' });
    expect((await adjust(vid, 'late_fee', 5000)).statusCode).toBe(201); // a charge reopens it
    expect(await v(vid)).toMatchObject({ amountMinor: 55000, balanceMinor: 5000 });
    expect((await v(vid)).status).not.toBe('paid');
    // Reductions can be typed with either sign.
    expect((await adjust(vid, 'discount', -1000)).statusCode).toBe(201);
    expect((await v(vid)).amountMinor).toBe(54000);
  });

  it('late fees are charged once, only to overdue vouchers that still owe money', async () => {
    const before = await h.ok<{ charged: number }>(
      post('/finance/late-fees', { amountMinor: 20000, reason: 'Late' }),
    );
    const again = await h.ok<{ charged: number }>(
      post('/finance/late-fees', { amountMinor: 20000, reason: 'Late' }),
    );
    expect(before.charged).toBeGreaterThanOrEqual(0);
    expect(again.charged).toBe(0);
  });

  it('the overview adds up: collected plus outstanding equals what is due', async () => {
    const o = await get<{
      dueMinor: number;
      collectedMinor: number;
      outstandingMinor: number;
      generatedMinor: number;
      adjustmentsMinor: number;
    }>('/finance/overview');
    expect(o.collectedMinor + o.outstandingMinor).toBe(o.dueMinor);
    expect(o.generatedMinor + o.adjustmentsMinor).toBe(o.dueMinor);
  });

  it('structures: inactive ones cannot generate, bad periods and double targets are refused', async () => {
    const mk = (extra: Record<string, unknown>) =>
      post('/finance/structures', {
        name: `S ${uniq()}`,
        kind: 'monthly',
        amountMinor: 50000,
        ...extra,
      });
    expect((await mk({ classId, studentUserId: kids[0]?.userId })).statusCode).toBe(400);
    expect((await mk({ amountMinor: 0 })).statusCode).toBe(400);
    expect((await mk({ kind: 'bribe' })).statusCode).toBe(400);
    const s = (await h.ok<{ id: string }>(mk({ classId }), 201)).id;
    expect(
      (await post(`/finance/structures/${s}/generate`, { period: '2026-13', dueOn: '2026-12-01' }))
        .statusCode,
    ).toBe(400);
    expect(
      (await post(`/finance/structures/${s}/generate`, { period: '2026-12', dueOn: '2026-12-32' }))
        .statusCode,
    ).toBe(400);
    const made = await h.ok<{ created: number }>(
      post(`/finance/structures/${s}/generate`, { period: '2026-12', dueOn: '2026-12-10' }),
    );
    expect(made.created).toBe(3); // the class's three students
    await h.ok(h.call('PATCH', `/finance/structures/${s}`, admin, { active: false }), 204);
    expect(
      (await post(`/finance/structures/${s}/generate`, { period: '2027-01', dueOn: '2027-01-10' }))
        .statusCode,
    ).toBe(404);
  });

  it('ledger entries are positive, voided with a reason, and voided only once', async () => {
    const add = (extra: Record<string, unknown>) =>
      post('/finance/ledger', {
        kind: 'expense',
        category: 'Repairs',
        amountMinor: 5000,
        onDate: '2026-11-02',
        ...extra,
      });
    expect((await add({ amountMinor: 0 })).statusCode).toBe(400);
    expect((await add({ amountMinor: -5 })).statusCode).toBe(400);
    expect((await add({ onDate: '2026-02-30' })).statusCode).toBe(400);
    const id = (await h.ok<{ id: string }>(add({}), 201)).id;
    expect((await post(`/finance/ledger/${id}/void`, { reason: '' })).statusCode).toBe(400);
    expect(
      (await post(`/finance/ledger/${id}/void`, { reason: 'Entered twice' })).statusCode,
    ).toBeLessThan(300);
    expect((await post(`/finance/ledger/${id}/void`, { reason: 'Again' })).statusCode).toBe(404);
  });
});

describe('homework', () => {
  let hw: string;
  const create = (extra: Record<string, unknown> = {}, cookie = admin) =>
    post(
      '/homework',
      {
        classId,
        subjectId: maths,
        title: `HW ${uniq()}`,
        dueOn: '2099-01-01',
        maxMarks: 10,
        ...extra,
      },
      cookie,
    );
  const submit = (
    id: string,
    cookie: string,
    body: Record<string, unknown> = { answer: 'My answer' },
  ) => post(`/homework/${id}/submit`, body, cookie);
  const grade = (id: string, user: string, body: Record<string, unknown>, cookie = admin) =>
    put(`/homework/${id}/grade/${user}`, body, cookie);
  let kidCookie: string;

  it('only the class’s teachers can set homework; others see nothing', async () => {
    expect((await create({}, outsider.cookie)).statusCode).toBe(404);
    const made = await create({}, teacher.cookie);
    expect(made.statusCode, made.body).toBe(201);
    hw = made.json().id;
    expect((await h.call('GET', `/homework/${hw}`, outsider.cookie)).statusCode).toBe(404);
    expect(
      (await get<{ id: string }[]>('/homework', outsider.cookie)).map((x) => x.id),
    ).not.toContain(hw);
    expect((await get<{ id: string }[]>('/homework', teacher.cookie)).map((x) => x.id)).toContain(
      hw,
    );
    expect((await create({ dueOn: '2026-02-30' })).statusCode).toBe(400);
    expect((await create({ maxMarks: 0 })).statusCode).toBe(400);
  });

  it('students hand in work; late work is flagged; a student outside the class cannot', async () => {
    kidCookie = await asKid(kids[0]);
    expect((await submit(hw, kidCookie, {})).statusCode).toBe(400); // nothing written
    expect((await submit(hw, kidCookie)).json()).toEqual({ late: false });
    expect((await submit(hw, kidCookie, { answer: 'Better answer' })).statusCode).toBe(200); // may resubmit before grading
    const past = (
      await h.ok<{ id: string }>(create({ dueOn: '2020-01-01', title: 'Old homework' }), 201)
    ).id;
    expect((await submit(past, kidCookie)).json()).toEqual({ late: true });
    const stranger = await h.student(admin);
    const sc = await h.signIn(
      { school: h.A.slug, username: stranger.username },
      stranger.tempPassword,
    );
    expect((await submit(hw, sc)).statusCode).toBe(404);
    const mine = await get<{ id: string; status: string }[]>('/homework/mine', kidCookie);
    expect(mine.find((x) => x.id === hw)?.status).toBe('submitted');
    expect(mine.find((x) => x.id === past)?.status).toBe('submitted');
  });

  it('marking stays within the maximum; a marked submission can no longer be replaced', async () => {
    const k = kids[0]?.userId as string;
    expect((await grade(hw, k, { marks: 11 })).json().code).toBe('RESULT_MARKS_EXCEED_TOTAL');
    expect((await grade(hw, k, { marks: -1 })).statusCode).toBe(400);
    expect((await grade(hw, kids[2]?.userId as string, { marks: 5 })).statusCode).toBe(404); // never submitted
    expect((await grade(hw, k, { marks: 8, feedback: 'Good' }, outsider.cookie)).statusCode).toBe(
      404,
    );
    expect((await grade(hw, k, { marks: 8, feedback: 'Good' }, teacher.cookie)).statusCode).toBe(
      204,
    );
    expect((await submit(hw, kidCookie, { answer: 'Sneaky change' })).json().code).toBe(
      'HOMEWORK_ALREADY_GRADED',
    );
    const detail = await get<{
      students: { userId: string; marks: number | null; answer: string | null }[];
    }>(`/homework/${hw}`, teacher.cookie);
    expect(detail.students.find((s) => s.userId === k)).toMatchObject({
      marks: 8,
      answer: 'Better answer',
    });
  });

  it('changing only the feedback keeps the mark', async () => {
    const k = kids[0]?.userId as string;
    expect((await grade(hw, k, { feedback: 'Well done overall' }, teacher.cookie)).statusCode).toBe(
      204,
    );
    const detail = await get<{
      students: { userId: string; marks: number | null; feedback: string | null }[];
    }>(`/homework/${hw}`, teacher.cookie);
    expect(detail.students.find((s) => s.userId === k)).toMatchObject({
      marks: 8,
      feedback: 'Well done overall',
    });
  });
});

describe('library', () => {
  let book: string;
  const issue = (user: string, dueOn = '2099-01-01') =>
    post('/library/loans', { bookId: book, borrowerUserId: user, dueOn });
  const loans = () =>
    get<{ id: string; borrowerUserId: string; returnedOn: string | null; fineMinor: number }[]>(
      '/library/loans',
    );
  const copies = async () =>
    (await get<{ id: string; available: number; issued: number }[]>('/library/books')).find(
      (b) => b.id === book,
    );

  it('lends only the copies it has, and returns free them up', async () => {
    book = (
      await h.ok<{ id: string }>(
        post('/library/books', { title: `QA Book ${uniq()}`, copies: 2 }),
        201,
      )
    ).id;
    expect(
      (await post('/library/books', { title: 'Bad ISBN', copies: 1, isbn: 'abc' })).statusCode,
    ).toBe(400);
    expect((await post('/library/books', { title: 'No copies', copies: 0 })).statusCode).toBe(400);
    const a = await h.ok<{ id: string }>(issue(kids[0]?.userId as string), 201);
    await h.ok(issue(kids[1]?.userId as string), 201);
    expect((await issue(kids[2]?.userId as string)).json().code).toBe('LIBRARY_NO_COPIES');
    expect(await copies()).toMatchObject({ available: 0, issued: 2 });
    expect((await post(`/library/loans/${a.id}/return`, {})).statusCode).toBeLessThan(300);
    expect((await post(`/library/loans/${a.id}/return`, {})).json().code).toBe(
      'LIBRARY_ALREADY_RETURNED',
    );
    expect(await copies()).toMatchObject({ available: 1, issued: 1 });
    expect((await issue(kids[2]?.userId as string)).statusCode).toBe(201);
  });

  it('copies cannot drop below what is out; the fine is days late times the daily rate', async () => {
    expect(
      (await h.call('PATCH', `/library/books/${book}`, admin, { copies: 1 })).json().code,
    ).toBe('LIBRARY_COPIES_IN_USE');
    expect((await h.call('PATCH', `/library/books/${book}`, admin, { copies: 3 })).statusCode).toBe(
      204,
    );
    const open = (await loans()).find((l) => l.borrowerUserId === kids[1]?.userId && !l.returnedOn);
    // Make this loan three days overdue.
    await h.db.withPlatform({ actor: 'qa', action: 'qa.age_loan', reason: 'fixture' }, (tx) =>
      tx.execute(
        sql`update book_loans set issued_on = current_date - 10, due_on = current_date - 3 where id = ${open?.id}`,
      ),
    );
    const r = await h.ok<{ daysLate: number; fineMinor: number }>(
      post(`/library/loans/${open?.id}/return`, {}),
    );
    expect(r.daysLate).toBe(3);
    expect(r.fineMinor).toBe(1500); // 3 days x PKR 5 default
    expect((await loans()).find((l) => l.id === open?.id)?.fineMinor).toBe(1500);
  });

  it('only active students and staff can borrow, and a loan cannot be due before today', async () => {
    const username = `libpend.${uniq()}`;
    await post('/people/students', {
      name: 'Pending Reader',
      username,
      guardian: { name: 'Guardian', email: `g-${uniq()}@example.test`, phone: '0300 1234567' },
    });
    const list =
      await get<{ userId: string; username: string; membershipId: string }[]>('/people/students');
    const pending = list.find((s) => s.username === username);
    expect((await issue(pending?.userId as string)).json().code).toBe('STUDENT_NOT_ACTIVE');
    expect((await issue(kids[2]?.userId as string, '2020-01-01')).statusCode).toBe(400);
    expect((await issue('00000000-0000-0000-0000-000000000000')).statusCode).toBeGreaterThanOrEqual(
      400,
    );
    // Once approved, they can borrow.
    await h.db.withPlatform({ actor: 'qa', action: 'qa.approve', reason: 'fixture' }, (tx) =>
      tx
        .update(memberships)
        .set({ status: 'active' })
        .where(eq(memberships.id, pending?.membershipId as string)),
    );
    expect((await issue(pending?.userId as string)).statusCode).toBe(201);
  });
});

describe('messages to a class', () => {
  it('reach only the audience chosen: students, their guardians, or the class teachers', async () => {
    const kid = await h.student(admin);
    await h.ok(post(`/academics/classes/${class2}/students`, { studentUserIds: [kid.userId] }));
    const kc = await h.signIn({ school: h.A.slug, username: kid.username }, kid.tempPassword);
    const gc = await h.signIn({ email: kid.guardianEmail }, kid.guardianTemp as string);
    const inbox = async (cookie: string, title: string) =>
      (await get<{ title: string }[]>('/communications/notifications', cookie)).filter(
        (n) => n.title === title,
      ).length;
    const send = (title: string, audience: string[]) =>
      post('/communications', {
        kind: 'class_message',
        title,
        body: 'Please note this.',
        audience,
        classId: class2,
      });
    expect((await send('For guardians', ['guardians'])).statusCode).toBe(201);
    expect(await inbox(gc, 'For guardians')).toBe(1);
    expect(await inbox(kc, 'For guardians')).toBe(0);
    expect((await send('For students', ['students'])).statusCode).toBe(201);
    expect(await inbox(kc, 'For students')).toBe(1);
    expect(await inbox(gc, 'For students')).toBe(0);
    // Staff: only the teachers of that class (class2 has none yet, so nobody; the outsider gets nothing).
    await h.ok(
      h.call('PATCH', `/academics/classes/${class2}`, admin, {
        classTeacherUserId: outsider.userId,
      }),
      204,
    );
    expect((await send('For staff', ['staff'])).statusCode).toBe(201);
    expect(await inbox(outsider.cookie, 'For staff')).toBe(1);
    expect(await inbox(teacher.cookie, 'For staff')).toBe(0);
    expect(await inbox(kc, 'For staff')).toBe(0);
  });
});
