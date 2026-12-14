import Link from 'next/link';
import { notFound } from 'next/navigation';
import { apiGet, hasFeature, requirePermission } from '../../../../../../lib/session';
import { PrintButton } from '../../../../people-ui';
import { PaperView, type PrintData } from '../../../../results/papers/paper-view';
import { AI_LABEL, type Generation } from '../../../ai-bits';
import { OutputView } from '../../../output-view';

export const metadata = { title: 'Print AI draft' };

export default async function PrintGeneration({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ key?: string }>;
}) {
  const s = await requirePermission('ai:use');
  if (!hasFeature(s, 'ai_teacher')) notFound();
  const { id } = await params;
  const key = (await searchParams).key === '1';
  const g = await apiGet<Generation>(`/ai-tools/generations/${id}`);
  if (!g || g.status !== 'done') notFound();
  const questions = g.kind === 'worksheet' || g.kind === 'exam_questions';
  const sheet = questions
    ? await apiGet<PrintData>(`/ai-tools/generations/${id}/print${key ? '?key=1' : ''}`)
    : null;
  if (questions && !sheet) notFound();
  return (
    <div className="stack">
      <div className="row no-print">
        <Link className="btn secondary" href={`/ai/generations/${id}`}>
          Back
        </Link>
        <PrintButton />
      </div>
      {sheet ? (
        <PaperView p={sheet} showKey={key} />
      ) : (
        <OutputView kind={g.kind} output={g.output} />
      )}
      <p className="muted ai-footer">{AI_LABEL}</p>
    </div>
  );
}
