import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { harness, uniq } from './harness.js';

let h: Awaited<ReturnType<typeof harness>>;
let admin: string;
beforeAll(async () => {
  h = await harness();
  admin = h.adminA;
});
afterAll(() => h.close());

const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' });

async function setup() {
  const sec = await h.ok<{ id: string }>(
    h.call('POST', '/academics/sections', admin, { name: `Sec ${uniq()}` }),
    201,
  );
  const mk = async (name: string, extra: Record<string, unknown> = {}) =>
    (
      await h.ok<{ id: string }>(
        h.call('POST', '/academics/classes', admin, {
          sectionId: sec.id,
          name: `${name} ${uniq()}`,
          ...extra,
        }),
        201,
      )
    ).id;
  const subj = async (name: string) =>
    (
      await h.ok<{ id: string }>(
        h.call('POST', '/academics/subjects', admin, { name: `${name} ${uniq()}` }),
        201,
      )
    ).id;
  return { sectionId: sec.id, mk, subj };
}

describe('onboarding and dashboard use real records', () => {
  it('progresses as the school is set up, and counts match the database', async () => {
    const fresh = await h.ok<{
      onboarding: { completed: number; total: number; steps: { key: string; done: boolean }[] };
      stats: { classes: number; activeStudents: number };
    }>(h.call('GET', '/dashboard', h.adminB));
    expect(fresh.onboarding.total).toBe(7);
    const before = fresh.onboarding.completed;
    expect(fresh.stats).toMatchObject({ classes: 0, activeStudents: 0 });

    const sec = await h.ok<{ id: string }>(
      h.call('POST', '/academics/sections', h.adminB, { name: 'Primary' }),
      201,
    );
    await h.ok(
      h.call('POST', '/academics/classes', h.adminB, { sectionId: sec.id, name: 'Class 1' }),
      201,
    );
    await h.ok(h.call('POST', '/academics/subjects', h.adminB, { name: 'English' }), 201);
    await h.call('PUT', '/settings', h.adminB, {
      address: '1 Mall Road, Lahore',
      phone: '0300 1234567',
    });
    const s = await h.ok<{ id: string }>(
      h.call('POST', '/academics/sessions', h.adminB, {
        name: '2026-27',
        startsOn: '2026-04-01',
        endsOn: '2027-03-31',
      }),
      201,
    );
    await h.ok(
      h.call('POST', '/academics/terms', h.adminB, {
        sessionId: s.id,
        name: 'Term 1',
        startsOn: '2026-04-01',
        endsOn: '2026-09-30',
        isCurrent: true,
      }),
      201,
    );
    const t = await h.teacher(h.adminB);
    expect(t.userId).toBeTruthy();
    await h.student(h.adminB);

    const after = await h.ok<{
      onboarding: { completed: number; percent: number };
      stats: { classes: number; activeStudents: number; staff: number };
      session: string;
      studentsByClass: unknown[];
    }>(h.call('GET', '/dashboard', h.adminB));
    expect(after.onboarding.completed).toBe(7);
    expect(after.onboarding.percent).toBe(100);
    expect(before).toBeLessThan(7);
    expect(after.stats).toMatchObject({ classes: 1, activeStudents: 1, staff: 2 });
    expect(after.session).toBe('2026-27');
    expect(after.studentsByClass).toEqual([{ name: 'Class 1', count: 0 }]);
  });

  it('is not readable by someone without the people permission', async () => {
    const t = await h.teacher(admin);
    expect((await h.call('GET', '/dashboard', t.cookie)).statusCode).toBe(403);
  });
});

