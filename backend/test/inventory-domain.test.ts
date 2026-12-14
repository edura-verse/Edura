import { readFileSync } from 'node:fs';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { depreciation, monthsBetween } from '../src/modules/inventory/domain/depreciation.js';
import {
  assetQrText,
  assetTagFromScan,
  formatAssetTag,
} from '../src/modules/inventory/domain/tags.js';

describe('months between (whole months only)', () => {
  it.each([
    ['2026-01-31', '2026-02-28', 0],
    ['2026-01-31', '2026-03-01', 1],
    ['2026-01-14', '2026-02-14', 1],
    ['2026-01-14', '2026-02-13', 0],
    ['2024-02-29', '2025-02-28', 11],
    ['2024-02-29', '2025-03-01', 12],
    ['2026-12-14', '2026-12-14', 0],
    ['2026-12-14', '2026-01-01', 0], // a date in the past of the purchase never goes negative
  ])('%s to %s = %i', (from, to, want) => expect(monthsBetween(from, to)).toBe(want));
  it('refuses a malformed date', () =>
    expect(() => monthsBetween('14/12/2026', '2026-12-14')).toThrow());
});

describe('straight-line depreciation (hand-worked)', () => {
  const base = {
    purchaseDate: '2026-01-14',
    costMinor: 100000,
    salvageMinor: 0,
    usefulLifeMonths: 3,
  };
  it('rounds the accumulated amount once (half up), never the monthly share', () => {
    const at = (d: string) => depreciation(base, d);
    expect(at('2026-01-14')).toMatchObject({
      monthsUsed: 0,
      accumulatedMinor: 0,
      bookValueMinor: 100000,
    });
    expect(at('2026-02-14')).toMatchObject({
      monthsUsed: 1,
      accumulatedMinor: 33333,
      bookValueMinor: 66667,
    });
    expect(at('2026-03-14')).toMatchObject({
      monthsUsed: 2,
      accumulatedMinor: 66667,
      bookValueMinor: 33333,
    }); // 66666.67 up
    expect(at('2026-04-14')).toMatchObject({
      monthsUsed: 3,
      accumulatedMinor: 100000,
      bookValueMinor: 0,
      fullyDepreciated: true,
    });
    // past the end of life it stays at the end, never below salvage
    expect(at('2030-01-01')).toMatchObject({
      monthsUsed: 3,
      accumulatedMinor: 100000,
      bookValueMinor: 0,
    });
  });
  it('half a paisa rounds up', () => {
    expect(
      depreciation(
        { purchaseDate: '2026-01-01', costMinor: 5, salvageMinor: 0, usefulLifeMonths: 2 },
        '2026-02-01',
      ).accumulatedMinor,
    ).toBe(3);
  });
  it('keeps the salvage value on the books', () => {
    const r = depreciation(
      {
        purchaseDate: '2025-12-14',
        costMinor: 12_000_000,
        salvageMinor: 1_200_000,
        usefulLifeMonths: 36,
      },
      '2026-12-14',
    );
    expect(r).toMatchObject({
      depreciableMinor: 10_800_000,
      monthlyMinor: 300_000,
      monthsUsed: 12,
      accumulatedMinor: 3_600_000,
      bookValueMinor: 8_400_000,
    });
  });
  it('is zero when the salvage value is at or above the cost, and when no life is set', () => {
    expect(depreciation({ ...base, salvageMinor: 200000 }, '2027-01-01')).toMatchObject({
      depreciableMinor: 0,
      accumulatedMinor: 0,
      bookValueMinor: 100000,
    });
    expect(depreciation({ ...base, usefulLifeMonths: null }, '2030-01-01')).toMatchObject({
      accumulatedMinor: 0,
      bookValueMinor: 100000,
      fullyDepreciated: false,
    });
  });
  it('stops on the day of disposal', () => {
    const r = depreciation(
      { ...base, usefulLifeMonths: 12, costMinor: 120000, disposedOn: '2026-04-14' },
      '2027-01-14',
    );
    expect(r.monthsUsed).toBe(3);
    expect(r.accumulatedMinor).toBe(30000);
  });
  it('does not overflow at the largest paisa value', () => {
    const r = depreciation(
      {
        purchaseDate: '2020-01-01',
        costMinor: 2_000_000_000,
        salvageMinor: 0,
        usefulLifeMonths: 600,
      },
      '2045-01-01',
    );
    expect(r.accumulatedMinor).toBe(1_000_000_000);
  });
});

