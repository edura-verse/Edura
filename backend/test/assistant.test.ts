import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PASSWORD, seedTenant } from './fixtures.js';
import { harness, uniq } from './harness.js';

type H = Awaited<ReturnType<typeof harness>>;
let h: H;
interface Answer {
  kind: 'answer' | 'guide' | 'denied' | 'unsure';
  intent?: string;
  lang: string;
  title: string;
  lines: string[];
  link?: { href: string; label: string };
  suggestions?: string[];
}
const ask = async (cookie: string, text: string): Promise<Answer> => {
  const r = await h.call('POST', '/assistant/ask', cookie, { text });
  expect(r.statusCode, r.body).toBe(200);
  return r.json();
};
const text = (a: Answer) => [a.title, ...a.lines].join('\n');

let classId: string;
let sectionId: string;
beforeAll(async () => {
  h = await harness();
  const post = async (url: string, body: unknown) =>
    (await h.ok<{ id: string }>(h.call('POST', url, h.adminA, body), 201)).id;
  await post('/academics/sessions', {
    name: `Year ${uniq()}`,
    startsOn: '2026-01-01',
    endsOn: '2026-12-31',
    isCurrent: true,
  });
  sectionId = await post('/academics/sections', { name: 'Primary' });
  classId = await post('/academics/classes', { sectionId, name: 'Class 5' });
});
afterAll(async () => {
  await h.close();
});

describe('assistant access', () => {
  it('needs a session and a sensible body', async () => {
    const anon = await h.app.inject({
      method: 'POST',
      url: '/v1/assistant/ask',
      headers: { origin: 'http://localhost:3000', 'content-type': 'application/json' },
      payload: { text: 'hello' },
    });
    expect(anon.statusCode).toBe(401);
    for (const bad of [{ text: '' }, { text: 'x'.repeat(501) }, {}, { text: 5 }]) {
      const r = await h.call('POST', '/assistant/ask', h.adminA, bad);
      expect(r.statusCode).toBe(400);
      expect(r.json().code).toBe('VALIDATION_FAILED');
    }
  });

  it('rate limits a single user', async () => {
    const k = await h.student(h.adminA);
    const cookie = await h.signIn({ school: h.A.slug, username: k.username }, k.tempPassword);
    let last = 200;
    for (let i = 0; i < 40 && last === 200; i++)
      last = (await h.call('POST', '/assistant/ask', cookie, { text: 'hi' })).statusCode;
    expect(last).toBe(429);
  });
});

describe('MFA', () => {
  it('an owner who has not verified MFA gets nothing, same as the staff screens', async () => {
    const T = await seedTenant(h.db, 'mfa', { keepMfa: true });
    const { cookie } = await h.login({ email: T.ownerEmail, password: PASSWORD });
    const r = await h.call('POST', '/assistant/ask', cookie, {
      text: 'how many students do we have',
    });
    expect(r.statusCode).toBe(403);
    expect(r.json().code).toBe('AUTH_MFA_VERIFICATION_REQUIRED');
  });
});

describe('administrator', () => {
  it('sees the whole organization, and only their own', async () => {
    const k = await h.student(h.adminA);
    const a = await ask(h.adminA, 'how many students do we have');
    expect(a.kind).toBe('answer');
    expect(a.intent).toBe('students_overview');
    expect(text(a)).toContain(k.username);
    expect(text(await ask(h.adminB, 'how many students do we have'))).not.toContain(k.username);
  });

  it('gets an organization summary', async () => {
    const before = await ask(h.adminA, 'how much people in organization?');
    expect(before.intent).toBe('org_overview');
    await h.student(h.adminA);
    const after = await ask(h.adminA, 'how much people in organization?');
    const n = (a: Answer) => Number(/(\d+) students/.exec(text(a))?.[1]);
    expect(n(after)).toBe(n(before) + 1);
    expect(text(after)).toMatch(/staff members/);
    // Not for teachers: they have no organization-wide view.
    const t = await h.teacher(h.adminA);
    expect((await ask(t.cookie, 'organization summary')).kind).toBe('denied');
  });

  it('is told how to do things, with a link to the screen', async () => {
    const a = await ask(h.adminA, 'how do I add a student');
    expect(a.kind).toBe('guide');
    expect(a.link?.href).toBe('/students/new');
    expect(a.lines.length).toBeGreaterThan(2);
  });
});

