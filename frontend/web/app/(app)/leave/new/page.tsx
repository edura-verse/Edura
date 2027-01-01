import { todayPk } from '../../../../lib/format';
import { apiGet, can, isFamily, requireSession } from '../../../../lib/session';
import { PageHead } from '../../ui';
import { LeaveApplyForm, type LeaveType } from '../leave-apply';

export const metadata = { title: 'Leave' };

export default async function NewLeave() {
  const s = await requireSession();
  if (isFamily(s)) return <p className="empty-state">Leave is for staff.</p>;
  const types = (await apiGet<LeaveType[]>('/me/leave/types')) ?? [];
  const owner = s.roles.includes('owner');
  return (
    <div className="stack">
      <PageHead
        title={owner ? 'Record leave' : 'Apply for leave'}
        sub={
          owner
            ? 'Days off and holidays are not counted. As the Owner you need no approval.'
            : 'Days off and holidays are not counted. An approver in your campus decides.'
        }
      />
      <LeaveApplyForm
        types={types}
        today={todayPk()}
        submit={owner ? 'Record leave' : 'Apply for leave'}
        manage={can(s, 'hr:manage')}
      />
    </div>
  );
}
