import type { z } from 'zod';
import type { Db, TenantContext, Tx } from '../db/db.js';

export interface JobInfo<P = unknown> {
  id: string;
  kind: string;
  payload: P;
  /** 1 on the first try. */
  attempt: number;
  maxAttempts: number;
  idempotencyKey: string | null;
  institutionId: string;
  campusId: string | null;
  /** Who enqueued it; null for scheduled jobs. */
  actorUserId: string | null;
}

export interface JobContext<P = unknown> {
  job: JobInfo<P>;
  db: Db;
  /** The tenant this job runs for: every campus visible, the enqueuer as actor. RLS applies. */
  tenant: TenantContext;
  /** Runs `fn` in one transaction of that tenant. Do the database work here, not around the whole handler. */
  run<T>(fn: (tx: Tx) => Promise<T>): Promise<T>;
  /** Fires when the handler's time budget is over. Pass it to fetch() and similar. */
  signal: AbortSignal;
  /** A long handler calls this now and then so its lease is not taken over by another worker. */
  heartbeat(): Promise<void>;
}

/** Throw this to skip the remaining retries: the job goes straight to dead. */
export class PermanentJobError extends Error {}

export type JobHandler<P = unknown> = (ctx: JobContext<P>) => Promise<void>;

export interface JobOptions<P = unknown> {
  /** Shown on the Background Tasks page. Default: the kind. */
  title?: string;
  /** Validates the payload when the job is enqueued and again when it runs. */
  payload?: z.ZodType<P>;
  /** Attempts in total (default 6: the first try plus the five retries of the backoff). 1 to 10. */
  maxAttempts?: number;
  /** One job per institution per period is enqueued by the worker (idempotent, so two workers never double it). */
  schedule?: 'hourly' | 'daily';
  /** Time budget of one attempt (default 4 minutes, which is the lease). */
  timeoutMs?: number;
}

interface Registered {
  kind: string;
  handler: JobHandler<never>;
  options: JobOptions<never>;
}

const KIND_RE = /^[a-z][a-z0-9_.]{1,60}$/;
const handlers = new Map<string, Registered>();

/** Call at module load (modules/<name>/register.ts). Kinds are plain strings: `module.action`. */
export function registerJobHandler<P = unknown>(
  kind: string,
  handler: JobHandler<P>,
  options: JobOptions<P> = {},
): void {
  if (!KIND_RE.test(kind)) throw new Error(`job kind "${kind}" must look like "module.action"`);
  const max = options.maxAttempts;
  if (max !== undefined && !(Number.isInteger(max) && max >= 1 && max <= 10))
    throw new Error(`job kind "${kind}": maxAttempts must be 1 to 10`);
  const have = handlers.get(kind);
  if (have?.handler === (handler as unknown)) return; // the same module imported twice
  if (have) throw new Error(`job kind "${kind}" is already registered`);
  handlers.set(kind, {
    kind,
    handler: handler as JobHandler<never>,
    options: options as JobOptions<never>,
  });
}

export const jobHandler = (kind: string) => handlers.get(kind);
export const jobKinds = () => [...handlers.values()];
/** Tests only: start from an empty registry. */
export const clearJobHandlers = (): void => handlers.clear();
