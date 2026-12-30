import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Actor } from '../../../platform/authz/actor.js';
import { Db, type Tx } from '../../../platform/db/db.js';
import { TenantService } from '../../../platform/db/tenant-service.js';
import { AppError, invalid } from '../../../platform/errors/app-error.js';

export const POLICY_FILE_MAX = 2 * 1024 * 1024;

export interface PolicyReader {
  /** settings:manage: sees every policy and may add, replace and remove them. */
  manage: boolean;
  /** Role keys of the signed-in membership. */
  roles: string[];
}
export interface PolicyInput {
  title: string;
  body: string;
  /** Role keys that may read it; empty = all staff. */
  roles: string[];
}
type Row = {
  id: string;
  title: string;
  body: string;
  roles: string[];
  version: number;
  fileName: string | null;
  createdAt: string;
  previousId: string | null;
  shared: boolean;
};

const COLUMNS = sql`p.id, p.title, p.body, p.roles, p.version, p.file_name as "fileName",
  p.created_at::text as "createdAt", p.previous_id as "previousId",
  p.source_item_id is not null as shared`;
/** Only the newest version of each policy is current. */
const CURRENT = sql`not exists (select 1 from institute_policies n where n.previous_id = p.id)`;

const FAMILY = new Set(['student', 'guardian']);
const readable = (r: Row, who: PolicyReader) =>
  who.manage ||
  (r.roles.length
    ? r.roles.some((k) => who.roles.includes(k))
    : who.roles.some((k) => !FAMILY.has(k)));

/** An institute's policy documents: its own, and copies head office shared (QA round 2, issue 18). */
@Injectable()
export class PoliciesService extends TenantService {
  constructor(@Inject(Db) db: Db) {
    super(db);
  }

  private async current(tx: Tx): Promise<Row[]> {
    return (
      await tx.execute<Row>(
        sql`select ${COLUMNS} from institute_policies p where ${CURRENT} order by p.title, p.created_at`,
      )
    ).rows;
  }

  list(a: Actor, who: PolicyReader) {
    return this.tenant(a, async (tx) => ({
      manage: who.manage,
      /** The choices for "who can see it". */
      roles: who.manage
        ? (
            await tx.execute<{ key: string; name: string }>(
              sql`select key, name from roles order by name`,
            )
          ).rows
        : [],
      policies: (await this.current(tx)).filter((r) => readable(r, who)),
    }));
  }

  /** Every version of one policy, newest first. */
  history(a: Actor, id: string) {
    return this.tenant(a, async (tx) => this.chain(tx, id));
  }

  private async chain(tx: Tx, id: string): Promise<Row[]> {
    const rows = (
      await tx.execute<Row>(sql`
        with recursive older as (
          select * from institute_policies where id = ${id}
          union all
          select p.* from institute_policies p join older o on p.id = o.previous_id)
        select ${COLUMNS} from older p order by p.version desc`)
    ).rows;
    if (!rows.length) throw new AppError('RESOURCE_NOT_FOUND');
    return rows;
  }

  private async checkRoles(tx: Tx, keys: string[]) {
    if (!keys.length) return;
    const known = new Set(
      (await tx.execute<{ key: string }>(sql`select key from roles`)).rows.map((r) => r.key),
    );
    if (keys.some((k) => !known.has(k))) throw invalid('roles', 'choose roles from the list');
  }

  private async insert(
    tx: Tx,
    a: Actor,
    input: PolicyInput,
    previous: Row | null,
    keepFile: boolean,
  ) {
    const roles = sql`array(select jsonb_array_elements_text(${JSON.stringify(input.roles)}::jsonb))`;
    const from = keepFile && previous ? previous.id : null;
    const [made] = (
      await tx.execute<{ id: string }>(sql`
        insert into institute_policies
          (institution_id, title, body, roles, version, previous_id, created_by, file, file_name, file_type)
        select ${a.institutionId}, ${input.title}, ${input.body}, ${roles},
          ${(previous?.version ?? 0) + 1}, ${previous?.id ?? null}, ${a.userId}, o.file, o.file_name, o.file_type
        from (select 1) one left join institute_policies o on o.id = ${from}::uuid
        returning id`)
    ).rows;
    return made?.id as string;
  }

  add(a: Actor, input: PolicyInput) {
    return this.tenant(a, async (tx) => {
      await this.checkRoles(tx, input.roles);
      const id = await this.insert(tx, a, input, null, false);
      await this.audit(tx, a, 'policy.added', 'institute_policy', id, { title: input.title });
      return { id };
    });
  }

  /** A new version; the old one stays in the history, unchanged. */
  replace(a: Actor, id: string, input: PolicyInput, keepFile: boolean) {
    return this.tenant(a, async (tx) => {
      await this.checkRoles(tx, input.roles);
      const [previous] = (
        await tx.execute<Row>(
          sql`select ${COLUMNS} from institute_policies p where p.id = ${id} and ${CURRENT}`,
        )
      ).rows;
      if (!previous) throw new AppError('RESOURCE_NOT_FOUND');
      const made = await this.insert(tx, a, input, previous, keepFile);
      await this.audit(tx, a, 'policy.replaced', 'institute_policy', made, { title: input.title });
      return { id: made };
    });
  }

  /** Who can see it, without making a new version. */
  setRoles(a: Actor, id: string, roles: string[]) {
    return this.tenant(a, async (tx) => {
      await this.checkRoles(tx, roles);
      const r = await tx.execute<{ title: string }>(sql`
        update institute_policies set roles = array(select jsonb_array_elements_text(${JSON.stringify(roles)}::jsonb))
        where id = ${id} returning title`);
      if (!r.rows.length) throw new AppError('RESOURCE_NOT_FOUND');
      await this.audit(tx, a, 'policy.visibility', 'institute_policy', id, {
        title: r.rows[0]?.title,
      });
    });
  }

  /** Attaches the document to a version that has none yet (straight after adding it). */
  attach(a: Actor, id: string, file: Buffer, name: string, type: string) {
    return this.tenant(a, async (tx) => {
      const r = await tx.execute(sql`
        update institute_policies set file = ${file}, file_name = ${name}, file_type = ${type}
        where id = ${id} and file is null returning id`);
      if (!r.rows.length) throw new AppError('RESOURCE_NOT_FOUND');
    });
  }

  file(a: Actor, who: PolicyReader, id: string) {
    return this.tenant(a, async (tx) => {
      const [newest] = (
        await tx.execute<Row>(sql`select ${COLUMNS} from institute_policies p where p.id = ${id}`)
      ).rows;
      // Old versions are for whoever manages policies; everyone else reads the current one.
      const current = newest && (await this.current(tx)).some((r) => r.id === id);
      if (!newest || !readable(newest, who) || (!current && !who.manage))
        throw new AppError('RESOURCE_NOT_FOUND');
      const [f] = (
        await tx.execute<{ file: Buffer; name: string; type: string }>(sql`
          select file, file_name as name, file_type as type from institute_policies
          where id = ${id} and file is not null`)
      ).rows;
      if (!f) throw new AppError('RESOURCE_NOT_FOUND');
      return f;
    });
  }

  /** Removes the policy with all its versions. */
  remove(a: Actor, id: string) {
    return this.tenant(a, async (tx) => {
      const chain = await this.chain(tx, id);
      for (const v of chain)
        await tx.execute(sql`delete from institute_policies where id = ${v.id}`);
      await this.audit(tx, a, 'policy.deleted', 'institute_policy', id, { title: chain[0]?.title });
    });
  }
}
