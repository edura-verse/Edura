import { z } from 'zod';
import { parseBody, type QuestionType } from '../../quizzes/application/question-types.js';
import { type AiQuestionType, type Inputs, type Kind, QUESTION_KINDS } from './kinds.js';

/**
 * What a model must answer, and what is stored. A model's answer is parsed here and either becomes a
 * complete, valid output or is refused as malformed: nothing half-valid is ever saved.
 */

const text = (n: number) => z.string().trim().min(1).max(n);
const list = (n: number, max: number) => z.array(text(n)).max(max).default([]);
const num = (lo: number, hi: number) => z.coerce.number().min(lo).max(hi);

// ── lesson plan ────────────────────────────────────────────────────────────
const lessonSection = z.object({
  id: z.string().trim().max(40).optional(),
  heading: text(120),
  minutes: num(0, 240).default(0),
  steps: z.array(text(600)).min(1).max(15),
  teacherNotes: z.string().trim().max(800).optional(),
});
export const lessonPlan = z.object({
  title: text(200),
  durationMinutes: num(5, 240).optional(),
  objectives: z.array(text(400)).min(1).max(10),
  materials: list(200, 20),
  sections: z.array(lessonSection).min(3).max(10),
  assessment: list(400, 10),
  homework: z.string().trim().max(800).optional(),
  differentiation: z.object({ support: list(400, 8), extension: list(400, 8) }).optional(),
});
export type LessonPlan = z.infer<typeof lessonPlan>;

// ── questions (worksheet and exam questions) ──────────────────────────────
const level = z.enum(['easy', 'medium', 'hard']);
export const storedQuestion = z.object({
  id: text(40),
  type: z.enum(QUESTION_KINDS),
  prompt: z.string().trim().max(2000),
  marks: z.number().min(0.5).max(1000).multipleOf(0.5),
  difficulty: level.optional(),
  /** The question-type registry body (quizzes/question-types.ts), answer key included. */
  body: z.unknown(),
});
export type StoredQuestion = z.infer<typeof storedQuestion>;
export const questionSet = z.object({
  title: text(200),
  instructions: z.string().trim().max(1000).default(''),
  questions: z.array(storedQuestion).min(1).max(30),
  warnings: z.array(z.string().max(300)).max(10).default([]),
});
export type QuestionSet = z.infer<typeof questionSet>;

/** One question as a model writes it (loose), before it is made into a registry body. */
export const aiQuestion = z.object({
  type: z.string().trim().toLowerCase(),
  prompt: z.string().trim().max(2000).default(''),
  text: z.string().trim().max(2000).optional(),
  options: z.array(z.coerce.string().trim().min(1).max(300)).max(8).optional(),
  answer: z.unknown().optional(),
  answers: z.array(z.coerce.string().trim().min(1).max(200)).max(20).optional(),
  pairs: z
    .array(z.object({ left: text(300), right: text(300) }))
    .max(12)
    .optional(),
  rubric: z.string().trim().max(2000).optional(),
  difficulty: z.string().trim().toLowerCase().optional(),
});
export const aiQuestionSet = z.object({
  title: text(200),
  instructions: z.string().trim().max(1000).default(''),
  questions: z.array(aiQuestion).min(1).max(60),
});
export type AiQuestion = z.infer<typeof aiQuestion>;

const ALIASES: Record<string, AiQuestionType> = {
  mcq: 'mcq',
  multiple_choice: 'mcq',
  true_false: 'true_false',
  truefalse: 'true_false',
  short_answer: 'short_answer',
  short: 'short_answer',
  long_answer: 'long_answer',
  long: 'long_answer',
  fill_blank: 'fill_blank',
  fill_in_the_blank: 'fill_blank',
  fill_in: 'fill_blank',
  fill: 'fill_blank',
  matching: 'matching',
  match: 'matching',
};
/** A model's name for a question type -> ours (or undefined when it is none of the six). */
const canonType = (t: string) => ALIASES[t.toLowerCase().replace(/[\s/-]+/g, '_')];

const letters = 'abcdefgh';
/** A model may name the right option by index, letter or its text. */
function optionIndex(options: string[], answer: unknown): number {
  if (typeof answer === 'number') return answer;
  const s = String(answer ?? '').trim();
  if (/^\d+$/.test(s)) return Number(s);
  const m = /^\(?([a-hA-H])[).]?$/.exec(s);
  if (m) return letters.indexOf((m[1] as string).toLowerCase());
  return options.findIndex((o) => o.toLowerCase() === s.toLowerCase());
}
const asBool = (a: unknown): boolean | undefined => {
  if (typeof a === 'boolean') return a;
  const s = String(a ?? '')
    .trim()
    .toLowerCase();
  return s === 'true' ? true : s === 'false' ? false : undefined;
};

