'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { Icon } from '../icons';
import { LogoutButton } from '../logout-button';
import { CampusSwitch } from './campus-switch';
import { NAV, visible } from './nav-config';

export function Topbar({
  permissions,
  roles,
  name,
  institution,
  campus,
  campuses,
  canOrgLevel,
}: {
  permissions: string[];
  roles: string[];
  name: string;
  institution: string;
  campus: { id: string; name: string } | null;
  campuses: { id: string; name: string }[];
  canOrgLevel: boolean;
}) {
  const staff = roles.some((r) => r !== 'student' && r !== 'guardian');
  const pathname = usePathname();
  const [open, setOpen] = useState<string | null>(null);
  const [menu, setMenu] = useState(false);
  const bar = useRef<HTMLElement>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: close menus on navigation
  useEffect(() => {
    setOpen(null);
    setMenu(false);
  }, [pathname]);
  useEffect(() => {
    const away = (e: MouseEvent) => {
      if (bar.current && !bar.current.contains(e.target as Node)) setOpen(null);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(null);
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', esc);
    };
  }, []);

  const groups = NAV.map((g) => ({ ...g, items: visible(g.items, permissions, roles) })).filter(
    (g) => g.href || g.items.length,
  );
  const active = (href: string) => pathname === href || pathname.startsWith(`${href}/`);

  return (
    <header className="topbar" ref={bar}>
      <div className="topbar-inner">
        <Link href="/dashboard" className="topbar-logo" aria-label="Edura home">
          <span className="brand">
            edura<span>.</span>
          </span>
        </Link>
        <button
          type="button"
          className="topbar-burger"
          aria-expanded={menu}
          aria-controls="topnav"
          aria-label="Menu"
          onClick={() => setMenu((m) => !m)}
        >
          <Icon name={menu ? 'close' : 'menu'} />
        </button>
        <nav id="topnav" className={menu ? 'topnav show' : 'topnav'} aria-label="Main">
          {groups.map((g) =>
            g.href ? (
              <Link key={g.label} href={g.href} aria-current={active(g.href) ? 'page' : undefined}>
                {g.label}
              </Link>
            ) : (
              // biome-ignore lint/a11y/noStaticElementInteractions: hover is a convenience; the button inside is the keyboard and touch control
              <div
                key={g.label}
                className="dd"
                onMouseEnter={() => setOpen(g.label)}
                onMouseLeave={() => setOpen((cur) => (cur === g.label ? null : cur))}
              >
                <button
                  type="button"
                  aria-expanded={open === g.label}
                  aria-haspopup="true"
                  className={g.items.some((i) => active(i.href)) ? 'on' : undefined}
                  onClick={() => setOpen(open === g.label ? null : g.label)}
                >
                  {g.label}
                  <Icon name="chevron" size={14} />
                </button>
                {open === g.label && (
                  <ul className="dd-menu">
                    {g.items.map((i) => (
                      <li key={i.href}>
                        <Link href={i.href} aria-current={active(i.href) ? 'page' : undefined}>
                          {i.label}
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ),
          )}
        </nav>
        <div className="topbar-user">
          <div className="who">
            <strong>{name}</strong>
            <small title={institution}>{institution}</small>
            <CampusSwitch campus={campus} campuses={campuses} canOrgLevel={canOrgLevel} />
          </div>
          <Link href="/security" className="avatar-btn" aria-label="Account and security">
            {name.trim().charAt(0).toUpperCase() || '?'}
          </Link>
          {staff && (
            <Link className="outline-btn" href="/people/staff-attendance">
              My Attendance
            </Link>
          )}
          <Link className="outline-btn" href="/security">
            My Account
          </Link>
          <LogoutButton />
        </div>
      </div>
    </header>
  );
}
