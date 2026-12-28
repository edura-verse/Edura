import { sql } from 'drizzle-orm';
import { strToU8, zipSync } from 'fflate';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ContactChangesService } from '../src/modules/people/application/contact-changes.service.js';
import { readImportFile } from '../src/modules/people/application/import-file.js';
import { PeopleService } from '../src/modules/people/application/people.service.js';
import { SignInService } from '../src/modules/people/application/sign-in.service.js';
import type { Actor } from '../src/platform/authz/actor.js';
import { PERMISSIONS } from '../src/platform/authz/permissions.js';
import { ALL_CAMPUSES } from '../src/platform/db/db.js';
import type { EmailPort } from '../src/platform/email/email.js';
import { harness, uniq } from './harness.js';

// QA round 1, issues 02 to 06 and 09: term limits, edit and delete of periods and classes,
// correcting a person's name or email, handing sign-in details out again, Excel import.
type H = Awaited<ReturnType<typeof harness>>;
let h: H;

beforeAll(async () => {
  h = await harness({ RATE_LIMIT_IP_PER_MINUTE: '1000000', RATE_LIMIT_USER_PER_MINUTE: '1000000' });
}, 120_000);
afterAll(async () => {
  await h.close();
});

const code = (r: { json: () => unknown }) => (r.json() as { code?: string }).code;
const made = async (url: string, body: unknown) =>
  (await h.ok<{ id: string }>(h.call('POST', url, h.adminA, body), 201)).id;

describe('sessions, terms and classes', () => {
  let session = '';
  let term = '';

  it('keeps a term inside its session, on create and on edit', async () => {
    session = await made('/academics/sessions', {
      name: '2026-27',
      startsOn: '2026-09-14',
      endsOn: '2027-01-25',
      isCurrent: true,
    });
    const early = await h.call('POST', '/academics/terms', h.adminA, {
      sessionId: session,
      name: 'Early',
      startsOn: '2026-08-01',
      endsOn: '2026-10-01',
    });
    expect(code(early)).toBe('ACADEMICS_TERM_OUTSIDE_SESSION');
    term = await made('/academics/terms', {
      sessionId: session,
      name: '1st Term',
      startsOn: '2026-09-14',
      endsOn: '2026-11-30',
    });
    const late = await h.call('PATCH', `/academics/terms/${term}`, h.adminA, {
      endsOn: '2027-03-01',
    });
    expect(code(late)).toBe('ACADEMICS_TERM_OUTSIDE_SESSION');
    const reversed = await h.call('PATCH', `/academics/terms/${term}`, h.adminA, {
      startsOn: '2026-12-01',
    });
    expect(code(reversed)).toBe('ACADEMICS_DATES_REVERSED');
    const shrunk = await h.call('PATCH', `/academics/sessions/${session}`, h.adminA, {
      startsOn: '2026-10-01',
    });
    expect(code(shrunk)).toBe('ACADEMICS_SESSION_EXCLUDES_TERMS');
    expect(
      (await h.call('PATCH', `/academics/terms/${term}`, h.adminA, { name: 'First' })).statusCode,
    ).toBe(204);
  });

  it('moves a class to another section, and deletes periods only when nothing uses them', async () => {
    const primary = await made('/academics/sections', { name: 'Primary', sessionId: session });
    const senior = await made('/academics/sections', { name: 'Senior', sessionId: session });
    const klass = await made('/academics/classes', { sectionId: primary, name: 'Grade 1' });
    expect(
      (
        await h.call('PATCH', `/academics/classes/${klass}`, h.adminA, {
          sectionId: senior,
          name: 'Grade 1 Blue',
          capacity: 30,
        })
      ).statusCode,
    ).toBe(204);
    expect(await h.ok<unknown[]>(h.call('GET', '/academics/classes', h.adminA))).toContainEqual(
      expect.objectContaining({ name: 'Grade 1 Blue', sectionName: 'Senior' }),
    );

    const inUse = await h.call('DELETE', `/academics/sessions/${session}`, h.adminA);
    expect(code(inUse)).toBe('ACADEMICS_PERIOD_IN_USE');
    expect((await h.call('DELETE', `/academics/terms/${term}`, h.adminA)).statusCode).toBe(204);

    const spare = await made('/academics/sessions', {
      name: 'Spare',
      startsOn: '2028-01-01',
      endsOn: '2028-12-31',
    });
    expect((await h.call('DELETE', `/academics/sessions/${spare}`, h.adminA)).statusCode).toBe(204);
    // The current session stays while there are others.
    await made('/academics/sessions', {
      name: 'Next',
      startsOn: '2029-01-01',
      endsOn: '2029-12-31',
    });
    const current = await h.call('DELETE', `/academics/sessions/${session}`, h.adminA);
    expect(code(current)).toBe('ACADEMICS_SESSION_IS_CURRENT');
    // Another organization cannot touch any of it.
    expect((await h.call('DELETE', `/academics/sessions/${session}`, h.adminB)).statusCode).toBe(
      404,
    );
  });
});

