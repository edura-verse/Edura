import Link from 'next/link';
import { apiGet, can, hasFeature, requirePermission } from '../../../../lib/session';
import { ActionButton } from '../../kit';
import { PageHead, Pill, Table } from '../../ui';
import { KIND_LABEL, NotInPlan } from '../ai-bits';

export const metadata = { title: 'Template Library' };

interface T {
  id: string;
  kind: string;
  name: string;
  inputs: Record<string, unknown>;
  shared: boolean;
  owner: string;
  mine: boolean;
}

const PAGE: Record<string, string> = {
  lesson_plan: '/ai/lesson-planner',
  worksheet: '/ai/worksheet',
  quiz: '/ai/quiz',
};
const openLink = (t: T) =>
  `${PAGE[t.kind] ?? `/ai/assistant?kind=${t.kind}&`}${PAGE[t.kind] ? '?' : ''}template=${t.id}`;

export default async function Templates() {
  const s = await requirePermission('ai:use');
  const head = (
    <PageHead
      title="Template Library"
      sub="Saved inputs for the AI tools: yours, and the ones colleagues shared with the whole organization. Save one from any AI form."
    />
  );
  if (!hasFeature(s, 'ai_teacher')) return <NotInPlan head={head} />;
  const rows = (await apiGet<T[]>('/ai-tools/templates')) ?? [];
  const admin = can(s, 'settings:manage');
  return (
    <div className="stack">
      {head}
      <Table
        rows={rows.filter((t) => t.kind !== 'exam_questions')}
        id={(t) => t.id}
        empty="No templates yet. Fill in a form on the Lesson Planner or Worksheet Generator and choose “Save these inputs as a template”."
        cols={[
          { h: 'Name', r: (t) => t.name },
          { h: 'For', r: (t) => KIND_LABEL[t.kind] ?? t.kind },
          {
            h: 'Topic',
            r: (t) => `${String(t.inputs.subject ?? '')}: ${String(t.inputs.topic ?? '')}`,
          },
          {
            h: 'Shared',
            r: (t) =>
              t.shared ? (
                <Pill tone="ok">Everyone</Pill>
              ) : (
                <Pill>Only {t.mine ? 'you' : t.owner}</Pill>
              ),
          },
          { h: 'By', r: (t) => (t.mine ? 'You' : t.owner) },
          {
            h: '',
            right: true,
            r: (t) => (
              <span className="row">
                <Link className="btn small" href={openLink(t)}>
                  Use
                </Link>
                {(t.mine || admin) && (
                  <ActionButton
                    label="Delete"
                    tone="danger"
                    method="DELETE"
                    endpoint={`/ai-tools/templates/${t.id}`}
                    confirm="Delete this template?"
                  />
                )}
              </span>
            ),
          },
        ]}
      />
    </div>
  );
}
