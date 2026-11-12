'use client';

import { useEffect, useRef } from 'react';

const HOURS = Array.from({ length: 12 }, (_, i) => String(i + 1));
// ponytail: 5-minute steps cover school timings; switch to 1-minute if someone needs 8:03.
const MINUTES = Array.from({ length: 12 }, (_, i) => String(i * 5).padStart(2, '0'));

/** "HH:MM" (24 h) to the parts shown in the dropdowns. */
function parts(v: string) {
  const [hh, mm] = v.split(':').map(Number);
  if (Number.isNaN(hh) || Number.isNaN(mm)) return { h: '', m: '', ap: 'AM' };
  return {
    h: String(hh % 12 || 12),
    m: String(mm - (mm % 5)).padStart(2, '0'),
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
}: {
  name: string;
  required?: boolean;
  defaultValue?: string;
}) {
  const h = useRef<HTMLSelectElement>(null);
  const m = useRef<HTMLSelectElement>(null);
  const ap = useRef<HTMLSelectElement>(null);
  const start = parts(defaultValue);

  useEffect(() => {
    const form = h.current?.form;
    if (!form) return;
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
        required={required}
        defaultValue={start.h}
        onChange={() => {
          // Picking an hour first makes it "8:00" straight away.
          if (m.current && !m.current.value) m.current.value = '00';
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
        required={required}
        defaultValue={start.m}
      >
        <option value="" disabled>
          Min
        </option>
        {MINUTES.map((x) => (
          <option key={x} value={x}>
            {x}
          </option>
        ))}
      </select>
      <select ref={ap} aria-label="AM or PM" autoComplete="off" defaultValue={start.ap}>
        <option value="AM">AM</option>
        <option value="PM">PM</option>
      </select>
    </span>
  );
}
