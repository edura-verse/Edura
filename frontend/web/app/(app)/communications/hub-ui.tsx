import Link from 'next/link';
import type { ReactNode } from 'react';
import { Pill } from '../ui';

export const STATUS_LABEL: Record<string, string> = {
  queued: 'Queued',
  sent: 'Sent, no receipt yet',
  delivered: 'Delivered',
  failed: 'Failed',
  unknown: 'Unknown, no receipt',
  skipped: 'Skipped',
  not_configured: 'Not set up',
  draft: 'Draft',
  scheduled: 'Scheduled',
  sending: 'Sending',
  done: 'Done',
  cancelled: 'Cancelled',
};
const TONE: Record<string, 'ok' | 'warn' | 'danger' | undefined> = {
  delivered: 'ok',
  done: 'ok',
  failed: 'danger',
  unknown: 'warn',
  queued: 'warn',
  sending: 'warn',
  not_configured: 'warn',
};
export const CHANNEL_LABEL: Record<string, string> = {
  in_app: 'In-app',
  email: 'Email',
  sms: 'SMS',
  whatsapp: 'WhatsApp',
};

/** Status is always words as well as colour. */
export const StatusPill = ({ status }: { status: string }) => (
  <Pill tone={TONE[status]}>{STATUS_LABEL[status] ?? status}</Pill>
);

/** Shown on every screen that uses the sandbox provider: nothing is really sent. */
export const SandboxBanner = () => (
  <p className="notice" role="status">
    <strong>SANDBOX.</strong> This channel uses the test provider. Nothing is sent to a real phone
    or inbox, and receipts are simulated.
  </p>
);

export const HubTabs = ({ configure }: { configure: boolean }): ReactNode => (
  <nav className="row" aria-label="Communication pages">
    <Link className="btn small secondary" href="/communications">
      Dashboard
    </Link>
    <Link className="btn small secondary" href="/communications/compose">
      Compose
    </Link>
    <Link className="btn small secondary" href="/communications/campaigns">
      Campaigns
    </Link>
    <Link className="btn small secondary" href="/communications/scheduled">
      Scheduled
    </Link>
    <Link className="btn small secondary" href="/communications/templates">
      Templates
    </Link>
    {configure && (
      <Link className="btn small secondary" href="/communications/providers">
        Provider settings
      </Link>
    )}
  </nav>
);

/** Previous / next links for a server-paged list. */
export function Pager({
  page,
  totalPages,
  params,
  base,
}: {
  page: number;
  totalPages: number;
  params: Record<string, string | undefined>;
  base: string;
}) {
  if (totalPages <= 1) return null;
  const href = (p: number) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...params, page: String(p) })) if (v) q.set(k, v);
    return `${base}?${q}`;
  };
  return (
    <nav className="row" aria-label="Pages">
      {page > 1 && (
        <Link className="btn small secondary" href={href(page - 1)}>
          ← Previous
        </Link>
      )}
      <span className="muted">
        Page {page} of {totalPages}
      </span>
      {page < totalPages && (
        <Link className="btn small secondary" href={href(page + 1)}>
          Next →
        </Link>
      )}
    </nav>
  );
}
