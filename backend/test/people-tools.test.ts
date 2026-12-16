import { sql } from 'drizzle-orm';
import { strFromU8, unzipSync } from 'fflate';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildXlsx } from '../src/platform/export/xlsx.js';
import { pdfOf } from './games/make-pdf.js';
import { harness } from './harness.js';
import { buildWorld, made, type World } from './quiz-world.js';

type H = Awaited<ReturnType<typeof harness>>;
let h: H;
let W: World;
let WB: World;
const ORIGIN = { origin: 'http://localhost:3000' };
const uniq = () => Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36);
const row = (username: string, over: Record<string, unknown> = {}) => ({
  name: `Imported ${username}`,
  username,
  guardian: { name: 'Parent Name', email: `${username}@example.test`, phone: '0300 1234567' },
  ...over,
});
const imp = (rows: unknown[], dryRun: boolean, cookie = h.adminA) =>
  h.call('POST', '/student-tools/import/students', cookie, { rows, dryRun });

beforeAll(async () => {
  h = await harness({
    RATE_LIMIT_IP_PER_MINUTE: '1000000',
    RATE_LIMIT_USER_PER_MINUTE: '1000000',
    RATE_LIMIT_TENANT_PER_MINUTE: '1000000',
  });
  W = await buildWorld(h, h.adminA, h.A.slug);
  WB = await buildWorld(h, h.adminB, h.B.slug);
}, 240_000);
afterAll(async () => {
  await h.close();
});

