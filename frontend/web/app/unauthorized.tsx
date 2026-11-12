import Link from 'next/link';
import { ErrorScreen } from './error-screen';

export const metadata = { title: 'Please sign in' };

/** 401: no valid session (signed out elsewhere, expired, or every session was ended). */
export default function Unauthorized() {
  return (
    <ErrorScreen
      code="401"
      icon="key"
      title="Please sign in to continue"
      actions={
        <Link className="btn" href="/login">
          Sign in
        </Link>
      }
    >
      <p>
        Your session has ended: you signed out, it expired, or it was ended from another device.
        Sign in again to pick up where you left off.
      </p>
    </ErrorScreen>
  );
}
