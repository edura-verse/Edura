import { FEATURES, type Feature } from './features';
import { NAV, visible } from './nav-config';

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

/**
 * Guide features this person can use: the page must be in their menu (same rule as the left menu,
 * matched by the longest menu link the feature's address starts with) and they must pass the guide's
 * gate. Pages outside the menu (account, security, communications) rely on the gate alone.
 */
export function myFeatures(
  permissions: string[],
  roles: string[],
  features: string[],
  list: Feature[] = FEATURES,
): Feature[] {
  const items: { href: string }[] = NAV.flatMap((g) =>
    g.href ? [{ href: g.href }] : g.items.map((i) => ({ href: i.href })),
  );
  const mine = new Set(
    NAV.flatMap((g) =>
      g.href ? [g.href] : visible(g.items, permissions, roles, features).map((i) => i.href),
    ),
  );
  return list.filter((f) => {
    if (f.perm && !permissions.includes(f.perm)) return false;
    // 'staff' = anyone who is not a student or a guardian (the same rule as a menu item's `staff` flag)
    if (f.role === 'staff') {
      if (roles.some((r) => r === 'student' || r === 'guardian')) return false;
    } else if (f.role && !roles.includes(f.role)) return false;
    const path = f.href.split(/[?#]/)[0] ?? '';
    const page = items
      .filter((i) => path === i.href || path.startsWith(`${i.href}/`))
      .sort((a, b) => b.href.length - a.href.length)[0];
    return !page || mine.has(page.href);
  });
}

/** The element a `#slug` points at: by id, else a heading or plain button with that text. */
export function target(hash: string): HTMLElement | null {
  const id = decodeURIComponent(hash.replace(/^#/, ''));
  if (!id) return null;
  const byId = document.getElementById(id);
  if (byId) return byId;
  for (const el of document.querySelectorAll<HTMLElement>(
    'h1, h2, h3, legend, summary, button[type="button"]',
  ))
    if (slug(el.textContent ?? '') === id) return el;
  return null;
}

/**
 * After opening a feature's page: waits (up to 3 s, the page may still be loading) for the element,
 * then scrolls to it and flashes it. A pop-up button or a folded section is opened; nothing that
 * submits or navigates is ever clicked.
 */
export function reveal(hash: string, tries = 30) {
  if (!hash) return;
  const el = target(hash);
  if (!el) {
    if (tries > 0) setTimeout(() => reveal(hash, tries - 1), 100);
    return;
  }
  const details = el.closest('details');
  if (details) details.open = true;
  if (el instanceof HTMLButtonElement && el.type === 'button') el.click();
  const box = el.closest('section, .card, form') ?? el;
  box.scrollIntoView({ behavior: 'smooth', block: 'center' });
  box.animate?.(
    [
      { boxShadow: '0 0 0 0 rgb(40 92 73 / 0)' },
      { boxShadow: '0 0 0 4px rgb(40 92 73 / 0.35)' },
      { boxShadow: '0 0 0 0 rgb(40 92 73 / 0)' },
    ],
    { duration: 1600, iterations: 1, easing: 'ease-in-out' },
  );
}
