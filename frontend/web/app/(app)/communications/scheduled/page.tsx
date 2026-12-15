import { can, forbiddenUnless, hasFeature, requirePermission } from '../../../../lib/session';
import { PageHead } from '../../ui';
import { CampaignList } from '../campaigns/campaign-list';
import { HubTabs } from '../hub-ui';

export const metadata = { title: 'Scheduled messages' };

export default async function ScheduledPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>;
}) {
  const s = await requirePermission('comms:send');
  forbiddenUnless(hasFeature(s, 'comms_channels'));
  const { page } = await searchParams;
  return (
    <div className="stack">
      <PageHead
        title="Scheduled messages"
        sub="Messages waiting for their time. Open one to cancel it before it goes out."
      />
      <HubTabs configure={can(s, 'comms:configure')} />
      <CampaignList
        status="scheduled"
        page={Math.max(1, Number(page) || 1)}
        base="/communications/scheduled"
        filters={false}
      />
    </div>
  );
}
