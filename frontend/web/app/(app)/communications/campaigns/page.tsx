import Link from 'next/link';
import {
  apiGet,
  can,
  forbiddenUnless,
  hasFeature,
  requirePermission,
} from '../../../../lib/session';
import { PageHead } from '../../ui';
import { HubTabs } from '../hub-ui';
import { CampaignList, STATUSES } from './campaign-list';

export const metadata = { title: 'Campaigns' };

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
