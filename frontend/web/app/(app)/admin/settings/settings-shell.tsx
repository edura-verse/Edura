import Link from 'next/link';
import type { ReactNode } from 'react';

const TABS = [
  ['school', '/admin/settings', 'Organization details'],
  ['branding', '/admin/settings/branding', 'Branding'],
] as const;

/**
 * The Settings frame (Figma T15 and T33): a numbered list of tabs on the left, the open tab
 * on the right. `locked` greys the other tabs while a new owner has to finish Branding first.
 */
export function SettingsShell({
  active,
  locked = false,
  children,
}: {
  active: (typeof TABS)[number][0];
  locked?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="set-shell">
      <nav className="set-nav" aria-label="Settings">
        {TABS.map(([key, href, label], i) => {
          const body = (
            <>
              <span className="set-num">{String(i + 1).padStart(2, '0')}</span>
              {label}
            </>
          );
          return key === active ? (
            <Link key={key} href={href} className="on" aria-current="page">
              {body}
            </Link>
          ) : locked ? (
            <span key={key} className="off" aria-disabled="true">
              {body}
            </span>
          ) : (
            <Link key={key} href={href}>
              {body}
            </Link>
          );
        })}
      </nav>
      <div className="set-body">{children}</div>
    </div>
  );
}
