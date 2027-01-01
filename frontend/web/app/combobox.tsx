'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import './combobox.css';

export interface ComboOption {
  value: string;
  label: string;
  /** Options with the same group are listed together under this heading. */
  group?: string;
  /** A second line, e.g. a student's class and roll number. */
  detail?: string;
  /** More words the search finds this option by (roll number, country name). */
  search?: string;
}

const SHOWN = 50;
const LIST_H = 320;

const haystack = (o: ComboOption) => `${o.label} ${o.detail ?? ''} ${o.search ?? ''}`.toLowerCase();

/** Every word typed must appear somewhere in the option. */
export function matching(options: ComboOption[], query: string): ComboOption[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return options;
  return options.filter((o) => {
    const h = haystack(o);
    return words.every((w) => h.includes(w));
  });
}

interface Props {
  /** Form field name. With `multiple`, one value is submitted for each picked option. */
  name?: string;
  options: ComboOption[];
  multiple?: boolean;
  defaultValue?: string | string[];
  required?: boolean;
  placeholder?: string;
  onChange?: (values: string[]) => void;
  /** Asked before the value moves away from the saved one. */
  confirmChange?: string;
  /** What is being typed, for options that the server searches. */
  onQuery?: (query: string) => void;
  'aria-label'?: string;
}

/**
 * A dropdown you type into: for lists too long to scroll (currencies, time zones, people).
 * Only an option from the list can be submitted; text that matches nothing is put back.
 */
export function Combobox({
  name,
  options,
  multiple,
  defaultValue,
  required,
  placeholder = 'Type to search',
  onChange,
  confirmChange,
  onQuery,
  'aria-label': ariaLabel,
}: Props) {
  const initial = () =>
    (Array.isArray(defaultValue) ? defaultValue : defaultValue ? [defaultValue] : []).filter((v) =>
      options.some((o) => o.value === v),
    );
  const [picked, setPicked] = useState<string[]>(initial);
  const [query, setQuery] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const [pos, setPos] = useState<{ left: number; width: number; top?: number; bottom?: number }>({
    left: 0,
    width: 0,
  });
  const listId = useId();
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const proxy = useRef<HTMLInputElement>(null);
  const open = query !== null;

  const byValue = new Map(options.map((o) => [o.value, o]));
  const chosen = multiple ? undefined : byValue.get(picked[0] ?? '');
  const hits = matching(options, query ?? '');
  // Headings stay together even when the options arrive mixed.
  const groups = [...new Set(hits.map((o) => o.group ?? ''))];
  const ordered = groups.flatMap((g) => hits.filter((o) => (o.group ?? '') === g)).slice(0, SHOWN);

  function commit(next: string[]) {
    setPicked(next);
    onChange?.(next);
  }

  function choose(value: string) {
    if (multiple) {
      commit(picked.includes(value) ? picked.filter((v) => v !== value) : [...picked, value]);
      setQuery('');
      setActive(0);
      return;
    }
    if (
      confirmChange &&
      value !== defaultValue &&
      value !== picked[0] &&
      !window.confirm(confirmChange)
    ) {
      setQuery(null);
      return;
    }
    commit([value]);
    setQuery(null);
  }

  // A form reset (DataForm resets after a save) puts the field back to where it started.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the value at mount is what reset means
  useEffect(() => {
    const form = proxy.current?.form;
    if (!form) return;
    const reset = () => {
      setPicked(initial());
      setQuery(null);
    };
    form.addEventListener('reset', reset);
    return () => form.removeEventListener('reset', reset);
  }, []);

  // Fixed, like the date picker, so a card or dialog never clips the list; upwards when there is
  // no room below.
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const r = input.current?.getBoundingClientRect();
      if (!r) return;
      const width = Math.max(r.width, 240);
      const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8));
      const up =
        window.innerHeight - r.bottom < LIST_H + 12 && r.top > window.innerHeight - r.bottom;
      setPos(
        up
          ? { left, width, bottom: window.innerHeight - r.top + 4 }
          : { left, width, top: r.bottom + 4 },
      );
    };
    place();
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [open]);

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: closes the list when focus leaves
    <div
      className="combo"
      ref={root}
      onBlur={(e) => {
        if (!root.current?.contains(e.relatedTarget as Node | null)) setQuery(null);
      }}
    >
      <input
        ref={input}
        type="text"
        role="combobox"
        className="combo-input"
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        autoComplete="off"
        placeholder={placeholder}
        value={query ?? chosen?.label ?? ''}
        onChange={(e) => {
          setQuery(e.target.value);
          onQuery?.(e.target.value);
          setActive(0);
          // Emptying a single field that may be left empty clears its value.
          if (!multiple && !required && e.target.value === '' && picked.length) commit([]);
        }}
        onFocus={(e) => e.target.select()}
        onClick={(e) => {
          // Inside a <label>, a click must not be passed on to another control.
          e.preventDefault();
          if (!open) {
            setQuery('');
            setActive(0);
          }
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            if (!open) return setQuery('');
            const n = ordered.length || 1;
            setActive((active + (e.key === 'ArrowDown' ? 1 : n - 1)) % n);
          } else if (e.key === 'Enter') {
            e.preventDefault();
            const o = open ? ordered[active] : undefined;
            if (o) choose(o.value);
          } else if (e.key === 'Escape' && open) {
            // Closes the list only, never the pop-up around the form.
            e.preventDefault();
            e.stopPropagation();
            setQuery(null);
          }
        }}
      />
      {multiple && picked.length > 0 && (
        <span className="combo-chips">
          {picked.map((v) => (
            <button
              key={v}
              type="button"
              className="combo-chip"
              aria-label={`Remove ${byValue.get(v)?.label}`}
              onClick={(e) => {
                e.preventDefault();
                commit(picked.filter((x) => x !== v));
              }}
            >
              {byValue.get(v)?.label}
              {byValue.get(v)?.detail ? ` · ${byValue.get(v)?.detail}` : ''}
              <span aria-hidden="true">×</span>
            </button>
          ))}
        </span>
      )}
      {multiple && picked.map((v) => <input key={v} type="hidden" name={name} value={v} />)}
      {/* Carries the single value into FormData, and the "required" check for both kinds. */}
      <input
        ref={proxy}
        className="combo-proxy"
        name={multiple ? undefined : name}
        value={picked.join(',')}
        required={required}
        onChange={() => {}}
        tabIndex={-1}
        aria-hidden="true"
      />
      {open && (
        <div
          id={listId}
          className="combo-list"
          role="listbox"
          aria-multiselectable={multiple || undefined}
          style={pos}
        >
          {ordered.map((o, i) => (
            <div key={o.value}>
              {o.group && o.group !== ordered[i - 1]?.group && (
                <p className="combo-group" role="presentation">
                  {o.group}
                </p>
              )}
              <button
                type="button"
                role="option"
                tabIndex={-1}
                aria-selected={picked.includes(o.value)}
                className={i === active ? 'combo-option on' : 'combo-option'}
                // Keeps the focus in the search box, so the list does not close under the click.
                onPointerDown={(e) => e.preventDefault()}
                onClick={(e) => {
                  e.preventDefault();
                  choose(o.value);
                }}
              >
                <span>{o.label}</span>
                {o.detail && <small>{o.detail}</small>}
              </button>
            </div>
          ))}
          {!ordered.length && <p className="combo-note">Nothing matches.</p>}
          {hits.length > ordered.length && (
            <p className="combo-note">
              {hits.length - ordered.length} more. Keep typing to narrow the list.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
