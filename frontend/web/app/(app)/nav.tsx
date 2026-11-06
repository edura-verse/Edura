'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Fragment } from 'react';
import { Icon, type IconName } from '../icons';
import { canOpen, MODULES } from './modules';

export function Nav({ permissions, roles }: { permissions: string[]; roles: string[] }) {
  const pathname = usePathname();
  const link = (href: string, label: string, icon: IconName) => (
    <Link
      href={href}
      aria-current={pathname === href || pathname.startsWith(`${href}/`) ? 'page' : undefined}
    >
      <Icon name={icon} size={18} />
      {label}
    </Link>
  );
  return (
    <nav className="nav" aria-label="Main">
      {link('/dashboard', 'Overview', 'home')}
      <div className="nav-label">Modules</div>
      {MODULES.map((m) =>
        m.href ? (
          canOpen(m, permissions, roles) ? (
            <Fragment key={m.name}>{link(m.href, m.name, m.icon)}</Fragment>
          ) : null
        ) : (
          <span key={m.name} aria-disabled="true">
            <Icon name={m.icon} size={18} />
            {m.name}
            <small>Soon</small>
          </span>
        ),
      )}
      <div className="nav-label">Account</div>
      {link('/security', 'Security', 'shield')}
    </nav>
  );
}
