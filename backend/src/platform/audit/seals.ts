import { createHash } from 'node:crypto';
import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Env } from '../config/env.js';
import { ENV } from '../config/tokens.js';
import { ALL_CAMPUSES, Db, type Tx } from '../db/db.js';

const DAY_MS = 86_400_000;
/**
 * A day is sealed six hours after it ends: `audit_log.at` is the transaction's start time, so a long
 * transaction (an import, a job) can still add rows to a day after midnight.
 */
const SETTLE_MS = 6 * 3_600_000;
const EVERY_MS = 3_600_000;
const VERIFY_DAYS = 30;
const GENESIS = '0'.repeat(64);

type DayBody = { day: string; n: number; body: string };
type Seal = { day: string; rowCount: number; prevHash: string; hash: string };

const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const nextDay = (day: string) => dayOf(Date.parse(day) + DAY_MS);

export const sealHash = (prev: string, body: string) =>
  createHash('sha256').update(`${prev}\n${body}`).digest('hex');

/**
 * Tamper evidence for the audit log (security spec, Layer 3). The log is already append-only for
 * the app's own database roles; this covers a compromised database owner. Each day with audit rows
 * gets, per organization, `hash = sha256(prev_hash ‖ that day's rows)`, chained to the previous
 * sealed day and logged (Axiom keeps the off-box copy). `verify` recomputes the last 30 days.
 *
 * Runs in the API under each organization's own tenant context, not the platform role: the API
 * process deliberately never holds that role (config/env.ts), and the portal process is not
 * deployed. The seals table is insert-only for both roles.
 * ponytail: no advisory lock while there is one API node.
 */
@Injectable()
export class AuditSeals implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('audit.seal');
  private timer?: NodeJS.Timeout;
  /** Test seam. */
  now: () => number = () => Date.now();

  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(ENV) private readonly env: Env,
  ) {}

  onModuleInit(): void {
    if (this.env.NODE_ENV === 'test') return; // tests seal and verify by hand
    let ticks = 0;
    this.timer = setInterval(() => {
      void this.sealDue().catch((e: Error) => this.log.error(`audit seal failed: ${e.message}`));
      // The chain is checked once a day (on the first tick, then every 24th), sealing or not.
      if (ticks++ % 24 === 0)
        void this.verify().catch((e: Error) => this.log.error(`audit verify failed: ${e.message}`));
    }, EVERY_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  private async eachOrg(fn: (tx: Tx, id: string) => Promise<void>): Promise<void> {
    const orgs = await this.db.global((tx) =>
      tx.execute(sql`select id from institutions order by id`),
    );
    for (const { id } of orgs.rows as { id: string }[]) {
      // One organization failing (a bad row, a timeout) must not stop the others.
      await this.db
        .withTenant({ tenantId: id, campus: ALL_CAMPUSES }, async (tx) => {
          await tx.execute(sql`set local time zone 'UTC'`);
          await fn(tx, id);
        })
        .catch((e: Error) => this.log.error(`audit seal skipped ${id}: ${e.message}`));
    }
  }

  /** Each day's rows in a fixed text form: the columns that tell what happened, in (at, id) order. */
  private async days(tx: Tx, from: string, to: string): Promise<DayBody[]> {
    const r = await tx.execute(sql`
      select to_char(at, 'YYYY-MM-DD') as day, count(*)::int as n,
             string_agg(json_build_array(id, campus_id, actor_user_id, action, entity_type,
               entity_id, meta, request_id, at)::text, E'\n' order by at, id) as body
      from audit_log
      where at >= ${from}::date and at < ${to}::date
      group by 1 order by 1`);
    return r.rows as DayBody[];
  }

  /** Seals every finished day not yet sealed. Returns how many seals were written. */
  async sealDue(): Promise<number> {
    // Days before `end` are over by at least SETTLE_MS.
    const end = nextDay(dayOf(this.now() - SETTLE_MS - DAY_MS));
    let written = 0;
    await this.eachOrg(async (tx, id) => {
      const [last] = (
        await tx.execute(
          sql`select day::text as day, hash from audit_seals order by day desc limit 1`,
        )
      ).rows as { day: string; hash: string }[];
      const from = last ? nextDay(last.day) : '1970-01-01';
      if (from >= end) return;
      let prev = last?.hash ?? GENESIS;
      for (const d of await this.days(tx, from, end)) {
        const hash = sealHash(prev, d.body);
        await tx.execute(sql`
          insert into audit_seals (institution_id, day, row_count, prev_hash, hash)
          values (${id}, ${d.day}::date, ${d.n}, ${prev}, ${hash})
          on conflict do nothing`);
        this.log.log(
          `audit.seal institution=${id} day=${d.day} rows=${d.n} prev=${prev} hash=${hash}`,
        );
        prev = hash;
        written++;
      }
    });
    return written;
  }

  /**
   * Recomputes the last 30 days of every organization's chain. Any difference (an edited, removed
   * or added row, a broken link, or rows on a past day that has no seal) is logged as a
   * security.alert. Returns the problems found.
   */
  async verify(days = VERIFY_DAYS): Promise<string[]> {
    const from = dayOf(this.now() - days * DAY_MS);
    const problems: string[] = [];
    await this.eachOrg(async (tx, id) => {
      const seals = (
        await tx.execute(sql`
          select day::text as day, row_count as "rowCount", prev_hash as "prevHash", hash
          from audit_seals where day >= ${from}::date order by day`)
      ).rows as Seal[];
      const last = seals.at(-1);
      if (!last) return;
      const actual = new Map((await this.days(tx, from, nextDay(last.day))).map((d) => [d.day, d]));
      let prev: string | undefined;
      for (const s of seals) {
        const d = actual.get(s.day);
        actual.delete(s.day);
        if (prev !== undefined && s.prevHash !== prev)
          problems.push(`${id} ${s.day}: chain broken`);
        else if (!d || d.n !== s.rowCount || sealHash(s.prevHash, d.body) !== s.hash)
          problems.push(`${id} ${s.day}: rows changed`);
        prev = s.hash;
      }
      for (const day of actual.keys()) problems.push(`${id} ${day}: rows on a day with no seal`);
    });
    for (const p of problems) this.log.warn(`security.alert kind=audit_tamper ${p}`);
    return problems;
  }
}
