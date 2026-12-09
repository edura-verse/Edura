import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  apiGet,
  can,
  forbiddenUnless,
  hasFeature,
  requireSession,
} from '../../../../../lib/session';
import { PageHead } from '../../../ui';
import { type Rec, RecordingList } from './recordings-list';

export const metadata = { title: 'Meeting recordings' };

/** Recordings of one meeting: its host, invited students, and staff who see meeting history. */
export default async function Recordings({ params }: { params: Promise<{ id: string }> }) {
  const session = await requireSession();
  const student = session.roles.includes('student');
  forbiddenUnless(
    hasFeature(session, 'meetings') &&
      (student || can(session, 'meetings:host') || can(session, 'academics:manage')),
  );
  const id = (await params).id;
  const data = await apiGet<{ title: string; recordings: Rec[] }>(`/meetings/${id}/recordings`);
  if (!data) notFound();
  return (
    <div className="stack">
      <p>
        <Link href="/meetings">← All meetings</Link>
      </p>
      <PageHead
        title={`Recordings: ${data.title}`}
        sub="Watch or download within 72 hours of the end of the meeting. After that the recording is deleted."
      />
      <RecordingList meetingId={id} title={data.title} recordings={data.recordings} />
    </div>
  );
}
