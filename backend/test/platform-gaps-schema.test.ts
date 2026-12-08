import { readFileSync } from 'node:fs';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

let c: pg.Client;
let rt: pg.Client; // the application's own role: bound by row-level security
beforeAll(async () => {
  c = new pg.Client({ connectionString: process.env.TEST_MIGRATOR_DATABASE_URL });
  rt = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL });
  await Promise.all([c.connect(), rt.connect()]);
});
afterAll(async () => {
  await Promise.all([c.end(), rt.end()]);
});

/** A throw-away school (committed, so the application's connection sees it); remove it with `drop`. */
async function school() {
  const org = await c.query(`insert into organizations (name) values ('Gaps Test') returning id`);
  const inst = await c.query(
    `insert into institutions (slug, legal_name, type, status, organization_id)
     values ('gaps-' || substr(md5(random()::text), 1, 8), 'Gaps Test', 'school', 'active', $1) returning id`,
    [org.rows[0].id],
  );
  const id: string = inst.rows[0].id;
  const tenant = () => c.query(`select set_config('app.tenant_id', $1, true)`, [id]);
  const drop = async () => {
    await c.query('begin');
    await tenant();
    await c.query('delete from webhook_deliveries where institution_id = $1', [id]);
    await c.query('delete from webhook_endpoints where institution_id = $1', [id]);
    await c.query('delete from api_keys where institution_id = $1', [id]);
    await c.query('delete from institutions where id = $1', [id]);
    await c.query('delete from organizations where id = $1', [org.rows[0].id]);
    await c.query('commit');
  };
  return { id, tenant, drop };
}

