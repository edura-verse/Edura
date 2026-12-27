import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  CONTACT_EMAIL_PURPOSE,
  OtpService,
} from '../src/modules/identity/application/otp.service.js';
import { users } from '../src/modules/identity/infrastructure/schema.js';
import { EMAIL, WHATSAPP_CODES } from '../src/platform/config/tokens.js';
import { ALL_CAMPUSES } from '../src/platform/db/db.js';
import type { EmailPort } from '../src/platform/email/email.js';
import { RateLimits } from '../src/platform/http/rate-limits.js';
import {
  createWhatsAppCodes,
  NotOnWhatsAppError,
  type WhatsAppCodeEnv,
  type WhatsAppCodePort,
} from '../src/platform/whatsapp/codes.js';
import { harness } from './harness.js';

type H = Awaited<ReturnType<typeof harness>>;
let h: H;
const sent: { to: string; code: string; minutes: number }[] = [];
let fail: Error | null = null;
const codeFor = (to: string) => sent.filter((m) => m.to === to).at(-1)?.code ?? '';
const mails: { to: string; text: string }[] = [];
const mailCodeFor = (to: string) =>
  /\d{6}/.exec(mails.filter((m) => m.to === to).at(-1)?.text ?? '')?.[0] ?? '';
/** A fresh Pakistani mobile as typed locally, and as stored. */
const number = () => {
  const tail = String(Math.floor(Math.random() * 1e9)).padStart(9, '0');
  return { local: `03${tail.slice(0, 2)} ${tail.slice(2)}`, intl: `923${tail}` };
};

beforeAll(async () => {
  h = await harness({
    CONTACT_EMAIL_GATE: 'on',
    WHATSAPP_CODES: 'log',
    RATE_LIMIT_IP_PER_MINUTE: '1000000',
    RATE_LIMIT_USER_PER_MINUTE: '1000000',
    RATE_LIMIT_TENANT_PER_MINUTE: '1000000',
  });
  const port = h.app.get<WhatsAppCodePort>(WHATSAPP_CODES);
  port.send = async (m) => {
    if (fail) {
      const e = fail;
      fail = null;
      throw e;
    }
    sent.push(m);
  };
  h.app.get<EmailPort>(EMAIL).send = async (m) => {
    mails.push(m);
  };
}, 240_000);
afterAll(async () => {
  await h.close();
});

/** The 30-second wait between two codes, already over. */
const cooldownOver = () => {
  const limiter = h.app.get(RateLimits).contactCode;
  (limiter as unknown as { hits: Map<string, unknown> }).hits.clear();
};
const sendNow = (cookie: string, phone: string) => {
  cooldownOver();
  return h.call('POST', '/auth/contact-phone/send', cookie, { phone });
};
const confirm = (cookie: string, phone: string, code: string) =>
  h.call('POST', '/auth/contact-phone/confirm', cookie, { phone, code });
const me = async (cookie: string) => (await h.call('GET', '/auth/me', cookie)).json();

/** A student who has changed the temporary password: the confirm step is next. */
async function student() {
  const s = await h.student(h.adminA);
  return {
    ...s,
    cookie: await h.signIn({ school: h.A.slug, username: s.username }, s.tempPassword),
  };
}

/** Confirms an address the way the pop-up does: a code to it, then the code back. */
async function confirmEmail(cookie: string, email: string) {
  cooldownOver();
  const send = await h.call('POST', '/auth/contact-email/send', cookie, { email });
  expect(send.statusCode, send.body).toBe(200);
  const done = await h.call('POST', '/auth/contact-email/confirm', cookie, {
    email,
    code: mailCodeFor(email),
  });
  expect(done.statusCode, done.body).toBe(204);
}
const contact = async (cookie: string) => (await h.call('GET', '/auth/contact', cookie)).json();
const blocked = async (cookie: string) =>
  (await h.call('GET', '/communications/notifications', cookie)).json().code ===
  'AUTH_EMAIL_VERIFICATION_REQUIRED';
const anEmail = () => `e.${number().intl}@example.test`;

