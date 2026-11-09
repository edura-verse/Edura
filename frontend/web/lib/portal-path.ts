// Internal portal (spec 2026-11-09): the hidden path. Server-side only (never NEXT_PUBLIC_).
// PORTAL_PATH is the hidden first path segment, e.g. "_ops-3f9a...". School codes cannot contain
// "_", so it can never collide with an organization's address. Unset or too short = no portal.
export const PORTAL_PATH = process.env.PORTAL_PATH ?? '';
export const PORTAL_ON = /^_[a-z0-9-]{12,}$/.test(PORTAL_PATH);

/** Is this request path the portal (or under it)? */
export const isPortalPath = (pathname: string): boolean =>
  PORTAL_ON && (pathname === `/${PORTAL_PATH}` || pathname.startsWith(`/${PORTAL_PATH}/`));