describe('migration 0051', () => {
  it('adds the free plan with PKR 0 prices and Basic limits of 50/5/1', async () => {
    const { rows } = await c.query(
      `select p.limits, p.features, p.position, r.monthly_fee_minor, r.enrollment_fee_minor
       from plans p join pricing_rules r on r.plan_id = p.id where p.key = 'free'`,
    );
    expect(rows).toEqual([
      {
        limits: { max_campuses: 1, max_students: 50, max_teachers: 5 },
        features: [],
        position: 0,
        monthly_fee_minor: 0,
        enrollment_fee_minor: 0,
      },
    ]);
  });

  it('gives integrations to Enterprise only', async () => {
    const { rows } = await c.query(
      `select key from plans where 'integrations' = any(features) order by key`,
    );
    expect(rows.map((r) => r.key)).toEqual(['enterprise']);
  });

  it('creates the new tables and custom columns', async () => {
    const { rows } = await c.query(
      `select table_name from information_schema.tables where table_schema='public' and table_name = any($1) order by 1`,
      [
        [
          'api_keys',
          'custom_fields',
          'letter_counters',
          'letter_templates',
          'letters',
          'webhook_deliveries',
          'webhook_endpoints',
        ],
      ],
    );
    expect(rows).toHaveLength(7);
    const cols = await c.query(
      `select table_name from information_schema.columns where column_name='custom' and table_name in ('students','staff_profiles') order by 1`,
    );
    expect(cols.rows.map((r) => r.table_name)).toEqual(['staff_profiles', 'students']);
  });

  it('gives the new permissions to the existing roles of every school (tenant set per school)', async () => {
    // The data step is a DO block that loops the schools; run it against a school with the standard roles.
    const sql = readFileSync(
      new URL('../../database/migrations/0051_m43_platform_gaps.sql', import.meta.url),
      'utf8',
    );
    const block = /DO \$do\$[\s\S]*?\$do\$;/.exec(sql)?.[0];
    expect(block).toBeTruthy();
    await c.query('begin');
    try {
      const org = await c.query(
        `insert into organizations (name) values ('Gaps Test') returning id`,
      );
      const inst = await c.query(
        `insert into institutions (slug, legal_name, type, status, organization_id)
         values ('gaps-' || substr(md5(random()::text), 1, 8), 'Gaps Test', 'school', 'active', $1) returning id`,
        [org.rows[0].id],
      );
      const id = inst.rows[0].id;
      await c.query(`select set_config('app.tenant_id', $1, true)`, [id]);
      for (const key of [
        'owner',
        'institute_admin',
        'administrator',
        'campus_admin',
        'principal',
        'teacher',
      ]) {
        await c.query(`insert into roles (institution_id, key, name) values ($1, $2, $2)`, [
          id,
          key,
        ]);
      }
      await c.query(block as string);
      await c.query(`select set_config('app.tenant_id', $1, true)`, [id]);
      const { rows } = await c.query(
        `select r.key, array_agg(p.permission_key order by p.permission_key) as perms
         from roles r join role_permissions p on p.role_id = r.id and p.institution_id = r.institution_id
         where r.institution_id = $1 group by r.key order by r.key`,
        [id],
      );
      const all = ['integrations:manage', 'letters:issue', 'letters:manage'];
      const letters = ['letters:issue', 'letters:manage'];
      expect(rows).toEqual([
        { key: 'administrator', perms: letters },
        { key: 'campus_admin', perms: letters },
        { key: 'institute_admin', perms: all },
        { key: 'owner', perms: all },
        { key: 'principal', perms: ['letters:issue'] },
      ]);
    } finally {
      await c.query('rollback');
    }
  });

  it('api_key_resolve finds a live key by hash across tenants, and nothing else', async () => {
    const s = await school();
    try {
      await c.query('begin');
      await s.tenant();
      await c.query(
        `insert into api_keys (institution_id, label, key_hash, prefix, created_by)
         values ($1, 'live', 'gaps-live', 'edk_live', gen_random_uuid()),
                ($1, 'gone', 'gaps-gone', 'edk_gone', gen_random_uuid())`,
        [s.id],
      );
      await c.query(`update api_keys set revoked_at = now() where key_hash = 'gaps-gone'`);
      await c.query('commit');
      // No tenant is set on this connection: the application cannot read the table directly...
      expect((await rt.query('select 1 from api_keys')).rowCount).toBe(0);
      // ...but the function resolves a live key, stamps last_used_at, and refuses revoked or unknown ones.
      const hit = await rt.query('select * from api_key_resolve($1)', ['gaps-live']);
      expect(hit.rows).toEqual([
        { o_institution_id: s.id, o_key_id: expect.any(String), o_created_by: expect.any(String) },
      ]);
      expect((await rt.query('select * from api_key_resolve($1)', ['gaps-gone'])).rowCount).toBe(0);
      expect((await rt.query('select * from api_key_resolve($1)', ['nope'])).rowCount).toBe(0);
      await c.query('begin');
      await s.tenant();
      const used = await c.query(`select key_hash from api_keys where last_used_at is not null`);
      await c.query('commit');
      expect(used.rows).toEqual([{ key_hash: 'gaps-live' }]);
    } finally {
      await s.drop();
    }
  });

  it('webhook_due_institutions lists schools with pending deliveries that are due', async () => {
    const s = await school();
    try {
      await c.query('begin');
      await s.tenant();
      const creator = (await c.query('select gen_random_uuid() as u')).rows[0].u;
      const ep = await c.query(
        `insert into webhook_endpoints (institution_id, url, events, secret_sealed, created_by)
         values ($1, 'https://example.test/hook', '{student.created}', 'sealed', $2) returning id`,
        [s.id, creator],
      );
      await c.query(
        `insert into webhook_deliveries (institution_id, endpoint_id, event, payload, next_attempt_at)
         values ($1, $2, 'student.created', '{}', now() + interval '1 hour')`,
        [s.id, ep.rows[0].id],
      );
      await c.query('commit');
      const ids = async () =>
        (await rt.query('select * from webhook_due_institutions()')).rows.map(
          (r) => r.o_institution_id,
        );
      expect(await ids()).not.toContain(s.id); // not due yet
      await c.query('begin');
      await s.tenant();
      await c.query(
        `update webhook_deliveries set next_attempt_at = now() where institution_id = $1`,
        [s.id],
      );
      await c.query('commit');
      const due = (await rt.query('select * from webhook_due_institutions()')).rows.find(
        (r) => r.o_institution_id === s.id,
      );
      expect(due).toEqual({ o_institution_id: s.id, o_actor: creator });
    } finally {
      await s.drop();
    }
  });
});
