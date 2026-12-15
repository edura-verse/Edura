import { hasFeature, requirePermission } from '../../../../lib/session';
import { PageHead } from '../../ui';
import { AiBanner, NotInPlan } from '../ai-bits';
import { GenerateForm } from '../generate-form';
import { fromTemplate } from '../templates/use';

export const metadata = { title: 'Worksheet Generator' };

export default async function Worksheet({
  searchParams,
}: {
  searchParams: Promise<{ template?: string }>;
}) {
  const s = await requirePermission('ai:use');
  const head = (
    <PageHead
      title="Worksheet Generator"
      sub="Choose the question types, how many and the marks. The answer key prints on a separate page."
    />
  );
  if (!hasFeature(s, 'ai_teacher')) return <NotInPlan head={head} />;
  const initial = await fromTemplate((await searchParams).template, 'worksheet');
  return (
    <div className="stack narrow-wide">
      {head}
      <AiBanner />
      <GenerateForm kind="worksheet" initial={initial} submit="Write the worksheet" />
    </div>
  );
}
