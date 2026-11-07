import 'reflect-metadata';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { OtpService } from '../src/modules/identity/application/otp.service.js';
import { SecretBox } from '../src/platform/crypto/secretbox.js';
import type { Db } from '../src/platform/db/db.js';
import { AppError } from '../src/platform/errors/app-error.js';
import { newDb, seedTenant, TEST_ENCRYPTION_KEY } from './fixtures.js';

let db: Db;
let otp: OtpService;
let ownerUserId: string;

beforeAll(async () => {
  db = newDb();
  otp = new OtpService(db, new SecretBox(TEST_ENCRYPTION_KEY));
  ownerUserId = (await seedTenant(db, 'otp')).ownerUserId;
});
afterAll(() => db.close());

/** The seconds-to-wait of a refused send, or null when it was allowed. */
const send = (purpose: string, destination: string, userId?: string) =>
  otp.issue({ purpose, destination, userId }).then(
    () => null,
    (e: unknown) => {
      if (e instanceof AppError && e.code === 'RATE_LIMITED') return e.retryAfterS ?? 0;
      throw e;
    },
  );
const backdate = (purpose: string, hours: number) =>
  db.global((tx) =>
    tx.execute(
      sql`update otp_codes set created_at = created_at - make_interval(hours => ${hours}) where purpose = ${purpose}`,
    ),
  );

describe('one-time codes: 3 per hour, 7 per day', () => {
  it('allows 3 sends to a destination per hour, however the number is written', async () => {
    expect(await send('hour_test', '+92 300-1234567')).toBeNull();
    expect(await send('hour_test', '+923001234567')).toBeNull();
    expect(await send('other_purpose', '+92 (300) 1234567')).toBeNull(); // purpose does not matter
    const wait = await send('hour_test', '+923001234567');
    expect(wait).toBeGreaterThan(3500);
    expect(wait).toBeLessThanOrEqual(3600);
  });

  it('allows 7 per rolling 24 hours even when spread out', async () => {
    const to = 'Parent@Example.TEST';
    for (let i = 0; i < 3; i++) expect(await send('day_test', to)).toBeNull();
    await backdate('day_test', 2);
    for (let i = 0; i < 3; i++) expect(await send('day_test', to)).toBeNull();
    await backdate('day_test', 2);
    expect(await send('day_test', 'parent@example.test')).toBeNull(); // 7th
    const wait = await send('day_test', to); // 8th: blocked until the first send is 24 h old
    expect(wait).toBeGreaterThan(19.9 * 3600);
    expect(wait).toBeLessThanOrEqual(20 * 3600);
  });

  it('counts per account too, across different destinations', async () => {
    for (let i = 0; i < 3; i++) {
      expect(await send('account_test', `alt${i}@example.test`, ownerUserId)).toBeNull();
    }
    expect(await send('account_test', 'alt9@example.test', ownerUserId)).toBeGreaterThan(3500);
    expect(await send('account_test', 'alt9@example.test')).toBeNull(); // not that account
  });

  it('checks codes once, burns them after 5 wrong tries, and a new code replaces the old', async () => {
    const to = '+923339990000';
    const first = await otp.issue({ purpose: 'verify_test', destination: to });
    const second = await otp.issue({ purpose: 'verify_test', destination: to });
    expect(await otp.verify({ purpose: 'verify_test', destination: to }, first.code)).toBe(
      first.code === second.code,
    );
    expect(await otp.verify({ purpose: 'other', destination: to }, second.code)).toBe(false);
    expect(await otp.verify({ purpose: 'verify_test', destination: to }, second.code)).toBe(true);
    expect(await otp.verify({ purpose: 'verify_test', destination: to }, second.code)).toBe(false);

    const to2 = '+923339990001';
    const { code } = await otp.issue({ purpose: 'verify_test', destination: to2 });
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) {
      expect(await otp.verify({ purpose: 'verify_test', destination: to2 }, wrong)).toBe(false);
    }
    expect(await otp.verify({ purpose: 'verify_test', destination: to2 }, code)).toBe(false);
  });

  it('stores neither the destination nor the code', async () => {
    const { code } = await otp.issue({ purpose: 'storage_test', destination: '+923217654321' });
    const rows = (
      await db.global((tx) =>
        tx.execute(sql`select * from otp_codes where purpose = 'storage_test'`),
      )
    ).rows;
    expect(rows).toHaveLength(1);
    const dump = JSON.stringify(rows);
    expect(dump).not.toContain('3217654321');
    expect(dump).not.toContain(code);
  });
});