describe('spreadsheet export', () => {
  it('writes a valid workbook and neutralises formulas in typed text', () => {
    const buf = buildXlsx('Test [sheet]', [
      ['Name', 'Score'],
      ['=HYPERLINK("http://evil")', 5],
      ['<b>&"x"</b>', null],
      ['+1+1', 'ok\u0000'],
      ['+923001234567', '-5'],
    ]);
    const files = unzip(buf);
    expect(Object.keys(files).sort()).toEqual([
      '[Content_Types].xml',
      '_rels/.rels',
      'xl/_rels/workbook.xml.rels',
      'xl/workbook.xml',
      'xl/worksheets/sheet1.xml',
    ]);
    const sheet = files['xl/worksheets/sheet1.xml'] as string;
    expect(sheet).toContain("'=HYPERLINK"); // prefixed so it stays text
    expect(sheet).toContain("'+1+1");
    expect(sheet).toContain('>+923001234567<'); // a phone number is not a formula
    expect(sheet).toContain('>-5<');
    expect(sheet).toContain('<c r="B2"><v>5</v></c>');
    expect(sheet).toContain('&lt;b&gt;&amp;&quot;x&quot;&lt;/b&gt;'); // escaped
    expect(sheet).not.toContain('\u0000');
    expect(files['xl/workbook.xml']).toContain('name="Test  sheet "'); // illegal sheet-name characters removed
  });

  it('exports students and staff to staff who can read people, and to nobody else', async () => {
    const res = await h.app.inject({
      method: 'GET',
      url: '/v1/student-tools/export/students.xlsx',
      headers: { cookie: h.adminA, origin: 'http://localhost:3000' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('spreadsheetml');
    expect(String(res.headers['content-disposition'])).toContain('students.xlsx');
    const sheet = unzip(res.rawPayload)['xl/worksheets/sheet1.xml'] as string;
    expect(sheet).toContain('Username');
    expect(sheet).toContain(W.s1.username);
    expect(sheet).not.toContain(WB.s1.username); // never another school's students
    expect(
      (
        await h.app.inject({
          method: 'GET',
          url: '/v1/student-tools/export/staff.xlsx',
          headers: { cookie: h.adminA, origin: 'http://localhost:3000' },
        })
      ).statusCode,
    ).toBe(200);
    for (const cookie of [W.s1.cookie, W.s1.guardianCookie, W.teacher.cookie]) {
      for (const f of ['students', 'staff']) {
        expect(
          (
            await h.app.inject({
              method: 'GET',
              url: `/v1/student-tools/export/${f}.xlsx`,
              headers: { cookie, origin: 'http://localhost:3000' },
            })
          ).statusCode,
        ).toBe(403);
      }
    }
    expect(
      (
        await h.app.inject({
          method: 'GET',
          url: '/v1/student-tools/export/students.xlsx',
          headers: { origin: 'http://localhost:3000' },
        })
      ).statusCode,
    ).toBe(401);
  });
});

function unzip(buf: Buffer): Record<string, string> {
  return Object.fromEntries(
    Object.entries(unzipSync(new Uint8Array(buf))).map(([k, v]) => [k, strFromU8(v)]),
  );
}

describe('importing students', () => {
  it('checks every row and says exactly what is wrong, without adding anything', async () => {
    const taken = `taken${uniq()}`;
    await made(h.call('POST', '/people/students', h.adminA, row(taken)));
    const dup = `dup${uniq()}`;
    const rows = [
      row(`ok${uniq()}`),
      row(dup),
      row(dup), // the same username twice in the file
      row(taken), // already used in the school
      row(`bad${uniq()}`, { guardian: { name: 'Parent', email: 'not-an-email', phone: '123' } }),
      row('x'), // username too short
      { name: '', username: `nm${uniq()}`, guardian: {} },
    ];
    const r = await made<{
      valid: number;
      created: unknown[];
      errors: { row: number; field?: string; message: string }[];
    }>(imp(rows, true));
    expect(r.created).toEqual([]);
    expect(r.valid).toBe(2); // the first row and the first of the duplicates
    const rowsWithErrors = [...new Set(r.errors.map((e) => e.row))];
    expect(rowsWithErrors).toEqual([3, 4, 5, 6, 7]);
    expect(r.errors.find((e) => e.row === 3)?.message).toMatch(/same username as row 2/);
    expect(r.errors.find((e) => e.row === 4)?.message).toMatch(/already used/);
    expect(r.errors.filter((e) => e.row === 5).map((e) => e.field)).toEqual(
      expect.arrayContaining(['guardian.email', 'guardian.phone']),
    );
    // Nothing was created by the dry run.
    const students = await made<{ username: string }[]>(
      h.call('GET', '/people/students', h.adminA),
    );
    expect(students.some((s) => s.username === dup)).toBe(false);
  });

  it('adds the valid students as pending, with temporary passwords, and reports the rest', async () => {
    const a = `imp${uniq()}`;
    const b = `imp${uniq()}`;
    const r = await made<{
      created: { row: number; username: string; tempPassword: string }[];
      errors: unknown[];
    }>(imp([row(a), row(b), row('x')], false));
    expect(r.created.map((c) => c.username)).toEqual([a, b]);
    expect(r.created.every((c) => c.tempPassword.length >= 10)).toBe(true);
    expect(r.errors).toHaveLength(1);
    const students = await made<{ username: string; status: string }[]>(
      h.call('GET', '/people/students', h.adminA),
    );
    expect(students.find((s) => s.username === a)?.status).toBe('pending_payment'); // same rule as the Add student form
    // Importing the same file again creates nobody twice.
    const again = await made<{ created: unknown[]; errors: { message: string }[] }>(
      imp([row(a)], false),
    );
    expect(again.created).toEqual([]);
    expect(again.errors[0]?.message).toMatch(/already used/);
  });

  it('is limited to staff who manage people, to 2,000 rows, and stays inside the school', async () => {
    for (const cookie of [W.s1.cookie, W.s1.guardianCookie, W.teacher.cookie])
      expect((await imp([row(`n${uniq()}`)], true, cookie)).statusCode).toBe(403);
    expect((await imp([], true)).statusCode).toBe(400);
    expect(
      (
        await imp(
          Array.from({ length: 2001 }, (_, i) => row(`r${i}${uniq()}`)),
          true,
        )
      ).statusCode,
    ).toBe(400);
    const u = `iso${uniq()}`;
    await made(imp([row(u)], false));
    const theirs = await made<{ username: string }[]>(h.call('GET', '/people/students', h.adminB));
    expect(theirs.some((s) => s.username === u)).toBe(false);
  });
});

describe("importing from a school's own PDF", () => {
  const read = (kind: string, bytes: Uint8Array, cookie = h.adminA) =>
    h.app.inject({
      method: 'POST',
      url: `/v1/student-tools/import/read?kind=${kind}`,
      headers: { cookie, ...ORIGIN, 'content-type': 'application/octet-stream' },
      payload: Buffer.from(bytes),
    });
  /** One table line: each [x, text] is a cell. */
  const line = (y: number, cells: [number, string][]) =>
    cells.map(([x, text]) => ({ x, y, text, size: 9 }));

  it('reads a student list, makes the missing usernames, and the rows import as they are', async () => {
    const u = uniq();
    await made(h.call('POST', '/people/students', h.adminA, row(`zara.${u}`)));
    const pdf = pdfOf([
      [
        ...line(800, [
          [40, 'Sr#'],
          [70, 'Name of Student'],
          [200, "Father's Name"],
          [330, 'Contact No.'],
          [420, 'E-mail ID'],
          [560, 'Gender'],
        ]),
        ...[`Zara ${u}`, `Zara ${u}`, 'Omar Sheikh'].flatMap((name, i) =>
          line(780 - i * 15, [
            [40, String(i + 1)],
            [70, name],
            [200, 'Parent Person'],
            [330, '3001234567'],
            [420, `p${i}${u}@example.test`],
            [560, i ? 'M' : 'F'],
          ]),
        ),
      ],
    ]);
    const r = await made<{
      rows: { name: string; username: string; profile: { gender: string } }[];
      generatedUsernames: number;
      missing: string[];
    }>(read('students', pdf));
    expect(r.missing).toEqual([]);
    expect(r.generatedUsernames).toBe(3);
    // zara.<u> is already a student, so the two new Zaras get the next free usernames.
    expect(r.rows.map((x) => x.username)).toEqual([`zara.${u}2`, `zara.${u}3`, 'omar.sheikh']);

    const done = await made<{ created: { username: string }[]; errors: unknown[] }>(
      imp(r.rows.slice(0, 2), false),
    );
    expect(done.errors).toEqual([]);
    expect(done.created.map((c) => c.username)).toEqual([`zara.${u}2`, `zara.${u}3`]);
    const students = await made<{ username: string; gender: string | null }[]>(
      h.call('GET', '/people/students', h.adminA),
    );
    // The extra details in the file (here the gender) are saved with the student.
    expect(students.find((s) => s.username === `zara.${u}2`)?.gender).toBe('female');
  });

  it('reads a staff list and adds the staff with the role the file names, or the chosen one', async () => {
    const u = uniq();
    const pdf = pdfOf([
      [
        ...line(800, [
          [40, 'Teacher Name'],
          [180, 'Designation'],
          [280, 'Official E-Mail'],
          [470, 'Basic Pay'],
        ]),
        ...line(785, [
          [40, 'Ayesha Siddiqui'],
          [180, 'Principal'],
          [280, `ayesha${u}@example.test`],
          [470, 'Rs. 85,000/-'],
        ]),
        ...line(770, [
          [40, 'Usman Tariq'],
          [180, 'Lab Assistant'],
          [280, `usman${u}@example.test`],
        ]),
        ...line(755, [
          [40, 'Clash Person'],
          [180, 'Teacher'],
          [280, `usman${u}@example.test`],
          [470, '40000'],
        ]),
      ],
    ]);
    const { rows } = await made<{ rows: unknown[] }>(read('staff', pdf));
    expect(rows).toHaveLength(3);
    const staffImp = (dryRun: boolean, defaults: object, cookie = h.adminA) =>
      h.call('POST', '/student-tools/import/staff', cookie, { rows, dryRun, defaults });
    type R = {
      valid: number;
      created: { username: string; tempPassword: string }[];
      errors: { row: number; field?: string; message: string }[];
    };
    // Without a chosen role or salary, the row that names neither cannot be added.
    const bare = await made<R>(staffImp(true, {}));
    expect(bare.created).toEqual([]);
    expect(bare.errors.find((e) => e.row === 2)).toMatchObject({ field: 'role' });
    expect(bare.valid).toBe(2);

    const done = await made<R>(staffImp(false, { roleKey: 'teacher', salaryMinor: 3_000_000 }));
    expect(done.created.map((c) => c.username)).toEqual([
      `ayesha${u}@example.test`,
      `usman${u}@example.test`,
    ]);
    expect(done.errors).toEqual([{ row: 3, field: 'email', message: 'same email as row 2' }]);
    const staff = await made<{ email: string; role: string; designation: string | null }[]>(
      h.call('GET', '/people/staff', h.adminA),
    );
    expect(staff.find((s) => s.email === `ayesha${u}@example.test`)).toMatchObject({
      designation: 'Principal',
    });
    expect(staff.find((s) => s.email === `usman${u}@example.test`)).toMatchObject({
      designation: 'Lab Assistant',
    });
    // Importing the same list again adds nobody twice.
    const again = await made<R>(staffImp(false, { roleKey: 'teacher', salaryMinor: 3_000_000 }));
    expect(again.created).toEqual([]);
    expect(again.errors.every((e) => /already belongs|same email/.test(e.message))).toBe(true);
  });

  it('is for staff who manage people, and refuses what is not a list file', async () => {
    const pdf = pdfOf([[{ x: 50, y: 800, text: 'Name' }]]);
    for (const cookie of [W.s1.cookie, W.teacher.cookie]) {
      expect((await read('students', pdf, cookie)).statusCode).toBe(403);
      expect(
        (await h.call('POST', '/student-tools/import/staff', cookie, { rows: [{}] })).statusCode,
      ).toBe(403);
    }
    expect((await read('pupils', pdf)).statusCode).toBe(400);
    expect((await read('students', new TextEncoder().encode('%PDF-1.4 broken'))).statusCode).toBe(
      415,
    );
    expect((await read('students', new Uint8Array(6 * 1024 * 1024))).statusCode).toBe(413);
  });
});

describe('bulk archive and restore', () => {
  it('archives and restores several people at once through the normal rules', async () => {
    const k1 = await h.student(h.adminA);
    const k2 = await h.student(h.adminA);
    const bulk = (action: string, userIds: string[], cookie = h.adminA) =>
      h.call('POST', '/student-tools/bulk', cookie, { kind: 'student', action, userIds });
    const r = await made<{ done: number }>(bulk('archive', [k1.userId, k2.userId]));
    expect(r.done).toBe(2);
    const archived = await made<{ userId: string }[]>(
      h.call('GET', '/people/students?archived=true', h.adminA),
    );
    expect(archived.map((s) => s.userId)).toEqual(expect.arrayContaining([k1.userId, k2.userId]));
    expect((await made<{ done: number }>(bulk('restore', [k1.userId, k2.userId]))).done).toBe(2);
  });

  it('reports what could not be done and never touches other schools, owners or yourself', async () => {
    const mine = await h.student(h.adminA);
    const theirs = await h.student(h.adminB);
    const r = await made<{
      done: number;
      results: { userId: string; ok: boolean; code?: string }[];
    }>(
      h.call('POST', '/student-tools/bulk', h.adminA, {
        kind: 'student',
        action: 'archive',
        userIds: [mine.userId, theirs.userId],
      }),
    );
    expect(r.done).toBe(1);
    expect(r.results.find((x) => x.userId === theirs.userId)).toMatchObject({
      ok: false,
      code: 'RESOURCE_NOT_FOUND',
    });
    const staff = await made<{ userId: string; role: string }[]>(
      h.call('GET', '/people/staff', h.adminA),
    );
    const owner = staff.find((s) => s.role === 'owner')?.userId as string;
    const own = await made<{ results: { ok: boolean }[] }>(
      h.call('POST', '/student-tools/bulk', h.adminA, {
        kind: 'staff',
        action: 'archive',
        userIds: [owner],
      }),
    );
    expect(own.results[0]?.ok).toBe(false);
    for (const cookie of [W.s1.cookie, W.teacher.cookie]) {
      expect(
        (
          await h.call('POST', '/student-tools/bulk', cookie, {
            kind: 'student',
            action: 'archive',
            userIds: [mine.userId],
          })
        ).statusCode,
      ).toBe(403);
    }
    expect(
      (
        await h.call('POST', '/student-tools/bulk', h.adminA, {
          kind: 'student',
          action: 'delete',
          userIds: [mine.userId],
        })
      ).statusCode,
    ).toBe(400);
  });
});

describe('families and notes', () => {
  it('shows guardians with their relationship and the siblings who share one', async () => {
    const guardianEmail = `fam${uniq()}@example.test`;
    const a = await h.student(h.adminA, { guardianEmail });
    const b = await h.student(h.adminA, { guardianEmail }); // a sibling: the guardian is reused
    const fam = await made<{
      guardians: { id: string; relationship: string }[];
      siblings: { id: string }[];
    }>(h.call('GET', `/student-tools/students/${a.userId}/family`, h.adminA));
    expect(fam.guardians).toHaveLength(1);
    expect(fam.siblings.map((s) => s.id)).toEqual([b.userId]);
    expect(fam.guardians[0]?.relationship).toBe('guardian');
    const gid = fam.guardians[0]?.id as string;
    expect(
      (
        await h.call('PATCH', '/student-tools/guardian-links', h.adminA, {
          guardianUserId: gid,
          studentUserId: a.userId,
          relationship: 'Uncle',
        })
      ).statusCode,
    ).toBe(204);
    const after = await made<{ guardians: { relationship: string }[] }>(
      h.call('GET', `/student-tools/students/${a.userId}/family`, h.adminA),
    );
    expect(after.guardians[0]?.relationship).toBe('Uncle');
    // The same guardian's link to the sibling keeps its own label.
    const sib = await made<{ guardians: { relationship: string }[] }>(
      h.call('GET', `/student-tools/students/${b.userId}/family`, h.adminA),
    );
    expect(sib.guardians[0]?.relationship).toBe('guardian');
    expect(
      (
        await h.call('PATCH', '/student-tools/guardian-links', h.adminA, {
          guardianUserId: gid,
          studentUserId: WB.s1.userId,
          relationship: 'Uncle',
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (await h.call('GET', `/student-tools/students/${a.userId}/family`, h.adminB)).statusCode,
    ).toBe(404);
    for (const cookie of [W.s1.cookie, W.s1.guardianCookie])
      expect(
        (await h.call('GET', `/student-tools/students/${a.userId}/family`, cookie)).statusCode,
      ).toBe(403);
  });

  it('keeps notes about a student for staff who manage people, with their author', async () => {
    const note = (cookie: string, body: Record<string, unknown>, id = W.s1.userId) =>
      h.call('POST', `/student-tools/students/${id}/notes`, cookie, body);
    expect(
      (await note(h.adminA, { category: 'behaviour', body: 'Kind to classmates.' })).statusCode,
    ).toBe(201);
    expect((await note(h.adminA, { category: 'gossip', body: 'x' })).statusCode).toBe(400);
    expect((await note(h.adminA, { body: ' ' })).statusCode).toBe(400);
    const list = await made<{ category: string; body: string; author: string }[]>(
      h.call('GET', `/student-tools/students/${W.s1.userId}/notes`, h.adminA),
    );
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ category: 'behaviour', body: 'Kind to classmates.' });
    expect(list[0]?.author).toBeTruthy();
    // Private from students, their guardians, teachers without people access, and other schools.
    for (const cookie of [W.s1.cookie, W.s1.guardianCookie, W.teacher.cookie, W.s2.cookie]) {
      expect(
        (await h.call('GET', `/student-tools/students/${W.s1.userId}/notes`, cookie)).statusCode,
      ).toBe(403);
      expect((await note(cookie, { body: 'sneaky note' })).statusCode).toBe(403);
    }
    expect(
      (await h.call('GET', `/student-tools/students/${W.s1.userId}/notes`, h.adminB)).statusCode,
    ).toBe(404);
    expect((await note(h.adminB, { body: 'cross school' })).statusCode).toBe(404);
  });
});

describe('temporary passwords of new students', () => {
  it('are stored as the fast keyed hash, sign in once, and become argon2 when changed', async () => {
    const s = await h.student(h.adminA);
    const hashOf = async () =>
      (
        await h.db.withPlatform({ actor: 't', action: 't', reason: 't' }, (tx) =>
          tx.execute<{ password_hash: string }>(
            sql`select password_hash from credentials where user_id = ${s.userId}`,
          ),
        )
      ).rows[0]?.password_hash ?? '';
    expect(await hashOf()).toMatch(/^tmp\$/);
    await h.signIn({ school: h.A.slug, username: s.username }, s.tempPassword);
    expect(await hashOf()).toMatch(/^\$argon2id\$/);
    // The temporary password no longer works once a real one is chosen.
    const again = await h.login({
      school: h.A.slug,
      username: s.username,
      password: s.tempPassword,
    });
    expect(again.res.statusCode).toBe(401);
  });
});
