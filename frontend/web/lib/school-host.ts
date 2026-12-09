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
