import Link from 'next/link';
import { fmtDate } from '../../../../lib/format';
import {
  apiGet,
  can,
  forbiddenUnless,
  hasFeature,
  requirePermission,
} from '../../../../lib/session';
import { PageHead, Table } from '../../ui';
import { CHANNEL_LABEL, HubTabs, Pager, StatusPill } from '../hub-ui';

export const metadata = { title: 'Campaigns' };

export interface CampaignRow {
  id: string;
  title: string;
  status: string;
  channels: string[];
  emergency: boolean;
  recipients: number | null;
  scheduledAt: string | null;
  createdAt: string;
  createdBy: string;
  counts: { channel: string; status: string; n: number }[];
}
export interface CampaignPage {
  items: CampaignRow[];
  page: number;
  totalPages: number;
  total: number;
}

const STATUSES = ['', 'draft', 'scheduled', 'sending', 'done', 'cancelled'];

export async function CampaignList({
  status,
  page,
  base,
  filters,
}: {
  status?: string;
  page: number;
  base: string;
  filters: boolean;
}) {
  const q = new URLSearchParams({ page: String(page), pageSize: '25' });
  if (status) q.set('status', status);
  const data = await apiGet<CampaignPage>(`/communications/campaigns?${q}`);
  return (
    <>
      {filters && (
        <form method="get" className="inline-form form">
          <label>
            Status
            <select name="status" defaultValue={status ?? ''}>
              {STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s ? s.replace(/^./, (c) => c.toUpperCase()) : 'All'}
                </option>
              ))}
            </select>
          </label>
          <button className="btn secondary" type="submit">
            Show
          </button>
        </form>
      )}
      <Table
        rows={data?.items ?? []}
        id={(c) => c.id}
        empty="No campaigns here yet."
        cols={[
          {
            h: 'Message',
            r: (c) => <Link href={`/communications/campaigns/${c.id}`}>{c.title}</Link>,
          },
          { h: 'Status', r: (c) => <StatusPill status={c.status} /> },
          { h: 'Channels', r: (c) => c.channels.map((x) => CHANNEL_LABEL[x] ?? x).join(', ') },
          { h: 'Reached', r: (c) => c.recipients ?? '—' },
          {
            h: 'Delivered',
            r: (c) =>
              c.counts
                .filter((x) => x.status === 'delivered' && x.channel !== 'in_app')
                .reduce((t, x) => t + x.n, 0),
          },
          {
            h: 'Failed',
            r: (c) => c.counts.filter((x) => x.status === 'failed').reduce((t, x) => t + x.n, 0),
          },
          {
            h: 'When',
            r: (c) =>
              c.scheduledAt
                ? new Date(c.scheduledAt).toLocaleString('en-GB', { timeZone: 'Asia/Karachi' })
                : fmtDate(c.createdAt.slice(0, 10)),
          },
          { h: 'By', r: (c) => c.createdBy },
        ]}
      />
      <Pager
        page={data?.page ?? 1}
        totalPages={data?.totalPages ?? 1}
        base={base}
        params={{ status }}
      />
    </>
  );
}

export default async function CampaignsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; page?: string }>;
}) {
  const s = await requirePermission('comms:send');
  forbiddenUnless(hasFeature(s, 'comms_channels'));
  const { status, page } = await searchParams;
  return (
    <div className="stack">
      <PageHead
        title="Campaigns"
        sub="Every message sent or planned. Open one for its delivery report."
        actions={
          <Link className="btn" href="/communications/compose">
            Compose a message
          </Link>
        }
      />
      <HubTabs configure={can(s, 'comms:configure')} />
      <CampaignList
        status={STATUSES.includes(status ?? '') ? status : undefined}
        page={Math.max(1, Number(page) || 1)}
        base="/communications/campaigns"
        filters
      />
    </div>
  );
}
