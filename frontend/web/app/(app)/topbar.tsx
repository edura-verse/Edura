'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { Icon } from '../icons';
import { LogoutButton } from '../logout-button';
import { useView } from '../url-mask';
import { CampusSwitch } from './campus-switch';
import { GlobalSearch } from './global-search';
import { NAV, visible } from './nav-config';
import { roleLabel } from './role-label';

async function signOutEverywhere() {
  await fetch('/api/auth/logout-all', { method: 'POST', credentials: 'same-origin' });
  window.location.assign('/login');
}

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
  const view = useView();
  const path = view.split('?')[0];
  const [open, setOpen] = useState<string | null>(null);
  const [menu, setMenu] = useState(false);
  const bar = useRef<HTMLElement>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: close menus on navigation
  useEffect(() => {
    setOpen(null);
    setMenu(false);
  }, [view]);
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
  const active = (href: string) => path === href || path.startsWith(`${href}/`);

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
          <GlobalSearch
            permissions={permissions}
            roles={roles}
            campusId={campus?.id ?? null}
            campuses={campuses}
          />
          <div className="who">
            <strong>{name}</strong>
            <small title={institution}>{institution}</small>
          </div>
          <CampusSwitch campus={campus} campuses={campuses} canOrgLevel={canOrgLevel} />
          <div className="dd account-dd">
            <button
              type="button"
              className="avatar-btn"
              aria-label="My account"
              aria-expanded={open === 'account'}
              aria-haspopup="true"
              title="My account"
              onClick={() => setOpen(open === 'account' ? null : 'account')}
            >
              {name.trim().charAt(0).toUpperCase() || '?'}
            </button>
            {open === 'account' && (
              <div className="dd-menu account-menu">
                <div className="account-head">
                  <span className="avatar-btn big" aria-hidden="true">
                    {name.trim().charAt(0).toUpperCase() || '?'}
                  </span>
                  <div>
                    <strong>{name}</strong>
                    <small>{institution}</small>
                    {campus && <small>{campus.name}</small>}
                  </div>
                </div>
                <ul className="account-roles" aria-label="Your roles">
                  {roles.map((r) => (
                    <li key={r}>{roleLabel(r)}</li>
                  ))}
                </ul>
                <ul>
                  <li>
                    <Link href="/account">
                      <Icon name="user" size={16} /> My account
                    </Link>
                  </li>
                  <li>
                    <Link href="/account/password">
                      <Icon name="key" size={16} /> Change password
                    </Link>
                  </li>
                  <li>
                    <Link href="/security">
                      <Icon name="shield" size={16} /> Two-step verification
                    </Link>
                  </li>
                  {staff && (
                    <li>
                      <Link href="/people/staff-attendance">
                        <Icon name="attendance" size={16} /> My attendance
                      </Link>
                    </li>
                  )}
                  <li>
                    <button type="button" onClick={signOutEverywhere}>
                      <Icon name="logout" size={16} /> Sign out of all devices
                    </button>
                  </li>
                </ul>
              </div>
            )}
          </div>
          {staff && (
            <Link className="outline-btn" href="/people/staff-attendance">
              My Attendance
            </Link>
          )}
          <LogoutButton />
        </div>
      </div>
    </header>
  );
}
