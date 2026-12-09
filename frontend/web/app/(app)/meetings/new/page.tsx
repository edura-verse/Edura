import Link from 'next/link';
import { apiGet, forbiddenUnless, hasFeature, requirePermission } from '../../../../lib/session';
import { PageHead } from '../../ui';
import { type Audience, NewMeetingForm } from './form';

export const metadata = { title: 'New meeting' };

export default async function NewMeetingPage() {
  const session = await requirePermission('meetings:host');
  forbiddenUnless(hasFeature(session, 'meetings'));
  const audience = (await apiGet<Audience>('/meetings/audience')) ?? { classes: [], students: [] };
  return (
    <div className="stack narrow-page">
      <p>
        <Link href="/meetings">← All meetings</Link>
      </p>
      <PageHead
        title="New meeting"
        sub="Start a class now or schedule it. Only the students you choose can join."
      />
      {audience.classes.length ? (
        <NewMeetingForm audience={audience} />
      ) : (
        <p className="empty-state card">
          You do not teach any class yet. A class appears here once you are its class teacher, teach
          one of its subjects, or own one of its courses.
        </p>
      )}
    </div>
  );
}
