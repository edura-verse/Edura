import { PageHead } from '../../../ui';
import { requireHr, UpgradeNotice } from '../../hr-ui';
import { CycleForm } from '../cycle-form';

export const metadata = { title: 'New appraisal cycle' };

export default async function NewCycle() {
  const s = await requireHr('appraisals:manage');
  if (!s) return <UpgradeNotice what="Appraisals" />;
  return (
    <div className="stack">
      <PageHead
        title="New appraisal cycle"
        sub="Choose the period and the criteria. The weights must add up to 100%. People are added when you open the cycle."
      />
      <CycleForm />
    </div>
  );
}
