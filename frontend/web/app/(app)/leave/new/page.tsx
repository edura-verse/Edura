import { todayPk } from '../../../../lib/format';
import { apiGet, isFamily, requireSession } from '../../../../lib/session';
import { PageHead } from '../../ui';
import { LeaveApplyForm, type LeaveType } from '../leave-apply';

export const metadata = { title: 'Apply for leave' };

export default async function NewLeave() {
  const s = await requireSession();
  if (isFamily(s)) return <p className="empty-state">Leave is for staff.</p>;
  const types = (await apiGet<LeaveType[]>('/me/leave/types')) ?? [];
  return (
    <div className="stack">
      <PageHead
        title="Apply for leave"
        sub="Days off and holidays are not counted. An approver in your campus decides."
      />
      <LeaveApplyForm types={types} today={todayPk()} />
    </div>
  );
}
