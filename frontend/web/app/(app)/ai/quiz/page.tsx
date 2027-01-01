import { hasFeature, requirePermission } from '../../../../lib/session';
import { PageHead } from '../../ui';
import { AiBanner, NotInPlan } from '../ai-bits';
import { GenerateForm } from '../generate-form';
import { fromTemplate } from '../templates/use';

export const metadata = { title: 'Quiz & Test Creator' };

export default async function QuizCreator({
  searchParams,
}: {
  searchParams: Promise<{ template?: string }>;
}) {
  const s = await requirePermission('ai:use');
  const head = (
    <PageHead
      title="Create a test"
      sub="Give it a PDF, say what you want, or both. You get questions and an answer key to check."
    />
  );
  if (!hasFeature(s, 'ai_teacher')) return <NotInPlan head={head} />;
  const initial = await fromTemplate((await searchParams).template, 'quiz');
  return (
    <div className="stack narrow-wide">
      {head}
      <AiBanner />
      <GenerateForm kind="quiz" initial={initial} submit="Create the test" />
    </div>
  );
}
