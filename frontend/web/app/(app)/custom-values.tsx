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
}

const YES_NO = [
  { value: 'true', label: 'Yes' },
  { value: 'false', label: 'No' },
];

/** Form fields for the school's own fields, named `custom.<key>` (DataForm sends them as `custom`). */
export function customFormFields(defs: Def[], values: Record<string, unknown> = {}): Field[] {
  return defs.map((d) => {
    const v = values[d.key];
    const base = { name: `custom.${d.key}`, label: d.label, required: d.required };
    const text = v === undefined || v === null ? '' : String(v);
    switch (d.type) {
      case 'boolean':
        return { ...base, type: 'select', options: YES_NO, defaultValue: text };
      case 'choice':
        return {
          ...base,
          type: 'select',
          options: d.options.map((o) => ({ value: o, label: o })),
          defaultValue: text,
        };
      case 'number':
        return { ...base, type: 'number', step: 'any', defaultValue: text };
      case 'date':
        return { ...base, type: 'date', defaultValue: text };
      default:
        return { ...base, type: 'text', maxLength: 500, defaultValue: text };
    }
  });
}

const show = (d: Def, v: unknown) =>
  d.type === 'boolean' ? (v ? 'Yes' : 'No') : d.type === 'date' ? fmtDate(String(v)) : String(v);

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
