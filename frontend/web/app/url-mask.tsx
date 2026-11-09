'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { createContext, type ReactNode, useContext, useEffect, useState } from 'react';

const Ctx = createContext('/');

/** The page that is really open (path and query): the address bar only shows the mask. */
export const useView = () => useContext(Ctx);

const read = (name: string) =>
  decodeURIComponent(document.cookie.match(`(?:^|; )${name}=([^;]*)`)?.[1] ?? '') || null;

/**
 * Keeps the address bar on the mask (see proxy.ts) after every navigation and remembers the page
 * that is really open in the edura_view cookie and the history entry. Next's router sees the
 * replaceState, so usePathname() is the mask too; components that need the real page use useView().
 * `initial` is the view the proxy rendered for this page load.
 */
export function UrlMask({ initial, children }: { initial: string; children: ReactNode }) {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const [view, setView] = useState(initial);
  // The internal portal keeps its real address (proxy.ts marks its pages).
  const off = initial === 'portal';

  // biome-ignore lint/correctness/useExhaustiveDependencies: re-run after every navigation
  useEffect(() => {
    if (off) return;
    const mask = read('edura_mask') ?? '/';
    const atMask = location.pathname === mask;
    if (atMask && !location.search && history.state?.view === view) return; // already done
    const real = !atMask
      ? location.pathname + location.search
      : location.search
        ? view.split('?')[0] + location.search // router.push('?…') on the open page
        : initial;
    const hash = location.hash;
    history.replaceState({ view: real }, '', mask); // drops the #fragment, so scroll to it ourselves
    if (hash) requestAnimationFrame(() => document.getElementById(hash.slice(1))?.scrollIntoView());
    // biome-ignore lint/suspicious/noDocumentCookie: one fixed cookie; cookieStore is not universal
    document.cookie = `edura_view=${encodeURIComponent(real)}; path=/; samesite=lax`;
    setView(real);
  }, [pathname, search, view, initial]);

  // Back/forward restores a page without a navigation: the history entry says which.
  useEffect(() => {
    if (off) return;
    const pop = () => {
      const real = history.state?.view;
      if (typeof real !== 'string') return;
      // biome-ignore lint/suspicious/noDocumentCookie: one fixed cookie; cookieStore is not universal
      document.cookie = `edura_view=${encodeURIComponent(real)}; path=/; samesite=lax`;
      setView(real);
    };
    addEventListener('popstate', pop);
    return () => removeEventListener('popstate', pop);
  }, [off]);

  return <Ctx.Provider value={view}>{children}</Ctx.Provider>;
}
