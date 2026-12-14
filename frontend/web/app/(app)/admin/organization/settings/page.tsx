import { apiGet, requirePermission } from '../../../../../lib/session';
import { PageHead } from '../../../ui';
import { NoAccess, OrgTabs } from '../head-office';
import { DefaultsForm } from './forms';

export const metadata = { title: 'Organization defaults' };

interface Data {
  defaults: {
    passingPercent?: number;
    libraryFinePerDayMinor?: number;
    workingDays?: number[];
    brandColor?: string;
  };
  institutes: { id: string; name: string }[];
}

/** os-s10: values head office sets once and pushes to institutes; each institute may change its own afterwards. */
export default async function OrgSettings() {
  await requirePermission('org:reports');
  const d = await apiGet<Data>('/org/settings');
  return (
    <div className="stack narrow-page">
      <PageHead
        title="Organization defaults"
        sub="Set the usual value once, then apply it to the institutes you choose. Applying is a copy: an institute can still change its own setting, and a later change here only reaches institutes you apply it to again."
      />
      <OrgTabs active="/admin/organization/settings" />
      {!d ? <NoAccess /> : <DefaultsForm defaults={d.defaults} institutes={d.institutes} />}
    </div>
  );
}