describe('everyone but the Super Admin confirms an email and a WhatsApp number', () => {
  it('opens the portal only once both are confirmed, however the number was typed', async () => {
    const s = await student();
    expect(await me(s.cookie)).toMatchObject({ mustVerifyEmail: true, whatsappCodes: true });
    const n = number();
    const send = await sendNow(s.cookie, n.local);
    expect(send.statusCode).toBe(200);
    expect(send.json()).toEqual({ expiresInS: 600, phone: n.intl });
    expect(sent.at(-1)).toMatchObject({ to: n.intl, minutes: 10 });

    const code = codeFor(n.intl);
    const wrong = code === '000000' ? '111111' : '000000';
    const bad = await confirm(s.cookie, n.local, wrong);
    expect([bad.statusCode, bad.json().code]).toEqual([400, 'AUTH_PHONE_CODE_INCORRECT']);
    // Asked with 03…, confirmed with +92…: the same number.
    expect((await confirm(s.cookie, `+${n.intl}`, code)).statusCode).toBe(204);
    // The number alone is not enough.
    expect(await blocked(s.cookie)).toBe(true);

    await confirmEmail(s.cookie, anEmail());
    expect(await blocked(s.cookie)).toBe(false);
    expect((await me(s.cookie)).mustVerifyEmail).toBe(false);
  });

  it('is not opened by the email alone, and both codes can be asked for straight away', async () => {
    const s = await student();
    const email = anEmail();
    const n = number();
    await confirmEmail(s.cookie, email);
    expect(await blocked(s.cookie)).toBe(true);
    expect(await contact(s.cookie)).toEqual({
      email: { value: email, locked: false, verified: true },
      phone: { value: null, locked: false, verified: false },
      whatsappCodes: true,
      requested: { email: null, phone: null },
    });
    // No 30-second wait between the email's code and the number's.
    const send = await h.call('POST', '/auth/contact-phone/send', s.cookie, { phone: n.local });
    expect(send.statusCode, send.body).toBe(200);
    expect((await confirm(s.cookie, n.local, codeFor(n.intl))).statusCode).toBe(204);
    expect(await blocked(s.cookie)).toBe(false);
  });

  it('holds staff too, and never the Super Admin', async () => {
    const t = await h.teacher(h.adminA);
    expect((await me(t.cookie)).mustVerifyEmail).toBe(true);
    expect(await blocked(t.cookie)).toBe(true);
    expect((await me(h.adminA)).mustVerifyEmail).toBe(false);
    expect(await blocked(h.adminA)).toBe(false);

    await confirmEmail(t.cookie, t.email);
    await sendNow(t.cookie, '0300 7654321');
    expect((await confirm(t.cookie, '0300 7654321', codeFor('923007654321'))).statusCode).toBe(204);
    expect(await blocked(t.cookie)).toBe(false);
  });

  it('sends no code anywhere but the email the school typed', async () => {
    const t = await h.teacher(h.adminA);
    expect((await contact(t.cookie)).email).toEqual({
      value: t.email,
      locked: true,
      verified: false,
    });
    const other = anEmail();
    const before = mails.length;
    cooldownOver();
    const send = await h.call('POST', '/auth/contact-email/send', t.cookie, { email: other });
    expect([send.statusCode, send.json().code]).toEqual([409, 'AUTH_CONTACT_LOCKED']);
    expect(mails.length).toBe(before);
    // Nor is a code obtained elsewhere accepted for it.
    const { code } = await h.app
      .get(OtpService)
      .issue({ purpose: CONTACT_EMAIL_PURPOSE, destination: other, userId: t.userId });
    const done = await h.call('POST', '/auth/contact-email/confirm', t.cookie, {
      email: other,
      code,
    });
    expect([done.statusCode, done.json().code]).toEqual([409, 'AUTH_CONTACT_LOCKED']);
  });

  it('sends no code anywhere but the number the school typed', async () => {
    const office = number();
    const p = await parent(office.local);
    expect((await contact(p.cookie)).phone).toEqual({
      value: `+${office.intl}`,
      locked: true,
      verified: false,
    });
    const other = number();
    const res = await sendNow(p.cookie, other.local);
    expect([res.statusCode, res.json().code]).toEqual([409, 'AUTH_CONTACT_LOCKED']);
    expect(codeFor(other.intl)).toBe('');
    await sendNow(p.cookie, office.local);
    expect((await confirm(p.cookie, office.local, codeFor(office.intl))).statusCode).toBe(204);
    expect((await contact(p.cookie)).phone).toEqual({
      value: `+${office.intl}`,
      locked: false,
      verified: true,
    });
  });

  it('keeps the number encrypted', async () => {
    const s = await student();
    const n = number();
    await sendNow(s.cookie, n.local);
    expect((await confirm(s.cookie, n.local, codeFor(n.intl))).statusCode).toBe(204);
    const [row] = await h.db.global((tx) =>
      tx.select({ phone: users.contactPhone }).from(users).where(eq(users.id, s.userId)),
    );
    expect(row?.phone).toMatch(/^v1\./);
    expect(row?.phone).not.toContain(n.intl);
  });

  it('clears the reminder of someone who had chosen "Do this later"', async () => {
    const s = await student();
    expect((await h.call('POST', '/auth/contact-email/later', s.cookie)).statusCode).toBe(200);
    expect((await me(s.cookie)).emailDueAt).not.toBeNull();
    const n = number();
    await sendNow(s.cookie, n.local);
    expect((await confirm(s.cookie, n.local, codeFor(n.intl))).statusCode).toBe(204);
    await confirmEmail(s.cookie, anEmail());
    expect(await me(s.cookie)).toMatchObject({ mustVerifyEmail: false, emailDueAt: null });
  });

  it('allows one account three codes an hour, whatever the number', async () => {
    const s = await student();
    for (let i = 0; i < 3; i++)
      expect((await sendNow(s.cookie, number().local)).statusCode).toBe(200);
    const fourth = await sendNow(s.cookie, number().local);
    expect([fourth.statusCode, fourth.json().code]).toEqual([429, 'RATE_LIMITED']);
  });

  it('lets a whole family use one number, each with their own code', async () => {
    const n = number();
    // Five people in the same hour, as with a family's one email address.
    for (let i = 0; i < 5; i++) {
      const s = await student();
      expect((await sendNow(s.cookie, n.local)).statusCode).toBe(200);
      expect((await confirm(s.cookie, n.local, codeFor(n.intl))).statusCode).toBe(204);
    }
  });

  it('does not count a message that could not be sent', async () => {
    const s = await student();
    const n = number();
    for (let i = 0; i < 4; i++) {
      fail = new Error('gateway down');
      const res = await sendNow(s.cookie, n.local);
      expect([res.statusCode, res.json().code]).toEqual([503, 'WHATSAPP_NOT_SENT']);
    }
    expect((await sendNow(s.cookie, n.local)).statusCode).toBe(200);
  });

  it('counts a number that is not on WhatsApp, so numbers cannot be probed', async () => {
    const s = await student();
    for (let i = 0; i < 3; i++) {
      fail = new NotOnWhatsAppError();
      const res = await sendNow(s.cookie, number().local);
      expect([res.statusCode, res.json().code]).toEqual([400, 'WHATSAPP_NUMBER_NOT_FOUND']);
    }
    expect((await sendNow(s.cookie, number().local)).statusCode).toBe(429);
  });

  it('refuses something that is not a phone number', async () => {
    const s = await student();
    for (const phone of ['hello', '0300', '+92 21 1234567']) {
      const res = await sendNow(s.cookie, phone);
      expect([phone, res.statusCode]).toEqual([phone, 400]);
    }
  });

  it('lets a mistyped number be corrected without waiting', async () => {
    const s = await student();
    cooldownOver();
    const refused = await h.call('POST', '/auth/contact-phone/send', s.cookie, {
      phone: '+92 21 1234567',
    });
    expect(refused.statusCode).toBe(400);
    const next = await h.call('POST', '/auth/contact-phone/send', s.cookie, {
      phone: number().local,
    });
    expect(next.statusCode).toBe(200);
  });

  it('writes no number into the audit trail', async () => {
    const { rows } = await h.db.withTenant(
      { tenantId: h.A.institutionId, campus: ALL_CAMPUSES },
      (tx) =>
        tx.execute<{ row: string }>(
          sql`select to_jsonb(a)::text as row from audit_log a
              where action = 'identity.contact_phone_confirmed'`,
        ),
    );
    expect(rows.length).toBeGreaterThan(0);
    for (const m of sent) for (const r of rows) expect(r.row).not.toContain(m.to);
  });
});

