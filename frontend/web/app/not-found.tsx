import Link from 'next/link';
import { getSession } from '../lib/session';
import { BackButton, ErrorScreen } from './error-screen';

export const metadata = { title: 'Page not found' };

/** 404: a page or record that does not exist (or was removed), e.g. a deleted course. */
export default async function NotFound() {
  const signedIn = Boolean(await getSession());
  return (
    <ErrorScreen
      code="404"
      icon="search"
      title="We couldn’t find that page"
      actions={
        <>
          <BackButton />
          <Link className="btn" href={signedIn ? '/dashboard' : '/home'}>
            {signedIn ? 'Go to dashboard' : 'Go to Edura home'}
          </Link>
        </>
      }
    >
      <p>
        It may have been moved or deleted, or the link has a typo. Records such as a student, course
        or quote disappear here once they are removed.
      </p>
    </ErrorScreen>
  );
}
