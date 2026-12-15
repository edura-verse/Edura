'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { messageFor, send } from '../../../lib/client';
import { hintProps } from '../../../lib/hints';
import { InfoHint } from '../info-hint';

/**
 * A student not yet paid for: on a quote, manage them there (the quote is re-priced); on no quote
 * (added before the Student Store), they can be deleted outright.
 */
export function PendingStudent({
  userId,
  name,
  quote,
  after,
  compact,
}: {
  userId: string;
  name: string;
  quote: { id: string; label: string } | null;
  /** Where to go after deleting (the student's own page no longer exists). */
  after?: string;
  compact?: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (quote)
    return (
      <Link
        className={compact ? 'btn small secondary' : 'btn secondary'}
        href={`/quotes/${quote.id}`}
        {...hintProps('students.quote.open')}
      >
        Quote {quote.label}
      </Link>
    );
  return (
    <>
      <button
        type="button"
        className={compact ? 'btn small secondary danger-text' : 'btn secondary danger-text'}
        disabled={busy}
        {...hintProps('students.delete_unpaid')}
        onClick={async () => {
          if (
            !window.confirm(
              `Delete ${name}? They were never paid for, so their account (and their guardian's, if they have no other child here) is removed. This cannot be undone.`,
            )
          )
            return;
          setBusy(true);
          const r = await send('DELETE', `/people/students/${userId}`);
          setBusy(false);
          if (!r.ok)
            return setErr(
              messageFor(r.data.code, {
                RESOURCE_CONFLICT:
                  'This student is on a quote: remove them from the quote instead.',
                QUOTE_LOCKED: 'This student is already paid for and active: archive them instead.',
              }),
            );
          if (after) router.replace(after);
          else router.refresh();
        }}
      >
        Delete student
      </button>
      <InfoHint id="students.delete_unpaid" />
      {err && (
        <p role="alert" className="alert">
          {err}
        </p>
      )}
    </>
  );
}
