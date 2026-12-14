import { sql } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  clearanceProviders,
  employmentStatus,
  leaveDaysInPeriod,
  registerClearanceProvider,
  unpaidLeaveDays,
} from '../src/modules/hr/public.js';
import { ALL_CAMPUSES, type Db } from '../src/platform/db/db.js';
import { addMember, must, newDb, seedTenant, type Tenant } from './fixtures.js';

let db: Db;
let A: Tenant;
let B: Tenant;
let staff: { userId: string };
const ctx = (t: Tenant) => ({ tenantId: t.institutionId, campus: ALL_CAMPUSES });
const as = <T>(t: Tenant, fn: Parameters<Db['withTenant']>[1]) =>
  db.withTenant(ctx(t), fn) as Promise<T>;

/** The message the database gave (drizzle wraps it in `cause`). */
async function dbError(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    return String((e as { cause?: { message?: string } }).cause?.message ?? e);
  }
  throw new Error('expected the statement to fail');
}

beforeAll(async () => {
  db = newDb();
  A = await seedTenant(db, 'hr-a');
  B = await seedTenant(db, 'hr-b');
  staff = await addMember(db, A, 'teacher', []);
});

/** A leave type, an application and its leave days for `staff`, in tenant A. */
async function leave(opts: {
  paid: boolean;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled';
  days: { on: string; fraction?: number }[];
}) {
  return as<string>(A, async (tx) => {
    const key = `t_${Math.random().toString(36).slice(2, 8)}`;
    const t = must(
      (
        await tx.execute<{ id: string }>(sql`
          insert into leave_types (institution_id, key, name, paid, annual_days)
          values (${A.institutionId}, ${key}, ${key}, ${opts.paid}, 10) returning id`)
      ).rows[0],
    );
    const sorted = opts.days.map((d) => d.on).sort();
    const total = opts.days.reduce((n, d) => n + (d.fraction ?? 1), 0);
    const app = must(
      (
        await tx.execute<{ id: string }>(sql`
          insert into leave_applications (institution_id, campus_id, user_id, leave_type_id, from_date, to_date,
            half_day, days, status, idempotency_key)
          values (${A.institutionId}, ${A.campusId}, ${staff.userId}, ${t.id}, ${sorted[0]}::date,
            ${sorted[sorted.length - 1]}::date, false, ${total}, ${opts.status}, gen_random_uuid())
          returning id`)
      ).rows[0],
    );
    for (const d of opts.days)
      await tx.execute(sql`
        insert into leave_days (institution_id, campus_id, application_id, user_id, on_date, fraction)
        values (${A.institutionId}, ${A.campusId}, ${app.id}, ${staff.userId}, ${d.on}::date, ${d.fraction ?? 1})`);
    return app.id;
  });
}

