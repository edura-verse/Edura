import { apiGet, requireSession } from '../../../../lib/session';
import { PageHead } from '../../ui';
import { type Connection, Connections } from './connections';

export const metadata = { title: 'Connected AI apps' };

export default async function AiAppsPage() {
  await requireSession();
  const list = (await apiGet<Connection[]>('/ai-connections')) ?? [];
  return (
    <div className="stack narrow">
      <PageHead
        title="Connected AI apps"
        sub="Ask an AI app about your Edura data in your own words. It sees only what you see in Edura and cannot change anything."
      />
      <Connections initial={list} />
    </div>
  );
}
