import { redirect } from 'next/navigation';
import { apiGet, requirePermission } from '../../../../../lib/session';
import { PageHead } from '../../../ui';
import { type Cls, ScheduleWizard } from './schedule-wizard';

export const metadata = { title: 'Schedule exams' };

/** Schedule exams for many classes at once: pick classes, draw up the date sheet, announce it. */
export default async function ScheduleExamsPage() {
  await requirePermission('results:manage');
  const [classes, sessions] = await Promise.all([
    apiGet<Cls[]>('/results/schedule/classes'),
    apiGet<{ id: string; name: string; terms: { id: string; name: string }[] }[]>(
      '/academics/sessions',
    ),
  ]);
  if (!classes || !sessions) redirect('/results/exams');
  return (
    <div className="stack sx-page">
      <PageHead
        title="Schedule exams"
        sub="Choose every grade and section that sits this exam. One date sheet is made for all of them, so there is no need to schedule class by class."
      />
      {sessions.length === 0 ? (
        <p className="notice">Create an academic session first.</p>
      ) : (
        <ScheduleWizard classes={classes} sessions={sessions} />
      )}
    </div>
  );
}
