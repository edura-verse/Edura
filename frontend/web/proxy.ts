import { randomUUID } from 'node:crypto';
import { type NextRequest, NextResponse } from 'next/server';
import { API_ORIGIN } from './lib/api-origin';
import { clientIp, rateKey } from './lib/client-ip';
import { isPortalPath } from './lib/portal-path';
import { customDomainFromHost, SITE_DOMAIN, schoolFromHost } from './lib/school-host';

/**
 * The address bar only ever shows the domain (signed out) or the domain plus the organization's
 * code (signed in): the "mask". The page that is really open (the "view") lives in a cookie:
 *  - a page load of the mask rewrites to the remembered view (a query string on the mask comes
 *    from a filter form or router.push('?…') on that view);
 *  - a page load of a real page (typed, bookmarked, redirected) remembers it and goes to the mask;
 *  - a page load of anything else (another organization's code, a typo) goes to the mask
 *    untouched, so whatever was open simply refreshes;
 *  - a client-side navigation passes through; url-mask.tsx then puts the mask back in the address
 *    bar and remembers the page (link prefetches look the same here, so the proxy must not).
 * The BACKEND is asked for the session before anything renders; pages still call requireSession()
 * (defence in depth). Fails closed: backend unreachable = signed out.
 */
const VIEW = 'edura_view';
const MASK = 'edura_mask';
/** A page asked for while signed out (a meeting link), opened once right after signing in. */
const NEXT = 'edura_next';
/** Carries a sign-in from here to the organization's own address: one minute, all our addresses. */
const HANDOFF = 'edura_handoff';
/** The organization a visitor was last moved to (its code, not a secret), so old links still work. */
const ORG = 'edura_org';
/** Pages that exist while signed out. */
const PUBLIC =
  /^\/(login(\/[a-z-]+)?|signup|home|how-it-works|pricing|enquire\/[a-z0-9][a-z0-9-]{1,38}[a-z0-9])?$/; // os-s5: enquire
/** Public pages that still make sense while signed in. */
const INFO = new Set(['/', '/home', '/how-it-works', '/pricing']);
/**
 * os-s5: an organization's public enquiry form. Its shareable address is /<code>/enquire (or /enquire
 * on the organization's own address); the page that really renders is /enquire/<code>. Like the other
 * public pages it is remembered in the view cookie and shown behind the mask.
 */
