'use client';

import { AdInterstitial } from '@edura/ads/ad-interstitial';
import { lastAdAt, markAdShown, shouldShowAd } from '@edura/ads/rules';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { send, signOut } from '../../lib/client';
import { Icon, type IconName, Logo } from '../icons';
import { useView } from '../url-mask';
import { CampusSwitch, InstituteSwitch } from './campus-switch';
import { GlobalSearch } from './global-search';
import { NAV, visible } from './nav-config';
import { NotificationToasts } from './notification-toasts';
import { roleLabel } from './role-label';
import { type Brand, SchoolLogo } from './school-logo';

interface Note {
  id: string;
  title: string;
  body: string;
  link: string | null;
  read: boolean;
  at: string;
}

export function Topbar({
  permissions,
  roles,
  features,
  name,
  institution,
  campus,
  campuses,
  canOrgLevel,
  institutionId,
  institutes,
  brand,
  ad,
}: {
  permissions: string[];
  roles: string[];
  features: string[];
  name: string;
  institution: string;
  campus: { id: string; name: string } | null;
  campuses: { id: string; name: string }[];
  canOrgLevel: boolean;
  institutionId: string | null;
  institutes: { id: string; name: string }[];
  /** The school's own logo and colour (Settings); null without a school. */
  brand: Brand | null;
  /** Sponsored ads for this school's plan (null on Enterprise, during the trial, or when off). */
  ad: { link: string; gapMs: number } | null;
}) {
  const staff = roles.some((r) => r !== 'student' && r !== 'guardian');
  const view = useView();
  const path = view.split('?')[0];
  const [open, setOpen] = useState<string | null>(null);
  const [menu, setMenu] = useState(false);
  // The menu section whose pages show in the drawer beside the sidebar.
  const [drawer, setDrawer] = useState<string | null>(null);
  // Narrows the drawer's list as you type; cleared whenever another section opens.
  const [find, setFind] = useState('');
  // The name shown beside a section's icon while the sidebar is shrunk to icons (hover or focus).
  const [tip, setTip] = useState<{ label: string; y: number } | null>(null);
  const bar = useRef<HTMLElement>(null);
  const [unread, setUnread] = useState(0);
  const [items, setItems] = useState<Note[] | null>(null);
  const [inbox, setInbox] = useState(0);
  const router = useRouter();
  const [adFor, setAdFor] = useState<{ href: string; label: string } | null>(null);

  // A menu feature first shows the ad when the plan's gap since the last one has passed.
  const openFeature = (e: React.MouseEvent, href: string, label: string) => {
    if (!ad || !shouldShowAd(ad.gapMs, href, lastAdAt(), Date.now())) return;
    e.preventDefault();
    markAdShown();
    setAdFor({ href, label });
  };
  const adDone = useCallback(() => {
    if (adFor) router.push(adFor.href);
    setAdFor(null);
  }, [adFor, router]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: close menus on navigation
  useEffect(() => {
    setOpen(null);
    setMenu(false);
    // On a wide screen the drawer is docked beside the page, so it stays open while you move
    // between its pages; on a phone it covers the page and closes.
    if (!window.matchMedia('(min-width: 901px)').matches) setDrawer(null);
  }, [view]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: recount unread messages on navigation
  useEffect(() => {
    fetch('/api/messages/unread', { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : { count: 0 }))
      .then((r: { count: number }) => setInbox(r.count))
      .catch(() => undefined);
  }, [view]);
  useEffect(() => {
    const away = (e: MouseEvent) => {
      if (bar.current && !bar.current.contains(e.target as Node)) setOpen(null);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(null);
      setDrawer(null);
    };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', esc);
    };
  }, []);

  const openBell = () => {
    setOpen('bell');
    setItems(null);
    fetch('/api/communications/notifications', { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : []))
      .then((rows: Note[]) => {
        setItems(rows);
        setUnread(rows.filter((n) => !n.read).length);
      })
      .catch(() => setItems([]));
  };
  const readAll = async () => {
    await send('POST', '/communications/notifications/read');
    setItems((xs) => xs?.map((n) => ({ ...n, read: true })) ?? null);
    setUnread(0);
  };
  const openItem = async (n: Note) => {
    if (!n.read) {
      await send('POST', `/communications/notifications/${n.id}/read`);
      setUnread((u) => Math.max(0, u - 1));
    }
    setOpen(null);
    router.push(n.link ?? '/communications/inbox');
  };

  const groups = NAV.map((g) => {
    const items = visible(g.items, permissions, roles, features);
    // Sub-headings only when this person's entries span more than one section.
    const split = new Set(items.map((i) => i.section)).size > 1;
    return { ...g, items, split };
  }).filter((g) => g.href || g.items.length);
  const active = (href: string) => path === href || path.startsWith(`${href}/`);
  // The deepest menu entry this page is under (on /communications/inbox: Notifications, not Communications).
  const current = groups
    .flatMap((g) => g.items)
    .filter((i) => active(i.href))
    .sort((a, b) => b.href.length - a.href.length)[0];
  const here = groups.find((g) => current && g.items.includes(current));
  const page = current?.label ?? 'Workspace';
  const drawn = groups.find((g) => !g.href && g.label === drawer);
  const needle = find.trim().toLowerCase();
  const shown = drawn
    ? drawn.items.filter(
        (i) =>
          !needle ||
          i.label.toLowerCase().includes(needle) ||
          i.section?.toLowerCase().includes(needle),
      )
    : [];
  const showTip = (e: React.SyntheticEvent<HTMLElement>, label: string) => {
    const r = e.currentTarget.getBoundingClientRect();
    setTip({ label, y: r.top + r.height / 2 });
  };
  const tipOf = (label: string) => ({
    onMouseEnter: (e: React.MouseEvent<HTMLElement>) => showTip(e, label),
    onFocus: (e: React.FocusEvent<HTMLElement>) => showTip(e, label),
    onMouseLeave: () => setTip(null),
    onBlur: () => setTip(null),
  });
  const pick = (label: string) => {
    setTip(null);
    setFind('');
    setDrawer((d) => (d === label ? null : label));
  };
  const portal = PORTAL(roles);
  const initial = name.trim().charAt(0).toUpperCase() || '?';
  const initials =
    name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w.charAt(0).toUpperCase())
      .join('') || '?';

  return (
    <>
      {here && (
        // The section this page belongs to, shown above every page's title (.page-head::before).
        // Rendered on the server so it is there on first paint; labels come from nav-config only.
        <style>{`:root{--nav-section:${JSON.stringify(here.label).replace(/</g, '\\3c ')}}`}</style>
      )}
      <aside
        id="sidebar"
        className={['sidebar', menu && 'show', drawn && 'rail'].filter(Boolean).join(' ')}
        aria-label="Main"
        onScroll={() => setTip(null)}
      >
        <div className="sb-brand">
          <Link href="/dashboard" aria-label="Edura home">
            <Logo />
          </Link>
          <small>Organization workspace</small>
        </div>
        <div className="sb-school">
          {brand?.hasLogo ? (
            <SchoolLogo code={brand.code} height={28} version={brand.version} />
          ) : (
            <Icon name="home" size={22} />
          )}
          <div>
            <small className="sb-kicker">Name of school</small>
            <strong title={institution}>{institution}</strong>
            <CampusSwitch campus={campus} campuses={campuses} canOrgLevel={canOrgLevel} />
          </div>
        </div>
        <InstituteSwitch current={institutionId} institutes={institutes} />
        <p className="sb-label">{portal.label} portal</p>
        <nav className="sb-nav">
          {groups.map((g, n) =>
            g.href ? (
              <Link
                key={g.label}
                href={g.href}
                aria-label={drawer ? portal.home : undefined}
                aria-current={active(g.href) ? 'page' : undefined}
                {...tipOf(portal.home)}
              >
                <Icon name="grid" size={18} />
                <span className="sb-text">{portal.home}</span>
              </Link>
            ) : (
              <button
                key={g.label}
                type="button"
                className={
                  [here?.label === g.label && !drawn && 'on', drawer === g.label && 'drawn']
                    .filter(Boolean)
                    .join(' ') || undefined
                }
                aria-expanded={drawer === g.label}
                aria-controls="sb-drawer"
                aria-label={drawer ? g.label : undefined}
                {...tipOf(g.label)}
                onClick={() => pick(g.label)}
              >
                <Icon name={GROUP_ICON[g.label] ?? 'grid'} size={18} />
                <span className="sb-text">{g.label}</span>
                <Icon name="chevron" size={14} />
              </button>
            ),
          )}
        </nav>
        <div className="sb-help">
          <button type="button" onClick={() => window.dispatchEvent(new Event('rahbar:open'))}>
            stuck? ask Rahbar —<br />
            it knows the whole guide
          </button>
          <a href="/how-it-works#guide" target="_blank" rel="noreferrer">
            Read the guide <Icon name="external" size={14} />
          </a>
        </div>
        <div className="sb-user">
          <div>
            <strong>{name}</strong>
            <small>{roles[0] ? roleLabel(roles[0]) : institution}</small>
          </div>
          <button type="button" aria-label="Sign out" title="Sign out" onClick={() => signOut()}>
            <Icon name="logout" size={20} />
          </button>
        </div>
      </aside>
      {drawn && tip && (
        <span className="sb-tip" role="tooltip" style={{ top: tip.y }}>
          {tip.label}
        </span>
      )}
      {drawn && (
        <>
          <section id="sb-drawer" className="sb-drawer" aria-label={`${drawn.label} pages`}>
            <div className="sb-drawer-head">
              <span className="sb-drawer-badge">
                <Icon name={GROUP_ICON[drawn.label] ?? 'grid'} size={18} />
              </span>
              <div>
                <strong>{drawn.label}</strong>
                <small>
                  {drawn.items.length} {drawn.items.length === 1 ? 'page' : 'pages'}
                </small>
              </div>
              <button
                type="button"
                aria-label={`Close ${drawn.label}`}
                onClick={() => setDrawer(null)}
              >
                <Icon name="close" size={18} />
              </button>
            </div>
            {drawn.items.length > 8 && (
              <label className="sb-drawer-find">
                <Icon name="search" size={16} />
                <span className="sr-only">Find a page in {drawn.label}</span>
                <input
                  type="search"
                  value={find}
                  placeholder={`Find in ${drawn.label}`}
                  onChange={(e) => setFind(e.target.value)}
                />
              </label>
            )}
            <ul>
              {shown.map((i, n) => (
                <Fragment key={i.href}>
                  {drawn.split && i.section && i.section !== shown[n - 1]?.section && (
                    <li className="sb-section">{i.section}</li>
                  )}
                  <li>
                    <Link
                      href={i.href}
                      aria-current={i === current ? 'page' : undefined}
                      onClick={(e) => openFeature(e, i.href, i.label)}
                    >
                      <Icon name={itemIcon(i.label, i.href)} size={16} />
                      <span>{i.label}</span>
                    </Link>
                  </li>
                </Fragment>
              ))}
              {shown.length === 0 && <li className="sb-drawer-empty">No pages match “{find}”.</li>}
            </ul>
          </section>
          <button
            type="button"
            className="sb-drawer-scrim"
            aria-label={`Close ${drawn.label}`}
            onClick={() => setDrawer(null)}
          />
        </>
      )}
      {menu && (
        <button
          type="button"
          className="sb-scrim"
          aria-label="Close menu"
          onClick={() => setMenu(false)}
        />
      )}
      <header className="topbar" ref={bar}>
        {brand && (
          <div
            className="brand-band topbar-band"
            style={{ background: brand.brandColor ?? undefined }}
          />
        )}
        <NotificationToasts onUnread={setUnread} />
        {adFor && ad && <AdInterstitial link={ad.link} feature={adFor.label} onDone={adDone} />}
        <button
          type="button"
          className="topbar-burger"
          aria-expanded={menu}
          aria-controls="sidebar"
          aria-label="Menu"
          onClick={() => setMenu((m) => !m)}
        >
          <Icon name={menu ? 'close' : 'menu'} />
        </button>
        <Link href="/dashboard" className="topbar-logo" aria-label="Edura home">
          <Logo />
        </Link>
        <p className="tb-crumbs">
          <span>{institution}</span> / <span>{page}</span>
        </p>
        <GlobalSearch
          permissions={permissions}
          roles={roles}
          features={features}
          campusId={campus?.id ?? null}
          campuses={campuses}
        />
        <span className="tb-portal">{portal.label} portal</span>
        <div className="dd bell-dd">
          <button
            type="button"
            className="bell-btn"
            aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}
            aria-expanded={open === 'bell'}
            aria-haspopup="true"
            title="Notifications"
            onClick={() => (open === 'bell' ? setOpen(null) : openBell())}
          >
            <Icon name="bell" size={22} />
            {unread > 0 && <span className="bell-dot" />}
          </button>
          {open === 'bell' && (
            <div className="dd-menu bell-menu">
              <div className="bell-head">
                <strong>Notifications</strong>
                {unread > 0 && (
                  <button type="button" onClick={readAll}>
                    Mark all as read
                  </button>
                )}
              </div>
              {items === null ? (
                <p className="bell-empty">Loading…</p>
              ) : items.length === 0 ? (
                <p className="bell-empty">You have no notifications.</p>
              ) : (
                <ul>
                  {items.slice(0, 8).map((n) => (
                    <li key={n.id}>
                      <button
                        type="button"
                        className={n.read ? 'bell-item' : 'bell-item unread'}
                        onClick={() => openItem(n)}
                      >
                        <strong>{n.title}</strong>
                        <span>{n.body}</span>
                        <small>
                          {new Date(n.at).toLocaleString('en-GB', {
                            timeZone: 'Asia/Karachi',
                            day: 'numeric',
                            month: 'short',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </small>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <Link className="bell-all" href="/communications/inbox">
                See all notifications
              </Link>
            </div>
          )}
        </div>
        <Link
          href="/messages"
          className="inbox-btn"
          aria-label={inbox ? `Messages, ${inbox} unread` : 'Messages'}
          aria-current={active('/messages') ? 'page' : undefined}
          title="Messages"
        >
          <Icon name="chat" size={21} />
          {inbox > 0 && <span className="inbox-count">{inbox > 99 ? '99+' : inbox}</span>}
        </Link>
        <div className="dd account-dd">
          <button
            type="button"
            className="tb-account"
            aria-label="My account"
            aria-expanded={open === 'account'}
            aria-haspopup="true"
            onClick={() => setOpen(open === 'account' ? null : 'account')}
          >
            <span className="tb-initials" aria-hidden="true">
              {initials}
            </span>
            <span>
              <strong>{name}</strong>
              <small>{roles[0] ? roleLabel(roles[0]) : 'Account settings'}</small>
            </span>
            <Icon name="chevron" size={18} />
          </button>
          {open === 'account' && (
            <div className="dd-menu account-menu">
              <div className="account-head">
                <span className="avatar-btn big" aria-hidden="true">
                  {initial}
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
                  <Link href="/communications/inbox">
                    <Icon name="bell" size={16} /> Notifications
                    {unread > 0 && (
                      <span className="count-badge">{unread > 99 ? '99+' : unread}</span>
                    )}
                  </Link>
                </li>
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
                  <button type="button" onClick={() => signOut(true)}>
                    <Icon name="logout" size={16} /> Sign out of all devices
                  </button>
                </li>
                <li>
                  <button type="button" onClick={() => signOut()}>
                    <Icon name="logout" size={16} /> Sign out
                  </button>
                </li>
              </ul>
            </div>
          )}
        </div>
      </header>
    </>
  );
}

const GROUP_ICON: Record<string, IconName> = {
  Academics: 'book',
  Results: 'medal',
  'AI Teacher': 'teacher',
  People: 'students',
  HR: 'staff',
  Admissions: 'cap',
  Communication: 'chat',
  Finance: 'fees',
  Reports: 'chart',
  Admin: 'settings',
  'My Account': 'user',
};

/** A page's icon in the drawer, from words in its name or address (first match wins). */
const ITEM_ICON: [RegExp, IconName][] = [
  [/attendance|phones/, 'attendance'],
  [/calendar|timetable|period|leave|schedul/, 'calendar'],
  [
    /fee|payment|receipt|voucher|finance|ledger|payroll|refund|concession|defaulter|collect|loan|salar/,
    'fees',
  ],
  [/exam|paper|gradebook|quiz|assessment|aptitude|remark|comment/, 'assessments'],
  [/certificate|leaderboard|appraisal|result/, 'medal'],
  [/report|overview|dashboard|comparison|usage/, 'chart'],
  [/library|course|pathway|subject|revise|learn|lesson|book/, 'book'],
  [
    /homework|worksheet|template|enquir|follow|review|requisition|approval|policy|polic|incident|form|field/,
    'clipboard',
  ],
  [/message|discussion|inbox|chat|assistant/, 'chat'],
  [/compose|campaign|announce|communication|notice/, 'megaphone'],
  [/meeting|live/, 'volume'],
  [/play/, 'play'],
  [/staff|teacher|hr\b|collector/, 'staff'],
  [/student|class|alumni|famil|people|user|admission|pipeline/, 'students'],
  [/role|security|password|audit|archived/, 'shield'],
  [/promotion|move|adjust|reconcil/, 'repeat'],
  [/inventory|stock|item|asset|supplier|purchase|store|receive|label/, 'building'],
  [/setting|integration|gateway|provider|background|subscription|campus|organi/, 'settings'],
  [/account|my\b/, 'user'],
  [/ai|generat/, 'star'],
];
function itemIcon(label: string, href: string): IconName {
  const text = `${label} ${href}`.toLowerCase();
  return ITEM_ICON.find(([re]) => re.test(text))?.[1] ?? 'circle';
}

/** The portal named in the Figma shell, from the person's roles. */
function PORTAL(roles: string[]): { label: string; home: string } {
  if (roles.some((r) => r !== 'teacher' && r !== 'student' && r !== 'guardian'))
    return { label: 'Admin', home: 'Overview' };
  if (roles.includes('teacher')) return { label: 'Teacher', home: 'Overview' };
  if (roles.includes('guardian')) return { label: 'Parent', home: 'Overview' };
  return { label: 'Student', home: 'My day' };
}
