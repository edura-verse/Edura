'use client';

import './globals.css';
import { ErrorScreen } from './error-screen';

/** Last resort when the root layout itself fails: it replaces the whole document. */
export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en">
      <body>
        <ErrorScreen
          code="500"
          icon="bell"
          title="Edura could not load"
          reference={error.digest}
          actions={
            <button type="button" className="btn" onClick={reset}>
              Try again
            </button>
          }
        >
          <p>
            Something went wrong while starting the app. Check your connection and try again; if it
            keeps happening, contact Edura support.
          </p>
        </ErrorScreen>
      </body>
    </html>
  );
}