/** Makes one loose model question into a registry question body, or throws why it cannot be. */
export function toBody(q: AiQuestion, type: AiQuestionType): { prompt: string; body: unknown } {
  const need = (ok: unknown, why: string) => {
    if (!ok) throw new Error(why);
  };
  switch (type) {
    case 'mcq': {
      const options = q.options ?? [];
      const at = optionIndex(options, q.answer);
      need(
        options.length >= 2 && at >= 0 && at < options.length,
        'mcq needs options and a correct one',
      );
      const ids = options.map((_, i) => `o${i + 1}`);
      return {
        prompt: q.prompt,
        body: {
          options: options.map((t, i) => ({ id: ids[i], text: t })),
          correctId: ids[at],
        },
      };
    }
    case 'true_false': {
      const correct = asBool(q.answer);
      need(correct !== undefined, 'true/false needs an answer');
      return { prompt: q.prompt, body: { correct } };
    }
    case 'short_answer': {
      const accepted = q.answers ?? (q.answer === undefined ? [] : [String(q.answer)]);
      need(accepted.length, 'short answer needs an accepted answer');
      return { prompt: q.prompt, body: { accepted } };
    }
    case 'long_answer':
      return {
        prompt: q.prompt,
        body: { rubric: q.rubric ?? (typeof q.answer === 'string' ? q.answer : undefined) },
      };
    case 'fill_blank': {
      const src = q.text ?? q.prompt;
      const answers = q.answers ?? (q.answer === undefined ? [] : [String(q.answer)]);
      let n = 0;
      const body = src.replace(/_{2,}|\{\{[^}]*\}\}/g, () => `{{b${++n}}}`);
      need(n > 0 && n === answers.length, 'fill-in needs one answer for each blank');
      return {
        prompt: q.text ? q.prompt : '',
        body: {
          text: body,
          blanks: Object.fromEntries(answers.map((a, i) => [`b${i + 1}`, { accepted: [a] }])),
        },
      };
    }
    case 'matching': {
      need((q.pairs?.length ?? 0) >= 2, 'matching needs at least two pairs');
      return {
        prompt: q.prompt,
        body: { pairs: (q.pairs ?? []).map((p, i) => ({ id: `p${i + 1}`, ...p })) },
      };
    }
  }
}

export interface Wanted {
  type: AiQuestionType;
  count: number;
  marks: number;
}

/**
 * The questions a model wrote -> a stored set. Each question must make a valid registry body; a
 * question that does not is dropped (and said so), and fewer than 60% valid is a malformed answer.
 * Marks and the number of each type come from what the teacher asked for, never from the model.
 */
export function buildQuestionSet(
  raw: unknown,
  wanted: Wanted[],
  difficulty: 'easy' | 'medium' | 'hard' | 'mixed',
): QuestionSet {
  const set = aiQuestionSet.parse(raw);
  const left = new Map(wanted.map((w) => [w.type, { ...w }]));
  const out: StoredQuestion[] = [];
  let dropped = 0;
  for (const q of set.questions) {
    const w = left.get(canonType(q.type) as AiQuestionType);
    if (!w || w.count <= 0) continue; // not asked for, or already enough of this type
    try {
      const { prompt, body } = toBody(q, w.type);
      parseBody(w.type as QuestionType, body); // the quiz rules decide, not this file
      if (!prompt && w.type !== 'fill_blank' && w.type !== 'matching')
        throw new Error('empty prompt');
      const lv = level.safeParse(q.difficulty);
      out.push({
        id: `q${out.length + 1}`,
        type: w.type,
        prompt,
        marks: w.marks,
        difficulty: difficulty === 'mixed' ? (lv.success ? lv.data : 'medium') : difficulty,
        body,
      });
      w.count--;
    } catch {
      dropped++;
    }
  }
  const asked = wanted.reduce((n, w) => n + w.count, 0);
  if (out.length === 0 || out.length < Math.ceil(asked * 0.6))
    throw new Error(`only ${out.length} of ${asked} questions were usable`);
  const warnings: string[] = [];
  if (out.length < asked)
    warnings.push(`${asked - out.length} of ${asked} requested questions could not be written.`);
  if (dropped)
    warnings.push(`${dropped} question(s) were left out because they were not complete.`);
  return { title: set.title, instructions: set.instructions, questions: out, warnings };
}

