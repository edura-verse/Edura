import { forbiddenUnless, hasFeature, requireSession } from '../../../../lib/session';
import { JoinGate } from '../join-gate';

export const metadata = { title: 'Live meeting' };

/** A meeting link. Signed-out visitors were sent to sign in and brought back here (proxy.ts). */
export default async function MeetPage({ params }: { params: Promise<{ code: string }> }) {
  const session = await requireSession();
  forbiddenUnless(hasFeature(session, 'meetings'));
  return <JoinGate code={(await params).code} />;
}
