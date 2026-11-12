'use client';

import { type ReactNode, useEffect, useId, useRef } from 'react';
import { Icon, type IconName } from '../icons';

/** A button that opens its children in a pop-up. Closes by itself when a DataForm inside saves. */
export function ModalButton({
  label,
  title,
  children,
  className = 'btn',
  icon = 'plus',
}: {
  label: string;
  title: string;
  children: ReactNode;
  /** Button style, e.g. "btn secondary small" for a row action. */
  className?: string;
  icon?: IconName | null;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();

  useEffect(() => {
    const d = dialog.current;
    const close = () => d?.close();
    d?.addEventListener('saved', close);
    return () => d?.removeEventListener('saved', close);
  }, []);

  return (
    <>
      <button type="button" className={className} onClick={() => dialog.current?.showModal()}>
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
            onClick={() => dialog.current?.close()}
          >
            <Icon name="close" />
          </button>
        </div>
        {children}
      </dialog>
    </>
  );
}
