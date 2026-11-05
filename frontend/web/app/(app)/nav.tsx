'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

// Only routes that exist are links. Planned modules (docs/roadmap.md) are shown but disabled.
const PLANNED = ['Students', 'Staff', 'Attendance', 'Courses', 'Assessments', 'Fees'];

export function Nav() {
  const pathname = usePathname();
  const link = (href: string, label: string) => (
    <Link href={href} aria-current={pathname === href ? 'page' : undefined}>
      {label}
    </Link>
  );
  return (
    <nav className="nav" aria-label="Main">
      {link('/', 'Overview')}
      <div className="nav-label">Modules</div>
      {PLANNED.map((name) => (
        <span key={name} aria-disabled="true">
          {name}
          <small>Soon</small>
        </span>
      ))}
      <div className="nav-label">Account</div>
      {link('/security', 'Security')}
    </nav>
  );
}
