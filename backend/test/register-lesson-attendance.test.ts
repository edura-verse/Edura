import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { harness } from './harness.js';

/**
 * Owner rules 2026-12-12/13: the class teacher's lesson is the class's daily attendance too; on days
 * the class teacher has no lesson, or with no class teacher, the first lesson of the day is.
 */
describe('a lesson fills the daily register', () => {
  let h: Awaited<ReturnType<typeof harness>>;
  let classId: string;
  let first: string; // course taught in the class's first period today
  let second: string; // course taught later the same day
  let teacher: Awaited<ReturnType<typeof h.teacher>>; // teaches the first lesson
  let teacher2: Awaited<ReturnType<typeof h.teacher>>; // teaches the later lesson
  let inClass: string[]; // students of the class, enrolled in both courses
  let outsider: string; // in the first course, but not in the class
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi' }).format(new Date());
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay() || 7; // ISO: 1 = Monday ... 7 = Sunday
  const daysAgo = (n: number) =>
    new Date(Date.parse(`${today}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
  const lastWeek = daysAgo(7); // same weekday, same timetable
  const yesterday = daysAgo(1); // a weekday with no lessons for the class
  const id = (r: { id: string }) => r.id;

  beforeAll(async () => {
    h = await harness();
    const c = h.adminA;
    // The lessons are timetabled for today, so today must be a working day, Sunday included.
    await h.ok(h.call('PUT', '/settings', c, { workingDays: [1, 2, 3, 4, 5, 6, 7] }), 204);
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
    teacher = await h.teacher(c);
    teacher2 = await h.teacher(c);
    const course = async (name: string, teacherUserId: string) =>
      id(await h.ok(h.call('POST', '/courses', c, { name, classId, teacherUserId }), 201));
    first = await course('Islamiat', teacher.userId);
    second = await course('Science', teacher2.userId);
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

  const mark = (courseId: string, statuses: Record<string, string>, date = today) =>
    h.ok<{ saved: number; dailyRegister: boolean }>(
      h.call('PUT', '/attendance', (courseId === first ? teacher : teacher2).cookie, {
        courseId,
        date,
        marks: Object.entries(statuses).map(([studentUserId, status]) => ({
          studentUserId,
          status,
        })),
      }),
    );
  const daily = async (date = today) =>
    Object.fromEntries(
      (
        await h.ok<{ students: { studentUserId: string; status: string | null }[] }>(
          h.call('GET', `/class-attendance/sheet?classId=${classId}&date=${date}`, h.adminA),
        )
      ).students.map((s) => [s.studentUserId, s.status]),
    );
  const register = async (courseId: string, date = today) =>
    (
      await h.ok<{ dailyRegister: string | null }>(
        h.call('GET', `/attendance/sheet?courseId=${courseId}&date=${date}`, h.adminA),
      )
    ).dailyRegister;
  const setClassTeacher = (userId: string) =>
    h.ok(
      h.call('PATCH', `/academics/classes/${classId}`, h.adminA, { classTeacherUserId: userId }),
      204,
    );

  it('with no class teacher, the course register says which lesson is the first of the day', async () => {
    expect(await register(first)).toBe('firstLesson');
    expect(await register(second)).toBeNull();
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

  it("the class teacher's lesson fills the register, even when it is not first", async () => {
    const [a, b] = inClass as [string, string];
    await setClassTeacher(teacher2.userId);
    expect(await register(second, lastWeek)).toBe('classTeacher');
    expect(await register(first, lastWeek)).toBeNull();
    expect((await mark(first, { [a]: 'absent', [b]: 'absent' }, lastWeek)).dailyRegister).toBe(
      false,
    );
    expect((await mark(second, { [a]: 'present', [b]: 'late' }, lastWeek)).dailyRegister).toBe(
      true,
    );
    expect(await daily(lastWeek)).toEqual({ [a]: 'present', [b]: 'late' });
  });

  it("on a day with no lessons, the class teacher's course still fills the register", async () => {
    expect(await register(second, yesterday)).toBe('classTeacher');
    expect(await register(first, yesterday)).toBeNull();
  });

  it('a class teacher with no lesson that day leaves it to the first lesson', async () => {
    const t3 = await h.teacher(h.adminA);
    await h.ok(
      h.call('POST', '/courses', h.adminA, { name: 'Urdu', classId, teacherUserId: t3.userId }),
      201,
    );
    await setClassTeacher(t3.userId);
    expect(await register(first, lastWeek)).toBe('firstLesson');
    expect(await register(second, lastWeek)).toBeNull();
  });
});
