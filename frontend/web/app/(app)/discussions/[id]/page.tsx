import Link from 'next/link';
import { notFound } from 'next/navigation';
import { apiGet, can, forbiddenUnless, requireSession } from '../../../../lib/session';
import { AutoRefresh } from '../../auto-refresh';
import { PageHead } from '../../ui';
import { type Channel, Thread } from './thread';

export const metadata = { title: 'Discussion' };

export default async function ChannelPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requireSession();
  forbiddenUnless(session.roles.includes('student') || can(session, 'assessments:read'));
  const id = (await params).id;
  const c = await apiGet<Channel>(`/discussions/channels/${id}`);
  if (!c) notFound();
  return (
    <div className="stack narrow-page">
      <AutoRefresh seconds={10} />
      <div className="page-head">
        <p>
          <Link href="/discussions">← All discussions</Link>
        </p>
      </div>
      <PageHead title={c.channel.title} sub={c.channel.course} />
      <Thread channelId={id} c={c} />
    </div>
  );
}
