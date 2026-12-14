import { apiGet, requirePermission } from '../../../../../lib/session';
import { PageHead } from '../../../ui';
import { UploadForm } from './upload-form';

export const metadata = { title: 'Upload a bank statement' };

export default async function NewStatement() {
  await requirePermission('finance:manage');
  const saved = await apiGet<{
    dateFormat: string;
    date: string;
    description: string;
    reference: string | null;
    credit: string;
  } | null>('/fees/reconciliation/mapping');
  return (
    <div className="stack narrow-page">
      <PageHead
        title="Upload a bank statement"
        sub="Export the statement from your bank as a CSV file (at most 5,000 lines). Tell Edura which columns hold the date, the narration and the money received."
      />
      <UploadForm saved={saved} />
    </div>
  );
}