describe('student', () => {
  it('sees only their own data and is refused staff questions', async () => {
    const k1 = await h.student(h.adminA);
    const k2 = await h.student(h.adminA);
    await h.ok(
      h.call('POST', `/academics/classes/${classId}/students`, h.adminA, {
        studentUserIds: [k1.userId, k2.userId],
      }),
    );
    await h.ok(
      h.call('PUT', '/class-attendance', h.adminA, {
        classId,
        date: '2026-01-05',
        marks: [
          { studentUserId: k1.userId, status: 'present' },
          { studentUserId: k2.userId, status: 'absent' },
        ],
      }),
    );
    await h.call('POST', '/fees/vouchers', h.adminA, {
      title: 'Only for kid two',
      amountPkr: 777,
      dueOn: '2999-01-01',
      studentUserIds: [k2.userId],
    });
    const c1 = await h.signIn({ school: h.A.slug, username: k1.username }, k1.tempPassword);
    const c2 = await h.signIn({ school: h.A.slug, username: k2.username }, k2.tempPassword);

    const att = await ask(c1, 'show my attendance');
    expect(att.intent).toBe('my_attendance');
    expect(text(att)).toContain('100%'); // kid one was present; kid two's absence is not mixed in

    expect(text(await ask(c1, 'how much fee do I owe'))).not.toContain('777');
    expect(text(await ask(c2, 'how much fee do I owe'))).toContain('777');

    for (const q of ['how many students do we have', 'list all teachers']) {
      const a = await ask(c1, q);
      expect(a.kind, q).toBe('denied');
      expect(text(a)).not.toContain(k2.username);
    }
    // A staff-style fee question is answered as "my fees": their own, never the school's.
    const overdue = await ask(c1, 'which fees are overdue');
    expect(overdue.intent).toBe('my_fees');
    expect(text(overdue)).not.toContain('777');
    expect(text(overdue)).not.toContain(k2.username);
    // The answer follows the language of the question.
    expect((await ask(c1, 'meri attendance dikhao')).lang).toBe('ru');
    expect((await ask(c1, 'میری حاضری دکھاؤ')).lang).toBe('ur');
  });

  it('reads announcements made to them', async () => {
    const k = await h.student(h.adminA);
    const title = `Sports day ${uniq()}`;
    await h.call('POST', '/communications', h.adminA, {
      kind: 'announcement',
      title,
      body: 'Bring your kit.',
      audience: ['students'],
    });
    const c = await h.signIn({ school: h.A.slug, username: k.username }, k.tempPassword);
    expect(text(await ask(c, 'any new announcements'))).toContain(title);
  });
});

describe('guardian', () => {
  it("sees their children's data and nobody else's", async () => {
    const guardianEmail = `g-${uniq()}@example.test`;
    const k1 = await h.student(h.adminA, { guardianEmail });
    const stranger = await h.student(h.adminA);
    await h.call('POST', '/fees/vouchers', h.adminA, {
      title: 'Child fee',
      amountPkr: 321,
      dueOn: '2999-01-01',
      studentUserIds: [k1.userId],
    });
    await h.call('POST', '/fees/vouchers', h.adminA, {
      title: 'Stranger fee',
      amountPkr: 654,
      dueOn: '2999-01-01',
      studentUserIds: [stranger.userId],
    });
    const parent = await h.signIn({ email: guardianEmail }, k1.guardianTemp as string);
    const a = await ask(parent, 'how much fee do I owe');
    expect(text(a)).toContain('321');
    expect(text(a)).toContain(k1.username);
    expect(text(a)).not.toContain('654');
    const overdue = await ask(parent, 'which fees are overdue');
    expect(overdue.intent).toBe('my_fees');
    expect(text(overdue)).toContain('321');
    expect(text(overdue)).not.toContain('654');
    expect((await ask(parent, 'how many students do we have')).kind).toBe('denied');
  });
});

describe('teacher', () => {
  it('sees only the courses they teach and the students in them', async () => {
    const t1 = await h.teacher(h.adminA);
    const t2 = await h.teacher(h.adminA);
    const k1 = await h.student(h.adminA);
    const k2 = await h.student(h.adminA);
    const mine = `Mine ${uniq()}`;
    const theirs = `Theirs ${uniq()}`;
    const c1 = (
      await h.call('POST', '/courses', h.adminA, { name: mine, classId, teacherUserId: t1.userId })
    ).json().id as string;
    const otherClass = (
      await h.ok<{ id: string }>(
        h.call('POST', '/academics/classes', h.adminA, { sectionId, name: `Class ${uniq()}` }),
        201,
      )
    ).id;
    const c2 = (
      await h.call('POST', '/courses', h.adminA, {
        name: theirs,
        classId: otherClass,
        teacherUserId: t2.userId,
      })
    ).json().id as string;
    await h.call('POST', `/courses/${c1}/students`, h.adminA, { studentUserIds: [k1.userId] });
    await h.call('POST', `/courses/${c2}/students`, h.adminA, { studentUserIds: [k2.userId] });
    for (const [cls, k] of [
      [classId, k1],
      [otherClass, k2],
    ] as const) {
      await h.ok(
        h.call('POST', `/academics/classes/${cls}/students`, h.adminA, {
          studentUserIds: [k.userId],
        }),
      );
      await h.ok(
        h.call('PUT', '/class-attendance', h.adminA, {
          classId: cls,
          date: '2026-01-05',
          marks: [{ studentUserId: k.userId, status: 'present' }],
        }),
      );
    }

    const a = await ask(t1.cookie, 'class attendance');
    expect(a.intent).toBe('class_attendance');
    expect(text(a)).toContain('Class 5');
    expect(text(a)).toContain(k1.username);
    expect(text(a)).not.toContain(theirs);
    expect(text(a)).not.toContain(k2.username);

    const courses = await ask(t1.cookie, 'list all courses');
    expect(text(courses)).toContain(mine);
    expect(text(courses)).not.toContain(theirs);

    expect((await ask(t1.cookie, 'which fees are overdue')).kind).toBe('denied');
    // "How many students" from a teacher means their own classes: counts per course they teach.
    const count = await ask(t1.cookie, 'how many students do we have');
    expect(count.intent).toBe('list_courses');
    expect(text(count)).toContain(mine);
    expect(text(count)).not.toContain(theirs);
    const how = await ask(t1.cookie, 'how do I mark attendance');
    expect(how.kind).toBe('guide');
    expect((await ask(t1.cookie, 'how do I add a student')).kind).toBe('denied');
  });
});

