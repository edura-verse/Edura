import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type CustomField,
  cleanCustom,
  cleanSettings,
  keyFromLabel,
} from '../src/modules/people/domain/custom-fields.js';
import { harness } from './harness.js';

const f = (p: Partial<CustomField>): CustomField => ({
  id: 'x',
  audience: 'student',
  key: 'k',
  label: 'K',
  type: 'text',
  options: [],
  settings: {},
  required: false,
  position: 0,
  archivedAt: null,
  ...p,
});

describe('cleanCustom (pure)', () => {
  const fields = [
    f({ key: 'blood_group', type: 'choice', options: ['A+', 'B+', 'O+'] }),
    f({ key: 'siblings', type: 'number' }),
    f({ key: 'cnic_seen', type: 'boolean', required: true }),
    f({ key: 'old', archivedAt: '2026-01-01' }),
    f({ key: 'joined', type: 'date' }),
  ];
  it('accepts valid values and converts numbers', () => {
    expect(
      cleanCustom(
        fields,
        {},
        { blood_group: 'B+', siblings: '2', cnic_seen: true, joined: '2026-03-01' },
        { enforceRequired: true },
      ),
    ).toEqual({ blood_group: 'B+', siblings: 2, cnic_seen: true, joined: '2026-03-01' });
  });
  it('refuses unknown keys, archived keys, bad choices, bad numbers and bad dates', () => {
    for (const bad of [
      { nope: 1 },
      { old: 'x' },
      { blood_group: 'Z' },
      { siblings: 'two' },
      { joined: '2026-02-30' },
    ])
      expect(() => cleanCustom(fields, {}, bad, { enforceRequired: false })).toThrow();
  });
  it('enforces required only when asked', () => {
    expect(() => cleanCustom(fields, {}, { siblings: 1 }, { enforceRequired: true })).toThrow();
    expect(cleanCustom(fields, {}, { siblings: 1 }, { enforceRequired: false })).toEqual({
      siblings: 1,
    });
  });
  it('keeps untouched old values even if no longer valid, and deletes on blank', () => {
    expect(
      cleanCustom(
        fields,
        { blood_group: 'AB-', old: 'kept' },
        { siblings: '', cnic_seen: false },
        { enforceRequired: false },
      ),
    ).toEqual({ blood_group: 'AB-', old: 'kept', cnic_seen: false });
  });
  it('keeps a value sent back unchanged even when it is no longer valid', () => {
    expect(
      cleanCustom(
        fields,
        { blood_group: 'AB-' },
        { blood_group: 'AB-', siblings: 3 },
        { enforceRequired: false },
      ),
    ).toEqual({ blood_group: 'AB-', siblings: 3 });
    // ...but a changed one is checked.
    expect(() =>
      cleanCustom(fields, { blood_group: 'AB-' }, { blood_group: 'Z' }, { enforceRequired: false }),
    ).toThrow();
  });
  it('treats spaces only as blank, never as 0', () => {
    expect(
      cleanCustom(fields, { siblings: 2 }, { siblings: '   ' }, { enforceRequired: false }),
    ).toEqual({});
    expect(cleanCustom(fields, {}, { siblings: '  ' }, { enforceRequired: false })).toEqual({});
  });
  it('makes keys from labels', () => {
    expect(keyFromLabel('Blood Group')).toBe('blood_group');
    expect(keyFromLabel('2nd Phone')).toBe('f_2nd_phone');
    expect(keyFromLabel('  B-Form No. ')).toBe('b_form_no');
  });
});

