'use client';

import Link from 'next/link';
import { useState } from 'react';
import { todayPk } from '../../lib/format';
import { Icon } from '../icons';

/** The free-trial band. Closing it hides it for the rest of today (Pakistan time); the layout reads the cookie. */
export function TrialBand({ days, ended }: { days: number; ended: boolean }) {
  const [hidden, setHidden] = useState(false);
  if (hidden) return null;
  return (
    <div className="trial-band">
      <span>
        <Icon name="cap" size={20} />
        <strong>Free trial:</strong>{' '}
        {ended
          ? 'your Edura trial has ended.'
          : days === 0
            ? 'ends today.'
            : `${days} day${days === 1 ? '' : 's'} remaining on your Edura trial.`}
      </span>
      <span className="trial-actions">
        <Link className="btn" href="/admin/subscription">
          Choose a plan
        </Link>
        <button
          type="button"
          className="trial-close"
          aria-label="Hide for today"
          title="Hide for today"
          onClick={() => {
            // biome-ignore lint/suspicious/noDocumentCookie: one non-sensitive UI preference the server layout must read
            document.cookie = `edura_trial_hidden=${todayPk()}; path=/; max-age=86400; samesite=lax`;
            setHidden(true);
          }}
        >
          <Icon name="close" size={18} />
        </button>
      </span>
    </div>
  );
}
