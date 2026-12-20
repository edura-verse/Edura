import { getSession } from '../lib/session';
import { NotFoundScreen } from './error-screen';

export const metadata = { title: 'Page not found' };

/** 404: a page or record that does not exist (or was removed), e.g. a deleted course. */
export default async function NotFound() {
  return <NotFoundScreen signedIn={Boolean(await getSession())} />;
}