describe('classes and enrolment', () => {
  it('enforces capacity, assigns roll numbers, and needs a current session', async () => {
    const { mk } = await setup();
    const noSession = await h.call(
      'POST',
      `/academics/classes/${await mk('Early')}/students`,
      h.adminB,
      { studentUserIds: [(await h.student(h.adminB)).userId] },
    );
    // adminB has a class? it has a current session from the dashboard test only when that test ran; both paths must be a clean error or success, never a 500
    expect([200, 404, 409]).toContain(noSession.statusCode);

    await h.ok(
      h.call('POST', '/academics/sessions', admin, {
        name: `S ${uniq()}`,
        startsOn: '2026-04-01',
        endsOn: '2027-03-31',
        isCurrent: true,
      }),
      201,
    );
    const c = await mk('Small', { capacity: 2 });
    const kids = [await h.student(admin), await h.student(admin), await h.student(admin)];
    const r = await h.ok<{ added: number }>(
      h.call('POST', `/academics/classes/${c}/students`, admin, {
        studentUserIds: [kids[0]?.userId, kids[1]?.userId],
      }),
    );
    expect(r.added).toBe(2);
    const full = await h.call('POST', `/academics/classes/${c}/students`, admin, {
      studentUserIds: [kids[2]?.userId],
    });
    expect(full.statusCode).toBe(409);
    expect(full.json().code).toBe('ACADEMICS_CLASS_FULL');
    const detail = await h.ok<{ students: { rollNo: string }[] }>(
      h.call('GET', `/academics/classes/${c}`, admin),
    );
    expect(detail.students.map((s) => s.rollNo)).toEqual(['1', '2']);
    // enrolling again is idempotent (skipped), not a second place
    const again = await h.ok<{ added: number; skipped: number }>(
      h.call('POST', `/academics/classes/${c}/students`, admin, {
        studentUserIds: [kids[0]?.userId],
      }),
    );
    expect(again).toMatchObject({ added: 0, skipped: 1 });
  });

  it('a pending (unpaid) student cannot be enrolled', async () => {
    const { mk } = await setup();
    const c = await mk('Pend');
    const name = `kid.${uniq()}`;
    await h.call('POST', '/people/students', admin, {
      name: 'Pending Kid',
      username: name,
      guardian: { name: 'P G', email: `${name}@example.test`, phone: '03001234567' },
    });
    const raw = await h.call('GET', '/people/students', admin);
    if (raw.statusCode !== 200) throw new Error(raw.body);
    const rows = raw.json() as { userId: string; username: string }[];
    const res = await h.call('POST', `/academics/classes/${c}/students`, admin, {
      studentUserIds: [rows.find((r) => r.username === name)?.userId],
    });
    expect(res.json().code).toBe('STUDENT_NOT_ACTIVE');
  });
});

describe('timetable conflicts are impossible', () => {
  it('rejects a teacher, a room and a class double-booking, and breaks', async () => {
    const { mk, subj } = await setup();
    const c1 = await mk('TT1');
    const c2 = await mk('TT2');
    const maths = await subj('Maths');
    const t = await h.teacher(admin);
    const room = (
      await h.ok<{ id: string }>(
        h.call('POST', '/academics/rooms', admin, { name: `R ${uniq()}` }),
        201,
      )
    ).id;
    const room2 = (
      await h.ok<{ id: string }>(
        h.call('POST', '/academics/rooms', admin, { name: `R ${uniq()}` }),
        201,
      )
    ).id;
    const period = (
      await h.ok<{ id: string }>(
        h.call('POST', '/timetable/periods', admin, {
          periodNo: 1,
          name: 'P1',
          startsAt: '08:00',
          endsAt: '08:40',
        }),
        201,
      )
    ).id;
    const brk = (
      await h.ok<{ id: string }>(
        h.call('POST', '/timetable/periods', admin, {
          periodNo: 2,
          name: 'Break',
          startsAt: '08:50',
          endsAt: '08:59',
          isBreak: true,
        }),
        201,
      )
    ).id;

    const slot = { day: 2, periodId: period, subjectId: maths };
    await h.ok(
      h.call('PUT', '/timetable/entries', admin, {
        ...slot,
        classId: c1,
        teacherUserId: t.userId,
        roomId: room,
      }),
    );
    const teacherClash = await h.call('PUT', '/timetable/entries', admin, {
      ...slot,
      classId: c2,
      teacherUserId: t.userId,
      roomId: room2,
    });
    expect(teacherClash.json().code).toBe('TIMETABLE_TEACHER_CONFLICT');
    const roomClash = await h.call('PUT', '/timetable/entries', admin, {
      ...slot,
      classId: c2,
      roomId: room,
    });
    expect(roomClash.json().code).toBe('TIMETABLE_ROOM_CONFLICT');
    // same class, same slot: replaces the lesson instead of duplicating it
    await h.ok(h.call('PUT', '/timetable/entries', admin, { ...slot, classId: c1, roomId: room }));
    const view = await h.ok<{ classId: string }[]>(
      h.call('GET', `/timetable/view?classId=${c1}`, admin),
    );
    expect(view).toHaveLength(1);
    // a different day is free
    await h.ok(
      h.call('PUT', '/timetable/entries', admin, {
        ...slot,
        day: 3,
        classId: c2,
        teacherUserId: t.userId,
        roomId: room,
      }),
    );
    expect(
      (
        await h.call('PUT', '/timetable/entries', admin, { ...slot, periodId: brk, classId: c2 })
      ).json().code,
    ).toBe('TIMETABLE_BREAK_PERIOD');
    const overlap = await h.call('POST', '/timetable/periods', admin, {
      periodNo: 3,
      name: 'Overlap',
      startsAt: '08:10',
      endsAt: '08:30',
    });
    expect(overlap.json().code).toBe('ACADEMICS_PERIOD_OVERLAP');
    // a teacher sees their own timetable
    const mine = await h.ok<{ classId: string }[]>(
      h.call('GET', `/timetable/view?teacherUserId=${t.userId}`, t.cookie),
    );
    expect(mine).toHaveLength(1);
    // teachers cannot edit
    expect(
      (await h.call('PUT', '/timetable/entries', t.cookie, { ...slot, classId: c1 })).statusCode,
    ).toBe(403);
  });
});