describe('HR read functions (the contract Stage 4 and Stage 8 build on)', () => {
  it('employmentStatus: nothing recorded means active, recorded status is returned', async () => {
    const none = await as<Awaited<ReturnType<typeof employmentStatus>>>(A, (tx) =>
      employmentStatus(tx, staff.userId),
    );
    expect(none).toMatchObject({ recorded: false, status: 'active', finalSettlement: false });

    await as(A, (tx) =>
      tx.execute(sql`
        insert into hr_employment (institution_id, user_id, contract_type, contract_start, status, exit_kind,
          last_working_day, notice_given_on)
        values (${A.institutionId}, ${staff.userId}, 'permanent', '2024-01-01', 'notice', 'resignation',
          '2026-12-31', '2026-12-01')`),
    );
    const s = await as<Awaited<ReturnType<typeof employmentStatus>>>(A, (tx) =>
      employmentStatus(tx, staff.userId),
    );
    expect(s).toMatchObject({
      recorded: true,
      status: 'notice',
      contractType: 'permanent',
      lastWorkingDay: '2026-12-31',
      exitedOn: null,
    });
  });

  it('leaveDaysInPeriod splits paid and unpaid, counts only approved leave inside the period', async () => {
    // Approved unpaid: 28 Nov (outside), 1 Dec, 2 Dec half, 31 Dec; approved paid: 3 Dec; pending unpaid: 4 Dec.
    await leave({
      paid: false,
      status: 'approved',
      days: [
        { on: '2026-11-28' },
        { on: '2026-12-01' },
        { on: '2026-12-02', fraction: 0.5 },
        { on: '2026-12-31' },
      ],
    });
    await leave({ paid: true, status: 'approved', days: [{ on: '2026-12-03' }] });
    await leave({ paid: false, status: 'pending', days: [{ on: '2026-12-04' }] });
    await leave({ paid: false, status: 'rejected', days: [{ on: '2026-12-07' }] });

    const dec = await as<{ paid: number; unpaid: number; total: number }>(A, (tx) =>
      leaveDaysInPeriod(tx, staff.userId, '2026-12-01', '2026-12-31'),
    );
    expect(dec).toEqual({ paid: 1, unpaid: 2.5, total: 3.5 });
    expect(
      await as<number>(A, (tx) => unpaidLeaveDays(tx, staff.userId, '2026-12-01', '2026-12-31')),
    ).toBe(2.5);
    // Inclusive on both ends, a single day.
    expect(
      await as<number>(A, (tx) => unpaidLeaveDays(tx, staff.userId, '2026-11-28', '2026-11-28')),
    ).toBe(1);
    // Another institution sees nothing of it (RLS).
    expect(
      await as<number>(B, (tx) => unpaidLeaveDays(tx, staff.userId, '2026-01-01', '2026-12-31')),
    ).toBe(0);
    // A bad date never reaches SQL.
    await expect(
      as(A, (tx) => leaveDaysInPeriod(tx, staff.userId, "2026-12-01'; --", '2026-12-31')),
    ).rejects.toThrow('YYYY-MM-DD');
  });

  it('the same person cannot have two leave days on one date, even from two applications', async () => {
    await expect(
      leave({ paid: true, status: 'pending', days: [{ on: '2026-12-03' }] }),
    ).rejects.toThrow();
  });

  it('clearance registry: register once, duplicates and bad keys refused', () => {
    const p = {
      key: 'schema_test_keys',
      label: 'Keys',
      check: async () => ({ ok: true, detail: 'nothing outstanding' }),
    };
    registerClearanceProvider(p);
    expect(clearanceProviders().map((x) => x.key)).toContain('schema_test_keys');
    expect(() => registerClearanceProvider(p)).toThrow('already registered');
    expect(() => registerClearanceProvider({ ...p, key: 'Bad Key' })).toThrow('bad clearance key');
  });
});

