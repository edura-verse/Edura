import { describe, expect, it } from 'vitest';
import { parseBody } from '../../quizzes/application/question-types.js';
import { INPUTS } from './kinds.js';
import {
  buildQuestionSet,
  extractJson,
  parseOutput,
  totalMarks,
  validateEdited,
} from './outputs.js';

const wanted = [
  { type: 'mcq' as const, count: 2, marks: 1 },
  { type: 'true_false' as const, count: 1, marks: 1 },
  { type: 'fill_blank' as const, count: 1, marks: 2 },
  { type: 'matching' as const, count: 1, marks: 3 },
];
const good = {
  title: 'Cells',
  questions: [
    {
      type: 'mcq',
      prompt: 'Powerhouse of the cell?',
      options: ['Nucleus', 'Mitochondria', 'Ribosome'],
      answer: 'B',
      difficulty: 'easy',
    },
    { type: 'MCQ', prompt: 'Which stores genes?', options: ['Nucleus', 'Wall'], answer: 0 },
    { type: 'true/false', prompt: 'Cells are alive.', answer: 'True' },
    {
      type: 'fill_in_the_blank',
      text: 'The ____ is the powerhouse of the ____.',
      answers: ['mitochondria', 'cell'],
    },
    {
      type: 'matching',
      prompt: 'Match',
      pairs: [
        { left: 'Nucleus', right: 'genes' },
        { left: 'Wall', right: 'support' },
      ],
    },
  ],
};

describe('questions from a model', () => {
  it('turns loose answers into valid quiz bodies, with marks and counts from the request', () => {
    const s = buildQuestionSet(good, wanted, 'mixed');
    expect(s.questions.map((q) => [q.id, q.type, q.marks])).toEqual([
      ['q1', 'mcq', 1],
      ['q2', 'mcq', 1],
      ['q3', 'true_false', 1],
      ['q4', 'fill_blank', 2],
      ['q5', 'matching', 3],
    ]);
    expect(totalMarks(s)).toBe(8);
    for (const q of s.questions) expect(() => parseBody(q.type, q.body)).not.toThrow();
    // letter "B" is the second option; the model's difficulty is kept when mixed
    expect((s.questions[0]?.body as { correctId: string } | undefined)?.correctId).toBe('o2');
    expect(s.questions[0]?.difficulty).toBe('easy');
    expect(s.questions[1]?.difficulty).toBe('medium');
    expect((s.questions[3]?.body as { text: string } | undefined)?.text).toBe(
      'The {{b1}} is the powerhouse of the {{b2}}.',
    );
    expect(s.warnings).toEqual([]);
  });

  it('a fixed difficulty overrides what the model says', () => {
    const s = buildQuestionSet(good, wanted, 'hard');
    expect(new Set(s.questions.map((q) => q.difficulty))).toEqual(new Set(['hard']));
  });

  it('never returns more of a type than was asked for', () => {
    const extra = { ...good, questions: [...good.questions, good.questions[0], good.questions[0]] };
    expect(
      buildQuestionSet(extra, wanted, 'mixed').questions.filter((q) => q.type === 'mcq'),
    ).toHaveLength(2);
  });

  it('drops a question that is not valid and says so; too few valid questions is a malformed answer', () => {
    const bad = {
      ...good,
      questions: [
        ...good.questions.slice(0, 4),
        { type: 'matching', prompt: 'x', pairs: [{ left: 'a', right: 'b' }] },
      ],
    };
    const s = buildQuestionSet(bad, wanted, 'mixed');
    expect(s.questions).toHaveLength(4);
    expect(s.warnings.join(' ')).toMatch(/1 of 5 requested questions could not be written/);
    expect(() =>
      buildQuestionSet(
        { title: 't', questions: [{ type: 'mcq', prompt: 'p', options: ['a'], answer: 0 }] },
        wanted,
        'mixed',
      ),
    ).toThrow(/usable/);
  });

  it('a fill-in must have one answer for each blank', () => {
    const one = {
      title: 't',
      questions: [{ type: 'fill_blank', text: 'A ____ and a ____.', answers: ['x'] }],
    };
    expect(() =>
      buildQuestionSet(one, [{ type: 'fill_blank', count: 1, marks: 1 }], 'mixed'),
    ).toThrow();
  });
});

describe('model answers', () => {
  it('finds the JSON in fences and chatter', () => {
    expect(extractJson('Sure!\n```json\n{"a": 1}\n```\nHope that helps')).toEqual({ a: 1 });
    expect(extractJson('{"a": {"b": [1]}} trailing')).toEqual({ a: { b: [1] } });
    expect(() => extractJson('no json here')).toThrow();
    expect(() => extractJson('{"a": ')).toThrow();
  });

  const plan = {
    title: 'Plants',
    objectives: ['Name the parts'],
    sections: [
      { heading: 'Warm-up', minutes: '5', steps: ['Ask'] },
      { heading: 'Teach', minutes: 20, steps: ['Explain'] },
      { heading: 'Close', minutes: 5, steps: ['Recap'] },
    ],
  };
  const inputs = INPUTS.lesson_plan.parse({ gradeLevel: '5', subject: 'Science', topic: 'Plants' });

  it('a lesson plan gets stable section ids and numeric minutes', () => {
    const p = parseOutput('lesson_plan', plan, inputs) as {
      sections: { id: string; minutes: number }[];
    };
    expect(p.sections.map((s) => s.id)).toEqual(['s1', 's2', 's3']);
    expect(p.sections[0]?.minutes).toBe(5);
  });

  it('a lesson plan with fewer than three sections is malformed', () => {
    expect(() =>
      parseOutput('lesson_plan', { ...plan, sections: plan.sections.slice(0, 2) }, inputs),
    ).toThrow();
  });

  it('an edited output must still be valid for its kind', () => {
    expect(() => validateEdited('lesson_plan', { ...plan, sections: [] })).toThrow();
    expect(() => validateEdited('explanation', { title: 't' })).toThrow();
    expect(validateEdited('explanation', { title: 't', summary: 's' })).toMatchObject({
      keyPoints: [],
    });
  });
});

describe('inputs', () => {
  it('fill the defaults and refuse nonsense', () => {
    const i = INPUTS.worksheet.parse({
      gradeLevel: '6',
      subject: 'Maths',
      topic: 'Fractions',
      parts: [{ type: 'mcq', count: 5, marks: 1 }],
    });
    expect(i).toMatchObject({ language: 'en', difficulty: 'mixed', objectives: [], notes: '' });
    const base = { gradeLevel: '6', subject: 'Maths', topic: 'Fractions' };
    expect(() => INPUTS.worksheet.parse({ ...base, parts: [] })).toThrow();
    expect(() =>
      INPUTS.worksheet.parse({ ...base, parts: [{ type: 'mcq', count: 16, marks: 1 }] }),
    ).toThrow();
    expect(() =>
      INPUTS.worksheet.parse({
        ...base,
        parts: [
          { type: 'mcq', count: 2, marks: 1 },
          { type: 'mcq', count: 2, marks: 1 },
        ],
      }),
    ).toThrow();
    expect(() => INPUTS.outcome_map.parse({ ...base, activities: ['x'] })).toThrow(); // needs objectives
  });
});
