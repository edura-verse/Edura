'use client';

import { type ReactNode, useState } from 'react';
import { download } from '../../lib/client';
import { hintProps } from '../../lib/hints';

/** An export button: saves the file through `download`, so a password check can pop up first. */
export function DownloadButton({
  path,
  name,
  hint,
  children,
}: {
  /** The API route, without /api. */
  path: string;
  /** File name used when the server does not name it. */
  name: string;
  hint?: Parameters<typeof hintProps>[0];
  children: ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <button
        type="button"
        className="btn secondary"
        disabled={busy}
        {...(hint ? hintProps(hint) : {})}
        onClick={async () => {
          setBusy(true);
          setError(await download(path, name));
          setBusy(false);
        }}
      >
        {children}
      </button>
      {error && (
        <span role="alert" className="alert">
          {error}
        </span>
      )}
    </>
  );
}