describe('custom fields over HTTP', () => {
  let h: Awaited<ReturnType<typeof harness>>;
  beforeAll(async () => {
    h = await harness();
  }, 120_000);
  afterAll(async () => {
    await h?.close();
  });

  it('defines a field, saves a value on a student and reads it back; other schools cannot see it', async () => {
    const { key } = await h.ok<{ key: string }>(
      h.call('POST', '/custom-fields', h.adminA, {
        audience: 'student',
        label: 'Blood group',
        type: 'choice',
        options: ['A+', 'B+'],
      }),
      201,
    );
    const k = await h.student(h.adminA);
    await h.ok(
      h.call('PATCH', `/people/students/${k.userId}/profile`, h.adminA, {
        custom: { [key]: 'A+' },
      }),
      204,
    );
    const rows = await h.ok<{ userId: string; custom: Record<string, unknown> }[]>(
      h.call('GET', '/people/students', h.adminA),
    );
    expect(rows.find((r) => r.userId === k.userId)?.custom).toEqual({ [key]: 'A+' });
    // The history says which field changed, one field at a time.
    const history = await h.ok<{ text: string }[]>(
      h.call('GET', `/audit/record/user/${k.userId}`, h.adminA),
    );
    expect(history.map((x) => x.text).join('\n')).toContain('blood group from blank to A+');
    const bad = await h.call('PATCH', `/people/students/${k.userId}/profile`, h.adminA, {
      custom: { [key]: 'Z' },
    });
    expect(bad.statusCode).toBe(400);
    expect(
      await h.ok<unknown[]>(h.call('GET', '/custom-fields?audience=student', h.adminB)),
    ).toEqual([]);
  }, 60_000);

  it('keeps keys unique, archives and restores, audits, and stays with the school', async () => {
    const body = { audience: 'staff', label: 'Locker no', type: 'text' };
    const { id, key } = await h.ok<{ id: string; key: string }>(
      h.call('POST', '/custom-fields', h.adminA, body),
      201,
    );
    expect(key).toBe('locker_no');
    expect((await h.call('POST', '/custom-fields', h.adminA, body)).statusCode).toBe(409);
    // A label with no latin letters still gets a key of its own, twice over.
    for (const _ of [1, 2])
      await h.ok(h.call('POST', '/custom-fields', h.adminA, { ...body, label: 'لاکر نمبر' }), 201);
    // Type and key never change, whatever is sent.
    await h.ok(
      h.call('PATCH', `/custom-fields/${id}`, h.adminA, {
        label: 'Locker',
        type: 'number',
        key: 'x',
      }),
      204,
    );
    await h.ok(h.call('PATCH', `/custom-fields/${id}`, h.adminA, {}), 204);
    const t = await h.teacher(h.adminA);
    await h.ok(
      h.call('PATCH', `/people/staff/${t.userId}/profile`, h.adminA, {
        custom: { [key]: ' L-7 ' },
      }),
      204,
    );
    const staff = await h.ok<{ userId: string; custom: Record<string, unknown> }[]>(
      h.call('GET', '/people/staff', h.adminA),
    );
    expect(staff.find((r) => r.userId === t.userId)?.custom).toEqual({ [key]: 'L-7' });
    const staffHistory = await h.ok<{ text: string }[]>(
      h.call('GET', `/audit/record/user/${t.userId}`, h.adminA),
    );
    expect(staffHistory.map((x) => x.text).join('\n')).toContain('from blank to L-7');
    // Archived: hidden from the usual list, refused on write, still shown on the saved person.
    await h.ok(h.call('POST', `/custom-fields/${id}/archive`, h.adminA), 204);
    const active = await h.ok<{ key: string }[]>(
      h.call('GET', '/custom-fields?audience=staff', h.adminA),
    );
    expect(active.map((x) => x.key)).not.toContain(key);
    const all = await h.ok<{ key: string; label: string; type: string }[]>(
      h.call('GET', '/custom-fields?audience=staff&all=1', h.adminA),
    );
    expect(all.find((x) => x.key === key)).toMatchObject({ label: 'Locker', type: 'text' });
    expect(
      (
        await h.call('PATCH', `/people/staff/${t.userId}/profile`, h.adminA, {
          custom: { [key]: 'x' },
        })
      ).statusCode,
    ).toBe(400);
    await h.ok(h.call('POST', `/custom-fields/${id}/restore`, h.adminA), 204);
    // Another school cannot touch it; a teacher cannot define fields.
    expect(
      (await h.call('PATCH', `/custom-fields/${id}`, h.adminB, { label: 'Hacked' })).statusCode,
    ).toBe(404);
    expect((await h.call('POST', '/custom-fields', t.cookie, body)).statusCode).toBe(403);
    const { rows } = await h.db.withPlatform(
      { actor: 'test', action: 'test', reason: 'fixture' },
      (tx) =>
        tx.execute<{ action: string; meta: { label: string } }>(
          sql`select action, meta from audit_log where action like 'custom_fields.%' and entity_id = ${id} order by at`,
        ),
    );
    // Archiving and restoring are logged as themselves, not as "saved".
    expect(rows.map((r) => [r.action, r.meta.label])).toEqual([
      ['custom_fields.saved', 'Locker no'],
      ['custom_fields.saved', 'Locker'],
      ['custom_fields.archived', 'Locker'],
      ['custom_fields.restored', 'Locker'],
    ]);
  }, 60_000);

  it('allows 30 active fields per audience', async () => {
    for (let i = 0; i < 30; i++)
      await h.ok(
        h.call('POST', '/custom-fields', h.adminB, {
          audience: 'staff',
          label: `Field ${i}`,
          type: 'text',
        }),
        201,
      );
    const over = { audience: 'staff', label: 'One too many', type: 'text' };
    expect((await h.call('POST', '/custom-fields', h.adminB, over)).statusCode).toBe(409);
  }, 120_000);

  it('takes options as one per line, and a student can be added with values', async () => {
    const f = await h.ok<{ key: string }>(
      h.call('POST', '/custom-fields', h.adminA, {
        audience: 'student',
        label: 'House',
        type: 'choice',
        optionsText: 'Red\n Blue \n\nGreen',
      }),
      201,
    );
    const list = await h.ok<{ key: string; options: string[] }[]>(
      h.call('GET', '/custom-fields?audience=student', h.adminA),
    );
    expect(list.find((x) => x.key === f.key)?.options).toEqual(['Red', 'Blue', 'Green']);
    const one = await h.call('POST', '/custom-fields', h.adminA, {
      audience: 'student',
      label: 'Lonely',
      type: 'choice',
      optionsText: 'Only',
    });
    expect(one.statusCode).toBe(400);
    const username = `kid.${Date.now()}`;
    await h.ok(
      h.call('POST', '/people/students', h.adminA, {
        name: 'House Kid',
        username,
        guardian: { name: 'Parent Name', email: `${username}@example.test`, phone: '0300 1234567' },
        custom: { [f.key]: 'Blue' },
      }),
      201,
    );
    const rows = await h.ok<{ username: string; custom: Record<string, unknown> }[]>(
      h.call('GET', '/people/students', h.adminA),
    );
    expect(rows.find((r) => r.username === username)?.custom).toEqual({ [f.key]: 'Blue' });
  }, 60_000);

  it('names the form and the custom field when a Store quote is refused for a bad value', async () => {
    const { key } = await h.ok<{ key: string }>(
      h.call('POST', '/custom-fields', h.adminA, {
        audience: 'student',
        label: 'Sash colour',
        type: 'choice',
        optionsText: 'Red\nBlue',
      }),
      201,
    );
    const form = (custom: Record<string, string>) => {
      const username = `sq.${Date.now()}${Math.floor(Math.random() * 1e6)}`;
      return {
        name: 'Store Kid',
        username,
        guardian: { name: 'Parent Name', email: `${username}@example.test`, phone: '0300 1234567' },
        custom,
      };
    };
    const r = await h.call('POST', '/quotes', h.adminA, {
      students: [form({ [key]: 'Red' }), form({ [key]: 'Purple' })],
    });
    expect(r.statusCode).toBe(400);
    expect(r.json()).toMatchObject({
      code: 'VALIDATION_FAILED',
      detail: [{ path: `students.1.custom.${key}`, message: 'must be one of: Red, Blue' }],
    });
  }, 60_000);

  it('keeps an old choice when its list moves on, and still checks anything that changes', async () => {
    const { id, key } = await h.ok<{ id: string; key: string }>(
      h.call('POST', '/custom-fields', h.adminA, {
        audience: 'student',
        label: 'Shift',
        type: 'choice',
        options: ['Morning', 'Evening', 'Night'],
      }),
      201,
    );
    const k = await h.student(h.adminA);
    const url = `/people/students/${k.userId}/profile`;
    await h.ok(h.call('PATCH', url, h.adminA, { custom: { [key]: 'Night' } }), 204);
    await h.ok(
      h.call('PATCH', `/custom-fields/${id}`, h.adminA, { options: ['Morning', 'Evening'] }),
      204,
    );
    // The edit form sends every field back: the old value is unchanged, so it stays.
    await h.ok(
      h.call('PATCH', url, h.adminA, { address: 'New road', custom: { [key]: 'Night' } }),
      204,
    );
    const rows = await h.ok<{ userId: string; address: string; custom: Record<string, unknown> }[]>(
      h.call('GET', '/people/students', h.adminA),
    );
    const row = rows.find((r) => r.userId === k.userId);
    expect(row?.custom).toEqual({ [key]: 'Night' });
    expect(row?.address).toBe('New road');
    // Another value that is not on the list is still refused.
    expect((await h.call('PATCH', url, h.adminA, { custom: { [key]: 'Dawn' } })).statusCode).toBe(
      400,
    );
  }, 60_000);

  it('refuses malformed values', async () => {
    const { key } = await h.ok<{ key: string }>(
      h.call('POST', '/custom-fields', h.adminA, {
        audience: 'student',
        label: 'Notes',
        type: 'text',
      }),
      201,
    );
    const k = await h.student(h.adminA);
    for (const bad of [[1], { a: 1 }, 'x'.repeat(501)])
      expect(
        (
          await h.call('PATCH', `/people/students/${k.userId}/profile`, h.adminA, {
            custom: { [key]: bad },
          })
        ).statusCode,
      ).toBe(400);
  }, 60_000);

  it("keeps one school out of another school's student values, and students out of editing them", async () => {
    const label = { audience: 'student', label: 'Bus no', type: 'text' };
    const { key } = await h.ok<{ key: string }>(
      h.call('POST', '/custom-fields', h.adminA, label),
      201,
    );
    // School B defines the same field, so its own validation passes and only the school boundary stops it.
    await h.ok(h.call('POST', '/custom-fields', h.adminB, label), 201);
    const k = await h.student(h.adminA);
    const url = `/people/students/${k.userId}/profile`;
    await h.ok(h.call('PATCH', url, h.adminA, { custom: { [key]: '12' } }), 204);

    const seenByB = await h.ok<{ userId: string }[]>(h.call('GET', '/people/students', h.adminB));
    expect(seenByB.some((r) => r.userId === k.userId)).toBe(false);
    expect((await h.call('PATCH', url, h.adminB, { custom: { [key]: 'stolen' } })).statusCode).toBe(
      404,
    );
    const rows = await h.ok<{ userId: string; custom: Record<string, unknown> }[]>(
      h.call('GET', '/people/students', h.adminA),
    );
    expect(rows.find((r) => r.userId === k.userId)?.custom).toEqual({ [key]: '12' });

    const kid = await h.signIn({ school: h.A.slug, username: k.username }, k.tempPassword);
    const guardian = await h.signIn({ email: k.guardianEmail }, k.guardianTemp as string);
    for (const cookie of [kid, guardian])
      expect((await h.call('PATCH', url, cookie, { custom: { [key]: 'mine' } })).statusCode).toBe(
        403,
      );
  }, 60_000);
});

