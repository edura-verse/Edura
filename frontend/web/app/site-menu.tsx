'use client';

import Link from 'next/link';
import { type RefObject, useEffect, useRef } from 'react';
import { Icon } from './icons';

export interface SiteLink {
  label: string;
  href: string;
  className?: string;
}

/** Closes a <details> dropdown on Escape (focus back to its summary) or a tap outside it. */
export function useDismiss(ref: RefObject<HTMLDetailsElement | null>) {
  useEffect(() => {
    const away = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) ref.current.open = false;
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && ref.current?.open) {
        ref.current.open = false;
        ref.current.querySelector('summary')?.focus();
      }
    };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', esc);
    };
  }, [ref]);
}

/** The public pages' menu on small screens (globals.css shows it at 820px and below). A native
 * <details>, so it opens without script; script only closes it on a link, Escape or a tap away. */
export function SiteMenu({ links }: { links: SiteLink[] }) {
  const ref = useRef<HTMLDetailsElement>(null);
  const close = () => ref.current?.removeAttribute('open');
  useDismiss(ref);

  return (
    <details ref={ref} className="site-menu">
      <summary aria-label="Menu">
        <span className="when-closed">
          <Icon name="menu" size={22} />
        </span>
        <span className="when-open">
          <Icon name="close" size={22} />
        </span>
      </summary>
      <nav aria-label="Menu">
        {links.map((l) => (
          <Link key={l.href} href={l.href} className={l.className} onClick={close}>
            {l.label}
          </Link>
        ))}
      </nav>
    </details>
  );
}
