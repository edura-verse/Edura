'use client';

import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { type HintText, hintAttrs, hintProps } from '../../lib/hints';
import { Icon, type IconName } from '../icons';

/** A button that opens its children in a pop-up. Closes by itself when a DataForm inside saves. */
export function ModalButton({
  label,
  title,
  children,
  className = 'btn',
  icon = 'plus',
  hint,
}: {
  label: string;
  title: string;
  children: ReactNode;
  /** Button style, e.g. "btn secondary small" for a row action. */
  className?: string;
  icon?: IconName | null;
  /** What the button does (lib/hints.ts). */
  hint?: HintText;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  // The pop-up closes on save, so what was saved is said outside it, for a few seconds.
  const [saved, setSaved] = useState('');

  useEffect(() => {
    const d = dialog.current;
    const close = (e: Event) => {
      d?.close();
      const text = (e as CustomEvent<unknown>).detail;
      if (typeof text === 'string') setSaved(text);
    };
    d?.addEventListener('saved', close);
    return () => d?.removeEventListener('saved', close);
  }, []);
  useEffect(() => {
    if (!saved) return;
    const t = setTimeout(() => setSaved(''), 4000);
    return () => clearTimeout(t);
  }, [saved]);

  return (
    <>
      <button
        type="button"
        className={className}
        onClick={() => {
          setSaved('');
          dialog.current?.showModal();
        }}
        {...hintAttrs(hint)}
      >
        {icon && <Icon name={icon} size={18} />} {label}
      </button>
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: backdrop click is a mouse convenience; Esc closes a modal dialog natively */}
      <dialog
        ref={dialog}
        className="modal wide-modal"
        aria-labelledby={id}
        onClick={(e) => e.target === dialog.current && dialog.current?.close()}
      >
        <div className="modal-head">
          <h2 id={id}>{title}</h2>
          <button
            type="button"
            className="icon-btn"
            aria-label="Close"
            {...hintProps('common.close')}
            onClick={() => dialog.current?.close()}
          >
            <Icon name="close" />
          </button>
        </div>
        {children}
      </dialog>
      {saved && (
        <span className="toasts" role="status">
          <span className="toast">
            <span className="toast-body">{saved}</span>
          </span>
        </span>
      )}
    </>
  );
}
