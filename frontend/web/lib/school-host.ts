/** Same shape as the institutions_slug_format database check: a valid DNS label. */
const CODE = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;

/**
 * The school code when the visitor opened `<code>.<SITE_DOMAIN>` (a school's own address), else null.
 * Exactly one label in front of the site domain; `www` is the main site. Empty site domain = off.
 */
export function schoolFromHost(host: string | null, siteDomain: string | undefined): string | null {
  const root = siteDomain?.trim().toLowerCase();
  if (!host || !root) return null;
  const name = host.toLowerCase().replace(/:\d+$/, '');
  if (!name.endsWith(`.${root}`)) return null;
  const code = name.slice(0, -root.length - 1);
  return code !== 'www' && CODE.test(code) ? code : null;
}

export const SITE_DOMAIN = process.env.SITE_DOMAIN?.trim().toLowerCase() || undefined;

/** Same shape as the institution_settings_custom_domain_format database check. */
const DOMAIN = /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/**
 * The first word of the product domain ("edura" in edura.com): an organization's own domain is
 * reached at `<label>.<its domain>`, for example edura.zenithofficial.com. A one-word site domain
 * (localhost, in development) has no word of its own, so the label is "edura".
 */
export function siteLabel(siteDomain: string | undefined): string {
  const parts = siteDomain?.trim().toLowerCase().split('.') ?? [];
  return parts.length > 1 && parts[0] ? parts[0] : 'edura';
}

/**
 * The domain behind an own address: `edura.zenithofficial.com:3100` gives `zenithofficial.com`.
 * Null for anything not shaped `<label>.<domain>` and for the product's own domain and its names.
 * Only a SHAPE: whether an organization verified that domain is the API's answer (host-lookup).
 */
export function customDomainFromHost(
  host: string | null,
  siteDomain: string | undefined,
): string | null {
  const site = siteDomain?.trim().toLowerCase();
  if (!host || !site) return null;
  const name = host.toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '');
  const head = `${siteLabel(site)}.`;
  if (!name.startsWith(head)) return null;
  const domain = name.slice(head.length);
  if (!DOMAIN.test(domain) || domain === site || domain.endsWith(`.${site}`)) return null;
  return domain;
}

/**
 * The address an organization's people sign in at: `<code>.<SITE_DOMAIN>`, https on the real site and
 * the current port in development (`http://zenithofficial.localhost:3000`). Null while SITE_DOMAIN is
 * unset (school addresses are off). `host` is the Host header of the page being served.
 */
export function schoolOrigin(
  code: string,
  host: string | null,
  siteDomain: string | undefined = SITE_DOMAIN,
  production: boolean = process.env.NODE_ENV === 'production',
): string | null {
  const root = siteDomain?.trim().toLowerCase();
  if (!root || !code) return null;
  const port = production ? '' : (/:(\d+)$/.exec(host ?? '')?.[1] ?? '');
  return `${production ? 'https' : 'http'}://${code.toLowerCase()}.${root}${port ? `:${port}` : ''}`;
}

/**
 * Edura's own main address as a visitor types it: SITE_DOMAIN, with the current port in development
 * (`localhost:3000`). Null while SITE_DOMAIN is unset. Never "this host minus its first label": that
 * is only right for `<code>.<SITE_DOMAIN>`, and on an organization's own domain it would be the
 * organization's own website.
 */
export function mainHost(
  host: string | null,
  siteDomain: string | undefined = SITE_DOMAIN,
  production: boolean = process.env.NODE_ENV === 'production',
): string | null {
  const root = siteDomain?.trim().toLowerCase();
  if (!root) return null;
  const port = production ? '' : (/:(\d+)$/.exec(host ?? '')?.[1] ?? '');
  return port ? `${root}:${port}` : root;
}
