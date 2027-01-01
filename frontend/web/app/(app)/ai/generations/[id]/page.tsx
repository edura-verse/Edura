import Link from 'next/link';
import { notFound } from 'next/navigation';
import { apiGet, can, hasFeature, requirePermission } from '../../../../../lib/session';
import { PageHead } from '../../../ui';
import { type Generation, NotInPlan } from '../../ai-bits';
import { GenerationPanel } from '../../generation-panel';

export const metadata = { title: 'AI draft' };

export default async function GenerationPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ removed?: string }>;
}) {
  const s = await requirePermission('ai:use');
  const { id } = await params;
  const removed = Number((await searchParams).removed) || 0;
  if (!hasFeature(s, 'ai_teacher')) return <NotInPlan head={<PageHead title="AI draft" />} />;
  const g = await apiGet<Generation>(`/ai-tools/generations/${id}`);
  if (!g) notFound();
  return (
    <div className="stack">
      <PageHead
        title={g.title}
        sub={`${g.kindLabel} · AI-generated draft, check before use`}
        actions={
          <Link className="btn secondary" href="/ai/generations">
            Saved Generations
          </Link>
        }
      />
      <GenerationPanel
        g={g}
        removed={removed}
        canQuiz={can(s, 'assessments:manage') && hasFeature(s, 'learning')}
      />
    </div>
  );
}
