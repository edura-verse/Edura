import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  asksOf,
  BUILT_INS,
  fill,
  unknownPlaceholders,
} from '../src/modules/letters/domain/templates.js';
import { addCampus, addMember, PASSWORD } from './fixtures.js';
import { harness } from './harness.js';

const pages = (pdf: Buffer) => (pdf.toString('latin1').match(/\/Type \/Page\b/g) ?? []).length;

describe('letter templates (pure)', () => {
  it('has the five built-ins and every built-in uses only known placeholders', () => {
    expect(BUILT_INS.map((t) => t.key)).toEqual([
      'leaving',
      'character',
      'fee_clearance',
      'bonafide',
      'experience',
    ]);
    for (const t of BUILT_INS) expect(unknownPlaceholders(t.body, [])).toEqual([]);
  });
  it('finds unknown placeholders, allowing known custom keys', () => {
    expect(unknownPlaceholders('Hi {{nmae}} {{custom.blood}} {{custom.zzz}}', ['blood'])).toEqual([
      'nmae',
      'custom.zzz',
    ]);
    expect(unknownPlaceholders('{{ name }} {{Name}}', [])).toEqual(['Name']);
  });
  it('fills once and never re-fills inserted text', () => {
    expect(fill('{{name}} of {{class}}', { name: '{{class}}', class: '5-A' })).toBe(
      '{{class}} of 5-A',
    );
    expect(fill('{{missing}}!', {})).toBe('!');
    expect(fill('{{constructor}}!', {})).toBe('!');
  });
  it('lists what the issuer must type', () => {
    expect(asksOf('Left on {{leaving_date}} because {{reason}}. {{reason}}')).toEqual([
      'leaving_date',
      'reason',
    ]);
    expect(BUILT_INS.find((t) => t.key === 'leaving')?.asks).toEqual([
      'leaving_date',
      'reason',
      'conduct',
    ]);
  });
});

