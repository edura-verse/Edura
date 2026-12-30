'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { fieldProblems, messageFor, send } from '../../../../lib/client';
import { DateInput } from '../../../date-input';
import { customFormFields, type Def } from '../../custom-values';
import { FieldInput } from '../../kit';

const TYPES: [Def['type'], string][] = [
  ['text', 'Text'],
  ['number', 'Number'],
  ['date', 'Date'],
  ['boolean', 'Yes / No'],
  ['choice', 'Choice from a list'],
];
const EMPTY = {
  label: '',
  choices: '',
  maxLength: '',
  multiline: false,
  min: '',
  max: '',
  decimals: '',
  unit: '',
  default: '',
  required: false,
};
type Draft = typeof EMPTY;

const lines = (t: string) =>
  t
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

/** Only the settings the chosen type has, and only the ones filled in. */
export function settingsFor(type: Def['type'], d: Draft): NonNullable<Def['settings']> {
  const out: Record<string, unknown> = {};
  const put = (key: string, value: string, as: (v: string) => unknown = (v) => v) => {
    if (value.trim() !== '') out[key] = as(value.trim());
  };
  if (type === 'text') {
    put('maxLength', d.maxLength, Number);
    if (d.multiline) out.multiline = true;
  } else if (type === 'number') {
    put('min', d.min, Number);
    put('max', d.max, Number);
    put('decimals', d.decimals, Number);
    put('unit', d.unit);
  } else if (type === 'date') {
    put('min', d.min);
    put('max', d.max);
    put('default', d.default);
  } else if (type === 'boolean') {
    put('default', d.default, (v) => v === 'true');
  }
  return out;
}

/** "Add a field": shows only what the chosen type needs, and how the field will look. */
export function AddField({ audience }: { audience: 'student' | 'staff' }) {
  const router = useRouter();
  const [type, setType] = useState<Def['type']>('text');
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => {
    setDraft((d) => ({ ...d, [key]: value }));
    setMsg(null);
  };
  const settings = settingsFor(type, draft);
  const options = lines(draft.choices);
  const preview = customFormFields([
    {
      key: 'preview',
      label: draft.label.trim() || 'Field name',
      type,
      options,
      required: draft.required,
      settings,
    },
  ])[0];

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (type === 'choice' && options.length < 2) {
      setMsg({ ok: false, text: 'Choices: write at least two, one on each line.' });
      return;
    }
    setBusy(true);
    setMsg(null);
    const res = await send('POST', '/custom-fields', {
      audience,
      label: draft.label,
      type,
      options: type === 'choice' ? options : [],
      required: draft.required,
      settings,
    });
    setBusy(false);
    if (res.ok) {
      setDraft(EMPTY);
      setType('text');
      setMsg({ ok: true, text: 'Field added.' });
      router.refresh();
    } else
      setMsg({
        ok: false,
        text:
          fieldProblems(res.data, {
            label: 'Name',
            options: 'Choices',
            'settings.min': type === 'date' ? 'Earliest' : 'Smallest',
            'settings.max': type === 'date' ? 'Latest' : 'Largest',
            'settings.decimals': 'Decimal places',
            'settings.unit': 'Unit',
            'settings.maxLength': 'Longest answer',
            'settings.default': 'Filled in by default',
          }) ?? messageFor(res.data.code),
      });
  }

  const box = (
    key: 'min' | 'max' | 'decimals' | 'maxLength',
    label: string,
    attrs: { min?: number; max?: number; step?: string } = {},
  ) => (
    <label>
      {label} <span className="hint">(optional)</span>
      <input
        type="number"
        step="any"
        {...attrs}
        value={draft[key]}
        onChange={(e) => set(key, e.target.value)}
      />
    </label>
  );
  const day = (key: 'min' | 'max' | 'default', label: string) => (
    // biome-ignore lint/a11y/noLabelWithoutControl: the date picker inside is the control
    <label>
      {label} <span className="hint">(optional)</span>
      <DateInput value={draft[key]} onChange={(v) => set(key, v)} />
    </label>
  );

  return (
    <form className="form card card-body" onSubmit={onSubmit}>
      <label>
        Name
        <input
          required
          maxLength={60}
          value={draft.label}
          onChange={(e) => set('label', e.target.value)}
        />
      </label>
      <label>
        Type
        <select
          value={type}
          onChange={(e) => {
            setType(e.target.value as Def['type']);
            // What one type was told means nothing to the next.
            setDraft((d) => ({ ...EMPTY, label: d.label, required: d.required }));
            setMsg(null);
          }}
        >
          {TYPES.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {type === 'choice' && (
        <label>
          Choices
          <textarea
            rows={4}
            required
            maxLength={3000}
            value={draft.choices}
            onChange={(e) => set('choices', e.target.value)}
          />
          <span className="hint">One on each line, at least two.</span>
        </label>
      )}
      {type === 'number' && (
        <div className="grid-2">
          {box('min', 'Smallest')}
          {box('max', 'Largest')}
          {box('decimals', 'Decimal places', { min: 0, max: 4, step: '1' })}
          <label>
            Unit <span className="hint">(optional)</span>
            <input
              maxLength={20}
              placeholder="cm"
              value={draft.unit}
              onChange={(e) => set('unit', e.target.value)}
            />
          </label>
        </div>
      )}
      {type === 'text' && (
        <>
          {box('maxLength', 'Longest answer (characters)', { min: 1, max: 500, step: '1' })}
          <label className="check">
            <input
              type="checkbox"
              className="switch"
              checked={draft.multiline}
              onChange={(e) => set('multiline', e.target.checked)}
            />
            <span>More than one line</span>
          </label>
        </>
      )}
      {type === 'date' && (
        <div className="grid-2">
          {day('min', 'Earliest')}
          {day('max', 'Latest')}
          {day('default', 'Filled in by default')}
        </div>
      )}
      {type === 'boolean' && (
        <label>
          Answer by default
          <select value={draft.default} onChange={(e) => set('default', e.target.value)}>
            <option value="">No answer</option>
            <option value="true">Yes</option>
            <option value="false">No</option>
          </select>
        </label>
      )}
      <label className="check">
        <input
          type="checkbox"
          className="switch"
          checked={draft.required}
          onChange={(e) => set('required', e.target.checked)}
        />
        <span>Must be filled in</span>
      </label>
      {/* Disabled, so nothing in the preview is sent or checked with this form. */}
      <fieldset className="choice field-preview" disabled>
        <legend>How it will look</legend>
        {preview && <FieldInput key={JSON.stringify(preview)} fd={preview} />}
      </fieldset>
      {msg && (
        <p role={msg.ok ? 'status' : 'alert'} className={msg.ok ? 'notice-ok' : 'alert'}>
          {msg.text}
        </p>
      )}
      <div className="row">
        <button type="submit" className="btn" disabled={busy}>
          {busy ? 'Saving…' : 'Add field'}
        </button>
      </div>
    </form>
  );
}
