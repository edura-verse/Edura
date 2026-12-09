import Link from 'next/link';
import { BackButton, ErrorScreen } from './error-screen';

export const metadata = { title: 'No access' };

/** 403: signed in, but this role may not open the page (requirePermission calls forbidden()). */
export default function Forbidden() {
  return (
    <ErrorScreen
      code="403"
      icon="lock"
      title="You don’t have access to this page"
      actions={
        <>
          <BackButton />
          <Link className="btn" href="/dashboard">
            Go to dashboard
          </Link>
        </>
      }
    >
      <p>
        Your role at this organization does not include it. If you need it for your work, ask your
        organization’s administrator to give your role this permission.
      </p>
    </ErrorScreen>
  );
}