/** What the school's student list holds for this student. */
const record = async (userId: string) => {
  const rows = (await h.call('GET', '/people/students', h.adminA)).json() as {
    userId: string;
    phone: string | null;
    contactEmail: string | null;
    guardians: { email: string | null; phone: string | null }[];
  }[];
  const row = rows.find((r) => r.userId === userId);
  if (!row) throw new Error('student row');
  return row;
};
const account = async (userId: string) => {
  const [row] = await h.db.global((tx) =>
    tx
      .select({
        email: users.email,
        contactEmail: users.contactEmail,
        emailChecked: users.contactEmailVerifiedAt,
        phoneChecked: users.contactPhoneVerifiedAt,
      })
      .from(users)
      .where(eq(users.id, userId)),
  );
  return row;
};
/** A parent the school has no email for: they sign in with a username, after their child is added. */
async function parent(officePhone?: string) {
  const username = `kid.${Math.random().toString(36).slice(2, 10)}`;
  const res = await h.call('POST', '/people/students', h.adminA, {
    name: 'Kid With Parent',
    username,
    guardian: { name: 'Parent Only', ...(officePhone ? { phone: officePhone } : {}) },
  });
  expect(res.statusCode, res.body).toBe(201);
  const g = res.json().guardian as { username: string; tempPassword: string };
  const rows = (await h.call('GET', '/people/students', h.adminA)).json() as {
    userId: string;
    username: string;
  }[];
  const child = rows.find((r) => r.username === username)?.userId as string;
  // Paid for: both accounts can sign in.
  await h.db.withPlatform({ actor: 't', action: 't', reason: 't' }, (tx) =>
    tx.execute(sql`update memberships set status = 'active' where user_id in
      (select user_id from login_identifiers where username in (${username}, ${g.username}))`),
  );
  const cookie = await h.signIn({ school: h.A.slug, username: g.username }, g.tempPassword);
  return { child, cookie };
}

