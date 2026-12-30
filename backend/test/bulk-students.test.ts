import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { harness } from './harness.js';
import { made } from './quiz-world.js';

type H = Awaited<ReturnType<typeof harness>>;
let h: H;
let g5a: string;
let g5b: string;
const read = (text: string) =>
  h.app.inject({
    method: 'POST',
    url: '/v1/student-tools/import/read?kind=students',
    headers: {
      cookie: h.adminA,
      origin: 'http://localhost:3000',
      'content-type': 'application/octet-stream',
    },
    payload: Buffer.from(text),
  });

beforeAll(async () => {
  h = await harness({
    RATE_LIMIT_IP_PER_MINUTE: '1000000',
    RATE_LIMIT_USER_PER_MINUTE: '1000000',
    RATE_LIMIT_TENANT_PER_MINUTE: '1000000',
  });
  await made(
    h.call('POST', '/academics/sessions', h.adminA, {
      name: 'This year',
      startsOn: '2026-01-01',
      endsOn: '2027-03-31',
      isCurrent: true,
    }),
  );
  const primary = await made<{ id: string }>(
    h.call('POST', '/academics/sections', h.adminA, { name: 'Primary' }),
  );
  g5a = (
    await made<{ id: string }>(
      h.call('POST', '/academics/classes', h.adminA, { sectionId: primary.id, name: 'Grade 5 A' }),
    )
  ).id;
  g5b = (
    await made<{ id: string }>(
      h.call('POST', '/academics/classes', h.adminA, {
        sectionId: primary.id,
        name: 'Grade 5 B',
        capacity: 3,
      }),
    )
  ).id;
}, 240_000);
afterAll(async () => {
  await h.close();
});

describe('reading a 4-column student file', () => {
  it('matches each distinct class once, ignoring case, and says how', async () => {
    const res = await read(
      [
        'Student name,Class,Section,Campus',
        'Amna Khan,grade 5,a,',
        'Bilal Ahmed,GRADE 5,A,',
        'Sara Ali,Grade 5 B,Primary,',
        'Zara,Grade 12,,',
      ].join('\n'),
    );
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(
      body.matches.map((m: { classId: string | null; how: string }) => [m.classId, m.how]),
    ).toEqual([
      [g5a, 'letter'],
      [g5b, 'exact'],
      [null, 'none'],
    ]);
    expect(body.rows[0].matchKey).toBe(body.rows[1].matchKey);
    expect(body.places.classes.map((c: { name: string }) => c.name).sort()).toEqual([
      'Grade 5 A',
      'Grade 5 B',
    ]);
  });
});

const imp = (rows: unknown[], dryRun: boolean) =>
  h.call('POST', '/student-tools/import/students', h.adminA, { rows, dryRun });
const uniq = () => Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36);

describe('adding the file', () => {
  it('adds 2,000 students and their parents in one go, in seconds', async () => {
    const tag = uniq();
    const rows = Array.from({ length: 2000 }, (_, i) => ({
      name: `Student ${tag} ${i}`,
      username: `s${tag}${i}`.slice(0, 30),
      classId: g5a,
    }));
    const t = Date.now();
    const res = await imp(rows, false);
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.errors).toEqual([]);
    expect(body.created).toHaveLength(2000);
    expect(Date.now() - t).toBeLessThan(30_000);
    expect(body.created[0]).toMatchObject({
      className: 'Grade 5 A',
      parentUsername: `${rows[0]?.username}.parent`,
      parentEmail: null,
    });
    expect(body.created[0].tempPassword).toMatch(/^[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}$/);
    // Roll numbers continue: 1..2000 in file order.
    const [last] = (
      await h.db.withPlatform({ actor: 't', action: 't', reason: 't' }, (tx) =>
        tx.execute<{ roll: string }>(sql`
          select s.placement_roll_no as roll from students s
          join login_identifiers l on l.user_id = s.user_id where l.username = ${rows[1999]?.username}`),
      )
    ).rows;
    expect(last?.roll).toBe('2000');
  }, 120_000);

  it('flags names already in the class and same names in the file; ticking adds them anyway', async () => {
    const name = `Muhammad Ali ${uniq()}`;
    const rows = [
      { name, username: `ma${uniq()}`, classId: g5a },
      { name: name.toUpperCase(), username: `mb${uniq()}`, classId: g5a },
    ];
    const check = (await imp(rows, true)).json();
    expect(check.flags.map((f: { row: number }) => f.row)).toEqual([2]);
    const added = (
      await imp(
        rows.map((r) => ({ ...r, confirmDuplicate: true })),
        false,
      )
    ).json();
    expect(added.created.map((c: { username: string }) => c.username)).toEqual(
      rows.map((r) => r.username),
    );
    // Uploading the same file again: every row is now already in the class.
    const again = (
      await imp(
        rows.map((r) => ({ ...r, username: `x${r.username}` })),
        true,
      )
    ).json();
    expect(again.flags.map((f: { row: number }) => f.row)).toEqual([1, 2]);
    expect(again.valid).toBe(0);
  });

  it('refuses rows over a class capacity and rows with problems, and adds the rest', async () => {
    const tag = uniq();
    const rows = Array.from({ length: 4 }, (_, i) => ({
      name: `Cap ${tag} ${i}`,
      username: `c${tag}${i}`,
      classId: g5b,
    }));
    const check = (await imp(rows, true)).json();
    expect(check.errors.map((e: { row: number; message: string }) => [e.row, e.message])).toEqual([
      [4, 'Grade 5 B · Primary is full (3 of 3 places used)'],
    ]);
    // A repeated username is reported on its row; the other rows are added.
    const res = (await imp([rows[0], { ...rows[1], username: rows[0]?.username }], false)).json();
    expect(res.errors.map((e: { row: number; field?: string }) => [e.row, e.field])).toEqual([
      [2, 'username'],
    ]);
    expect(res.created.map((c: { username: string }) => c.username)).toEqual([rows[0]?.username]);
  });

  it('uses the guardian columns when the file has them, joining siblings by email', async () => {
    const email = `fam-${uniq()}@example.test`;
    const g = { name: 'Imran Khan', email, phone: '0300 1234567' };
    const res = await imp(
      [
        { name: 'Sib A', username: `sa${uniq()}`, classId: g5a, guardian: g },
        { name: 'Sib B', username: `sb${uniq()}`, classId: g5a, guardian: g },
      ],
      false,
    );
    const [a, b] = res.json().created;
    expect([a.parentEmail, a.parentUsername, b.parentEmail]).toEqual([email, null, email]);
    expect(a.parentTempPassword).toBe(b.parentTempPassword);
  });

  it('refuses an admission number used twice, in the file or already in the campus', async () => {
    const tag = uniq();
    const row = (i: number, admissionNo: string) => ({
      name: `Adm ${tag} ${i}`,
      username: `ad${tag}${i}`,
      classId: g5a,
      profile: { admissionNo },
    });
    const first = (await imp([row(1, `A-${tag}`)], false)).json();
    expect(first.created).toHaveLength(1);
    const res = (
      await imp([row(2, `A-${tag}`), row(3, `B-${tag}`), row(4, `B-${tag}`)], true)
    ).json();
    expect(res.errors.map((e: { row: number; field?: string }) => [e.row, e.field])).toEqual([
      [1, 'profile.admissionNo'],
      [3, 'profile.admissionNo'],
    ]);
  });
});
