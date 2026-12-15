import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { invalid } from '../errors/app-error.js';

/**
 * One way to page, sort, filter and export every list endpoint (spec 4.7), so the web Table kit and
 * the phone app can talk to any list the same way.
 *
 *   GET /things?page=2&pageSize=25&sort=-createdAt,name&q=ali&status=open&format=csv
 *
 * Response (see `envelope`): { items, page, pageSize, total, totalPages }. With `format=csv|xlsx`
 * the list endpoint returns a file of every matching row (up to `exportMax`) instead of a page.
 */
export interface ListSpec {
  /** Public sort key -> SQL expression. Code constants only: they are inlined into the query. */
  sorts: Record<string, string>;
  /** Public keys with an optional leading "-" for descending, e.g. '-createdAt'. */
  defaultSort: string;
  /** SQL expression added last, so equal rows always page in the same order (e.g. 't.id'). */
  tiebreak?: string;
  defaultPageSize?: number;
  maxPageSize?: number;
  /** Most rows one export holds. */
  exportMax?: number;
  /** Extra filters: query-string name -> zod type, e.g. { status: z.enum(['open','closed']).optional() }. */
  filters?: Record<string, z.ZodType>;
}

export interface ListParams<F extends Record<string, unknown> = Record<string, unknown>> {
  page: number;
  pageSize: number;
  /** Rows to skip / take. For an export: 0 and exportMax. */
  offset: number;
  limit: number;
  sort: { key: string; dir: 'asc' | 'desc' }[];
  /** Free-text search the endpoint applies to its own columns (see `containsPattern`). */
  q?: string;
  format?: 'csv' | 'xlsx';
  filters: F;
}

const EXPORT_MAX = 10_000;

export function parseList<F extends Record<string, unknown> = Record<string, unknown>>(
  raw: unknown,
  spec: ListSpec,
): ListParams<F> {
  const maxSize = spec.maxPageSize ?? 100;
  const base = z
    .object({
      page: z.coerce.number().int().min(1).max(100_000).default(1),
      pageSize: z.coerce
        .number()
        .int()
        .min(1)
        .max(maxSize)
        .default(spec.defaultPageSize ?? 25),
      sort: z.string().max(200).optional(),
      q: z
        .string()
        .trim()
        .max(100)
        .optional()
        .transform((v) => v || undefined),
      format: z.enum(['csv', 'xlsx']).optional(),
    })
    .extend(spec.filters ?? {});
  const parsed = base.safeParse(raw ?? {});
  if (!parsed.success)
    throw invalid(parsed.error.issues[0]?.path.join('.') ?? 'query', 'is not valid');
  const { page, pageSize, sort, q, format, ...filters } = parsed.data as Record<string, unknown> & {
    page: number;
    pageSize: number;
    sort?: string;
    q?: string;
    format?: 'csv' | 'xlsx';
  };
  const keys = (sort ?? spec.defaultSort).split(',').filter(Boolean);
  if (keys.length > 3) throw invalid('sort', 'at most 3 sort keys');
  const order = keys.map((k) => {
    const dir = k.startsWith('-') ? ('desc' as const) : ('asc' as const);
    const key = k.replace(/^[-+]/, '');
    // Object.hasOwn: a key like "constructor" must not match an inherited property.
    if (!Object.hasOwn(spec.sorts, key)) throw invalid('sort', `cannot sort by "${key}"`);
    return { key, dir };
  });
  const exporting = format !== undefined;
  return {
    page: exporting ? 1 : page,
    pageSize: exporting ? (spec.exportMax ?? EXPORT_MAX) : pageSize,
    offset: exporting ? 0 : (page - 1) * pageSize,
    limit: exporting ? (spec.exportMax ?? EXPORT_MAX) : pageSize,
    sort: order,
    q,
    format,
    filters: filters as F,
  };
}

/** `order by` list for the parsed sort (without the keyword), ending in the tiebreak. */
export function orderBy(p: ListParams, spec: ListSpec) {
  const parts = p.sort.map((s) => `${spec.sorts[s.key]} ${s.dir}`);
  if (spec.tiebreak) parts.push(spec.tiebreak);
  return sql.raw(parts.join(', '));
}

/** `limit .. offset ..` for the parsed page. */
export const limitOffset = (p: ListParams) => sql`limit ${p.limit} offset ${p.offset}`;

/** "%text%" for ILIKE, with %, _ and \ typed by the person taken literally. */
export const containsPattern = (q: string) => `%${q.replace(/[\\%_]/g, '\\$&')}%`;

export interface Page<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export function envelope<T>(items: T[], total: number, p: ListParams): Page<T> {
  return {
    items,
    page: p.page,
    pageSize: p.pageSize,
    total,
    totalPages: Math.max(1, Math.ceil(total / p.pageSize)),
  };
}
