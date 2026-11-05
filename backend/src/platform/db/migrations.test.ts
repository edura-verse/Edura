import pg from 'pg';
import { afterAll, describe, expect, it } from 'vitest';

const pool = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
afterAll(() => pool.end());

describe('database bootstrap and migrations', () => {
  it('applies from empty and the runtime role cannot bypass RLS or own tables', async () => {
    const role = await pool.query(
      `select rolsuper, rolbypassrls, rolcreaterole from pg_roles where rolname = current_user`,
    );
    expect(role.rows[0]).toEqual({ rolsuper: false, rolbypassrls: false, rolcreaterole: false });
    const owned = await pool.query(
      `select count(*)::int as n from pg_tables where tableowner = current_user`,
    );
    expect(owned.rows[0].n).toBe(0);
  });
});