describe('asset tags and scanned labels', () => {
  it('formats tags with the institute prefix', () => {
    expect(formatAssetTag('AST', 7)).toBe('AST-000007');
    expect(formatAssetTag('LAB', 1234567)).toBe('LAB-1234567');
  });
  it('reads a tag out of a label address, a bare tag or a scan with noise', () => {
    expect(assetTagFromScan('https://gehwara.example.com/inventory/assets/tag/AST-000012')).toBe(
      'AST-000012',
    );
    expect(assetTagFromScan(' ast-000012 ')).toBe('AST-000012');
    expect(assetTagFromScan('tag=LAB-000003')).toBe('LAB-000003');
  });
  it('gives nothing (never a guess) for anything else', () => {
    for (const bad of [
      '',
      'hello',
      'AST-12',
      'https://x.example/inventory/assets/tag/',
      'AST-000012/../../etc',
      '<script>',
    ])
      expect(assetTagFromScan(bad), bad).toBeNull();
  });
  it('builds the QR text from the web origin', () => {
    expect(assetQrText('https://a.example/', 'AST-000012')).toBe(
      'https://a.example/inventory/assets/tag/AST-000012',
    );
  });
});

describe('migration 0059 (inventory): permission backfill', () => {
  let c: pg.Client;
  beforeAll(async () => {
    c = new pg.Client({ connectionString: process.env.TEST_MIGRATOR_DATABASE_URL });
    await c.connect();
  });
  afterAll(async () => {
    await c.end();
  });

  it('gives inventory:read and inventory:manage to the roles that run an institute, per institute (state broken first)', async () => {
    const file = readFileSync(
      new URL('../../database/migrations/0059_m51_os8_inventory.sql', import.meta.url),
      'utf8',
    );
    const block = /DO \$do\$[\s\S]*?\$do\$;/.exec(file)?.[0];
    expect(block).toBeTruthy();
    await c.query('begin');
    try {
      const org = await c.query(
        `insert into organizations (name) values ('Inv Test') returning id`,
      );
      const mk = async (slug: string) => {
        const r = await c.query(
          `insert into institutions (slug, legal_name, type, status, organization_id)
           values ($1 || substr(md5(random()::text), 1, 8), 'Inv Test', 'school', 'active', $2) returning id`,
          [slug, org.rows[0].id],
        );
        const id = r.rows[0].id as string;
        await c.query(`select set_config('app.tenant_id', $1, true)`, [id]);
        for (const key of [
          'owner',
          'institute_admin',
          'administrator',
          'campus_admin',
          'principal',
          'teacher',
        ])
          await c.query(`insert into roles (institution_id, key, name) values ($1, $2, $2)`, [
            id,
            key,
          ]);
        return id;
      };
      const one = await mk('inv-a-');
      const two = await mk('inv-b-');
      const perms = async (id: string) => {
        await c.query(`select set_config('app.tenant_id', $1, true)`, [id]);
        return (
          await c.query(
            `select r.key, array_agg(p.permission_key order by p.permission_key) as perms
             from roles r join role_permissions p on p.role_id = r.id and p.institution_id = r.institution_id
             where r.institution_id = $1 and p.permission_key like 'inventory:%' group by r.key order by r.key`,
            [id],
          )
        ).rows;
      };
      // Broken first: with the tenant unset (what a plain migrator sees) the same insert finds no roles at all.
      await c.query(`select set_config('app.tenant_id', '', true)`);
      expect((await c.query(`select count(*)::int as n from roles`)).rows[0].n).toBe(0);
      expect(await perms(one)).toEqual([]);
      expect(await perms(two)).toEqual([]);
      await c.query(block as string);
      const both = ['inventory:manage', 'inventory:read'];
      const want = [
        { key: 'administrator', perms: both },
        { key: 'campus_admin', perms: both },
        { key: 'institute_admin', perms: both },
        { key: 'owner', perms: both },
      ];
      expect(await perms(one)).toEqual(want);
      expect(await perms(two)).toEqual(want);
      await c.query(block as string); // safe to run twice
      expect(await perms(one)).toEqual(want);
    } finally {
      await c.query('rollback');
    }
  });

  it('puts Inventory on the Enterprise plan only', async () => {
    const { rows } = await c.query(
      `select key, 'inventory' = any(features) as has from plans order by key`,
    );
    const has = Object.fromEntries(rows.map((r: { key: string; has: boolean }) => [r.key, r.has]));
    expect(has.enterprise).toBe(true);
    expect(has.basic).toBe(false);
    expect(has.standard).toBe(false);
  });
});