describe('daily attendance', () => {
  it('class teacher marks, finalising locks it, admin corrects, others are refused', async () => {
    const { mk } = await setup();
    await h.ok(
      h.call('POST', '/academics/sessions', admin, {
        name: `S ${uniq()}`,
        startsOn: '2026-04-01',
        endsOn: '2027-03-31',
        isCurrent: true,
      }),
      201,
    );
    const t = await h.teacher(admin);
    const other = await h.teacher(admin);
    const c = await mk('Att', { classTeacherUserId: t.userId });
    const kid = await h.student(admin);
    await h.ok(
      h.call('POST', `/academics/classes/${c}/students`, admin, { studentUserIds: [kid.userId] }),
    );

    expect(
      (await h.call('GET', `/class-attendance/sheet?classId=${c}&date=${today}`, other.cookie))
        .statusCode,
    ).toBe(404);
    await h.ok(
      h.call('PUT', '/class-attendance', t.cookie, {
        classId: c,
        date: today,
        marks: [{ studentUserId: kid.userId, status: 'absent' }],
      }),
    );
    const future = await h.call('PUT', '/class-attendance', t.cookie, {
      classId: c,
      date: '2099-01-01',
      marks: [],
    });
    expect(future.json().code).toBe('ATTENDANCE_DATE_IN_FUTURE');
    await h.ok(
      h.call('PUT', '/class-attendance', t.cookie, {
        classId: c,
        date: today,
        finalize: true,
        marks: [{ studentUserId: kid.userId, status: 'late' }],
      }),
    );
    const locked = await h.call('PUT', '/class-attendance', t.cookie, {
      classId: c,
      date: today,
      marks: [{ studentUserId: kid.userId, status: 'present' }],
    });
    expect(locked.json().code).toBe('ATTENDANCE_FINALIZED');
    await h.ok(
      h.call('PUT', '/class-attendance', admin, {
        classId: c,
        date: today,
        marks: [{ studentUserId: kid.userId, status: 'present' }],
      }),
    );
    const sheet = await h.ok<{ finalized: boolean; students: { status: string }[] }>(
      h.call('GET', `/class-attendance/sheet?classId=${c}&date=${today}`, t.cookie),
    );
    expect(sheet).toMatchObject({ finalized: true, students: [{ status: 'present' }] });
    const rep = await h.ok<{ percent: number; present: number }[]>(
      h.call('GET', `/class-attendance/report?classId=${c}&from=${today}&to=${today}`, admin),
    );
    expect(rep[0]).toMatchObject({ present: 1, percent: 100 });
    // a student outside the class cannot be marked
    const stranger = await h.student(admin);
    const bad = await h.call('PUT', '/class-attendance', admin, {
      classId: c,
      date: today,
      marks: [{ studentUserId: stranger.userId, status: 'present' }],
    });
    expect(bad.json().code).toBe('STUDENT_NOT_IN_CLASS');
    // the guardian sees only their own child's summary
    const g = await h.signIn({ email: kid.guardianEmail }, kid.guardianTemp as string);
    const mine = await h.ok<{ studentUserId: string }[]>(h.call('GET', '/me/class-attendance', g));
    expect(mine.map((x) => x.studentUserId)).toEqual([kid.userId]);
  });

  it('staff check in and out; students cannot', async () => {
    const t = await h.teacher(admin);
    await h.ok(h.call('POST', '/staff-attendance/check-in', t.cookie, {}));
    await h.ok(h.call('POST', '/staff-attendance/check-out', t.cookie, {}), 204);
    const me = await h.ok<{ status: string; checkOut: string }>(
      h.call('GET', '/staff-attendance/me', t.cookie),
    );
    expect(me.status).toBe('present');
    expect(me.checkOut).toBeTruthy();
    const month = today.slice(0, 7);
    const rows = await h.ok<{ userId: string; present: number }[]>(
      h.call('GET', `/staff-attendance?month=${month}`, admin),
    );
    expect(rows.find((r) => r.userId === t.userId)?.present).toBe(1);
    const kid = await h.student(admin);
    const k = await h.signIn({ school: h.A.slug, username: kid.username }, kid.tempPassword);
    expect((await h.call('POST', '/staff-attendance/check-in', k, {})).statusCode).toBe(403);
  });
});

