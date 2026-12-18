'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Icon, type IconName } from '../icons';

const ITEMS: { path: string; label: string; icon: IconName }[] = [
  { path: 'registrations', label: 'Registrations', icon: 'clipboard' },
  { path: 'quotes', label: 'Quotes', icon: 'fees' },
  { path: 'plans', label: 'Plan requests', icon: 'building' },
  { path: 'ai', label: 'AI usage', icon: 'chart' },
  { path: 'ai-apps', label: 'AI apps', icon: 'key' },
  { path: 'settings', label: 'Payment settings', icon: 'settings' },
];

/** The internal portal's sidebar items (Figma "Super admin portal" shell). */
export function PortalNav({ base }: { base: string }) {
  const path = usePathname();
  return (
    <nav className="sb-nav">
      {ITEMS.map((i, n) => {
        const href = `${base}/${i.path}`;
        const on = path === href || path.startsWith(`${href}/`);
        return (
          <Link key={i.path} href={href} aria-current={on ? 'page' : undefined}>
            <span className="sb-num" aria-hidden="true">
              {String(n + 1).padStart(2, '0')}
            </span>
            <Icon name={i.icon} size={20} />
            {i.label}
          </Link>
        );
      })}
    </nav>
  );
}

/** The page name for the top bar's breadcrumb. */
export function PortalCrumb({ base }: { base: string }) {
  const path = usePathname();
  const item = ITEMS.find((i) => {
    const href = `${base}/${i.path}`;
    return path === href || path.startsWith(`${href}/`);
  });
  return <span>{item?.label ?? 'Workspace'}</span>;
}
