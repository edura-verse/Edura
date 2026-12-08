import { and, asc, eq, isNull } from 'drizzle-orm';
import type { Tx } from '../../../platform/db/db.js';
import { invalid } from '../../../platform/errors/app-error.js';
import { customFields } from '../infrastructure/schema.js';

export type FieldType = 'text' | 'number' | 'date' | 'boolean' | 'choice';
export interface CustomField {
  id: string;
  audience: 'student' | 'staff';
  key: string;
  label: string;
  type: FieldType;
  options: string[];
  required: boolean;
  position: number;
  archivedAt: string | null;
}
export const MAX_FIELDS = 30;
type Value = string | number | boolean;

/** Lower snake case, a-z0-9_, at most 40, starting with a letter. */
export function keyFromLabel(label: string): string {
  const k = label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
  return /^[a-z]/.test(k) ? k : `f_${k}`.slice(0, 40);
}

const bad = (key: string, message: string) => invalid(`custom.${key}`, message);

function one(f: CustomField, v: unknown): Value {
  switch (f.type) {
    case 'text': {
      const s = String(v).trim();
      if (s.length > 500) throw bad(f.key, 'at most 500 characters');
      return s;
    }
    case 'number': {
      const n = typeof v === 'number' ? v : Number(String(v).trim());
      if (!Number.isFinite(n)) throw bad(f.key, 'must be a number');
      return n;
    }
    case 'date': {
      const s = String(v);
      const d = new Date(`${s}T00:00:00Z`);
      if (
        !/^\d{4}-\d{2}-\d{2}$/.test(s) ||
        Number.isNaN(d.getTime()) ||
        d.toISOString().slice(0, 10) !== s
      )
        throw bad(f.key, 'must be a date (YYYY-MM-DD)');
      return s;
    }
    case 'boolean':
      if (typeof v === 'boolean') return v;
      if (v === 'true' || v === 'false') return v === 'true';
      throw bad(f.key, 'must be yes or no');
    case 'choice': {
      const s = String(v);
      if (!f.options.includes(s)) throw bad(f.key, `must be one of: ${f.options.join(', ')}`);
      return s;
    }
  }
}

/**
 * Merges `input` over `before`, checking only the keys in `input` that changed (old values that are
 * no longer valid stay untouched). Pass ALL the audience's fields, archived ones included, so archived keys
 * are refused on write but kept on read. A blank value deletes the key.
 */
export function cleanCustom(
  fields: CustomField[],
  before: Record<string, unknown>,
  input: Record<string, unknown>,
  opts: { enforceRequired: boolean },
): Record<string, Value> {
  const byKey = new Map(fields.map((f) => [f.key, f]));
  const out: Record<string, Value> = { ...(before as Record<string, Value>) };
  for (const [key, v] of Object.entries(input)) {
    // Blank (empty or spaces only) deletes the key.
    const blank = v === null || v === undefined || (typeof v === 'string' && v.trim() === '');
    // A form sends every field back: a value that did not change is kept even if the field's
    // choices have since moved on.
    if (!blank && Object.hasOwn(before, key) && String(before[key]) === String(v)) continue;
    const f = byKey.get(key);
    if (!f || f.archivedAt) throw bad(key, 'unknown field');
    if (blank) delete out[key];
    else out[key] = one(f, v);
  }
  if (opts.enforceRequired)
    for (const f of fields)
      if (f.required && !f.archivedAt && out[f.key] === undefined) throw bad(f.key, 'is required');
  return out;
}

export async function loadFields(
  tx: Tx,
  audience: 'student' | 'staff',
  all = false,
): Promise<CustomField[]> {
  const rows = await tx
    .select()
    .from(customFields)
    .where(
      and(eq(customFields.audience, audience), all ? undefined : isNull(customFields.archivedAt)),
    )
    .orderBy(asc(customFields.position), asc(customFields.label));
  return rows.map((r) => ({
    id: r.id,
    audience: r.audience as CustomField['audience'],
    key: r.key,
    label: r.label,
    type: r.type as FieldType,
    options: r.options,
    required: r.required,
    position: r.position,
    archivedAt: r.archivedAt?.toISOString() ?? null,
  }));
}
