import { redirect } from 'next/navigation';
import { PORTAL_PATH, portalGet } from '../../../../lib/portal';
import { type PortalKey, PortalKeys } from './keys';

export const metadata = { title: 'AI apps · Edura internal' };

/** Staff AI app keys for the portal's read-only MCP endpoint (spec 2026-11-30 §8). */
export default async function PortalAiApps() {
  const keys = await portalGet<PortalKey[]>('/ai-keys');
  if (!keys) redirect(`/${PORTAL_PATH}`);
  return (
    <div className="stack narrow">
      <div className="page-head">
        <h1>AI apps</h1>
        <p>
          Ask an AI app about quotes, plan requests, AI usage and payment settings. Read-only: it
          sees what these pages show and cannot change anything. Answers go to the AI company you
          choose; LM Studio keeps them on your computer.
        </p>
      </div>
      <PortalKeys slug={PORTAL_PATH} initial={keys} />
    </div>
  );
}
