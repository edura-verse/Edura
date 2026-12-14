import { hasFeature, requirePermission } from '../../../../lib/session';
import { PageHead } from '../../ui';
import { AiBanner, NotInPlan } from '../ai-bits';
import { GenerateForm } from '../generate-form';
import { fromTemplate } from '../templates/use';

export const metadata = { title: 'Lesson Planner' };

export default async function LessonPlanner({
  searchParams,
}: {
  searchParams: Promise<{ template?: string }>;
}) {
  const s = await requirePermission('ai:use');
  const head = (
    <PageHead
      title="Lesson Planner"
      sub="Tell the AI the grade, subject and topic. You get a plan you can edit, print and reuse."
    />
  );
  if (!hasFeature(s, 'ai_teacher')) return <NotInPlan head={head} />;
  const initial = await fromTemplate((await searchParams).template, 'lesson_plan');
  return (
    <div className="stack narrow-wide">
      {head}
      <AiBanner />
      <GenerateForm kind="lesson_plan" initial={initial} submit="Write the lesson plan" />
    </div>
  );
}
