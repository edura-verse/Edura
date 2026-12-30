'use client';

import { useEffect, useRef } from 'react';

const HOURS = Array.from({ length: 12 }, (_, i) => String(i + 1));
// ponytail: 5-minute steps cover school timings; switch to 1-minute if someone needs 8:03.
const MINUTES = Array.from({ length: 12 }, (_, i) => String(i * 5).padStart(2, '0'));

/** "HH:MM" (24 h) to the parts shown in the dropdowns. */
function parts(v: string) {
  const [hh, mm] = v.split(':').map(Number);
  if (!v || !Number.isInteger(hh) || !Number.isInteger(mm)) return { h: '', m: '', ap: 'AM' };
  return {
    h: String(hh % 12 || 12),
    m: String(mm).padStart(2, '0'),
    ap: hh < 12 ? 'AM' : 'PM',
  };
}

/** The dropdown parts back to "HH:MM" (24 h); empty until hour and minutes are both chosen. */
export function to24(h: string, m: string, ap: string) {
  if (!h || !m) return '';
  return `${String((Number(h) % 12) + (ap === 'PM' ? 12 : 0)).padStart(2, '0')}:${m}`;
}

/**
 * Time picker built from Edura dropdowns (hour, minute, AM/PM), because the browser's own time
 * popup cannot be styled. Submits "HH:MM" in 24-hour form under `name`, like <input type="time">.
 * The value is read from the dropdowns at the moment the form is submitted (the `formdata`
 * event), so what is on screen is what is sent, even after the browser restores a form.
 */
export function TimeInput({
  name,
  required,
  defaultValue = '',
  onChange,
  disabled,
}: {
  name?: string;
  required?: boolean;
  defaultValue?: string;
  onChange?: (value: string) => void;
  disabled?: boolean;
}) {
  const h = useRef<HTMLSelectElement>(null);
  const m = useRef<HTMLSelectElement>(null);
  const ap = useRef<HTMLSelectElement>(null);
  const start = parts(defaultValue);
  // A time saved off the 5-minute steps (8:03) is offered too, so editing never changes it.
  const minutes = !start.m || MINUTES.includes(start.m) ? MINUTES : [...MINUTES, start.m].sort();
  const report = () =>
    onChange?.(to24(h.current?.value ?? '', m.current?.value ?? '', ap.current?.value ?? 'AM'));

  useEffect(() => {
    const form = h.current?.form;
    if (!form || !name) return;
    const fill = (e: FormDataEvent) => {
      const v = to24(h.current?.value ?? '', m.current?.value ?? '', ap.current?.value ?? 'AM');
      if (v) e.formData.set(name, v);
      else e.formData.delete(name);
    };
    form.addEventListener('formdata', fill);
    return () => form.removeEventListener('formdata', fill);
  }, [name]);

  return (
    <span className="time-input">
      <select
        ref={h}
        aria-label="Hour"
        autoComplete="off"
        disabled={disabled}
        required={required}
        defaultValue={start.h}
        onChange={() => {
          // Picking an hour first makes it "8:00" straight away.
          if (m.current && !m.current.value) m.current.value = '00';
          report();
        }}
      >
        <option value="" disabled>
          Hour
        </option>
        {HOURS.map((x) => (
          <option key={x} value={x}>
            {x}
          </option>
        ))}
      </select>
      <span aria-hidden="true">:</span>
      <select
        ref={m}
        aria-label="Minutes"
        autoComplete="off"
        disabled={disabled}
        required={required}
        defaultValue={start.m}
        onChange={report}
      >
        <option value="" disabled>
          Min
        </option>
        {minutes.map((x) => (
          <option key={x} value={x}>
            {x}
          </option>
        ))}
      </select>
      <select
        ref={ap}
        aria-label="AM or PM"
        autoComplete="off"
        disabled={disabled}
        defaultValue={start.ap}
        onChange={report}
      >
        <option value="AM">AM</option>
        <option value="PM">PM</option>
      </select>
    </span>
  );
}