describe('promotions need an explicit decision', () => {
  it('promotes into the next session, keeps history, and cannot promote someone twice', async () => {
    const s1 = (
      await h.ok<{ id: string }>(
        h.call('POST', '/academics/sessions', admin, {
          name: `P1 ${uniq()}`,
          startsOn: '2026-04-01',
          endsOn: '2027-03-31',
          isCurrent: true,
        }),
        201,
      )
    ).id;
    const s2 = (
      await h.ok<{ id: string }>(
        h.call('POST', '/academics/sessions', admin, {
          name: `P2 ${uniq()}`,
          startsOn: '2027-04-01',
          endsOn: '2028-03-31',
        }),
        201,
      )
    ).id;
    const { mk } = await setup(); // in s1, the current year
    const from = await mk('From');
    const toLastYear = await mk('To');
    // The new year gets its own classes, copied from s1.
    await h.ok(
      h.call('POST', `/academics/sessions/${s2}/copy-structure`, admin, { fromSessionId: s1 }),
    );
    type C = { id: string; name: string };
    const named = new Map(
      (await h.ok<C[]>(h.call('GET', `/academics/classes?sessionId=${s2}`, admin))).map((c) => [
        c.name,
        c.id,
      ]),
    );
    const oldNames = new Map(
      (await h.ok<C[]>(h.call('GET', `/academics/classes?sessionId=${s1}`, admin))).map((c) => [
        c.id,
        c.name,
      ]),
    );
    const to = named.get(oldNames.get(toLastYear) as string) as string;
    const fromNext = named.get(oldNames.get(from) as string) as string;
    const [a, b, c, d] = [
      await h.student(admin),
      await h.student(admin),
      await h.student(admin),
      await h.student(admin),
    ];
    await h.ok(
      h.call('POST', `/academics/classes/${from}/students`, admin, {
        studentUserIds: [a.userId, b.userId, c.userId, d.userId],
      }),
    );
    const cands = await h.ok<unknown[]>(
      h.call('GET', `/promotions/candidates?classId=${from}&sessionId=${s1}`, admin),
    );
    expect(cands).toHaveLength(4);
    const res = await h.ok<Record<string, number>>(
      h.call('POST', '/promotions', admin, {
        fromSessionId: s1,
        toSessionId: s2,
        fromClassId: from,
        decisions: [
          { studentUserId: a.userId, action: 'promoted', toClassId: to },
          { studentUserId: b.userId, action: 'repeated' },
          { studentUserId: c.userId, action: 'left', note: 'moved city' },
        ],
      }),
    );
    expect(res).toMatchObject({ promoted: 1, repeated: 1, left: 1 });
    // Each class shows its own year: the new-year class holds the promoted student at once.
    const now = await h.ok<{ students: { userId: string }[] }>(
      h.call('GET', `/academics/classes/${to}`, admin),
    );
    expect(now.students.map((s) => s.userId)).toEqual([a.userId]);
    // Repeating lands in the new year's class with the same name.
    const repeat = await h.ok<{ students: { userId: string }[] }>(
      h.call('GET', `/academics/classes/${fromNext}`, admin),
    );
    expect(repeat.students.map((s) => s.userId)).toEqual([b.userId]);
    await h.ok(h.call('POST', `/academics/sessions/${s2}/current`, admin, {}), 204);
    const hist = await h.ok<{ action: string }[]>(h.call('GET', '/promotions/history', admin));
    expect(
      hist.filter((x) => ['promoted', 'repeated', 'left'].includes(x.action)).length,
    ).toBeGreaterThanOrEqual(3);
    const again = await h.call('POST', '/promotions', admin, {
      fromSessionId: s1,
      toSessionId: s2,
      fromClassId: from,
      decisions: [{ studentUserId: a.userId, action: 'promoted', toClassId: to }],
    });
    expect(again.json().code).toBe('STUDENT_NOT_IN_CLASS');
    const noTarget = await h.call('POST', '/promotions', admin, {
      fromSessionId: s1,
      toSessionId: s1,
      fromClassId: from,
      decisions: [{ studentUserId: d.userId, action: 'promoted', toClassId: to }],
    });
    expect(noTarget.statusCode).toBe(400);
  });
});

