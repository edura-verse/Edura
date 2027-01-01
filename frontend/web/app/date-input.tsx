'use client';

import { type KeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { todayPk } from '../lib/format';
import { Icon } from './icons';
import './date-input.css';

// Dates stay YYYY-MM-DD strings (what the API takes); Date objects only in UTC, so no time zone or
// daylight-saving shift can move a day.
const DAY = 86_400_000;
const at = (s: string) => new Date(`${s}T00:00:00Z`);
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const ymd = (y: number, m: number, d: number) => iso(Date.UTC(y, m, d));
const addDays = (s: string, n: number) => iso(at(s).getTime() + n * DAY);
const weekday = (s: string) => (at(s).getUTCDay() + 6) % 7; // Monday = 0
function addMonths(s: string, n: number): string {
  const d = at(s);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n + 1, 0)).getUTCDate();
  return ymd(d.getUTCFullYear(), d.getUTCMonth() + n, Math.min(d.getUTCDate(), last));
}
const fmt = (s: string, o: Intl.DateTimeFormatOptions) =>
  at(s).toLocaleDateString('en-GB', { ...o, timeZone: 'UTC' });
const valid = (s: string | undefined): s is string =>
  !!s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(at(s).getTime());

const WEEK = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
const MONTHS = Array.from({ length: 12 }, (_, m) => fmt(ymd(2000, m, 1), { month: 'short' }));
const POP_W = 304;
const POP_H = 372;

export interface DateInputProps {
  /** Form field name; the value submitted is YYYY-MM-DD, exactly like <input type="date">. */
  name?: string;
  /** Controlled value (with onChange). Leave out for an uncontrolled field using defaultValue. */
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  min?: string;
  max?: string;
  required?: boolean;
  placeholder?: string;
  disabled?: boolean;
  'aria-label'?: string;
}

