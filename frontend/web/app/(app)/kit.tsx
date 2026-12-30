'use client';

import { useRouter } from 'next/navigation';
import {
  createContext,
  type FormEvent,
  type ReactNode,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import { fieldProblems, messageFor, send } from '../../lib/client';
import { zonedToIso } from '../../lib/format';
import { type HintText, hintAttrs } from '../../lib/hints';
import { Combobox, type ComboOption } from '../combobox';
import { DateInput } from '../date-input';
import { DateTimeInput } from '../date-time-input';
import { TimeInput } from '../time-input';

export interface Field {
  name: string;
  label: string;
  type?:
    | 'text'
    | 'number'
    | 'date'
    | 'time'
    | 'email'
    | 'tel'
    | 'textarea'
    | 'select'
    | 'checkbox'
    | 'checks'
    | 'color'
    | 'datetime-local'
    /** A dropdown you type into; `searchmany` picks several. */
    | 'search'
    | 'searchmany';
  options?: ComboOption[];
  /** For `search`: asked before the saved value is changed. */
  confirmChange?: string;
  required?: boolean;
  hint?: string;
  placeholder?: string;
  min?: number;
  max?: number;
  maxLength?: number;
  step?: string;
  /** The first and last day a date field offers (YYYY-MM-DD). */
  minDate?: string;
  maxDate?: string;
  defaultValue?: string | number | boolean | string[];
  /** Rupees typed by the person, sent as paisa. */
  money?: boolean;
  /** A percentage typed by the person (12.5), sent as basis points (1250). os-s4 */
  percent?: boolean;
  /** A select whose value is sent as a number. */
  numeric?: boolean;
}

interface CampusOptions {
  /** At organization level (2+ campuses), the campuses an add form may put a new record in. */
  campuses: { id: string; name: string }[];
  /** Only the owner (super admin) may share a record with all campuses. */
  owner: boolean;
  /** Inside a campus: its name, shown on add forms so it is clear where a new record goes. */
  current?: string | null;
}
const CampusCtx = createContext<CampusOptions>({ campuses: [], owner: false });
export const CampusProvider = ({ children, ...value }: CampusOptions & { children: ReactNode }) => (
  <CampusCtx.Provider value={value}>{children}</CampusCtx.Provider>
);

/**
 * Which campus a new record goes in, asked only at organization level (inside a campus it is that
 * campus). `one`: the record belongs to exactly one campus (students, classes, courses, books...).
 * `shared`: the owner may also share it with every campus (subjects, fee structures, years...).
 * Sent as `campusId`; the backend checks the member may use that campus.
 */
export function CampusChoice({ kind }: { kind: 'one' | 'shared' }) {
  const { campuses, owner, current } = useContext(CampusCtx);
  if (campuses.length < 2)
    return current ? (
      <p className="hint">
        Campus: <strong>{current}</strong>
      </p>
    ) : null;
  const all = kind === 'shared' && owner;
  return (
    <label>
      Campus
      <select name="campusId" required={!all} defaultValue="">
        {!all ? (
          <option value="" disabled>
            Choose a campus
          </option>
        ) : (
          <option value="">All campuses</option>
        )}
        {campuses.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </select>
    </label>
  );
}

/**
 * One form for every "create / update something" screen. It builds the JSON body from the fields,
 * sends it to the backend (which validates again and enforces permissions), shows the backend's
 * error, and refreshes the page on success. Nothing is faked: success means the server accepted it.
 */
export function DataForm({
  endpoint,
  method = 'POST',
  fields,
  submit,
  extra,
  done = 'Saved.',
  goto,
  inline,
  reset = true,
  campus,
  hint,
  errors,
}: {
  endpoint: string;
  method?: 'POST' | 'PUT' | 'PATCH';
  /** This form's own wording for server error codes. */
  errors?: Record<string, string>;
  fields: Field[];
  submit: string;
  /** Fixed values added to the body (ids from the page). */
  extra?: Record<string, unknown>;
  done?: string;
  /** Navigate after success; `{id}` is replaced by the id the server returned. */
  goto?: string;
  inline?: boolean;
  reset?: boolean;
  /** Creates a campus record: ask which campus at organization level (see CampusChoice). */
  campus?: 'one' | 'shared';
  /** What the submit button does (lib/hints.ts). */
  hint?: HintText;
}) {
  const router = useRouter();
  const form = useRef<HTMLFormElement>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  // A message belongs to the save just made: it goes after a few seconds, on the next edit, and
  // when the pop-up around the form closes, so it never greets the next person to open it.
  useEffect(() => {
    const dialog = form.current?.closest('dialog');
    const clear = () => setMsg(null);
    dialog?.addEventListener('close', clear);
    return () => dialog?.removeEventListener('close', clear);
  }, []);
  useEffect(() => {
    if (!msg?.ok) return;
    const t = setTimeout(() => setMsg(null), 6000);
    return () => clearTimeout(t);
  }, [msg]);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    const f = new FormData(e.currentTarget);
    const body: Record<string, unknown> = { ...extra };
    const campusId = f.get('campusId');
    if (campusId) body.campusId = campusId;
    for (const fd of fields) {
      if (fd.type === 'checkbox') body[fd.name] = f.get(fd.name) === 'on';
      else if (fd.type === 'checks' || fd.type === 'searchmany')
        body[fd.name] = f.getAll(fd.name).map(String);
      else {
        const raw = String(f.get(fd.name) ?? '').trim();
        if (raw === '') {
          if (method === 'PATCH' || method === 'PUT') body[fd.name] = null;
          continue;
        }
        body[fd.name] =
          fd.type === 'datetime-local'
            ? zonedToIso(raw)
            : fd.type === 'number'
              ? fd.money || fd.percent
                ? Math.round(Number(raw) * 100)
                : Number(raw)
              : fd.numeric
                ? Number(raw)
                : raw;
      }
    }
    // School-defined fields are named `custom.<key>`; they travel as one `custom` object.
    for (const k of Object.keys(body)) {
      if (!k.startsWith('custom.')) continue;
      body.custom = { ...(body.custom as object), [k.slice(7)]: body[k] };
      delete body[k];
    }
    // `{name}` in the endpoint is filled from the form (and kept out of the JSON body).
    const path = endpoint.replace(/\{(\w+)\}/g, (_, k: string) => {
      const v = encodeURIComponent(String(body[k] ?? ''));
      delete body[k];
      return v;
    });
    const res = await send(method, path, body);
    setBusy(false);
    if (res.ok) {
      setMsg({ ok: true, text: done });
      if (reset && method === 'POST') form.current?.reset();
      // Lets a surrounding pop-up (ModalButton) close itself.
      form.current?.dispatchEvent(new CustomEvent('saved', { bubbles: true, detail: done }));
      if (goto) router.push(goto.replace('{id}', String(res.data.id ?? '')));
      else router.refresh();
    } else {
      const labels = Object.fromEntries(
        fields.map((fd) => [fd.name.replace(/^custom\./, ''), fd.label]),
      );
      setMsg({
        ok: false,
        text: fieldProblems(res.data, labels) ?? messageFor(res.data.code, errors),
      });
    }
  }

  return (
    <form
      ref={form}
      onSubmit={onSubmit}
      onInput={() => msg?.ok && setMsg(null)}
      className={inline ? 'form inline-form' : 'form card card-body'}
    >
      {campus && <CampusChoice kind={campus} />}
      {fields.map((fd) => (
        <FieldInput key={fd.name} fd={fd} />
      ))}
      {msg && (
        <p role={msg.ok ? 'status' : 'alert'} className={msg.ok ? 'notice-ok' : 'alert'}>
          {msg.text}
        </p>
      )}
      <div className="row">
        <button type="submit" className="btn" disabled={busy} {...hintAttrs(hint)}>
          {busy ? 'Saving…' : submit}
        </button>
      </div>
    </form>
  );
}

/** Ticks or clears every box of the checklist the button sits in (the boxes are uncontrolled). */
function tickAll(e: React.MouseEvent<HTMLButtonElement>, on: boolean) {
  for (const box of e.currentTarget
    .closest('fieldset')
    ?.querySelectorAll<HTMLInputElement>('input[type="checkbox"]') ?? [])
    box.checked = on;
}

export function FieldInput({ fd }: { fd: Field }) {
  const t = fd.type ?? 'text';
  const hint = fd.hint && <span className="hint">{fd.hint}</span>;
  if (t === 'checkbox')
    return (
      <label className="check">
        <input
          className="switch"
          type="checkbox"
          name={fd.name}
          defaultChecked={Boolean(fd.defaultValue)}
        />
        <span>{fd.label}</span>
        {hint}
      </label>
    );
  if (t === 'checks')
    return (
      <fieldset className="choice">
        <legend>{fd.label}</legend>
        {(fd.options ?? []).length > 1 && (
          <span className="row">
            <button type="button" className="btn secondary small" onClick={(e) => tickAll(e, true)}>
              Select all
            </button>
            <button
              type="button"
              className="btn secondary small"
              onClick={(e) => tickAll(e, false)}
            >
              Clear
            </button>
          </span>
        )}
        {(fd.options ?? []).map((o) => (
          <label key={o.value} className="check">
            <input
              type="checkbox"
              name={fd.name}
              value={o.value}
              defaultChecked={Array.isArray(fd.defaultValue) && fd.defaultValue.includes(o.value)}
            />
            <span>{o.label}</span>
          </label>
        ))}
        {hint}
      </fieldset>
    );
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: the control is one of the branches below
    <label>
      {fd.label}
      {!fd.required && <span className="hint"> (optional)</span>}
      {t === 'textarea' ? (
        <textarea
          name={fd.name}
          rows={3}
          required={fd.required}
          maxLength={fd.maxLength ?? 2000}
          placeholder={fd.placeholder}
          defaultValue={fd.defaultValue as string | undefined}
        />
      ) : t === 'date' ? (
        <DateInput
          name={fd.name}
          required={fd.required}
          placeholder={fd.placeholder}
          defaultValue={fd.defaultValue as string | undefined}
          min={fd.minDate}
          max={fd.maxDate}
        />
      ) : t === 'datetime-local' ? (
        <DateTimeInput
          name={fd.name}
          required={fd.required}
          defaultValue={fd.defaultValue as string | undefined}
          min={fd.minDate}
          max={fd.maxDate}
        />
      ) : t === 'search' || t === 'searchmany' ? (
        <Combobox
          name={fd.name}
          multiple={t === 'searchmany'}
          required={fd.required}
          options={fd.options ?? []}
          defaultValue={fd.defaultValue as string | string[] | undefined}
          placeholder={fd.placeholder}
          confirmChange={fd.confirmChange}
          aria-label={fd.label}
        />
      ) : t === 'time' ? (
        <TimeInput
          name={fd.name}
          required={fd.required}
          defaultValue={fd.defaultValue as string | undefined}
        />
      ) : t === 'select' ? (
        <select
          name={fd.name}
          required={fd.required}
          defaultValue={(fd.defaultValue as string | undefined) ?? ''}
        >
          <option value="">{fd.required ? 'Choose…' : '— none —'}</option>
          {(fd.options ?? []).map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      ) : (
        <input
          name={fd.name}
          type={t}
          required={fd.required}
          min={fd.min}
          max={fd.max}
          maxLength={fd.maxLength}
          step={fd.step ?? (fd.money ? '0.01' : undefined)}
          placeholder={fd.placeholder}
          defaultValue={fd.defaultValue as string | number | undefined}
        />
      )}
      {hint}
    </label>
  );
}

/** A single button that calls the backend (publish, delete, approve...) and refreshes the page. */
export function ActionButton({
  label,
  endpoint,
  method = 'POST',
  body,
  confirm,
  tone,
  redirectTo,
  hint,
}: {
  label: string;
  endpoint: string;
  method?: 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  confirm?: string;
  tone?: 'danger';
  /** Where to go on success, for an action that removes the page's own record. */
  redirectTo?: string;
  /** What the button does (lib/hints.ts). */
  hint?: HintText;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <>
      <button
        type="button"
        className={tone === 'danger' ? 'btn small secondary danger-text' : 'btn small secondary'}
        disabled={busy}
        {...hintAttrs(hint)}
        onClick={async () => {
          if (confirm && !window.confirm(confirm)) return;
          setBusy(true);
          setErr(null);
          const res = await send(method, endpoint, body ?? (method === 'POST' ? {} : undefined));
          setBusy(false);
          if (!res.ok) setErr(messageFor(res.data.code));
          else if (redirectTo) router.replace(redirectTo);
          else router.refresh();
        }}
      >
        {busy ? '…' : label}
      </button>
      {err && (
        <span role="alert" className="alert inline-alert">
          {err}
        </span>
      )}
    </>
  );
}
