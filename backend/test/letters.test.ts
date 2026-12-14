import { crc32, deflateSync } from 'node:zlib';
import { sql } from 'drizzle-orm';
import jpeg from 'jpeg-js';
import PDFDocument from 'pdfkit';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { renderLetters, usableLogo } from '../src/modules/letters/application/letter-pdf.js';
import {
  asksOf,
  BUILT_INS,
  fill,
  unknownPlaceholders,
} from '../src/modules/letters/domain/templates.js';
import { openPdf, pageText } from '../src/platform/pdf/open.js';
import { addCampus, addMember, PASSWORD } from './fixtures.js';
import { harness } from './harness.js';

const pages = (pdf: Buffer) => (pdf.toString('latin1').match(/\/Type \/Page\b/g) ?? []).length;
/** The text of every page of a PDF. */
async function textOf(pdf: Buffer): Promise<string[]> {
  const doc = await openPdf(new Uint8Array(pdf));
  const out: string[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const items = await pageText(await doc.getPage(i), { items: 0 });
    out.push(items.map((x) => ('str' in x ? x.str : '')).join(' '));
  }
  await doc.loadingTask.destroy();
  return out;
}

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);
const chunk = (type: string, data: Buffer) => {
  const head = Buffer.alloc(4);
  head.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type), data])));
  return Buffer.concat([head, Buffer.from(type), data, crc]);
};
/** A PNG with a good header (64x64, 8-bit RGBA) whose pixel data is not a zlib stream. */
const CORRUPT_PNG = (() => {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(64, 0);
  ihdr.writeUInt32BE(64, 4);
  ihdr.writeUInt8(8, 8);
  ihdr.writeUInt8(6, 9);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk(
      'IDAT',
      Buffer.from('this is not a zlib stream at all, it only looks like a PNG'.repeat(4)),
    ),
    chunk('IEND', Buffer.alloc(0)),
  ]);
})();
const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
const PASSES = [
  [0, 0, 8, 8],
  [4, 0, 8, 8],
  [0, 4, 4, 8],
  [2, 0, 4, 4],
  [0, 2, 2, 4],
  [1, 0, 2, 2],
  [0, 1, 1, 2],
];
/** A valid PNG of grey pixels, written the way the PNG spec lays rows out (Adam7 passes when interlaced). */
function makePng(
  w: number,
  h: number,
  o: { color?: number; depth?: number; interlace?: number } = {},
) {
  const [color, depth, interlace] = [o.color ?? 6, o.depth ?? 8, o.interlace ?? 0];
  const rows: Buffer[] = [];
  for (const [x0, y0, dx, dy] of interlace ? PASSES : [[0, 0, 1, 1]]) {
    const [pw, ph] = [
      Math.ceil((w - (x0 as number)) / (dx as number)),
      Math.ceil((h - (y0 as number)) / (dy as number)),
    ];
    for (let r = 0; pw > 0 && r < ph; r++) {
      const row = Buffer.alloc(1 + Math.ceil((pw * (CHANNELS[color] as number) * depth) / 8), 0x7f);
      row[0] = 0; // no filter
      rows.push(row);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.writeUInt8(depth, 8);
  ihdr.writeUInt8(color, 9);
  ihdr.writeUInt8(interlace, 12);
  return Buffer.concat([
    SIGNATURE,
    chunk('IHDR', ihdr),
    ...(color === 3 ? [chunk('PLTE', Buffer.alloc(3 * 2 ** Math.min(depth, 8), 0x40))] : []),
    chunk('IDAT', deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
const school = {
  name: 'Alpha School',
  address: null,
  phone: null,
  email: null,
  brandColor: null,
  logo: null as Buffer | null,
};
const doc = (p: Partial<Parameters<typeof renderLetters>[1][number]> = {}) => ({
  title: 'Character Certificate',
  body: 'Good.',
  serial: 'LTR-2026-0001',
  issuedOn: '8 December 2026',
  revoked: false,
  ...p,
});

describe('letter templates (pure)', () => {
  it('has the built-ins (five student/staff, six HR) and every one uses only known placeholders', () => {
    expect(BUILT_INS.map((t) => t.key)).toEqual([
      'leaving',
      'character',
      'fee_clearance',
      'bonafide',
      'experience',
      // os-s3
      'appointment',
      'employment_verification',
      'promotion',
      'warning',
      'leave_approval',
      'contract_renewal',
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

describe('letter PDF (pure)', () => {
  afterEach(() => vi.restoreAllMocks());

  it('stamps REVOKED on every page of a revoked letter, and only on those', async () => {
    const long = Array.from({ length: 60 }, (_, i) => `Paragraph ${i}. ${'text '.repeat(40)}`).join(
      '\n\n',
    );
    const text = await textOf(
      await renderLetters(school, [
        doc({ body: long, revoked: true }),
        doc({ serial: 'LTR-2026-0002' }),
      ]),
    );
    expect(text.length).toBeGreaterThan(3);
    const stamped = text.map((t) => t.includes('REVOKED'));
    expect(stamped.slice(0, -1).every(Boolean)).toBe(true); // every page of the first letter
    expect(stamped.at(-1)).toBe(false); // the second letter is not stamped
    expect(text.at(-1)).toContain('LTR-2026-0002');
  }, 30_000);

  it('prints a placeholder-looking text exactly as written', async () => {
    const [t] = await textOf(
      await renderLetters(school, [doc({ body: 'Dear {{name}}, {{custom.x}}.' })]),
    );
    expect(t).toContain('Dear {{name}}, {{custom.x}}.');
  });

  it('keeps good logos: PNG (plain, interlaced, 16-bit grey, palette) and JPEG, large ones too', async () => {
    const small = Buffer.from(
      jpeg.encode({ data: Buffer.alloc(4 * 16 * 16, 200), width: 16, height: 16 }, 80).data,
    );
    const big = Buffer.alloc(4 * 1200 * 1200);
    for (let i = 0; i < big.length; i++) big[i] = (i * 37 + (i >> 9)) & 255;
    const large = Buffer.from(jpeg.encode({ data: big, width: 1200, height: 1200 }, 90).data);
    expect(large.length).toBeGreaterThan(100_000);
    for (const logo of [
      PNG,
      makePng(300, 200),
      makePng(37, 23, { interlace: 1 }), // pdfkit reads Adam7
      makePng(5, 3, { interlace: 1 }), // some passes are empty
      makePng(40, 40, { color: 0, depth: 16 }),
      makePng(40, 40, { color: 3, depth: 4 }),
      small,
      large,
    ]) {
      expect(usableLogo(logo)).toBe(logo);
      const pdf = await renderLetters({ ...school, logo }, [doc()]);
      expect(pdf.toString('latin1')).toContain('/Subtype /Image');
    }
  }, 60_000);

  it('drops a PNG whose header lies, before it can ask for memory', () => {
    const header = (w: number, h: number, depth: number, color: number, interlace = 0) => {
      const png = makePng(1, 1);
      const at = png.indexOf('IHDR') + 4;
      png.writeUInt32BE(w, at);
      png.writeUInt32BE(h, at + 4);
      png.writeUInt8(depth, at + 8);
      png.writeUInt8(color, at + 9);
      png.writeUInt8(interlace, at + 12);
      return png;
    };
    expect(usableLogo(header(1, 1, 8, 6))).not.toBeNull(); // the helper itself is sound
    for (const bad of [
      header(2000, 2000, 255, 6), // made-up depth on a big RGBA header: ~486 MB of "expected" pixels
      header(10, 10, 16, 3), // depth not allowed for the colour type
      header(10, 10, 4, 2),
      header(10, 10, 1, 4),
      header(10, 10, 8, 5), // no such colour type
      header(10, 10, 8, 6, 2), // no such interlace method
      header(3000, 3000, 8, 6), // more pixels than a logo needs
      header(0, 10, 8, 6),
    ])
      expect(usableLogo(bad)).toBeNull();
  });

  it('prints without a logo that is corrupt, and still returns the letter', async () => {
    for (const logo of [
      CORRUPT_PNG,
      Buffer.from('not an image'),
      Buffer.from([0xff, 0xd8, 0xff, 0x00]), // JPEG start, nothing after: pdfkit throws, the retry drops it
    ]) {
      const pdf = await renderLetters({ ...school, logo }, [doc()]);
      expect(pdf.subarray(0, 4).toString()).toBe('%PDF');
      expect(pdf.toString('latin1')).not.toContain('/Subtype /Image');
    }
  }, 30_000);

  it('gives up on a render that never finishes and prints again without the logo', async () => {
    // The first render never ends (as pdfkit does with some broken images); the second is real.
    const end = vi.spyOn(PDFDocument.prototype, 'end').mockImplementationOnce(function (
      this: PDFKit.PDFDocument,
    ) {
      return this;
    });
    const pdf = await renderLetters({ ...school, logo: PNG }, [doc()], 300);
    expect(end).toHaveBeenCalledTimes(2);
    expect(pdf.subarray(0, 4).toString()).toBe('%PDF');
    expect(pdf.toString('latin1')).not.toContain('/Subtype /Image');
    // With no logo to blame, the timeout is the answer.
    end.mockImplementation(function (this: PDFKit.PDFDocument) {
      return this;
    });
    await expect(renderLetters(school, [doc()], 200)).rejects.toThrow(/timed out/);
  }, 30_000);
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

  const templateActions = async (key: string) =>
    (
      await h.db.withPlatform({ actor: 't', action: 't', reason: 't' }, (tx) =>
        tx.execute<{ action: string }>(
          sql`select action from audit_log where entity_type = 'letter_template' and entity_id = ${key} order by at, id`,
        ),
      )
    ).rows.map((r) => r.action);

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
    expect(await templateActions('character')).toEqual([
      'letters.template_saved',
      'letters.template_restored',
    ]);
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
    expect(await templateActions(made.key)).toEqual([
      'letters.template_saved',
      'letters.template_saved',
      'letters.template_archived',
    ]);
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

  it('refuses what cannot be issued, stores the issuer text as written and fills only the serial', async () => {
    const k = await h.student(h.adminA);
    const issue = (over: Record<string, unknown>) =>
      h.call('POST', '/letters', h.adminA, {
        templateKey: 'character',
        userId: k.userId,
        title: 'Character Certificate',
        body: 'Good.',
        ...over,
      });
    // unknown template, or one meant for staff, for a student
    for (const templateKey of ['nope', 'experience']) {
      const r = await issue({ templateKey });
      expect(r.statusCode).toBe(400);
      expect(r.json().code).toBe('VALIDATION_FAILED');
    }
    // the preview says the same about a staff letter for a student, and a student letter for staff
    const wrong = await h.call('POST', '/letters/preview', h.adminA, {
      templateKey: 'experience',
      userId: k.userId,
      inputs: {},
    });
    expect(wrong.statusCode).toBe(400);
    expect(wrong.json().code).toBe('VALIDATION_FAILED');
    const staffId = (await h.teacher(h.adminA)).userId;
    const wrongWay = await h.call('POST', '/letters/preview', h.adminA, {
      templateKey: 'character',
      userId: staffId,
      inputs: {},
    });
    expect(wrongWay.statusCode).toBe(400);
    // limits: title 120 / text 6000 are fine, one more is not
    expect((await issue({ title: 'T'.repeat(121) })).statusCode).toBe(400);
    expect((await issue({ body: 'B'.repeat(6001) })).statusCode).toBe(400);
    const edge = await h.ok<{ id: string }>(
      Promise.resolve(issue({ title: 'T'.repeat(120), body: 'B'.repeat(6000) })),
      201,
    );
    expect(edge.id).toBeTruthy();
    // {{serial}} is the one placeholder filled when issuing (its number exists only now); the rest of
    // the text, even a {{name}}, stays as the issuer wrote it.
    const lit = await h.ok<{ id: string; serial: string }>(
      Promise.resolve(issue({ body: 'Dear {{name}}. No {{ serial }}. {{custom.x}} {{nonsense}}' })),
      201,
    );
    const stored = await h.db.withPlatform({ actor: 't', action: 't', reason: 't' }, (tx) =>
      tx.execute<{ body: string }>(sql`select body from letters where id = ${lit.id}`),
    );
    expect(stored.rows[0]?.body).toBe(`Dear {{name}}. No ${lit.serial}. {{custom.x}} {{nonsense}}`);
    const pdf = await h.call('GET', `/letters/${lit.id}/pdf`, h.adminA);
    expect((await textOf(pdf.rawPayload))[0]).toContain(
      `Dear {{name}}. No ${lit.serial}. {{custom.x}} {{nonsense}}`,
    );
  }, 90_000);

  it('a student reads only their own letters; a guardian of another school gets nothing', async () => {
    const [mine, other] = [await h.student(h.adminA), await h.student(h.adminA)];
    const letterFor = (k: { userId: string }) =>
      h.ok<{ id: string }>(
        h.call('POST', '/letters', h.adminA, {
          templateKey: 'character',
          userId: k.userId,
          title: 'Character Certificate',
          body: 'Good.',
        }),
        201,
      );
    const [lm, lo] = [await letterFor(mine), await letterFor(other)];
    const kid = await h.signIn({ school: h.A.slug, username: mine.username }, mine.tempPassword);
    const pdf = await h.call('GET', `/letters/${lm.id}/pdf`, kid);
    expect(pdf.statusCode).toBe(200);
    expect(pdf.rawPayload.subarray(0, 4).toString()).toBe('%PDF');
    expect((await h.call('GET', `/letters/${lo.id}/pdf`, kid)).statusCode).toBe(404);
    const own = await h.ok<{ id: string }[]>(
      h.call('GET', `/letters/mine?studentId=${mine.userId}`, kid),
    );
    expect(own.map((x) => x.id)).toEqual([lm.id]);
    expect((await h.call('GET', `/letters/mine?studentId=${other.userId}`, kid)).statusCode).toBe(
      404,
    );
    expect((await h.call('GET', `/letters?userId=${mine.userId}`, kid)).statusCode).toBe(403);

    const foreign = await h.student(h.adminB);
    const g = await h.signIn({ email: foreign.guardianEmail }, foreign.guardianTemp as string);
    expect((await h.call('GET', `/letters/mine?studentId=${mine.userId}`, g)).statusCode).toBe(404);
    expect((await h.call('GET', `/letters/${lm.id}/pdf`, g)).statusCode).toBe(404);
    // their own child's list is simply empty
    expect(
      await h.ok<unknown[]>(h.call('GET', `/letters/mine?studentId=${foreign.userId}`, g)),
    ).toEqual([]);
  }, 90_000);

  it('a logo whose pixel data is corrupt never stops a letter', async () => {
    const put = (payload: Buffer) =>
      h.app.inject({
        method: 'PUT',
        url: '/v1/settings/logo',
        headers: {
          cookie: h.adminA,
          origin: 'http://localhost:3000',
          'content-type': 'application/octet-stream',
        },
        payload,
      });
    const k = await h.student(h.adminA);
    const l = await h.ok<{ id: string }>(
      h.call('POST', '/letters', h.adminA, {
        templateKey: 'character',
        userId: k.userId,
        title: 'Character Certificate',
        body: 'Good.',
      }),
      201,
    );
    try {
      expect((await put(PNG)).statusCode).toBe(204);
      const withLogo = await h.call('GET', `/letters/${l.id}/pdf`, h.adminA);
      expect(withLogo.statusCode).toBe(200);
      expect(withLogo.rawPayload.toString('latin1')).toContain('/Subtype /Image');
      // The upload only checks the file's first bytes, so a broken one is accepted and stored.
      expect((await put(CORRUPT_PNG)).statusCode).toBe(204);
      const broken = await h.call('GET', `/letters/${l.id}/pdf`, h.adminA);
      expect(broken.statusCode).toBe(200);
      expect(broken.rawPayload.subarray(0, 4).toString()).toBe('%PDF');
      expect(broken.rawPayload.toString('latin1')).not.toContain('/Subtype /Image');
    } finally {
      await h.call('DELETE', '/settings/logo', h.adminA);
    }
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
    // Staff with only an organization-wide role have no campus of their own: the first active campus is used.
    const wide = await addMember(db, A, 'org-wide-staff', ['people:read']);
    const wideLetter = await h.ok<{ id: string }>(
      h.call('POST', '/letters', orgCookie, {
        templateKey: 'experience',
        userId: wide.userId,
        title: 'Experience Letter',
        body: 'Worked here as well.',
      }),
      201,
    );
    expect(await campusOf(wideLetter.id)).toBe(A.campusId);
  }, 120_000);
});