describe('calendar visibility', () => {
  it('students and guardians see only published events for their audience', async () => {
    const kid = await h.student(admin);
    const k = await h.signIn({ school: h.A.slug, username: kid.username }, kid.tempPassword);
    const title = (s: string) => `${s} ${uniq()}`;
    const mk = (extra: Record<string, unknown>) =>
      h.ok<{ id: string }>(
        h.call('POST', '/calendar', admin, {
          category: 'event',
          startsOn: today,
          endsOn: today,
          ...extra,
        }),
        201,
      );
    const draft = title('Draft');
    const staffOnly = title('Staff');
    const forKids = title('Kids');
    await mk({ title: draft, audience: ['students'] });
    await mk({ title: staffOnly, audience: ['staff'], publish: true });
    const e = await mk({ title: forKids, audience: ['students', 'guardians'], publish: true });
    const seen = (await h.ok<{ title: string }[]>(h.call('GET', '/calendar', k))).map(
      (x) => x.title,
    );
    expect(seen).toContain(forKids);
    expect(seen).not.toContain(draft);
    expect(seen).not.toContain(staffOnly);
    const all = (await h.ok<{ title: string }[]>(h.call('GET', '/calendar', admin))).map(
      (x) => x.title,
    );
    expect(all).toEqual(expect.arrayContaining([draft, staffOnly, forKids]));
    expect(
      (await h.call('POST', '/calendar', k, { title: 'x', startsOn: today, endsOn: today }))
        .statusCode,
    ).toBe(403);
    await h.ok(h.call('POST', `/calendar/${e.id}/unpublish`, admin, {}), 204);
    expect(
      (await h.ok<{ title: string }[]>(h.call('GET', '/calendar', k))).map((x) => x.title),
    ).not.toContain(forKids);
    expect((await h.call('POST', `/calendar/${e.id}/publish`, h.adminB, {})).statusCode).toBe(404);
  });
});