describe('what is added at first sign-in is kept on the school records', () => {
  it('puts both on the student record', async () => {
    const s = await student();
    const n = number();
    const email = `family.${n.intl}@example.test`;
    await sendNow(s.cookie, n.local);
    // Nothing is saved before the code is right.
    expect(await record(s.userId)).toMatchObject({ phone: null, contactEmail: null });
    expect((await confirm(s.cookie, n.local, codeFor(n.intl))).statusCode).toBe(204);
    await confirmEmail(s.cookie, email);
    expect(await record(s.userId)).toMatchObject({ phone: `+${n.intl}`, contactEmail: email });
    // A contact address, never a way to sign in.
    expect(await account(s.userId)).toMatchObject({ email: null, contactEmail: email });
  });

  it("puts a parent's number and email on their record", async () => {
    const p = await parent();
    const n = number();
    const email = `parent.${n.intl}@example.test`;
    await sendNow(p.cookie, n.local);
    expect((await confirm(p.cookie, n.local, codeFor(n.intl))).statusCode).toBe(204);
    await confirmEmail(p.cookie, email);
    expect((await record(p.child)).guardians).toMatchObject([{ email, phone: `+${n.intl}` }]);
  });

  it('ignores a number sent beside the email, since this server can check it', async () => {
    const s = await student();
    const email = anEmail();
    const { code } = await h.app
      .get(OtpService)
      .issue({ purpose: CONTACT_EMAIL_PURPOSE, destination: email, userId: s.userId });
    const done = await h.call('POST', '/auth/contact-email/confirm', s.cookie, {
      email,
      phone: number().local,
      code,
    });
    expect(done.statusCode).toBe(204);
    expect((await record(s.userId)).phone).toBeNull();
  });

  it('asks again when the school changes the number, not when it saves the same one', async () => {
    const s = await student();
    const n = number();
    await sendNow(s.cookie, n.local);
    await confirm(s.cookie, n.local, codeFor(n.intl));
    await confirmEmail(s.cookie, anEmail());
    const save = (phone: string) =>
      h.call('PATCH', `/people/students/${s.userId}/profile`, h.adminA, { phone });
    expect((await save(n.local)).statusCode).toBe(204);
    expect(await blocked(s.cookie)).toBe(false);
    const other = number();
    expect((await save(other.local)).statusCode).toBe(204);
    expect(await blocked(s.cookie)).toBe(true);
    expect((await contact(s.cookie)).phone).toEqual({
      value: `+${other.intl}`,
      locked: true,
      verified: false,
    });
  });
});

