import { ForbiddenScreen } from './error-screen';

export const metadata = { title: 'No access' };

/** 403: signed in, but this role may not open the page (requirePermission calls forbidden()). */
export default function Forbidden() {
  return <ForbiddenScreen />;
}