describe('HR tables: constraints, history and locks', () => {
  it('the leave ledger is append-only for the application role', async () => {
    const typeId = await as<string>(A, async (tx) => {
      const r = await tx.execute<{ id: string }>(sql`select id from leave_types limit 1`);
      return must(r.rows[0]).id;
    });
    const id = await as<string>(A, async (tx) => {
      const r = await tx.execute<{ id: string }>(sql`
        insert into leave_ledger (institution_id, user_id, leave_type_id, year, kind, days)
        values (${A.institutionId}, ${staff.userId}, ${typeId}, 2026, 'accrual', 10) returning id`);
      return must(r.rows[0]).id;
    });
    await expect(
      as(A, (tx) => tx.execute(sql`update leave_ledger set days = 99 where id = ${id}`)),
    ).rejects.toThrow();
    await expect(
      as(A, (tx) => tx.execute(sql`delete from leave_ledger where id = ${id}`)),
    ).rejects.toThrow();
    // Accrual happens once per person, type and year.
    await expect(
      as(A, (tx) =>
        tx.execute(sql`
          insert into leave_ledger (institution_id, user_id, leave_type_id, year, kind, days)
          values (${A.institutionId}, ${staff.userId}, ${typeId}, 2026, 'accrual', 10)`),
      ),
    ).rejects.toThrow();
    // A used row must be negative, a returned row positive.
    await expect(
      as(A, (tx) =>
        tx.execute(sql`
          insert into leave_ledger (institution_id, user_id, leave_type_id, year, kind, days)
          values (${A.institutionId}, ${staff.userId}, ${typeId}, 2026, 'used', 2)`),
      ),
    ).rejects.toThrow();
  });

  it('a closed appraisal cycle refuses every change; criteria change only in a draft cycle', async () => {
    const ids = await as<{ cycle: string; crit: string; appraisal: string }>(A, async (tx) => {
      const cycle = must(
        (
          await tx.execute<{ id: string }>(sql`
            insert into appraisal_cycles (institution_id, name, period_start, period_end, created_by)
            values (${A.institutionId}, '2026', '2026-01-01', '2026-12-31', ${A.ownerUserId}) returning id`)
        ).rows[0],
      ).id;
      const crit = must(
        (
          await tx.execute<{ id: string }>(sql`
            insert into appraisal_criteria (institution_id, cycle_id, name, weight_bps)
            values (${A.institutionId}, ${cycle}, 'Teaching', 10000) returning id`)
        ).rows[0],
      ).id;
      const appraisal = must(
        (
          await tx.execute<{ id: string }>(sql`
            insert into appraisals (institution_id, cycle_id, staff_user_id)
            values (${A.institutionId}, ${cycle}, ${staff.userId}) returning id`)
        ).rows[0],
      ).id;
      return { cycle, crit, appraisal };
    });
    await as(A, (tx) =>
      tx.execute(sql`
        insert into appraisal_ratings (institution_id, appraisal_id, criterion_id, party, rating)
        values (${A.institutionId}, ${ids.appraisal}, ${ids.crit}, 'self', 4)`),
    );
    // The cycle opens: criteria are frozen.
    await as(A, (tx) =>
      tx.execute(sql`update appraisal_cycles set status = 'open' where id = ${ids.cycle}`),
    );
    expect(
      await dbError(
        as(A, (tx) =>
          tx.execute(sql`update appraisal_criteria set weight_bps = 5000 where id = ${ids.crit}`),
        ),
      ),
    ).toMatch(/APPRAISAL_CYCLE_STARTED/);
    // Lock it: no more edits to the appraisal or its ratings.
    await as(A, (tx) =>
      tx.execute(sql`update appraisals set locked_at = now() where id = ${ids.appraisal}`),
    );
    for (const stmt of [
      sql`update appraisals set self_comment = 'late' where id = ${ids.appraisal}`,
      sql`update appraisal_ratings set rating = 1 where appraisal_id = ${ids.appraisal}`,
      sql`delete from appraisals where id = ${ids.appraisal}`,
    ])
      expect(await dbError(as(A, (tx) => tx.execute(stmt)))).toMatch(/APPRAISAL_LOCKED/);
  });

  it('exit state must match the status; contract dates must be in order', async () => {
    const other = await addMember(db, A, 'teacher2', []);
    await expect(
      as(A, (tx) =>
        tx.execute(sql`
          insert into hr_employment (institution_id, user_id, status) values (${A.institutionId}, ${other.userId}, 'notice')`),
      ),
    ).rejects.toThrow();
    await expect(
      as(A, (tx) =>
        tx.execute(sql`
          insert into hr_employment (institution_id, user_id, contract_start, contract_end)
          values (${A.institutionId}, ${other.userId}, '2026-02-01', '2026-01-01')`),
      ),
    ).rejects.toThrow();
  });

  it('tenant B cannot read tenant A rows (RLS) and the new permissions exist', async () => {
    const n = await as<number>(B, async (tx) => {
      const r = await tx.execute<{ n: number }>(
        sql`select (select count(*) from hr_employment) + (select count(*) from leave_applications) + (select count(*) from leave_types) + (select count(*) from appraisals) as n`,
      );
      return Number(must(r.rows[0]).n);
    });
    expect(n).toBe(0);
    const owner = await as<string[]>(A, async (tx) => {
      const r = await tx.execute<{ permission_key: string }>(sql`
        select permission_key from role_permissions rp join roles r on r.id = rp.role_id where r.key = 'owner'`);
      return r.rows.map((x) => x.permission_key);
    });
    for (const k of ['hr:read', 'hr:manage', 'leave:approve', 'appraisals:manage'])
      expect(owner).toContain(k);
  });
});
