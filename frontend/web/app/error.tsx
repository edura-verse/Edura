'use client';

import Link from 'next/link';
import { ErrorScreen } from './error-screen';

/** 500: something broke while showing a page. "Try again" re-renders it. */
export default function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <ErrorScreen
      code="500"
      icon="bell"
      title="Something went wrong on our side"
      reference={error.digest}
      actions={
        <>
          <Link className="btn secondary" href="/dashboard">
            Go to dashboard
          </Link>
          <button type="button" className="btn" onClick={reset}>
            Try again
          </button>
        </>
      }
    >
      <p>
        This page could not be shown. Nothing you saved is lost. Try again in a moment; if it keeps
        happening, contact Edura support.
      </p>
    </ErrorScreen>
  );
}
