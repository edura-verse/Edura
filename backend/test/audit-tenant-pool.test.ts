import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';
import { ALL_CAMPUSES, TENANT_SLOTS } from '../src/platform/db/db.js';
import { newDb } from './fixtures.js';

// Audit finding messages.service:tenant-grown-dm-volume:shared-runtime-pool-hold: every school
// shares one runtime pool of 10 connections, so one school's slow requests must not hold them all.
const db = newDb(10);
const A = randomUUID();
const B = randomUUID();
const as = (tenantId: string) => ({ tenantId, campus: ALL_CAMPUSES });

afterAll(() => db.close());

it('one tenant holding slow transactions leaves connections for every other tenant', async () => {
  const slow = Array.from({ length: 10 }, () =>
    db.withTenant(as(A), (tx) => tx.execute(sql`select pg_sleep(2)`)),
  );
  await new Promise((r) => setTimeout(r, 300)); // A's first transactions are running
  const t = performance.now();
  await db.withTenant(as(B), (tx) => tx.execute(sql`select 1`));
  // Before the fix B waited for one of A's ten 2 s sleeps to end.
  expect(performance.now() - t).toBeLessThan(1000);
  await Promise.all(slow); // A's other calls only waited their turn
}, 30_000);

it('a call made inside a tenant transaction never waits for a slot it holds itself', async () => {
  const t = performance.now();
  await Promise.all(
    Array.from({ length: TENANT_SLOTS }, () =>
      db.withTenant(as(A), () => db.withTenant(as(A), (tx) => tx.execute(sql`select 1`))),
    ),
  );
  expect(performance.now() - t).toBeLessThan(5000);
}, 30_000);