/** A designed date picker that drops in for <input type="date"> in forms and filters. */
export function DateInput({
  name,
  value,
  defaultValue = '',
  onChange,
  min,
  max,
  required,
  placeholder = 'Select a date',
  disabled,
  'aria-label': ariaLabel,
}: DateInputProps) {
  const [inner, setInner] = useState(defaultValue);
  const v = value ?? inner;
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<'days' | 'months' | 'years'>('days');
  const [cursor, setCursor] = useState('');
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number }>({ left: 0 });
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const proxy = useRef<HTMLInputElement>(null);

  const out = (s: string) => (!!min && s < min) || (!!max && s > max);
  const clamp = (s: string) => (min && s < min ? min : max && s > max ? max : s);
  const set = (next: string) => {
    if (value === undefined) setInner(next);
    onChange?.(next);
  };

  // A form reset (DataForm resets after a save) puts the field back to where it started.
  useEffect(() => {
    const form = proxy.current?.form;
    if (!form) return;
    const reset = () => setInner(defaultValue);
    form.addEventListener('reset', reset);
    return () => form.removeEventListener('reset', reset);
  }, [defaultValue]);

  // Fixed position, so a scrolling table or card never clips the calendar; it opens upwards
  // when there is no room below, and follows the field while the page scrolls.
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const r = trigger.current?.getBoundingClientRect();
      if (!r) return;
      const left = Math.max(8, Math.min(r.left, window.innerWidth - POP_W - 8));
      const up = window.innerHeight - r.bottom < POP_H + 12 && r.top > POP_H + 12;
      // Room neither above nor below: the calendar slides up to stay wholly on screen.
      const top = Math.max(8, Math.min(r.bottom + 6, window.innerHeight - POP_H - 8));
      setPos(up ? { left, bottom: window.innerHeight - r.top + 6 } : { left, top });
    };
    const away = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    place();
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    document.addEventListener('pointerdown', away);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
      document.removeEventListener('pointerdown', away);
    };
  }, [open]);

  // Keyboard focus follows the highlighted day.
  useEffect(() => {
    if (open && view === 'days' && cursor) {
      root.current?.querySelector<HTMLButtonElement>(`[data-day="${cursor}"]`)?.focus();
    }
  }, [open, view, cursor]);

  function toggle() {
    if (!open) {
      setCursor(valid(v) ? v : clamp(todayPk()));
      setView('days');
    }
    setOpen(!open);
  }
  function close() {
    setOpen(false);
    trigger.current?.focus();
  }
  function pick(d: string) {
    set(d);
    close();
  }

  function onGridKey(e: KeyboardEvent) {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    let next: string | undefined;
    if (step) next = addDays(cursor, step);
    else if (e.key === 'PageUp') next = addMonths(cursor, e.shiftKey ? -12 : -1);
    else if (e.key === 'PageDown') next = addMonths(cursor, e.shiftKey ? 12 : 1);
    else if (e.key === 'Home') next = addDays(cursor, -weekday(cursor));
    else if (e.key === 'End') next = addDays(cursor, 6 - weekday(cursor));
    if (!next) return;
    e.preventDefault();
    setCursor(next);
  }

  const today = todayPk();
  const y = Number(cursor.slice(0, 4));
  const m = Number(cursor.slice(5, 7)) - 1;
  const first = ymd(y, m, 1);
  const days = Array.from({ length: 42 }, (_, i) => addDays(first, i - weekday(first)));
  const decade = Math.floor(y / 12) * 12;

  const head = (title: string, onTitle: (() => void) | null, shift: (n: number) => void) => (
    <div className="date-head">
      <button type="button" className="date-nav" aria-label="Previous" onClick={() => shift(-1)}>
        <span className="date-flip">
          <Icon name="chevron" size={18} />
        </span>
      </button>
      {onTitle ? (
        <button type="button" className="date-title" onClick={onTitle} aria-live="polite">
          {title}
          <Icon name="chevron" size={14} />
        </button>
      ) : (
        <span className="date-title" aria-live="polite">
          {title}
        </span>
      )}
      <button type="button" className="date-nav" aria-label="Next" onClick={() => shift(1)}>
        <span className="date-flip next">
          <Icon name="chevron" size={18} />
        </span>
      </button>
    </div>
  );

  return (
    <div className="date-field" ref={root}>
      {/* First in the label, so clicking the label text opens the calendar. */}
      <button
        ref={trigger}
        type="button"
        className="date-trigger"
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={
          ariaLabel
            ? `${ariaLabel}: ${valid(v) ? fmt(v, { dateStyle: 'full' }) : 'not set'}`
            : undefined
        }
        onClick={toggle}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' && !open) {
            e.preventDefault();
            toggle();
          }
        }}
      >
        <Icon name="calendar" size={18} />
        {valid(v) ? (
          <span>
            {fmt(v, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}
          </span>
        ) : (
          <span className="date-placeholder">{placeholder}</span>
        )}
        <span className="date-caret">
          <Icon name="chevron" size={16} />
        </span>
      </button>
      {/* Carries the value into FormData and the browser's own "required" check. */}
      <input
        ref={proxy}
        className="date-proxy"
        name={name}
        value={v}
        required={required}
        disabled={disabled}
        onChange={() => {}}
        tabIndex={-1}
        aria-hidden="true"
      />
      {open && (
        <div
          className="date-pop"
          role="dialog"
          aria-label="Choose a date"
          style={pos}
          onClick={(e) => e.preventDefault()}
          onKeyDown={(e) => {
            if ((e.target as HTMLElement).dataset.day) onGridKey(e);
            if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              if (view === 'days') close();
              else setView(view === 'years' ? 'months' : 'days');
            }
          }}
        >
          {view === 'days' && (
            <>
              {head(
                fmt(first, { month: 'long', year: 'numeric' }),
                () => setView('months'),
                (n) => setCursor(addMonths(cursor, n)),
              )}
              <div className="date-week" aria-hidden="true">
                {WEEK.map((w) => (
                  <span key={w}>{w}</span>
                ))}
              </div>
              <div className="date-grid">
                {days.map((d) => (
                  <button
                    key={d}
                    type="button"
                    data-day={d}
                    tabIndex={d === cursor ? 0 : -1}
                    // aria-disabled, not disabled: the arrow keys can still pass over the day
                    aria-disabled={out(d) || undefined}
                    aria-pressed={d === v}
                    aria-label={fmt(d, { dateStyle: 'full' })}
                    className={`date-day${d.slice(5, 7) === first.slice(5, 7) ? '' : ' out'}${d === today ? ' today' : ''}`}
                    onClick={() => !out(d) && pick(d)}
                  >
                    {Number(d.slice(8))}
                  </button>
                ))}
              </div>
            </>
          )}
          {view === 'months' && (
            <>
              {head(
                String(y),
                () => setView('years'),
                (n) => setCursor(addMonths(cursor, 12 * n)),
              )}
              <div className="date-cells">
                {MONTHS.map((label, i) => {
                  const start = ymd(y, i, 1);
                  const end = ymd(y, i + 1, 0);
                  return (
                    <button
                      key={label}
                      type="button"
                      className={`date-cell${valid(v) && v.slice(0, 7) === start.slice(0, 7) ? ' on' : ''}${today.slice(0, 7) === start.slice(0, 7) ? ' now' : ''}`}
                      disabled={(!!min && end < min) || (!!max && start > max)}
                      onClick={() => {
                        setCursor(clamp(addMonths(cursor, i - m)));
                        setView('days');
                      }}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </>
          )}
          {view === 'years' && (
            <>
              {head(`${decade} – ${decade + 11}`, null, (n) =>
                setCursor(addMonths(cursor, 144 * n)),
              )}
              <div className="date-cells">
                {Array.from({ length: 12 }, (_, i) => decade + i).map((yr) => (
                  <button
                    key={yr}
                    type="button"
                    className={`date-cell${valid(v) && Number(v.slice(0, 4)) === yr ? ' on' : ''}${Number(today.slice(0, 4)) === yr ? ' now' : ''}`}
                    disabled={(!!min && `${yr}-12-31` < min) || (!!max && `${yr}-01-01` > max)}
                    onClick={() => {
                      setCursor(addMonths(cursor, 12 * (yr - y)));
                      setView('months');
                    }}
                  >
                    {yr}
                  </button>
                ))}
              </div>
            </>
          )}
          <div className="date-foot">
            {!required && valid(v) ? (
              <button type="button" className="quiet" onClick={() => pick('')}>
                Clear
              </button>
            ) : (
              <span />
            )}
            <button type="button" disabled={out(today)} onClick={() => pick(today)}>
              Today
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
