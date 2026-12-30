import { and, asc, eq, isNull } from 'drizzle-orm';
import type { Tx } from '../../../platform/db/db.js';
import { invalid } from '../../../platform/errors/app-error.js';
import { customFields } from '../infrastructure/schema.js';

export type FieldType = 'text' | 'number' | 'date' | 'boolean' | 'choice';
/** What a field's type allows. Only the keys of its own type are ever stored. */
export interface FieldSettings {
  /** A date (YYYY-MM-DD) for a date field, a number for a number field. */
  min?: string | number;
  max?: string | number;
  /** Number: how many places after the point (0 = whole numbers). */
  decimals?: number;
  /** Number: shown after the label, e.g. "kg". */
  unit?: string;
  /** Text: the longest answer. */
  maxLength?: number;
  multiline?: boolean;
  /** Filled in on a new form (date, yes/no). */
  default?: string | boolean;
}
const SETTINGS: Record<FieldType, (keyof FieldSettings)[]> = {
  text: ['maxLength', 'multiline'],
  number: ['min', 'max', 'decimals', 'unit'],
  date: ['min', 'max', 'default'],
  boolean: ['default'],
  choice: [],
};
export const TEXT_MAX = 500;

const isDate = (s: unknown): s is string => {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};

/** The settings to store for a field of `type`, or a 400 naming the one that is wrong. */
export function cleanSettings(type: FieldType, input: Record<string, unknown>): FieldSettings {
  const out: Record<string, unknown> = {};
  const wrong = (key: string, message: string) => invalid(`settings.${key}`, message);
  for (const [key, v] of Object.entries(input)) {
    if (v === undefined || v === null || v === '' || v === false) {
      // "No" is a real default for a yes/no field; anywhere else blank means "not set".
      if (!(v === false && type === 'boolean' && key === 'default')) continue;
    }
    if (!SETTINGS[type].includes(key as keyof FieldSettings))
      throw wrong(key, `does not apply to a ${type === 'boolean' ? 'yes/no' : type} field`);
    if (type === 'date') {
      if (!isDate(v)) throw wrong(key, 'must be a date (YYYY-MM-DD)');
      out[key] = v;
    } else if (key === 'min' || key === 'max') {
      if (typeof v !== 'number' || !Number.isFinite(v)) throw wrong(key, 'must be a number');
      out[key] = v;
    } else if (key === 'decimals' || key === 'maxLength') {
      const [low, high] = key === 'decimals' ? [0, 4] : [1, TEXT_MAX];
      if (!Number.isInteger(v) || (v as number) < low || (v as number) > high)
        throw wrong(key, `must be a whole number from ${low} to ${high}`);
      out[key] = v;
    } else if (key === 'unit') {
      if (typeof v !== 'string' || v.trim().length > 20) throw wrong(key, 'at most 20 characters');
      out[key] = v.trim();
    } else if (key === 'multiline') {
      out[key] = Boolean(v);
    } else {
      if (typeof v !== 'boolean') throw wrong(key, 'must be yes or no');
      out[key] = v;
    }
  }
  const s = out as FieldSettings;
  if (s.min !== undefined && s.max !== undefined && s.min > s.max)
    throw wrong('max', 'must not be below the minimum');
  if (type === 'date' && typeof s.default === 'string') {
    if ((s.min && s.default < s.min) || (s.max && s.default > s.max))
      throw wrong('default', 'must be inside the allowed range');
  }
  return s;
}

export interface CustomField {
  id: string;
  audience: 'student' | 'staff';
  key: string;
  label: string;
  type: FieldType;
  options: string[];
  settings: FieldSettings;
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
      const most = f.settings?.maxLength ?? TEXT_MAX;
      if (s.length > most) throw bad(f.key, `at most ${most} characters`);
      return s;
    }
    case 'number': {
      const n = typeof v === 'number' ? v : Number(String(v).trim());
      if (!Number.isFinite(n)) throw bad(f.key, 'must be a number');
      const { min, max, decimals } = f.settings ?? {};
      if (min !== undefined && n < Number(min)) throw bad(f.key, `must be at least ${min}`);
      if (max !== undefined && n > Number(max)) throw bad(f.key, `must be at most ${max}`);
      if (decimals !== undefined && Number(n.toFixed(decimals)) !== n)
        throw bad(
          f.key,
          decimals === 0 ? 'must be a whole number' : `at most ${decimals} decimal places`,
        );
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
      const { min, max } = f.settings ?? {};
      if (min !== undefined && s < String(min)) throw bad(f.key, `must be on or after ${min}`);
      if (max !== undefined && s > String(max)) throw bad(f.key, `must be on or before ${max}`);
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
    settings: (r.settings ?? {}) as FieldSettings,
    required: r.required,
    position: r.position,
    archivedAt: r.archivedAt?.toISOString() ?? null,
  }));
}