describe('unknown questions', () => {
  it('say so, offer suggestions, and are audited without student data', async () => {
    const a = await ask(h.adminA, `purple monkey dishwasher ${uniq()}`);
    expect(a.kind).toBe('unsure');
    expect(a.suggestions?.length).toBeGreaterThan(0);
    const log = (await h.call('GET', '/audit?action=assistant', h.adminA)).json() as {
      action: string;
      meta: { text?: string } | null;
    }[];
    expect(log.some((l) => l.action === 'assistant.asked')).toBe(true);
    expect(log.some((l) => l.meta?.text?.includes('purple monkey'))).toBe(true);
    // Answered questions never store their text.
    await ask(h.adminA, 'how many students do we have');
    const after = (await h.call('GET', '/audit?action=assistant', h.adminA)).json() as {
      meta: { text?: string } | null;
    }[];
    expect(after.some((l) => l.meta?.text?.includes('how many students'))).toBe(false);
  });
});

describe('user guide answers over HTTP, per portal', () => {
  const titleOf = (a: Answer) => a.title;
  it('the owner is answered from every portal; each role only from its own', async () => {
    const guardianEmail = `g-${uniq()}@example.test`;
    const k = await h.student(h.adminA, { guardianEmail });
    const kid = await h.signIn({ school: h.A.slug, username: k.username }, k.tempPassword);
    const parent = await h.signIn({ email: guardianEmail }, k.guardianTemp as string);
    const t = (await h.teacher(h.adminA)).cookie;

    // Owner: admin, teacher, student and guardian chapters.
    for (const [q, want] of [
      ['how do I add a campus', /campus/i],
      ['how do i see audit log', /audit/i],
      ['how do I import students from excel', /import/i],
      ['what question types are there', /question types/i],
      ['how do I take a quiz', /quiz/i],
      ["how do I message my child's teacher", /message/i],
      ['what is a voucher', /voucher/i],
    ] as const) {
      const a = await ask(h.adminA, q);
      expect(a.kind, q).toBe('guide');
      expect(titleOf(a), q).toMatch(want);
      expect(a.lines.length, q).toBeGreaterThan(0);
    }

    // Teacher: own chapter and general entries; not finance, campuses or student steps.
    expect((await ask(t, 'what question types are there')).kind).toBe('guide');
    expect((await ask(t, 'what is a pathway')).kind).toBe('guide');
    for (const q of [
      'how do I record fee payment',
      'how do I add a campus',
      'how do I generate vouchers',
    ])
      expect((await ask(t, q)).kind, q).toBe('denied');

    // Student: own portal; never an admin or teacher task.
    expect((await ask(kid, 'how do I submit homework')).kind).toBe('guide');
    expect(titleOf(await ask(kid, 'what is a streak'))).toMatch(/streak/i);
    for (const q of [
      'how do I add a teacher',
      'how do I add a campus',
      'how do I record fee payment',
    ])
      expect((await ask(kid, q)).kind, q).toBe('denied');

    // Guardian: own portal only.
    expect(titleOf(await ask(parent, "how do I message my child's teacher"))).toMatch(/message/i);
    for (const q of [
      'how do I generate vouchers',
      'how do I take a quiz',
      'how do I add a student',
    ])
      expect((await ask(parent, q)).kind, q).toBe('denied');
  });

  it('answers a glossary word and never stores the question text', async () => {
    const a = await ask(h.adminA, 'what does archive mean');
    expect(a.kind).toBe('guide');
    expect(text(a)).toMatch(/records/i);
    const log = (await h.call('GET', '/audit?action=assistant', h.adminA)).json() as {
      meta: { text?: string } | null;
    }[];
    expect(log.some((l) => l.meta?.text?.includes('what does archive mean'))).toBe(false);
  });
});