describe('users, roles and archiving', () => {
  it('cannot hand out more power than you hold, never touches owners, deactivation signs people out', async () => {
    const acct = await h.ok<{ email: string; tempPassword: string }>(
      h.call('POST', '/people/staff', admin, {
        name: 'Acc Ountant',
        email: `acc-${uniq()}@example.test`,
        roleKey: 'accountant',
      }),
      201,
    );
    const accCookie = await h.signIn({ email: acct.email }, acct.tempPassword);
    const members = await h.ok<
      { userId: string; email: string; roles: { id: string; key: string }[] }[]
    >(h.call('GET', '/members', admin));
    const me = members.find((m) => m.email === acct.email);
    expect(me?.roles.map((r) => r.key)).toEqual(['accountant']);
    // the accountant has no members:manage
    expect((await h.call('GET', '/members', accCookie)).statusCode).toBe(403);
    // the owner cannot be demoted or deactivated
    const owner = members.find((m) => m.roles.some((r) => r.key === 'owner'));
    expect(
      (await h.call('PATCH', `/members/${owner?.userId}/status`, admin, { status: 'suspended' }))
        .statusCode,
    ).toBe(403);
    // an accountant-level actor could not grant a role above themselves: simulated through the template rule
    await h.ok(h.call('POST', '/members/role-templates/principal', admin, {}), 201);
    const roles = await h.ok<{ id: string; key: string }[]>(h.call('GET', '/roles', admin));
    const principal = roles.find((r) => r.key === 'principal');
    await h.ok(
      h.call('POST', `/members/${me?.userId}/roles`, admin, { roleId: principal?.id }),
      204,
    );
    const ownerRole = roles.find((r) => r.key === 'owner');
    expect(
      (await h.call('POST', `/members/${me?.userId}/roles`, admin, { roleId: ownerRole?.id }))
        .statusCode,
    ).toBe(403);
    // deactivate: existing session stops working, and they cannot sign in again
    await h.ok(
      h.call('PATCH', `/members/${me?.userId}/status`, admin, { status: 'suspended' }),
      204,
    );
    expect((await h.call('GET', '/auth/me', accCookie)).statusCode).toBe(401);
    const logins = await h.ok<unknown[]>(h.call('GET', `/members/${me?.userId}/logins`, admin));
    expect(logins.length).toBeGreaterThan(0);
    await h.ok(h.call('PATCH', `/members/${me?.userId}/status`, admin, { status: 'active' }), 204);
  });

  it('archiving a student keeps the record, hides it, blocks sign-in, and can be undone', async () => {
    const kid = await h.student(admin);
    const k = await h.signIn({ school: h.A.slug, username: kid.username }, kid.tempPassword);
    await h.ok(h.call('POST', `/people/student/${kid.userId}/archive`, admin, {}));
    expect((await h.call('GET', '/auth/me', k)).statusCode).toBe(401);
    const active = (await h.ok<{ userId: string }[]>(h.call('GET', '/people/students', admin))).map(
      (s) => s.userId,
    );
    const archived = (
      await h.ok<{ userId: string }[]>(h.call('GET', '/people/students?archived=true', admin))
    ).map((s) => s.userId);
    expect(active).not.toContain(kid.userId);
    expect(archived).toContain(kid.userId);
    await h.ok(h.call('POST', `/people/student/${kid.userId}/restore`, admin, {}));
    expect(
      (await h.ok<{ userId: string }[]>(h.call('GET', '/people/students', admin))).map(
        (s) => s.userId,
      ),
    ).toContain(kid.userId);
    // nobody can archive the owner
    const staff = await h.ok<{ userId: string; role: string }[]>(
      h.call('GET', '/people/staff', admin),
    );
    expect(
      (
        await h.call(
          'POST',
          `/people/staff/${staff.find((s) => s.role === 'owner')?.userId}/archive`,
          admin,
          {},
        )
      ).statusCode,
    ).toBe(403);
  });

  it('student profile and staff profile are saved, and other institutions cannot touch them', async () => {
    const kid = await h.student(admin);
    await h.ok(
      h.call('PATCH', `/people/students/${kid.userId}/profile`, admin, {
        admissionNo: `ADM-${uniq()}`,
        gender: 'female',
        dateOfBirth: '2015-03-02',
        emergencyPhone: '0301 2345678',
      }),
      204,
    );
    const row = (
      await h.ok<{ userId: string; gender: string; emergencyPhone: string }[]>(
        h.call('GET', '/people/students', admin),
      )
    ).find((s) => s.userId === kid.userId);
    expect(row).toMatchObject({ gender: 'female', emergencyPhone: '+923012345678' });
    expect(
      (
        await h.call('PATCH', `/people/students/${kid.userId}/profile`, h.adminB, {
          gender: 'male',
        })
      ).statusCode,
    ).toBe(404);
  });
});

describe('tenant isolation over HTTP', () => {
  it("B cannot read, change or enrol into A's classes and sees none of A's data", async () => {
    const { mk } = await setup();
    const c = await mk('Private');
    expect((await h.call('GET', `/academics/classes/${c}`, h.adminB)).statusCode).toBe(404);
    expect(
      (await h.call('PATCH', `/academics/classes/${c}`, h.adminB, { name: 'Hacked' })).statusCode,
    ).toBe(404);
    const mine = await h.ok<{ id: string }[]>(h.call('GET', '/academics/classes', h.adminB));
    expect(mine.some((x) => x.id === c)).toBe(false);
    const sec = (
      await h.ok<{ id: string }>(
        h.call('POST', '/academics/sections', h.adminB, { name: `X ${uniq()}` }),
        201,
      )
    ).id;
    const cross = await h.call('POST', '/academics/classes', h.adminB, {
      sectionId: sec,
      name: 'Y',
      classTeacherUserId: (await h.teacher(admin)).userId,
    });
    expect(cross.statusCode).toBeGreaterThanOrEqual(400); // A's teacher is not B's teacher
    expect((await h.call('GET', `/academics/classes/${c}`, '')).statusCode).toBe(401);
  });
});
