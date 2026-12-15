import { apiGet, requirePermission } from '../../../../../../lib/session';
import { DataForm } from '../../../../kit';
import { PageHead } from '../../../../ui';
import { NoAccess, OrgTabs } from '../../head-office';

export const metadata = { title: 'New franchise agreement' };

/** os-s10: one active agreement per institute; stop the old one before making a new one. */
export default async function NewAgreement() {
  await requirePermission('org:reports');
  const d = await apiGet<{ institutes: { id: string; name: string }[] }>(
    '/org/franchise/agreements',
  );
  return (
    <div className="stack narrow-page">
      <PageHead
        title="New franchise agreement"
        sub="What one institute pays head office. Set a share of the fees it collects, an amount per active student, or both."
      />
      <OrgTabs active="/admin/organization/franchise" />
      {!d ? (
        <NoAccess />
      ) : (
        <DataForm
          endpoint="/org/franchise/agreements"
          submit="Save agreement"
          goto="/admin/organization/franchise"
          fields={[
            {
              name: 'institutionId',
              label: 'Institute',
              type: 'select',
              required: true,
              options: d.institutes.map((i) => ({ value: i.id, label: i.name })),
            },
            // money: x100, so 12.5 (%) is sent as 1250 basis points
            {
              name: 'royaltyBps',
              label: 'Share of fees collected (%)',
              type: 'number',
              money: true,
              min: 0,
              max: 100,
              step: '0.01',
              defaultValue: 0,
              hint: 'For example 10 means ten rupees in every hundred collected. Leave 0 for none.',
            },
            {
              name: 'perStudentMinor',
              label: 'Amount per active student each month (rupees)',
              type: 'number',
              money: true,
              min: 0,
              step: '0.01',
              defaultValue: 0,
              hint: 'Leave 0 for none.',
            },
            {
              name: 'billingDay',
              label: 'Invoice is due on day',
              type: 'number',
              required: true,
              min: 1,
              max: 28,
              defaultValue: 10,
              hint: 'Day of the following month, from 1 to 28.',
            },
            { name: 'startsOn', label: 'Starts on', type: 'date', required: true },
            { name: 'endsOn', label: 'Ends on', type: 'date' },
          ]}
        />
      )}
    </div>
  );
}
