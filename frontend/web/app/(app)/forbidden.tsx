import { ForbiddenScreen } from '../error-screen';

export const metadata = { title: 'No access' };

/** 403 inside the portal: drawn in the page area, under the menu and top bar (Figma O09). */
export default function PortalForbidden() {
  return <ForbiddenScreen inApp />;
}
