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

/** Runs `fn` in a transaction on the application's connection and always rolls it back. */
async function rolledBack<T>(fn: () => Promise<T>): Promise<T> {
  await rt.query('begin');
  try {
    return await fn();
  } finally {
    await rt.query('rollback');
  }
}

type School = Awaited<ReturnType<typeof school>>;

/** An endpoint (active or not) with one pending delivery due at the SQL time `due`, written as the school. */
async function hook(s: School, due: string, active = true) {
  await c.query('begin');
  await s.tenant();
  const creator: string = (await c.query('select gen_random_uuid() as u')).rows[0].u;
  const ep = await c.query(
    `insert into webhook_endpoints (institution_id, url, events, secret_sealed, created_by, active)
     values ($1, 'https://example.test/hook', '{student.created}', 'sealed', $2, $3) returning id`,
    [s.id, creator, active],
  );
  await c.query(
    `insert into webhook_deliveries (institution_id, endpoint_id, event, payload, next_attempt_at)
     values ($1, $2, 'student.created', '{}', ${due})`,
    [s.id, ep.rows[0].id],
  );
  await c.query('commit');
  return { creator, endpointId: ep.rows[0].id as string };
}

describe('migration 0051', () => {
  it('0058 switches the Free plan off: it stays for history but is never offered', async () => {
    const { rows } = await c.query(`select active from plans where key = 'free'`);
    expect(rows).toEqual([{ active: false }]);
  });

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

  it('api_key_resolve opens exactly the matching key to its owner role, and nothing else', async () => {
    const s = await school();
    try {
      await c.query('begin');
      await s.tenant();
      await c.query(
        `insert into api_keys (institution_id, label, key_hash, prefix, created_by, scopes)
         values ($1, 'live', 'gaps-live', 'edk_live', gen_random_uuid(), '{students}'),
                ($1, 'gone', 'gaps-gone', 'edk_gone', gen_random_uuid(), '{students}')`,
        [s.id],
      );
      await c.query(`update api_keys set revoked_at = now() where key_hash = 'gaps-gone'`);
      await c.query('commit');
      // No tenant is set on the application's connection: it cannot read the table directly...
      expect((await rt.query('select 1 from api_keys')).rowCount).toBe(0);
      // ...but the function resolves a live key, refuses a revoked one and an unknown one.
      const hit = await rt.query('select * from api_key_resolve($1)', ['gaps-live']);
      expect(hit.rows).toEqual([
        {
          o_institution_id: s.id,
          o_key_id: expect.any(String),
          o_created_by: expect.any(String),
          o_scopes: ['students'],
        },
      ]);
      expect((await rt.query('select * from api_key_resolve($1)', ['gaps-gone'])).rowCount).toBe(0);
      expect((await rt.query('select * from api_key_resolve($1)', ['nope'])).rowCount).toBe(0);
      // The function owner's hole is scoped: with no hash set it still sees no key, ...
      expect((await c.query('select 1 from api_keys')).rowCount).toBe(0);
      // ... with a hash set it sees only that row and cannot touch another, ...
      await c.query('begin');
      await c.query(`select set_config('app.api_key_hash', 'gaps-live', true)`);
      expect((await c.query('select key_hash from api_keys')).rows).toEqual([
        { key_hash: 'gaps-live' },
      ]);
      expect(
        (await c.query(`update api_keys set label = 'x' where key_hash = 'gaps-gone'`)).rowCount,
      ).toBe(0);
      await c.query('rollback');
      // ... and the function clears the setting when it is done.
      const left = await rolledBack(async () => {
        await rt.query('select * from api_key_resolve($1)', ['gaps-live']);
        return (await rt.query(`select current_setting('app.api_key_hash', true) as h`)).rows[0].h;
      });
      expect(left).toBe('');
      // last_used_at was stamped on the live key only.
      await c.query('begin');
      await s.tenant();
      const used = await c.query('select key_hash from api_keys where last_used_at is not null');
      await c.query('commit');
      expect(used.rows).toEqual([{ key_hash: 'gaps-live' }]);
    } finally {
      await s.drop();
    }
  });

  it('webhook_due_institutions lists due schools oldest first, active endpoints only, and keeps the tenant', async () => {
    // `recent` is created first, so ordering by id would put it first: the test needs due-time order.
    const [recent, old, inactive, later] = [
      await school(),
      await school(),
      await school(),
      await school(),
    ];
    try {
      const a = await hook(old, `now() - interval '2 hours'`);
      await hook(recent, `now() - interval '1 hour'`);
      await hook(inactive, `now() - interval '3 hours'`, false);
      await hook(later, `now() + interval '1 hour'`);
      // Neither webhook table has a cross-tenant door for the function owner any more.
      expect((await c.query('select 1 from webhook_endpoints')).rowCount).toBe(0);
      expect((await c.query('select 1 from webhook_deliveries')).rowCount).toBe(0);
      const mine = '00000000-0000-4000-8000-000000000001';
      const { rows, kept } = await rolledBack(async () => {
        await rt.query(`select set_config('app.tenant_id', $1, true)`, [mine]);
        const rows = (await rt.query('select * from webhook_due_institutions()')).rows;
        const kept = (await rt.query(`select current_setting('app.tenant_id', true) as t`)).rows[0]
          .t;
        return { rows, kept };
      });
      expect(kept).toBe(mine);
      const ours = rows.filter((r) =>
        [old, recent, inactive, later].some((s) => s.id === r.o_institution_id),
      );
      expect(ours).toEqual([
        { o_institution_id: old.id, o_actor: a.creator },
        { o_institution_id: recent.id, o_actor: expect.any(String) },
      ]);
    } finally {
      for (const s of [old, recent, inactive, later]) await s.drop();
    }
  });

  it("a delivery cannot point at another school's endpoint", async () => {
    const [a, b] = [await school(), await school()];
    try {
      const { endpointId } = await hook(a, 'now()');
      await c.query('begin');
      await b.tenant();
      await expect(
        c.query(
          `insert into webhook_deliveries (institution_id, endpoint_id, event, payload) values ($1, $2, 'e', '{}')`,
          [b.id, endpointId],
        ),
      ).rejects.toMatchObject({ code: '23503' });
      await c.query('rollback');
    } finally {
      await a.drop();
      await b.drop();
    }
  });
});