describe('letters over HTTP', () => {
  let h: Awaited<ReturnType<typeof harness>>;
  beforeAll(async () => {
    h = await harness();
  }, 120_000);
  afterAll(async () => {
    await h?.close();
  });

  it('previews, issues with a yearly serial, downloads a PDF, lists for the family, revokes', async () => {
    const k = await h.student(h.adminA);
    const pre = await h.ok<{ title: string; body: string }>(
      h.call('POST', '/letters/preview', h.adminA, {
        templateKey: 'leaving',
        userId: k.userId,
        inputs: { reason: 'Moving city', leaving_date: '2026-12-01', conduct: 'Good' },
      }),
    );
    expect(pre.body).toContain(`Kid ${k.username}`);
    expect(pre.body).toContain('Moving city');
    expect(pre.body).toContain('1 December 2026');
    expect(pre.body).toContain('all fees are paid');
    expect(pre.body).toContain('Parent Name');
    const a = await h.ok<{ id: string; serial: string }>(
      h.call('POST', '/letters', h.adminA, {
        templateKey: 'leaving',
        userId: k.userId,
        title: pre.title,
        body: pre.body,
      }),
      201,
    );
    const b = await h.ok<{ serial: string }>(
      h.call('POST', '/letters', h.adminA, {
        templateKey: 'character',
        userId: k.userId,
        title: 'Character Certificate',
        body: 'Good.',
      }),
      201,
    );
    expect(a.serial).toMatch(/^LTR-\d{4}-\d{4}$/);
    expect(Number(b.serial.slice(-4))).toBe(Number(a.serial.slice(-4)) + 1);
    const pdf = await h.call('GET', `/letters/${a.id}/pdf`, h.adminA);
    expect(pdf.statusCode).toBe(200);
    expect(pdf.headers['content-type']).toContain('application/pdf');
    expect(pdf.headers['content-disposition']).toContain(`${a.serial}.pdf`);
    expect(pdf.rawPayload.subarray(0, 4).toString()).toBe('%PDF');
    expect(pages(pdf.rawPayload)).toBe(1);
    const issuedList = await h.ok<{ id: string; serial: string; issuedBy: string }[]>(
      h.call('GET', `/letters?userId=${k.userId}`, h.adminA),
    );
    expect(issuedList.map((x) => x.serial)).toEqual([b.serial, a.serial]);
    expect(issuedList[0]?.issuedBy).toBeTruthy();
    // family sees it
    const g = await h.signIn({ email: k.guardianEmail }, k.guardianTemp as string);
    const mine = await h.ok<{ id: string }[]>(
      h.call('GET', `/letters/mine?studentId=${k.userId}`, g),
    );
    expect(mine.map((x) => x.id)).toContain(a.id);
    expect((await h.call('GET', `/letters/${a.id}/pdf`, g)).statusCode).toBe(200);
    // ...but not another family's child, nor the issuer's list
    const other = await h.student(h.adminA);
    expect((await h.call('GET', `/letters/mine?studentId=${other.userId}`, g)).statusCode).toBe(
      404,
    );
    expect((await h.call('GET', `/letters?userId=${k.userId}`, g)).statusCode).toBe(403);
    // other school cannot
    expect((await h.call('GET', `/letters/${a.id}/pdf`, h.adminB)).statusCode).toBe(404);
    expect(
      (
        await h.call('POST', '/letters/preview', h.adminB, {
          templateKey: 'leaving',
          userId: k.userId,
          inputs: {},
        })
      ).statusCode,
    ).toBe(404);
    // revoke: the issuer still gets the PDF (stamped), the family no longer sees the letter
    await h.ok(h.call('POST', `/letters/${a.id}/revoke`, h.adminA), 204);
    await h.ok(h.call('POST', `/letters/${a.id}/revoke`, h.adminA), 204);
    expect((await h.call('GET', `/letters/${a.id}/pdf`, h.adminA)).statusCode).toBe(200);
    expect((await h.call('GET', `/letters/${a.id}/pdf`, g)).statusCode).toBe(404);
    const after = await h.ok<{ id: string }[]>(
      h.call('GET', `/letters/mine?studentId=${k.userId}`, g),
    );
    expect(after.map((x) => x.id)).not.toContain(a.id);
    const audit = await h.db.withPlatform({ actor: 't', action: 't', reason: 't' }, (tx) =>
      tx.execute<{ action: string }>(
        sql`select action from audit_log where entity_id = ${a.id} order by at`,
      ),
    );
    expect(audit.rows.map((r) => r.action)).toEqual(['letters.issued', 'letters.revoked']);
  }, 90_000);

  it('fills fees, serial and custom fields; an experience letter for a teacher', async () => {
    const k = await h.student(h.adminA);
    await h.ok(
      h.call('POST', '/fees/vouchers', h.adminA, {
        title: 'Tuition',
        amountPkr: 1500,
        dueOn: '2099-12-14',
        studentUserIds: [k.userId],
      }),
      201,
    );
    const P = { actor: 't', action: 't', reason: 't' };
    await h.db.withPlatform(P, async (tx) => {
      await tx.execute(sql`insert into custom_fields (institution_id, audience, key, label, type)
        values (${h.A.institutionId}, 'student', 'blood', 'Blood group', 'text'), (${h.A.institutionId}, 'staff', 'cnic', 'CNIC', 'text')`);
      await tx.execute(
        sql`update students set custom = '{"blood": "O+"}'::jsonb where user_id = ${k.userId}`,
      );
    });
    await h.ok(
      h.call('PUT', '/letters/templates/fee_clearance', h.adminA, {
        title: 'Fee Clearance Certificate',
        body: 'Letter {{serial}}: {{name}} {{custom.blood}} {{fees_status}}',
      }),
    );
    const pre = await h.ok<{ body: string }>(
      h.call('POST', '/letters/preview', h.adminA, {
        templateKey: 'fee_clearance',
        userId: k.userId,
        inputs: {},
      }),
    );
    expect(pre.body).toContain('O+');
    expect(pre.body).toContain('PKR 1,500 is outstanding');
    expect(pre.body).toContain('{{serial}}');
    const issued = await h.ok<{ id: string; serial: string }>(
      h.call('POST', '/letters', h.adminA, {
        templateKey: 'fee_clearance',
        userId: k.userId,
        title: 'Fee Clearance Certificate',
        body: pre.body,
      }),
      201,
    );
    const stored = await h.db.withPlatform(P, (tx) =>
      tx.execute<{ body: string }>(sql`select body from letters where id = ${issued.id}`),
    );
    expect(stored.rows[0]?.body).toBe(
      `Letter ${issued.serial}: Kid ${k.username} O+ PKR 1,500 is outstanding`,
    );

    const t = await h.teacher(h.adminA);
    await h.ok(
      h.call('PATCH', `/people/staff/${t.userId}/profile`, h.adminA, {
        designation: 'Physics teacher',
      }),
      204,
    );
    const exp = await h.ok<{ body: string }>(
      h.call('POST', '/letters/preview', h.adminA, {
        templateKey: 'experience',
        userId: t.userId,
        inputs: { conduct: 'excellent' },
      }),
    );
    expect(exp.body).toContain('Physics teacher');
    expect(exp.body).toContain('excellent');
    await h.ok(
      h.call('POST', '/letters', h.adminA, {
        templateKey: 'experience',
        userId: t.userId,
        title: 'Experience Letter',
        body: exp.body,
      }),
      201,
    );
    // a guardian is not staff and gets no letter
    const g = await h.db.withPlatform(P, (tx) =>
      tx.execute<{ id: string }>(sql`select id from users where email = ${k.guardianEmail}`),
    );
    expect(
      (
        await h.call('POST', '/letters/preview', h.adminA, {
          templateKey: 'experience',
          userId: g.rows[0]?.id,
          inputs: {},
        })
      ).statusCode,
    ).toBe(404);
  }, 90_000);

  it('refuses a template with an unknown placeholder and lets an edited built-in be restored', async () => {
    const r = await h.call('POST', '/letters/templates', h.adminA, {
      title: 'Sports letter',
      audience: 'student',
      body: 'Dear {{nmae}}',
    });
    expect(r.json().code).toBe('LETTER_TEMPLATE_INVALID');
    await h.ok(
      h.call('PUT', '/letters/templates/character', h.adminA, {
        title: 'Character Certificate',
        body: 'Edited {{name}}',
      }),
      200,
    );
    let t = (
      await h.ok<{ key: string; edited: boolean }[]>(h.call('GET', '/letters/templates', h.adminA))
    ).find((x) => x.key === 'character');
    expect(t?.edited).toBe(true);
    await h.ok(h.call('DELETE', '/letters/templates/character', h.adminA), 204);
    t = (
      await h.ok<{ key: string; edited: boolean }[]>(h.call('GET', '/letters/templates', h.adminA))
    ).find((x) => x.key === 'character');
    expect(t?.edited).toBe(false);
  }, 60_000);

  it('adds, edits and archives a school template', async () => {
    const made = await h.ok<{ key: string }>(
      h.call('POST', '/letters/templates', h.adminA, {
        title: 'Sports Letter',
        audience: 'student',
        body: 'Dear {{name}}, well played. {{note}}',
      }),
      201,
    );
    expect(made.key).toBe('custom_sports_letter');
    expect(
      (
        await h.call('POST', '/letters/templates', h.adminA, {
          title: 'Sports Letter',
          audience: 'student',
          body: 'again',
        })
      ).statusCode,
    ).toBe(409);
    await h.ok(
      h.call('PUT', `/letters/templates/${made.key}`, h.adminA, {
        title: 'Sports Letter',
        body: 'Dear {{name}}. {{custom.zzz}}',
      }),
      400,
    );
    await h.ok(
      h.call('PUT', `/letters/templates/${made.key}`, h.adminA, {
        title: 'Sports Letter',
        body: 'Dear {{name}}, bravo.',
      }),
    );
    await h.ok(h.call('DELETE', `/letters/templates/${made.key}`, h.adminA), 204);
    const list = await h.ok<{ key: string }[]>(h.call('GET', '/letters/templates', h.adminA));
    expect(list.map((x) => x.key)).not.toContain(made.key);
    expect((await h.call('DELETE', `/letters/templates/${made.key}`, h.adminA)).statusCode).toBe(
      404,
    );
    expect(
      (await h.call('PUT', '/letters/templates/nope', h.adminA, { title: 'Nope', body: 'x' }))
        .statusCode,
    ).toBe(404);
    // the same title can be used again once the old one is archived
    await h.ok(
      h.call('POST', '/letters/templates', h.adminA, {
        title: 'Sports Letter',
        audience: 'student',
        body: 'Again {{name}}',
      }),
      201,
    );
  }, 60_000);

  it('a teacher without letters:issue is refused', async () => {
    const t = await h.teacher(h.adminA);
    expect((await h.call('GET', '/letters/templates', t.cookie)).statusCode).toBe(403);
    expect((await h.call('POST', '/letters', t.cookie, {})).statusCode).toBe(403);
  }, 60_000);

  it('a letter belongs to its student campus: campus issuers see and download what they issued', async () => {
    const { A, db } = h;
    const P = { actor: 'test-suite', action: 'test.fixture', reason: 'fixture' };
    const kidMain = await h.student(h.adminA); // while Main is the only campus
    const south = await addCampus(db, A, 'South Campus');
    const scoped = async (
      label: string,
      campusId: string,
      perms: Parameters<typeof addMember>[3],
    ) => {
      const m = await addMember(db, A, label, perms);
      await db.withPlatform(P, (tx) =>
        tx.execute(
          sql`update membership_roles set campus_id = ${campusId}::uuid where membership_id = ${m.membershipId}::uuid`,
        ),
      );
      return { ...m, cookie: (await h.login({ email: m.email, password: PASSWORD })).cookie };
    };
    const main = await scoped('main-issuer', A.campusId, ['letters:issue', 'people:read']);
    const southAdmin = await scoped('south-admin', south, [
      'letters:issue',
      'people:manage',
      'people:read',
    ]);
    const kidSouth = await h.student(southAdmin.cookie);

    // A Main issuer issues for a Main student: stored in Main, listed and downloadable by them.
    const l = await h.ok<{ id: string }>(
      h.call('POST', '/letters', main.cookie, {
        templateKey: 'character',
        userId: kidMain.userId,
        title: 'Character Certificate',
        body: 'Good.',
      }),
      201,
    );
    const campusOf = async (id: string) =>
      (
        await db.withPlatform(P, (tx) =>
          tx.execute<{ campus_id: string | null }>(
            sql`select campus_id from letters where id = ${id}`,
          ),
        )
      ).rows[0]?.campus_id;
    expect(await campusOf(l.id)).toBe(A.campusId);
    const mainList = await h.ok<{ id: string }[]>(
      h.call('GET', `/letters?userId=${kidMain.userId}`, main.cookie),
    );
    expect(mainList.map((x) => x.id)).toEqual([l.id]);
    const pdf = await h.call('GET', `/letters/${l.id}/pdf`, main.cookie);
    expect(pdf.statusCode).toBe(200);
    expect(pdf.rawPayload.subarray(0, 4).toString()).toBe('%PDF');

    // The South issuer cannot see, download, issue for or revoke across campuses.
    expect((await h.call('GET', `/letters/${l.id}/pdf`, southAdmin.cookie)).statusCode).toBe(404);
    expect((await h.call('POST', `/letters/${l.id}/revoke`, southAdmin.cookie)).statusCode).toBe(
      404,
    );
    expect(
      (await h.ok<unknown[]>(h.call('GET', `/letters?userId=${kidMain.userId}`, southAdmin.cookie)))
        .length,
    ).toBe(0);
    expect(
      (
        await h.call('POST', '/letters', southAdmin.cookie, {
          templateKey: 'character',
          userId: kidMain.userId,
          title: 'Character Certificate',
          body: 'x',
        })
      ).statusCode,
    ).toBe(404);

    // Organization level: the letter lands in the student's campus, not in no campus.
    const orgIssuer = await addMember(db, A, 'org-issuer', ['letters:issue', 'people:read']); // org-wide role
    const orgCookie = (await h.login({ email: orgIssuer.email, password: PASSWORD })).cookie;
    const me = (await h.call('GET', '/auth/me', orgCookie)).json() as { orgLevel: boolean };
    expect(me.orgLevel).toBe(true);
    const ls = await h.ok<{ id: string }>(
      h.call('POST', '/letters', orgCookie, {
        templateKey: 'character',
        userId: kidSouth.userId,
        title: 'Character Certificate',
        body: 'Fine.',
      }),
      201,
    );
    expect(await campusOf(ls.id)).toBe(south);
    const southList = await h.ok<{ id: string }[]>(
      h.call('GET', `/letters?userId=${kidSouth.userId}`, southAdmin.cookie),
    );
    expect(southList.map((x) => x.id)).toEqual([ls.id]);
    expect((await h.call('GET', `/letters/${ls.id}/pdf`, southAdmin.cookie)).statusCode).toBe(200);
    expect((await h.call('GET', `/letters/${ls.id}/pdf`, main.cookie)).statusCode).toBe(404);

    // Staff: at organization level the person's own campus role decides.
    const teacher = await scoped('south-teacher', south, ['people:read']);
    const staffLetter = await h.ok<{ id: string }>(
      h.call('POST', '/letters', orgCookie, {
        templateKey: 'experience',
        userId: teacher.userId,
        title: 'Experience Letter',
        body: 'Worked here.',
      }),
      201,
    );
    expect(await campusOf(staffLetter.id)).toBe(south);
    // ...and inside a campus the issuer's campus is used.
    const inMain = await h.ok<{ id: string }>(
      h.call('POST', '/letters', main.cookie, {
        templateKey: 'experience',
        userId: (await h.teacher(h.adminA)).userId,
        title: 'Experience Letter',
        body: 'Worked here too.',
      }),
      201,
    );
    expect(await campusOf(inMain.id)).toBe(A.campusId);
  }, 120_000);
});
