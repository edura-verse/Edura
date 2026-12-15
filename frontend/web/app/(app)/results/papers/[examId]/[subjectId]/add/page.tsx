import Link from 'next/link';
import { notFound } from 'next/navigation';
import { apiGet, hasFeature, requirePermission } from '../../../../../../../lib/session';
import type { Generation } from '../../../../../ai/ai-bits';
import { GenerateForm } from '../../../../../ai/generate-form';
import { PageHead } from '../../../../../ui';
import type { PaperContent } from '../paper-builder';
import { AddQuestions, type PickRow } from './add-questions';
import { type Analysis, BalanceCard } from './balance-card';

export const metadata = { title: 'Add questions to the paper' };

interface Detail {
  exam: string;
  className: string;
  subject: string;
  maxMarks: number;
  paper: PaperContent | null;
  canEdit: boolean;
}
interface BankRow {
  id: string;
  type: string;
  prompt: string;
  marks: number;
  difficulty: string | null;
  topic: string | null;
  inPaper: boolean;
}
interface QSet {
  questions: {
    id: string;
    type: string;
    prompt: string;
    marks: number;
    difficulty?: string;
    body?: { text?: string };
  }[];
}

const FILTERS = ['topic', 'difficulty', 'type', 'marksMin', 'marksMax', 'q', 'anySubject'] as const;

export default async function AddQuestionsPage({
  params,
  searchParams,
}: {
  params: Promise<{ examId: string; subjectId: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const session = await requirePermission('results:read');
  const { examId, subjectId } = await params;
  const q = await searchParams;
  const endpoint = `/results/exams/${examId}/papers/${subjectId}`;
  const here = `/results/papers/${examId}/${subjectId}`;
  const p = await apiGet<Detail>(endpoint);
  if (!p) notFound();
  const head = (
    <PageHead
      title={`Add questions: ${p.subject}`}
      sub={`${p.exam} · ${p.className} · ${p.maxMarks} marks`}
      actions={
        <Link className="btn secondary" href={here}>
          Back to the paper
        </Link>
      }
    />
  );
  if (!p.canEdit)
    return (
      <div className="stack">
        {head}
        <p className="alert">
          This paper is locked, or it is not yours to write. Nothing can be added.
        </p>
      </div>
    );
  const sections = (p.paper?.sections ?? []).map((s) => ({ id: s.id, heading: s.heading }));
  const analysis = await apiGet<Analysis>(`${endpoint}/balance`);

  // An AI suggestion chosen to add.
  const gen = q.generation
    ? await apiGet<Generation>(`/ai-tools/generations/${q.generation}`)
    : null;
  const picked: PickRow[] =
    gen?.status === 'done'
      ? ((gen.output as QSet).questions ?? []).map((x) => ({
          id: x.id,
          prompt: x.prompt || String(x.body?.text ?? '').replace(/\{\{[A-Za-z0-9_]+\}\}/g, '____'),
          type: x.type,
          marks: x.marks,
          difficulty: x.difficulty ?? null,
        }))
      : [];

  const qs = new URLSearchParams();
  for (const k of FILTERS) if (q[k]) qs.set(k, q[k] as string);
  const bank = await apiGet<BankRow[]>(`${endpoint}/bank?${qs}`);
  const ai = hasFeature(session, 'ai_teacher') && session.permissions.includes('ai:use');

  return (
    <div className="stack">
      {head}
      {analysis && <BalanceCard endpoint={endpoint} initial={analysis} canEdit />}
      {gen && (
        <>
          <h2>Add from “{gen.title}”</h2>
          <p className="ai-banner" role="note">
            AI-generated draft, check before use. Read each question before it goes in your paper.
          </p>
          <AddQuestions
            endpoint={endpoint}
            rows={picked}
            sections={sections}
            mode="generation"
            generationId={gen.id}
            paperHref={here}
          />
        </>
      )}
      <h2>From the question bank</h2>
      <form className="row card card-body" method="get">
        <label>
          Topic
          <input name="topic" defaultValue={q.topic ?? ''} maxLength={100} />
        </label>
        <label>
          Difficulty
          <select name="difficulty" defaultValue={q.difficulty ?? ''}>
            <option value="">Any</option>
            <option value="easy">Easy</option>
            <option value="medium">Medium</option>
            <option value="hard">Hard</option>
          </select>
        </label>
        <label>
          Type
          <select name="type" defaultValue={q.type ?? ''}>
            <option value="">Any</option>
            <option value="mcq">Multiple choice</option>
            <option value="true_false">True or false</option>
            <option value="short_answer">Short answer</option>
            <option value="long_answer">Long answer</option>
            <option value="fill_blank">Fill in the blanks</option>
            <option value="matching">Matching</option>
          </select>
        </label>
        <label>
          Marks from
          <input name="marksMin" type="number" min={0} defaultValue={q.marksMin ?? ''} />
        </label>
        <label>
          to
          <input name="marksMax" type="number" min={0} defaultValue={q.marksMax ?? ''} />
        </label>
        <label className="check">
          <input
            type="checkbox"
            name="anySubject"
            value="1"
            defaultChecked={q.anySubject === '1'}
          />{' '}
          Every subject
        </label>
        {q.generation && <input type="hidden" name="generation" value={q.generation} />}
        <button type="submit" className="btn small">
          Find questions
        </button>
      </form>
      <AddQuestions
        key={qs.toString()}
        endpoint={endpoint}
        rows={(bank ?? []).map((b) => ({
          id: b.id,
          prompt: b.prompt,
          type: b.type,
          marks: b.marks,
          difficulty: b.difficulty,
          note: b.inPaper ? '(already in this paper)' : undefined,
        }))}
        sections={sections}
        mode="bank"
        paperHref={here}
      />
      {ai && (
        <>
          <h2>Ask the AI to suggest questions</h2>
          <p className="muted">
            You get a list to read through. Only the questions you choose are added to your paper.
          </p>
          <GenerateForm
            kind="exam_questions"
            initial={{ subject: p.subject, gradeLevel: p.className }}
            paper={{ examId, subjectId }}
            submit="Suggest questions"
          />
        </>
      )}
    </div>
  );
}
