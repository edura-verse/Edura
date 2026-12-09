const CODE = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;

/** Own origins only: the listed ones, plus https://<school-code>.<SITE_DOMAIN> (school addresses). */
export function originAllowed(origin: string, list: string[], siteDomain: string | undefined) {
  if (list.includes(origin)) return true;
  if (!siteDomain) return false;
  const suffix = `.${siteDomain}`;
  if (!origin.startsWith('https://') || !origin.endsWith(suffix)) return false;
  const code = origin.slice('https://'.length, -suffix.length);
  return code !== 'www' && CODE.test(code);
}
