'use client';

import { useEffect, useRef, useState } from 'react';
import { DateInput } from './date-input';
import { TimeInput } from './time-input';
import './combobox.css';

/**
 * A date and a time, built from the Edura date picker and time dropdowns, in place of
 * <input type="datetime-local">: the browser's own box follows the browser's date order and its
 * popup can run off the screen. The value is "YYYY-MM-DDTHH:mm" in Pakistan time (lib/format).
 */
export function DateTimeInput({
  name,
  value,
  defaultValue = '',
  onChange,
  required,
  min,
  max,
  disabled,
}: {
  name?: string;
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  required?: boolean;
  /** The first and last day that can be chosen (YYYY-MM-DD). */
  min?: string;
  max?: string;
  disabled?: boolean;
}) {
  const [date, setDate] = useState((value ?? defaultValue).slice(0, 10));
  const [time, setTime] = useState((value ?? defaultValue).slice(11, 16));
  // Starts again from `defaultValue` when the form is reset or the parent sets a new value.
  const [round, setRound] = useState(0);
  const proxy = useRef<HTMLInputElement>(null);
  const out = date && time ? `${date}T${time}` : '';

  useEffect(() => {
    const form = proxy.current?.form;
    if (!form) return;
    const reset = () => {
      setDate(defaultValue.slice(0, 10));
      setTime(defaultValue.slice(11, 16));
      setRound((n) => n + 1);
    };
    form.addEventListener('reset', reset);
    return () => form.removeEventListener('reset', reset);
  }, [defaultValue]);

  // Controlled use: follow a value changed from outside (a form cleared by its owner).
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a new value from the parent counts
  useEffect(() => {
    if (value === undefined || value === out || (!value && !(date && time))) return;
    setDate(value.slice(0, 10));
    setTime(value.slice(11, 16));
    setRound((n) => n + 1);
  }, [value]);

  const report = (d: string, t: string) => onChange?.(d && t ? `${d}T${t}` : '');

  return (
    <span className="date-time">
      <DateInput
        value={date}
        onChange={(d) => {
          setDate(d);
          report(d, time);
        }}
        required={required}
        min={min}
        max={max}
        disabled={disabled}
        aria-label="Date"
      />
      <TimeInput
        key={round}
        required={required || !!date}
        disabled={disabled}
        defaultValue={time}
        onChange={(t) => {
          setTime(t);
          report(date, t);
        }}
      />
      <input ref={proxy} type="hidden" name={name} value={out} />
    </span>
  );
}
