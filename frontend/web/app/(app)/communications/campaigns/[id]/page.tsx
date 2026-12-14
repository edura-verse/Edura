import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  apiGet,
  can,
  forbiddenUnless,
  hasFeature,
  requirePermission,
} from '../../../../../lib/session';
import { ActionButton } from '../../../kit';
import { Card, PageHead, Pill, Stat, Table } from '../../../ui';
import {
  CHANNEL_LABEL,
  HubTabs,
  Pager,
  SandboxBanner,
  STATUS_LABEL,
  StatusPill,
} from '../../hub-ui';

export const metadata = { title: 'Delivery report' };

interface Detail {
  id: string;
  title: string;
  body: string;
  kind: string;
  status: string;
  channels: string[];
  emergency: boolean;
  scheduledAt: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  recipients: number | null;
  createdBy: string;
  sandbox: boolean;
  counts: { channel: string; status: string; n: number }[];
  inApp: { read: number; total: number };
}
interface Rec {
  userId: string;
  name: string;
  channel: string;
  status: string;
  reason: string | null;
  attempts: number;
  sentAt: string | null;
  deliveredAt: string | null;
  readAt: string | null;
  bypassedOptOut: boolean;
}

const ORDER = ['queued', 'sent', 'delivered', 'unknown', 'failed', 'skipped', 'not_configured'];

export default async function CampaignReport({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ channel?: string; status?: string; page?: string }>;
}) {
  const s = await requirePermission('comms:send');
  forbiddenUnless(hasFeature(s, 'comms_channels'));
  const { id } = await params;
  const f = await searchParams;
  const d = await apiGet<Detail>(`/communications/campaigns/${id}`);
  if (!d) notFound();
  const page = Math.max(1, Number(f.page) || 1);
  const q = new URLSearchParams({ page: String(page), pageSize: '50' });
  if (f.channel) q.set('channel', f.channel);
  if (f.status) q.set('status', f.status);
  const recs = d.startedAt
    ? await apiGet<{ items: Rec[]; totalPages: number; total: number }>(
        `/communications/campaigns/${id}/recipients?${q}`,
      )
    : null;
  const channels = [...new Set(d.counts.map((c) => c.channel))];
  const n = (ch: string, st: string) =>
    d.counts.find((c) => c.channel === ch && c.status === st)?.n ?? 0;
  const failed = d.counts.filter((c) => c.status === 'failed').reduce((t, c) => t + c.n, 0);
  return (
    <div className="stack">
      <PageHead
        title={d.title}
        sub={`${d.kind.replace('_', ' ')}, by ${d.createdBy}. ${d.recipients ?? 0} people reached.`}
        actions={<StatusPill status={d.status} />}
      />
      <HubTabs configure={can(s, 'comms:configure')} />
      {d.sandbox && <SandboxBanner />}
      {d.emergency && (
        <p className="notice" role="status">
          <strong>Emergency notice.</strong> Sent even to people who opted out of a channel. Those
          rows are marked below.
        </p>
      )}
      <Card title="Message">
        <p style={{ whiteSpace: 'pre-wrap' }}>{d.body}</p>
        {d.scheduledAt && d.status === 'scheduled' && (
          <p className="muted">
            Goes out {new Date(d.scheduledAt).toLocaleString('en-GB', { timeZone: 'Asia/Karachi' })}{' '}
            (Pakistan time).
          </p>
        )}
        <p className="row">
          {(d.status === 'draft' || d.status === 'scheduled') && (
            <ActionButton
              label="Cancel this message"
              endpoint={`/communications/campaigns/${d.id}/cancel`}
              confirm="Cancel this message? Nobody will receive it."
              tone="danger"
            />
          )}
          {d.status === 'draft' && (
            <ActionButton
              label="Send now"
              endpoint={`/communications/campaigns/${d.id}/send`}
              confirm="Send this message now?"
            />
          )}
          {failed > 0 && (
            <ActionButton
              label={`Retry ${failed} failed`}
              endpoint={`/communications/campaigns/${d.id}/retry-failed`}
              confirm="Try the failed messages again?"
            />
          )}
        </p>
      </Card>
      {d.startedAt && (
        <>
          <dl className="stats">
            <Stat label="Reached (in-app)" value={d.inApp.total} icon="check" hue="green" />
            <Stat label="Read in the app" value={d.inApp.read} icon="eye" />
            <Stat label="Failed (any channel)" value={failed} icon="info" hue="red" />
          </dl>
          <Table
            rows={channels}
            id={(c) => c}
            empty="Nothing was queued."
            cols={[
              { h: 'Channel', r: (c) => CHANNEL_LABEL[c] ?? c },
              ...ORDER.map((st) => ({
                h: STATUS_LABEL[st] ?? st,
                r: (c: string) => n(c, st) || '—',
              })),
            ]}
          />
          <p className="hint">
            "Delivered" means the provider sent us a delivery receipt (in-app: it is in the person's
            inbox). "Sent" only means the provider accepted it. "Unknown" means no receipt arrived
            in time, so nobody can say whether it arrived.
          </p>
          <form method="get" className="inline-form form">
            <label>
              Channel
              <select name="channel" defaultValue={f.channel ?? ''}>
                <option value="">All</option>
                {channels.map((c) => (
                  <option key={c} value={c}>
                    {CHANNEL_LABEL[c]}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Status
              <select name="status" defaultValue={f.status ?? ''}>
                <option value="">All</option>
                {ORDER.map((c) => (
                  <option key={c} value={c}>
                    {STATUS_LABEL[c]}
                  </option>
                ))}
              </select>
            </label>
            <button className="btn secondary" type="submit">
              Filter
            </button>
          </form>
          <Table
            rows={recs?.items ?? []}
            id={(r) => `${r.userId}-${r.channel}`}
            empty="No one matches."
            cols={[
              { h: 'Person', r: (r) => r.name },
              { h: 'Channel', r: (r) => CHANNEL_LABEL[r.channel] ?? r.channel },
              {
                h: 'Status',
                r: (r) => (
                  <>
                    <StatusPill status={r.status} />{' '}
                    {r.bypassedOptOut && <Pill tone="warn">Emergency, opted out</Pill>}
                  </>
                ),
              },
              { h: 'Detail', r: (r) => r.reason ?? (r.readAt ? 'Read' : '') },
              { h: 'Tries', r: (r) => (r.channel === 'in_app' ? '' : r.attempts) },
            ]}
          />
          <Pager
            page={page}
            totalPages={recs?.totalPages ?? 1}
            base={`/communications/campaigns/${d.id}`}
            params={{ channel: f.channel, status: f.status }}
          />
        </>
      )}
      <p>
        <Link href="/communications/campaigns">← All campaigns</Link>
      </p>
    </div>
  );
}