describe('accounts and sign-in details', () => {
  const verified = (userId: string) =>
    h.db.withPlatform({ actor: 't', action: 't', reason: 't' }, async (tx) => {
      await tx.execute(
        sql`update users set contact_email_verified_at = now() where id = ${userId}`,
      );
    });
  const account = (userId: string, cookie: string, body: unknown) =>
    h.call('PATCH', `/people/${userId}/account`, cookie, body);

  it('corrects a name or email; only the Super Admin changes an email', async () => {
    const t = await h.teacher(h.adminA);
    expect((await account(t.userId, h.adminA, { name: 'Renamed Person' })).statusCode).toBe(204);
    // Saving the form with the email untouched changes nothing.
    await verified(t.userId);
    expect((await account(t.userId, h.adminA, { email: t.email })).statusCode).toBe(204);
    const email = `new-${uniq()}@example.test`;
    expect((await account(t.userId, h.adminA, { email })).statusCode).toBe(204);
    const staff = await h.ok<{ userId: string; name: string; email: string }[]>(
      h.call('GET', '/people/staff', h.adminA),
    );
    expect(staff.find((s) => s.userId === t.userId)).toMatchObject({
      name: 'Renamed Person',
      email,
    });
    // A teacher cannot use it, and another organization does not see the person.
    expect((await account(t.userId, t.cookie, { name: 'Me' })).statusCode).toBe(403);
    expect((await account(t.userId, h.adminB, { name: 'Not yours' })).statusCode).toBe(404);
  });

  it('makes a sheet only for students who never chose their own password', async () => {
    const fresh = await h.student(h.adminA);
    const settled = await h.student(h.adminA);
    const own = await h.signIn(
      { school: h.A.slug, username: settled.username },
      settled.tempPassword,
    );
    const rows = await h.ok<
      { userId: string; tempPassword: string; parent: { login: string } | null }[]
    >(
      h.call('POST', '/people/students/sign-in-sheet', h.adminA, {
        userIds: [fresh.userId, settled.userId],
      }),
    );
    expect(rows.map((r) => r.userId)).toEqual([fresh.userId]);
    expect(rows[0]?.parent?.login).toBe(fresh.guardianEmail);
    const signedIn = await h.login({
      school: h.A.slug,
      username: fresh.username,
      password: rows[0]?.tempPassword,
    });
    expect(signedIn.res.statusCode).toBe(200);
    // The one who has their own password was not signed out.
    expect((await h.call('GET', '/auth/me', own)).statusCode).toBe(200);
    // Another organization's ids produce nothing.
    expect(
      await h.ok<unknown[]>(
        h.call('POST', '/people/students/sign-in-sheet', h.adminB, { userIds: [fresh.userId] }),
      ),
    ).toEqual([]);
  });
});

describe('emailing sign-in details', () => {
  const signIn = (email: EmailPort) =>
    new SignInService(
      h.db,
      { tempKey: h.app.get(PeopleService).tempKey } as PeopleService,
      h.app.get(ContactChangesService),
      email,
    );

  it('changes nothing when the email cannot be sent', async () => {
    const kid = await h.student(h.adminA);
    const actor = {
      userId: h.A.ownerUserId,
      institutionId: h.A.institutionId,
      campus: ALL_CAMPUSES,
    } as Actor;
    const held = new Set(PERMISSIONS);
    const broken = signIn({
      send: async () => {
        throw new Error('smtp down');
      },
    });
    await expect(broken.sendToParent(actor, held, kid.userId)).rejects.toMatchObject({
      code: 'EMAIL_NOT_SENT',
    });
    const login = (password: string) =>
      h.login({ school: h.A.slug, username: kid.username, password });
    expect((await login(kid.tempPassword)).res.statusCode).toBe(200);

    let body = '';
    const working = signIn({
      send: async (m) => {
        body = m.text;
      },
    });
    await working.sendToParent(actor, held, kid.userId);
    const sent = /Temporary password: (\S+)/.exec(body)?.[1] ?? '';
    expect((await login(sent)).res.statusCode).toBe(200);
    expect((await login(kid.tempPassword)).res.statusCode).toBe(401);
  });
});

describe('Excel import', () => {
  it('reads the first sheet, with date serials', async () => {
    const cell = (ref: string, v: string) => `<c r="${ref}" t="inlineStr"><is><t>${v}</t></is></c>`;
    const sheet = `<worksheet><sheetData>
      <row r="1">${cell('A1', 'Student name')}${cell('B1', 'Class')}${cell('C1', 'Date of birth')}</row>
      <row r="2">${cell('A2', 'Amna Khan')}${cell('B2', 'Grade 5')}<c r="C2"><v>42005</v></c></row>
    </sheetData></worksheet>`;
    const read = await readImportFile(
      zipSync({ 'xl/worksheets/sheet1.xml': strToU8(sheet) }),
      'students',
    );
    expect(read.rows[0]).toMatchObject({
      name: 'Amna Khan',
      profile: { dateOfBirth: '2015-01-01' },
    });
  });

  it('refuses a broken workbook', async () => {
    await expect(readImportFile(strToU8('PK not really a zip'), 'students')).rejects.toMatchObject({
      code: 'UNSUPPORTED_MEDIA_TYPE',
    });
  });
});