/** Totals a set the way a paper does. */
export const totalMarks = (s: { questions: { marks: number }[] }) =>
  s.questions.reduce((n, q) => n + q.marks, 0);

/** An edited set: every body must still pass the quiz rules, so "save to bank" never stores junk. */
export function validateQuestionSet(raw: unknown): QuestionSet {
  const s = questionSet.parse(raw);
  for (const q of s.questions) parseBody(q.type as QuestionType, q.body);
  return s;
}

// ── the short kinds ───────────────────────────────────────────────────────
export const explanation = z.object({
  title: text(200),
  summary: text(1500),
  keyPoints: list(400, 12),
  steps: z
    .array(z.object({ heading: text(150), text: text(1200) }))
    .max(10)
    .default([]),
  examples: list(600, 8),
  commonMistakes: list(400, 8),
  checkQuestions: list(400, 8),
});
export const revisionPlan = z.object({
  title: text(200),
  days: z
    .array(
      z.object({
        day: z.coerce.number().int().min(1).max(60),
        focus: text(200),
        tasks: z.array(text(400)).min(1).max(10),
        minutes: num(5, 480).default(30),
      }),
    )
    .min(1)
    .max(30),
  tips: list(300, 8),
});
export const activities = z.object({
  title: text(200),
  activities: z
    .array(
      z.object({
        id: z.string().trim().max(40).optional(),
        name: text(150),
        minutes: num(1, 180).default(15),
        grouping: z.string().trim().max(100).default('whole class'),
        materials: list(150, 12),
        steps: z.array(text(500)).min(1).max(12),
        outcome: z.string().trim().max(400).default(''),
      }),
    )
    .min(1)
    .max(10),
});
export const outcomeMap = z.object({
  title: text(200),
  rows: z
    .array(
      z.object({
        objective: text(400),
        activities: list(300, 10),
        evidence: z.string().trim().max(500).default(''),
        level: z.string().trim().max(60).optional(),
      }),
    )
    .min(1)
    .max(12),
  gaps: list(400, 8),
});

export type ShortOutput =
  | z.infer<typeof explanation>
  | z.infer<typeof revisionPlan>
  | z.infer<typeof activities>
  | z.infer<typeof outcomeMap>;

const SHORT = { explanation, revision_plan: revisionPlan, activities, outcome_map: outcomeMap };

/** Gives every section / activity a stable id (s1, s2, ...), kept when it is already unique. */
function withIds<T extends { id?: string }>(items: T[], prefix: string): (T & { id: string })[] {
  const seen = new Set<string>();
  const ok = items.every((x) => x.id && !seen.has(x.id) && seen.add(x.id));
  return items.map((x, i) => ({ ...x, id: ok ? (x.id as string) : `${prefix}${i + 1}` }));
}

/** Parses and normalises ONE kind's output; throws if it is not valid for that kind. */
export function parseOutput(kind: Kind, raw: unknown, inputs: Inputs): unknown {
  switch (kind) {
    case 'lesson_plan': {
      const p = lessonPlan.parse(raw);
      return { ...p, sections: withIds(p.sections, 's') };
    }
    case 'worksheet':
    case 'exam_questions':
    case 'quiz': {
      const i = inputs as Inputs<'worksheet'>;
      return buildQuestionSet(raw, i.parts, i.difficulty);
    }
    case 'activities': {
      const a = activities.parse(raw);
      return { ...a, activities: withIds(a.activities, 'a') };
    }
    default:
      return SHORT[kind].parse(raw);
  }
}

/** An edited output coming back from the teacher: same rules as a fresh one, without re-asking a model. */
export function validateEdited(kind: Kind, raw: unknown): unknown {
  switch (kind) {
    case 'lesson_plan': {
      const p = lessonPlan.parse(raw);
      return { ...p, sections: withIds(p.sections, 's') };
    }
    case 'worksheet':
    case 'exam_questions':
    case 'quiz':
      return validateQuestionSet(raw);
    case 'activities': {
      const a = activities.parse(raw);
      return { ...a, activities: withIds(a.activities, 'a') };
    }
    default:
      return SHORT[kind].parse(raw);
  }
}

export const lessonSectionOut = lessonSection;

/** Finds the JSON object in a model's answer (fences and chatter around it are tolerated). */
export function extractJson(answer: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(answer);
  const body = (fenced?.[1] ?? answer).trim();
  const from = body.indexOf('{');
  const to = body.lastIndexOf('}');
  if (from < 0 || to <= from) throw new Error('no JSON object in the answer');
  return JSON.parse(body.slice(from, to + 1));
}