describe('the WhatsApp code sender', () => {
  const base: WhatsAppCodeEnv = {
    NODE_ENV: 'production',
    WHATSAPP_CODES: 'off',
    WHATSAPP_CODE_TEMPLATE_LANG: 'en_US',
  };
  const answer = (status: number, body: unknown = {}) =>
    vi.fn(async () => new Response(JSON.stringify(body), { status }));
  const message = { to: '923001234567', code: '482913', minutes: 10 };

  it('is absent when off, half set, unsafe, or "log" in production', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(createWhatsAppCodes(base)).toBeNull();
    expect(createWhatsAppCodes({ ...base, WHATSAPP_CODES: 'log' })).toBeNull();
    expect(createWhatsAppCodes({ ...base, WHATSAPP_CODES: 'meta' })).toBeNull();
    expect(createWhatsAppCodes({ ...base, WHATSAPP_CODES: 'gateway' })).toBeNull();
    const gateway: WhatsAppCodeEnv = {
      ...base,
      WHATSAPP_CODES: 'gateway',
      WHATSAPP_GATEWAY_KEY: 'k'.repeat(32),
    };
    expect(
      createWhatsAppCodes({ ...gateway, WHATSAPP_GATEWAY_URL: 'http://otp.example.com' }),
    ).toBeNull();
    expect(
      createWhatsAppCodes({ ...gateway, WHATSAPP_GATEWAY_URL: 'http://whatsapp-gateway:3100' }),
    ).not.toBeNull();
    vi.restoreAllMocks();
  });

  it('sends Meta the code in the text and in the button', async () => {
    const fetch = answer(200, { messages: [{ id: 'wamid.1' }] });
    const port = createWhatsAppCodes(
      {
        ...base,
        WHATSAPP_CODES: 'meta',
        WHATSAPP_CODE_PHONE_NUMBER_ID: '1234567890',
        WHATSAPP_CODE_ACCESS_TOKEN: 't'.repeat(40),
        WHATSAPP_CODE_TEMPLATE: 'edura_code',
      },
      fetch,
    );
    await port?.send(message);
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://graph.facebook.com/v21.0/1234567890/messages');
    const body = JSON.parse(init.body as string);
    expect(body.to).toBe('923001234567');
    expect(body.template.components).toEqual([
      { type: 'body', parameters: [{ type: 'text', text: '482913' }] },
      {
        type: 'button',
        sub_type: 'url',
        index: '0',
        parameters: [{ type: 'text', text: '482913' }],
      },
    ]);
  });

  it('sends the gateway the number and the words, and understands its answers', async () => {
    const env: WhatsAppCodeEnv = {
      ...base,
      WHATSAPP_CODES: 'gateway',
      WHATSAPP_GATEWAY_URL: 'https://otp.example.com/',
      WHATSAPP_GATEWAY_KEY: 'k'.repeat(32),
    };
    const ok = answer(200, { ok: true });
    await createWhatsAppCodes(env, ok)?.send(message);
    const [url, init] = ok.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://otp.example.com/api/v1/send-message');
    expect((init.headers as Record<string, string>)['x-api-key']).toBe('k'.repeat(32));
    expect(JSON.parse(init.body as string)).toEqual({
      phone: '923001234567',
      text: 'Your Edura code is 482913. It works for 10 minutes. Do not share it.',
    });
    await expect(
      createWhatsAppCodes(env, answer(400, { code: 'NOT_ON_WHATSAPP' }))?.send(message),
    ).rejects.toBeInstanceOf(NotOnWhatsAppError);
    await expect(createWhatsAppCodes(env, answer(502))?.send(message)).rejects.toThrow('502');
  });
});
