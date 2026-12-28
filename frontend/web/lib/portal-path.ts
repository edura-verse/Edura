// Internal portal (spec 2026-11-09). Server-side only (never NEXT_PUBLIC_).
// PORTAL_PATH is the first path segment: "internalportal" (the address staff can type) or a hidden
// one, e.g. "_ops-3f9a...". Neither can collide with an organization's address: school codes cannot
// contain "_", and "internalportal" is reserved at sign-up. Unset or anything else = no portal.
export const PORTAL_PATH = process.env.PORTAL_PATH ?? '';
export const PORTAL_ON = /^(internalportal|_[a-z0-9-]{12,})$/.test(PORTAL_PATH);

/** Is this request path the portal (or under it)? */
export const isPortalPath = (pathname: string): boolean =>
  PORTAL_ON && (pathname === `/${PORTAL_PATH}` || pathname.startsWith(`/${PORTAL_PATH}/`));