const ENQUIRE_URL = /^\/([a-z0-9][a-z0-9-]{1,38}[a-z0-9])\/enquire$/;
const ENQUIRE_PAGE = /^\/enquire\/[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;
/** Main-site pages: on a school's own address they live on the main domain instead. */
const MAIN_ONLY = /^\/(signup|pricing|how-it-works|home)$/;
/**
 * Every top-level page segment: a remembered view that is not in here falls back to the dashboard, so
 * a page left out "throws the user to Overview" on any refresh. test/proxy-pages.test.ts walks app/
 * and fails on a missing one. The backend reserves them as school codes (signup.controller.ts).
 */
const PAGES = new Set([
  'academics',
  'account',
  'admin',
  'admissions', // os-s5
  'ai',
  'appraisals',
  'approvals',
  'discussions',
  'enquire', // os-s5
  'assessments',
  'attendance',
  'change-password',
  'communications',
  'contact-changes',
  'courses',
  'dashboard',
  'family',
  'fees',
  'finance',
  'home',
  'how-it-works',
  'hr',
  'inventory', // os-s8
  'learn',
  'learning',
  'leave',
  'login',
  'meet',
  'meetings',
  'messages',
  'pathways',
  'payroll',
  'people',
  'play',
  'pricing',
  'quizzes',
  'quotes',
  'reports', // os-s10
  'requisitions',
  'results',
  'security',
  'signup',
  'staff',
  'store',
  'students',
  'verify-email',
]);
const COOKIE = {
  path: '/',
  sameSite: 'lax' as const,
  secure: process.env.NODE_ENV === 'production',
  maxAge: 7 * 24 * 60 * 60,
};

/** Marks our own rewrite's second pass; random per process, so visitors cannot fake it. */
const PASS = randomUUID();

// ponytail: in-process fixed window, like the API's limiters; fine for one web node.
const PAGE_LIMIT = 600; // page and navigation requests per visitor IP per minute
const pageHits = new Map<string, { n: number; resetAt: number }>();
function pageLimited(ip: string, now = Date.now()): number | null {
  if (pageHits.size > 10_000)
    for (const [k, v] of pageHits) if (v.resetAt <= now) pageHits.delete(k);
  const key = rateKey(ip);
  let e = pageHits.get(key);
  if (!e || e.resetAt <= now) {
    e = { n: 0, resetAt: now + 60_000 };
    pageHits.set(key, e);
  }
  return ++e.n > PAGE_LIMIT ? Math.ceil((e.resetAt - now) / 1000) : null;
}

/** 429 as a small Edura page (styles inline: the app's stylesheet is not part of this reply). */
function tooMany(wait: number) {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="refresh" content="${wait}"><title>Too many requests · Edura</title><style>
:root{color-scheme:light dark;--bg:#f6f8f5;--card:#fff;--text:#1d2939;--muted:#5d6b7a;--brand:#298559;--line:#e4e7ec}
@media (prefers-color-scheme:dark){:root{--bg:#0f1512;--card:#17201b;--text:#e7ece9;--muted:#9aa8a0;--brand:#5cc28f;--line:#2a352f}}
body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px 16px;box-sizing:border-box;background:var(--bg);color:var(--text);font:16px/1.5 system-ui,sans-serif}
main{width:min(100%,480px);padding:32px 28px;text-align:center;background:var(--card);border:1px solid var(--line);border-radius:16px}
.logo{font-weight:700;font-size:1.25rem;color:var(--text)}.logo b{color:var(--brand)}
.code{margin:20px 0 4px;font-size:.8125rem;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:var(--brand)}
h1{margin:0 0 8px;font-size:1.6rem}p{margin:0;color:var(--muted)}
</style></head><body><main><div class="logo">Edura<b>.</b></div><p class="code">Error 429</p><h1>Slow down a little</h1><p>Too many requests came from your network in the last minute. This page reloads by itself in about ${wait} seconds.</p></main></body></html>`;
  return new NextResponse(html, {
    status: 429,
    headers: { 'retry-after': String(wait), 'content-type': 'text/html; charset=utf-8' },
  });
}

interface Me {
  institutionSlug: string | null;
  mustChangePassword: boolean;
  /** A username account that has not added its number and email yet (spec 2026-12-15 §2.3). */
  mustVerifyEmail?: boolean;
  mustSetBranding?: boolean;
  mfaRequired?: boolean;
  mfaVerified?: boolean;
  roles?: string[];
}

/** A remembered view this visitor may open, or null (a default is used instead). */
function allowed(raw: string | undefined, me: Me | null): string | null {
  if (!raw?.startsWith('/') || raw.startsWith('//')) return null;
  const u = new URL(raw, 'http://view');
  if (u.origin !== 'http://view') return null;
  const isPublic = PUBLIC.test(u.pathname);
  // Public pages take no query string; dropping it means nothing typed into a sign-in form that was
  // submitted before its script loaded can end up remembered in the view cookie.
  // The one exception is the pricing page's plan choice on sign-up: a plan key, never typed input.
  if (!me) {
    if (!isPublic) return null;
    const plan = u.pathname === '/signup' ? u.searchParams.get('plan') : null;
    return plan && /^[a-z_]{2,30}$/.test(plan) ? `/signup?plan=${plan}` : u.pathname;
  }
  // sign-in pages make no sense while signed in; the home page does
  if (isPublic && !INFO.has(u.pathname) && !ENQUIRE_PAGE.test(u.pathname)) return null;
  return u.pathname === '/' || PAGES.has(u.pathname.split('/')[1]) ? u.pathname + u.search : null;
}

// Which organization has verified an own domain (edura.zenithofficial.com -> zenithofficial.com).
// Kept for a minute (a miss for 15 seconds), so a visit costs one lookup, not one per request.
const owners = new Map<string, { code: string | null; at: number }>();

/** The organization code, null when no organization has verified `domain`, undefined when the API could not say. */
async function orgForDomain(domain: string, ip: string): Promise<string | null | undefined> {
  const kept = owners.get(domain);
  if (kept && Date.now() - kept.at < (kept.code ? 60_000 : 15_000)) return kept.code;
  try {
    const r = await fetch(`${API_ORIGIN}/v1/host-lookup/${encodeURIComponent(domain)}`, {
      headers: { 'x-forwarded-for': ip },
      cache: 'no-store',
      signal: AbortSignal.timeout(3000),
    });
    if (r.status !== 200 && r.status !== 404) return undefined;
    const code = r.status === 200 ? (((await r.json()) as { code?: string }).code ?? null) : null;
    if (owners.size >= 200) owners.delete(owners.keys().next().value as string);
    owners.set(domain, { code, at: Date.now() });
    return code;
  } catch {
    return undefined;
  }
}

/** The same path on the main domain (https in production; dev keeps its protocol and port). */
function toMain(req: NextRequest) {
  return toHost(req, SITE_DOMAIN as string);
}

function toHost(req: NextRequest, hostname: string) {
  const main = req.nextUrl.clone();
  main.hostname = hostname;
  if (process.env.NODE_ENV === 'production') {
    main.protocol = 'https:';
    main.port = '';
  }
  return main;
}

const handoffCookie = (maxAge: number) => ({
  ...COOKIE,
  httpOnly: true,
  domain: SITE_DOMAIN,
  maxAge,
});

/** On the organization's address: trade the ticket for this host's session cookie, then reload. */
async function arrive(req: NextRequest, school: string, ticket: string, ip: string) {
  const r = await fetch(`${API_ORIGIN}/v1/auth/handoff/redeem`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-forwarded-for': ip,
      // Recorded on the new session, shown to the person under their recent sign-ins.
      'user-agent': req.headers.get('user-agent') ?? '',
    },
    body: JSON.stringify({ ticket, school }),
    cache: 'no-store',
  }).catch(() => null);
  const res = NextResponse.redirect(toHost(req, `${school}.${SITE_DOMAIN}`));
  // Before the API's cookie: the cookie helper rewrites every Set-Cookie header it did not make.
  res.cookies.set(HANDOFF, '', handoffCookie(0));
  for (const c of r?.ok ? r.headers.getSetCookie() : []) res.headers.append('set-cookie', c);
  return res;
}

/**
 * Sends a signed-in person to their organization's own address, <code>.<SITE_DOMAIN>, still signed
 * in. Null when it cannot be done now (the page is then served where it was asked for). A one-word
 * site domain (localhost) is left alone: browsers refuse a cookie for it.
 */
async function moveToOrg(req: NextRequest, me: Me, view: string, ip: string) {
  const code = me.institutionSlug;
  if (!SITE_DOMAIN?.includes('.') || !code) return null;
  if (schoolFromHost(`${code}.${SITE_DOMAIN}`, SITE_DOMAIN) !== code) return null;
  // Steps still to be done are done where they started.
  if (me.mustChangePassword || me.mustVerifyEmail || me.mustSetBranding) return null;
  // The owner has to set up two-step sign-in before anything else. Others may put it off for as long
  // as they like, so it cannot keep them on the main address.
  if (me.mfaRequired && !me.mfaVerified && me.roles?.includes('owner')) return null;
  const to = new URL(view, 'http://view');
  if (!PAGES.has(to.pathname.split('/')[1]) || PUBLIC.test(to.pathname)) return null;
  if (MAIN_ONLY.test(to.pathname) || ENQUIRE_PAGE.test(to.pathname)) return null;
  const r = await fetch(`${API_ORIGIN}/v1/auth/handoff`, {
    method: 'POST',
    headers: { cookie: req.headers.get('cookie') ?? '', 'x-forwarded-for': ip },
    cache: 'no-store',
  }).catch(() => null);
  if (!r?.ok) return null;
  const { ticket } = (await r.json()) as { ticket: string };
  const url = toHost(req, `${code}.${SITE_DOMAIN}`);
  url.pathname = to.pathname;
  url.search = to.search;
  const res = NextResponse.redirect(url);
  res.cookies.set(HANDOFF, ticket, handoffCookie(60));
  res.cookies.set(ORG, code, { ...COOKIE, domain: SITE_DOMAIN });
  return res;
}

/**
 * Signed out on the main address, asking for a portal page or for `/<code>`, after having been moved
 * to an organization's address: the session is over there, so the old link goes there too.
 */
function followToOrg(req: NextRequest) {
  const code = req.cookies.get(ORG)?.value;
  if (!code || !SITE_DOMAIN?.includes('.')) return null;
  if (schoolFromHost(`${code}.${SITE_DOMAIN}`, SITE_DOMAIN) !== code) return null;
  const { pathname } = req.nextUrl;
  const portal = PAGES.has(pathname.split('/')[1]) && !PUBLIC.test(pathname);
  const masked = pathname === `/${code}`;
  if (!masked && (!portal || MAIN_ONLY.test(pathname) || ENQUIRE_PAGE.test(pathname))) return null;
  const url = toHost(req, `${code}.${SITE_DOMAIN}`);
  if (masked) url.pathname = '/';
  return NextResponse.redirect(url);
}

export async function proxy(req: NextRequest) {
  // Every request to the API (the /api rewrite and server-side fetches) carries the visitor's real
  // IP in x-forwarded-for, replacing anything the visitor sent; the API trusts it from this server.
  const ip = clientIp(req.headers);
  // A school's own address: <code>.<SITE_DOMAIN> (null on the main domain or when SITE_DOMAIN is unset).
  const host = req.headers.get('host') || req.nextUrl.host;
  let school = schoolFromHost(host, SITE_DOMAIN);
  // Any other name under the domain (www, a name that is not a school code): the tunnel's wildcard
  // route sends it here too. It is never a school and never the owner portal.
  let otherSub =
    !school && !!SITE_DOMAIN && host.toLowerCase().replace(/:\d+$/, '').endsWith(`.${SITE_DOMAIN}`);
  // An organization's own domain (edura.zenithofficial.com): a school address like any other once the
  // API says an organization verified the domain. One nobody verified is a stray name, like www.
  const ownDomain =
    !school && !otherSub && !req.nextUrl.pathname.startsWith('/api/')
      ? customDomainFromHost(host, SITE_DOMAIN)
      : null;
  if (ownDomain) {
    const owner = await orgForDomain(ownDomain, ip);
    if (owner) school = owner;
    else if (owner === null) otherSub = true;
  }
  // ENTERPRISE_ONLY_ADDRESS: to limit addresses to Enterprise, look the plan up here and treat
  // `school` as null otherwise. Owner decision 2026-12-09: every plan (it costs nothing to run).
  if (req.nextUrl.pathname.startsWith('/api/')) {
    const headers = new Headers(req.headers);
    headers.set('x-forwarded-for', ip);
    headers.delete('x-edura-pass');
    headers.delete('x-edura-school');
    return NextResponse.next({ request: { headers } });
  }
  // The internal portal (hidden path) has its own sign-in and no URL mask: pass it straight through,
  // after the page rate limit, marked so the mask stays off on its pages.
  // Cloudflare Access guards the owner portal on the main host only: never serve it elsewhere.
  if ((school || otherSub) && isPortalPath(req.nextUrl.pathname))
    return new NextResponse(null, { status: 404 });
  if (otherSub) return NextResponse.redirect(toMain(req));
  if (isPortalPath(req.nextUrl.pathname)) {
    const wait = pageLimited(ip);
    if (wait !== null) return tooMany(wait);
    const headers = new Headers(req.headers);
    headers.set('x-forwarded-for', ip);
    headers.set('x-edura-view', 'portal');
    headers.delete('x-edura-pass');
    headers.delete('x-edura-school');
    return NextResponse.next({ request: { headers } });
  }
  // Next runs the proxy again for the request a rewrite produces; that run carries our marker.
  const rewritten = req.headers.get('x-edura-pass') === PASS;
  const wait = rewritten ? null : pageLimited(ip);
  if (wait !== null) return tooMany(wait);

  // The second run needs no session lookup, and must not set cookies: its Set-Cookie would
  // replace the first run's. The request already carries our headers.
  if (rewritten) return NextResponse.next();

  if (school && MAIN_ONLY.test(req.nextUrl.pathname)) return NextResponse.redirect(toMain(req));

  const ticket = req.cookies.get(HANDOFF)?.value;
  const loading = req.headers.get('sec-fetch-dest') === 'document' && req.method === 'GET';
  if (ticket && loading && school && !ownDomain) return arrive(req, school, ticket, ip);

  const cookie = req.headers.get('cookie');
  const me = cookie
    ? await fetch(`${API_ORIGIN}/v1/auth/me`, {
        headers: { cookie, 'x-forwarded-for': ip },
        cache: 'no-store',
      })
        .then((r) => (r.ok ? (r.json() as Promise<Me>) : null))
        .catch(() => null)
    : null;
  if (loading && !me && !school && !ownDomain) {
    const followed = followToOrg(req);
    if (followed) return followed;
  }
  // A school's own address already names the school: its mask is just "/".
  const mask = school ? '/' : me?.institutionSlug ? `/${me.institutionSlug}` : '/';
  const { search } = req.nextUrl;
  // os-s5: /<code>/enquire (and /enquire on a school's own address) is the page /enquire/<code>.
  const enquireCode =
    ENQUIRE_URL.exec(req.nextUrl.pathname)?.[1] ??
    (school && req.nextUrl.pathname === '/enquire' ? school : null);
  const pathname =
    enquireCode && !PAGES.has(enquireCode) ? `/enquire/${enquireCode}` : req.nextUrl.pathname;
  // Next strips its own navigation headers before the proxy runs; browsers mark page loads instead.
  const pageLoad = req.headers.get('sec-fetch-dest') === 'document';

  const withView = (view: string) => {
    const headers = new Headers(req.headers);
    headers.set('x-edura-view', view);
    headers.set('x-edura-pass', PASS);
    headers.set('x-forwarded-for', ip);
    // Pages read the school address from this (lib/school-brand.ts); never from the visitor.
    headers.delete('x-edura-school');
    if (school) headers.set('x-edura-school', school);
    return { request: { headers } };
  };
  const remember = (res: NextResponse, view?: string) => {
    res.cookies.set(MASK, mask, COOKIE);
    if (view) res.cookies.set(VIEW, view, COOKIE);
    return res;
  };

  // Not from an organization's own domain: the ticket cookie cannot be set from there.
  if (loading && !ownDomain && me && me.institutionSlug !== school) {
    const asked =
      pathname === mask
        ? (allowed(req.cookies.get(VIEW)?.value, me) ?? '/dashboard')
        : pathname + search;
    const view = pathname === mask && search ? asked.split('?')[0] + search : asked;
    // The public home on the mask stays; only pages of the portal move.
    const moved = await moveToOrg(req, me, view, ip);
    if (moved) return moved;
  }

  if (pathname === mask && !rewritten) {
    let view = allowed(req.cookies.get(VIEW)?.value, me) ?? (me ? '/dashboard' : '/');
    // The public home and other main-site pages belong to the main domain.
    if (school && (view === '/' || MAIN_ONLY.test(view.split('?')[0])))
      view = me ? '/dashboard' : '/login';
    if (search) view = view.split('?')[0] + search;
    const next =
      me && !me.mustChangePassword && !me.mustVerifyEmail
        ? allowed(req.cookies.get(NEXT)?.value, me)
        : null;
    if (next) view = next;
    if (me?.mustChangePassword) view = '/change-password';
    else if (me?.mustVerifyEmail) view = '/dashboard';
    const res = remember(NextResponse.rewrite(new URL(view, req.url), withView(view)), view);
    if (next) res.cookies.delete(NEXT);
    return res;
  }

  if (pageLoad) {
    const res = NextResponse.redirect(new URL(mask, req.url));
    if (!PAGES.has(pathname.split('/')[1])) return res; // not a page of ours: only refresh
    // Signed out: sign in first, then come back to this page (checked again by allowed()).
    if (!me && !PUBLIC.test(pathname))
      res.cookies.set(NEXT, pathname + search, { ...COOKIE, maxAge: 15 * 60 });
    return remember(res, allowed(pathname + search, me) ?? (me ? '/dashboard' : '/login'));
  }

  if (!me) {
    if (!PUBLIC.test(pathname)) return NextResponse.redirect(new URL('/login', req.url));
  } else if (me.mustChangePassword && pathname !== '/change-password') {
    return NextResponse.redirect(new URL('/change-password', req.url));
  } else if (!me.mustChangePassword && me.mustVerifyEmail && pathname !== '/dashboard') {
    return NextResponse.redirect(new URL('/dashboard', req.url));
  }
  return remember(NextResponse.next(withView(pathname + search)));
}

export const config = {
  // Pages and the /api proxy; not Next's own files or static assets.
  matcher: ['/((?!_next/|__nextjs|favicon\\.ico|.*\\.[a-z0-9]+$).*)', '/api/:path*'],
};
