import Link from 'next/link';
import { notFound } from 'next/navigation';
import { apiGet, requirePermission } from '../../../../../lib/session';
import type { Generation } from '../../../ai/ai-bits';
import { draftFrom } from '../../../ai/quiz-draft';
import { PageHead } from '../../../ui';
import { QuizBuilder, type QuizData } from './quiz-builder';

export const metadata = { title: 'Quiz builder' };

export default async function QuizBuilderPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ generation?: string }>;
}) {
  await requirePermission('assessments:manage');
  const id = (await params).id;
  const data = await apiGet<QuizData>(`/quizzes/by-assessment/${id}`);
  if (!data) notFound();
  // An AI draft only fills an empty quiz: it never replaces questions already saved.
  const { generation } = await searchParams;
  const empty = data.questions.length === 0 && !data.assessment.published;
  const draft =
    generation && empty
      ? draftFrom(await apiGet<Generation>(`/ai-tools/generations/${generation}`))
      : null;
  return (
    <div className="stack">
      <div className="page-head">
        <p>
          <Link href={`/assessments/${id}`}>← {data.assessment.title}</Link>
        </p>
      </div>
      <PageHead
        title="Online quiz"
        sub={`${data.assessment.title}. Build it here, then open it to your students.`}
      />
      {data.assessment.kind !== 'quiz' && data.assessment.kind !== 'test' ? (
        <p className="empty-state card">
          Only an assessment of kind quiz or test can be taken online. Create a new assessment of
          that kind.
        </p>
      ) : (
        <QuizBuilder data={data} draft={draft} draftLost={Boolean(generation && empty && !draft)} />
      )}
    </div>
  );
}
