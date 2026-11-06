'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Icon, type IconName } from '../icons';
import { MODULES } from './modules';

export function Nav() {
  const pathname = usePathname();
  const link = (href: string, label: string, icon: IconName) => (
    <Link href={href} aria-current={pathname === href ? 'page' : undefined}>
      <Icon name={icon} size={18} />
      {label}
    </Link>
  );
  return (
    <nav className="nav" aria-label="Main">
      {link('/', 'Overview', 'home')}
      <div className="nav-label">Modules</div>
      {MODULES.map((m) => (
        <span key={m.name} aria-disabled="true">
          <Icon name={m.icon} size={18} />
          {m.name}
          <small>Soon</small>
        </span>
      ))}
      <div className="nav-label">Account</div>
      {link('/security', 'Security', 'shield')}
    </nav>
  );
}
