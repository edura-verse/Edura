'use client';

import { type DragEvent, type InputHTMLAttributes, useEffect, useRef, useState } from 'react';

/**
 * Every "choose a file" control (Figma "Kit/File field"). The real file input is stretched over the
 * whole control, so click, keyboard, drop and `required` work as the browser does them.
 *
 * With `drop` (the accepted types, in words) it is the large box of an import page; without it, the
 * one-line field of a form.
 */
export function FileField({
  drop,
  busy = false,
  disabled,
  onChange,
  ...input
}: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & { drop?: string; busy?: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  const [name, setName] = useState('');
  const [over, setOver] = useState(false);
  const off = disabled || busy;

  // `form.reset()` empties the input without a change event.
  useEffect(() => {
    const form = ref.current?.form;
    const clear = () => setName('');
    form?.addEventListener('reset', clear);
    return () => form?.removeEventListener('reset', clear);
  }, []);

  const drag = {
    onDragOver: (e: DragEvent) => {
      if (!e.dataTransfer.types.includes('Files')) return;
      // Switched off: take the drop, so the browser does not open the file instead of the page.
      if (off) e.preventDefault();
      else setOver(true);
    },
    onDragLeave: (e: DragEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
    },
    onDrop: (e: DragEvent) => {
      if (off) e.preventDefault();
      setOver(false);
    },
  };

  const field = (
    <input
      {...input}
      ref={ref}
      type="file"
      disabled={off}
      onChange={(e) => {
        const picked = e.target.files?.[0]?.name ?? '';
        onChange?.(e);
        // A form keeps its file; a caller that uploads at once empties the input again.
        setName(drop ? picked : (e.target.files?.[0]?.name ?? ''));
      }}
    />
  );

  if (!drop)
    return (
      <span className={over ? 'file-row over' : 'file-row'} {...drag}>
        <span className="file-button" aria-hidden="true">
          Choose file
        </span>
        <span className={name ? 'file-name' : 'file-name empty'} aria-hidden="true">
          {name || 'No file chosen'}
        </span>
        {field}
      </span>
    );

  return (
    <span className={`file-drop${over ? ' over' : ''}${busy ? ' busy' : ''}`} {...drag}>
      <svg width="40" height="40" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path
          d="M14 3H6v18h12V7zM14 3v4h4M12 17v-6M9 13.5l3-3 3 3"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      <span className="file-title" aria-live="polite">
        {busy
          ? `Reading ${name || 'the file'}…`
          : over
            ? 'Let go to upload'
            : name || 'Drop your file here'}
      </span>
      <span className="file-hint">{busy ? 'This can take a few seconds' : drop}</span>
      <span className="file-button" aria-hidden="true">
        Choose file
      </span>
      {field}
    </span>
  );
}
