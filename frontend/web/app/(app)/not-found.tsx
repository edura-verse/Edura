import { NotFoundScreen } from '../error-screen';

export const metadata = { title: 'Page not found' };

/** 404 inside the portal (a removed record, notFound()): drawn in the page area (Figma O10). */
export default function PortalNotFound() {
  return <NotFoundScreen signedIn inApp />;
}
