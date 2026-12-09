import { notFound } from 'next/navigation';
import { apiGet, requireStudent } from '../../../../../lib/session';
import { Player, type PlayView } from './player';

export const metadata = { title: 'Play' };

export default async function GamePage({ params }: { params: Promise<{ id: string }> }) {
  await requireStudent();
  const play = await apiGet<PlayView>(`/games/play/plays/${(await params).id}`);
  if (!play) notFound();
  return (
    <div className="stack narrow-page">
      <Player key={play.id} play={play} />
    </div>
  );
}
