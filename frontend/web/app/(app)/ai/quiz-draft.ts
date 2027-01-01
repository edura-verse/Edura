import type { QType } from '../../../lib/quiz';
import type { Body } from '../assessments/[id]/quiz/question-editor';
import type { Generation } from './ai-bits';

// A finished AI test draft as the online quiz builder takes it. Nothing is saved here.

export interface QuizDraft {
  id: string;
  title: string;
  totalMarks: number;
  questions: { type: QType; prompt: string; body: Body; points: number; skill: string }[];
}

interface Made {
  type: QType;
  prompt: string;
  body: Body;
  marks: number;
}

/** An online quiz needs words for every question; these two kinds may come without. */
const INSTRUCTION: Partial<Record<QType, string>> = {
  fill_blank: 'Fill in the blanks.',
  matching: 'Match the columns.',
};

export function draftFrom(g: Generation | null): QuizDraft | null {
  if (g?.kind !== 'quiz' || g.status !== 'done') return null;
  const made = (g.output as { questions?: Made[] } | null)?.questions ?? [];
  const topic = String(g.inputs?.topic ?? '').slice(0, 60);
  // An online quiz counts whole marks only.
  const questions = made.map((q) => ({
    type: q.type,
    prompt: q.prompt || INSTRUCTION[q.type] || 'Answer the question.',
    body: q.body,
    points: Math.min(100, Math.max(1, Math.round(q.marks))),
    skill: topic,
  }));
  return {
    id: g.id,
    title: g.title.slice(0, 120),
    totalMarks: questions.reduce((n, q) => n + q.points, 0),
    questions,
  };
}
