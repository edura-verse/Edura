import { describe, expect, it } from 'vitest';
import type { Generation } from '../app/(app)/ai/ai-bits';
import { draftFrom } from '../app/(app)/ai/quiz-draft';

const made = (over: Partial<Generation> = {}): Generation => ({
  id: 'g1',
  kind: 'quiz',
  kindLabel: 'Quiz or test',
  title: 'Quiz or test: Leaves',
  status: 'done',
  label: '',
  errorCode: null,
  errorMessage: null,
  createdAt: '',
  updatedAt: '',
  inputs: { topic: 'Leaves' },
  output: {
    questions: [
      { type: 'mcq', prompt: 'Which part?', body: {}, marks: 2 },
      { type: 'fill_blank', prompt: '', body: {}, marks: 1.5 },
      { type: 'matching', prompt: '', body: {}, marks: 3 },
    ],
  },
  ...over,
});

describe('an AI test draft in the quiz builder', () => {
  it('has words for every question and whole marks only', () => {
    const d = draftFrom(made());
    expect(d?.questions.map((q) => q.prompt)).toEqual([
      'Which part?',
      'Fill in the blanks.',
      'Match the columns.',
    ]);
    expect(d?.questions.map((q) => q.points)).toEqual([2, 2, 3]);
    expect(d?.totalMarks).toBe(7);
  });

  it('is nothing until it is a finished test', () => {
    expect(draftFrom(null)).toBeNull();
    expect(draftFrom(made({ status: 'running' }))).toBeNull();
    expect(draftFrom(made({ kind: 'worksheet' }))).toBeNull();
  });
});
