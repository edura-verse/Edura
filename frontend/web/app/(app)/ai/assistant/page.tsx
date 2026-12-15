import Link from 'next/link';
import { hasFeature, requirePermission } from '../../../../lib/session';
import { PageHead } from '../../ui';
import { AiBanner, ASSISTANT_KINDS, KIND_LABEL, NotInPlan } from '../ai-bits';
import { GenerateForm } from '../generate-form';
import { fromTemplate } from '../templates/use';

export const metadata = { title: 'Academic Assistant' };

const ABOUT: Record<string, string> = {
  explanation:
    'A clear explanation of a topic: key points, examples, common mistakes and check questions.',
  revision_plan: 'A day-by-day plan for revising a topic.',
  activities: 'Classroom activity ideas with timings and materials.',
  outcome_map: 'Match your learning objectives to your planned activities and see the gaps.',
};

export default async function Assistant({
  searchParams,
}: {
  searchParams: Promise<{ kind?: string; template?: string }>;
}) {
  const s = await requirePermission('ai:use');
  const q = await searchParams;
  const kind = (ASSISTANT_KINDS as readonly string[]).includes(q.kind ?? '')
    ? (q.kind as string)
    : 'explanation';
  const head = (
    <PageHead
      title="Academic Assistant"
      sub="Help with the thinking around a lesson, not only the lesson itself."
    />
  );
  if (!hasFeature(s, 'ai_teacher')) return <NotInPlan head={head} />;
  const initial = await fromTemplate(q.template, kind);
  return (
    <div className="stack narrow-wide">
      {head}
      <nav className="row" aria-label="What do you need?">
        {ASSISTANT_KINDS.map((k) => (
          <Link
            key={k}
            className={k === kind ? 'btn small' : 'btn small secondary'}
            href={`/ai/assistant?kind=${k}`}
            aria-current={k === kind ? 'page' : undefined}
          >
            {KIND_LABEL[k]}
          </Link>
        ))}
      </nav>
      <p className="muted">{ABOUT[kind]}</p>
      <AiBanner />
      <GenerateForm key={kind} kind={kind} initial={initial} submit="Write it" />
    </div>
  );
}
