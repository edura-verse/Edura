import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { harness } from './harness.js';

/** Owner rule 2026-12-12: the class's first lesson of the day is its daily attendance too. */
describe('first lesson of the day fills the daily register', () => {
  let h: Awaited<ReturnType<typeof harness>>;
  let classId: string;
  let first: string; // course taught in the class's first period today
  let second: string; // course taught later the same day
  let teacher: Awaited<ReturnType<typeof h.teacher>>;
  let inClass: string[]; // students of the class, enrolled in both courses
  let outsider: string; // in the first course, but not in the class
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi' }).format(new Date());
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay() || 7; // ISO: 1 = Monday ... 7 = Sunday
  const id = (r: { id: string }) => r.id;

  beforeAll(async () => {
    h = await harness();
    const c = h.adminA;
    const y = new Date().getFullYear();
    const session = id(
      await h.ok(
        h.call('POST', '/academics/sessions', c, {
          name: `${y}-${y + 1}`,
          startsOn: `${y - 1}-01-01`,
          endsOn: `${y + 1}-12-31`,
          isCurrent: true,
        }),
        201,
      ),
    );
    const sec = id(
      await h.ok(h.call('POST', '/academics/sections', c, { name: 'A', sessionId: session }), 201),
    );
    const cls = async (name: string) =>
      id(await h.ok(h.call('POST', '/academics/classes', c, { sectionId: sec, name }), 201));
    classId = await cls('Grade 4');
    const other = await cls('Grade 5');
    teacher = await h.teacher(c); // teaches both courses; not the class teacher
    const course = async (name: string) =>
      id(
        await h.ok(
          h.call('POST', '/courses', c, { name, classId, teacherUserId: teacher.userId }),
          201,
        ),
      );
    first = await course('Islamiat');
    second = await course('Science');
    const period = async (periodNo: number, startsAt: string, endsAt: string) =>
      id(
        await h.ok(
          h.call('POST', '/timetable/periods', c, {
            periodNo,
            name: `P${periodNo}`,
            startsAt,
            endsAt,
          }),
          201,
        ),
      );
    // Period 21 is earlier in the day but empty for this class, so the first lesson is period 22.
    await period(21, '06:00', '06:30');
    const p22 = await period(22, '06:40', '07:20');
    const p23 = await period(23, '07:30', '08:10');
    for (const [courseId, periodId] of [
      [first, p22],
      [second, p23],
    ])
      await h.ok(h.call('PUT', '/timetable/entries', c, { courseId, day: weekday, periodId }));
    inClass = [(await h.student(c)).userId, (await h.student(c)).userId];
    outsider = (await h.student(c)).userId;
    await h.ok(
      h.call('POST', `/academics/classes/${classId}/students`, c, { studentUserIds: inClass }),
    );
    await h.ok(
      h.call('POST', `/academics/classes/${other}/students`, c, { studentUserIds: [outsider] }),
    );
    await h.ok(
      h.call('POST', `/courses/${first}/students`, c, { studentUserIds: [...inClass, outsider] }),
    );
    await h.ok(h.call('POST', `/courses/${second}/students`, c, { studentUserIds: inClass }));
  });
  afterAll(() => h.close());

  const mark = (courseId: string, statuses: Record<string, string>) =>
    h.ok<{ saved: number; dailyRegister: boolean }>(
      h.call('PUT', '/attendance', teacher.cookie, {
        courseId,
        date: today,
        marks: Object.entries(statuses).map(([studentUserId, status]) => ({
          studentUserId,
          status,
        })),
      }),
    );
  const daily = async () =>
    Object.fromEntries(
      (
        await h.ok<{ students: { studentUserId: string; status: string | null }[] }>(
          h.call('GET', `/class-attendance/sheet?classId=${classId}&date=${today}`, h.adminA),
        )
      ).students.map((s) => [s.studentUserId, s.status]),
    );
  const firstLesson = async (courseId: string) =>
    (
      await h.ok<{ firstLesson: boolean }>(
        h.call('GET', `/attendance/sheet?courseId=${courseId}&date=${today}`, teacher.cookie),
      )
    ).firstLesson;

  it('the course register says which lesson is the first of the day', async () => {
    expect(await firstLesson(first)).toBe(true);
    expect(await firstLesson(second)).toBe(false);
  });

  it('the course list names the class and section of each course', async () => {
    const list = await h.ok<{ id: string; className: string; sectionName: string }[]>(
      h.call('GET', '/courses', teacher.cookie),
    );
    expect(list.find((c) => c.id === first)).toMatchObject({
      className: 'Grade 4',
      sectionName: 'A',
    });
  });

  it('a later lesson stays course-only', async () => {
    const [a, b] = inClass as [string, string];
    expect((await mark(second, { [a]: 'absent', [b]: 'absent' })).dailyRegister).toBe(false);
    expect(await daily()).toEqual({ [a]: null, [b]: null });
  });

  it('the first lesson fills the daily register, skipping students not in the class', async () => {
    const [a, b] = inClass as [string, string];
    const r = await mark(first, { [a]: 'present', [b]: 'absent', [outsider]: 'present' });
    expect(r).toEqual({ saved: 3, dailyRegister: true });
    expect(await daily()).toEqual({ [a]: 'present', [b]: 'absent' });
    // Saving the first lesson again updates the register.
    await mark(first, { [a]: 'late', [b]: 'present' });
    expect(await daily()).toEqual({ [a]: 'late', [b]: 'present' });
  });

  it('a finalised day is never changed by the first lesson', async () => {
    const [a, b] = inClass as [string, string];
    await h.ok(
      h.call('PUT', '/class-attendance', h.adminA, {
        classId,
        date: today,
        marks: [
          { studentUserId: a, status: 'present' },
          { studentUserId: b, status: 'present' },
        ],
        finalize: true,
      }),
    );
    const r = await mark(first, { [a]: 'absent', [b]: 'absent' });
    expect(r.dailyRegister).toBe(false);
    expect(await daily()).toEqual({ [a]: 'present', [b]: 'present' });
  });
});
