import { fmtDate } from '../../lib/format';
import type { Field } from './kit';
import { Card } from './ui';

/** A school-defined field (from GET /custom-fields). */
export interface Def {
  key: string;
  label: string;
  type: 'text' | 'number' | 'date' | 'boolean' | 'choice';
  options: string[];
  required: boolean;
  /** What the type allows (backend FieldSettings); only its own type's keys are stored. */
  settings?: {
    min?: string | number;
    max?: string | number;
    decimals?: number;
    unit?: string;
    maxLength?: number;
    multiline?: boolean;
    default?: string | boolean;
  };
}

/** What an answer must be, in words: under the field, and in the list of fields. */
export function rules(d: Pick<Def, 'type' | 'settings'>): string {
  const { min, max, decimals, maxLength, multiline } = d.settings ?? {};
  const say = (v: string | number) => (d.type === 'date' ? fmtDate(String(v)) : String(v));
  const range =
    min !== undefined && max !== undefined
      ? `Between ${say(min)} and ${say(max)}`
      : min !== undefined
        ? `${say(min)} or ${d.type === 'date' ? 'later' : 'more'}`
        : max !== undefined
          ? `${say(max)} or ${d.type === 'date' ? 'earlier' : 'less'}`
          : '';
  const places =
    decimals === undefined
      ? ''
      : decimals === 0
        ? 'whole numbers'
        : `up to ${decimals} decimal place${decimals === 1 ? '' : 's'}`;
  const length = maxLength ? `At most ${maxLength} characters` : '';
  const text = [range, places, length, multiline ? 'several lines' : ''].filter(Boolean).join(', ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

const YES_NO = [
  { value: 'true', label: 'Yes' },
  { value: 'false', label: 'No' },
];

/**
 * Form fields for the school's own fields, named `custom.<key>` (DataForm sends them as `custom`).
 * `edit`: a form for someone already on file. The server never insists on a field that was added
 * after they were, so it is not marked required here either (it would block saving their phone).
 */
export function customFormFields(
  defs: Def[],
  values: Record<string, unknown> = {},
  { edit = false } = {},
): Field[] {
  return defs.map((d) => {
    const v = values[d.key];
    const set = d.settings ?? {};
    const base = {
      name: `custom.${d.key}`,
      label: set.unit ? `${d.label} (${set.unit})` : d.label,
      required: d.required && !edit,
      hint: rules(d) || undefined,
    };
    // A default fills in a new form only: it must never look like something on file.
    const saved = v === undefined || v === null ? '' : String(v);
    const text = saved === '' && !edit && set.default !== undefined ? String(set.default) : saved;
    switch (d.type) {
      case 'boolean':
        return { ...base, type: 'select', options: YES_NO, defaultValue: text };
      case 'choice': {
        const options = d.options.map((o) => ({ value: o, label: o }));
        // A saved value the list no longer has stays selectable, so saving the form keeps it.
        if (text && !d.options.includes(text))
          options.push({ value: text, label: `${text} (no longer offered)` });
        return { ...base, type: 'select', options, defaultValue: text };
      }
      case 'number':
        return {
          ...base,
          type: 'number',
          min: set.min === undefined ? undefined : Number(set.min),
          max: set.max === undefined ? undefined : Number(set.max),
          step: set.decimals === undefined ? 'any' : String(10 ** -set.decimals),
          defaultValue: text,
        };
      case 'date':
        return {
          ...base,
          type: 'date',
          minDate: set.min as string | undefined,
          maxDate: set.max as string | undefined,
          defaultValue: text,
        };
      default:
        return {
          ...base,
          type: set.multiline ? 'textarea' : 'text',
          maxLength: set.maxLength ?? 500,
          defaultValue: text,
        };
    }
  });
}

const show = (d: Def, v: unknown) =>
  d.type === 'boolean'
    ? v
      ? 'Yes'
      : 'No'
    : d.type === 'date'
      ? fmtDate(String(v))
      : d.settings?.unit
        ? `${v} ${d.settings.unit}`
        : String(v);

/** The values a person has for the school's fields, read-only. Nothing at all when there are none. */
export function CustomValues({ defs, values }: { defs: Def[]; values: Record<string, unknown> }) {
  const set = defs.filter((d) => values[d.key] !== undefined && values[d.key] !== null);
  if (!set.length) return null;
  return (
    <Card title="More details">
      <ul className="todo">
        {set.map((d) => (
          <li key={d.key}>
            <span>
              {d.label}: <strong>{show(d, values[d.key])}</strong>
            </span>
          </li>
        ))}
      </ul>
    </Card>
  );
}