// QA round 2, issue 17: each type has its own settings, checked on the field and on every value.
describe('field type settings', () => {
  it('keeps only what belongs to the type and refuses the rest', () => {
    expect(cleanSettings('number', { min: 0, max: 10, decimals: 0, unit: ' kg ' })).toEqual({
      min: 0,
      max: 10,
      decimals: 0,
      unit: 'kg',
    });
    expect(cleanSettings('date', { min: '2020-01-01', default: '2021-06-01', max: '' })).toEqual({
      min: '2020-01-01',
      default: '2021-06-01',
    });
    expect(cleanSettings('boolean', { default: false })).toEqual({ default: false });
    expect(cleanSettings('text', { maxLength: 20, multiline: true })).toEqual({
      maxLength: 20,
      multiline: true,
    });
    expect(() => cleanSettings('date', { maxLength: 5 })).toThrow();
    expect(() => cleanSettings('number', { min: 5, max: 1 })).toThrow();
    expect(() => cleanSettings('date', { min: '2020-01-01', default: '2019-01-01' })).toThrow();
    expect(() => cleanSettings('text', { maxLength: 9999 })).toThrow();
  });

  it('checks a saved value against them', () => {
    const fields = [
      f({ key: 'weight', type: 'number', settings: { min: 1, max: 200, decimals: 1 } }),
      f({ key: 'joined', type: 'date', settings: { min: '2020-01-01', max: '2030-01-01' } }),
      f({ key: 'note', type: 'text', settings: { maxLength: 5 } }),
    ];
    const save = (input: Record<string, unknown>) =>
      cleanCustom(fields, {}, input, { enforceRequired: false });
    expect(save({ weight: '12.5', joined: '2025-05-05', note: 'short' })).toEqual({
      weight: 12.5,
      joined: '2025-05-05',
      note: 'short',
    });
    for (const bad of [
      { weight: 0 },
      { weight: 201 },
      { weight: 1.25 },
      { joined: '2019-12-31' },
      { note: 'too long' },
    ])
      expect(() => save(bad), JSON.stringify(bad)).toThrow();
  });
});
