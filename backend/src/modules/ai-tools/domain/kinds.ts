import { z } from 'zod';

/** Shown on every output, in the app, in print and on the phone. */
export const AI_LABEL = 'AI-generated draft, check before use';

export const KINDS = [
  'lesson_plan',
  'worksheet',
  'exam_questions',
  'explanation',
  'revision_plan',
  'activities',
  'outcome_map',
] as const;
export type Kind = (typeof KINDS)[number];
export const isKind = (k: string): k is Kind => (KINDS as readonly string[]).includes(k);

/** Long runs go through the queue (status queued -> running -> done | failed); short ones answer at once. */
export const LONG_KINDS: ReadonlySet<Kind> = new Set([
  'lesson_plan',
  'worksheet',
  'exam_questions',
]);

export const KIND_LABEL: Record<Kind, string> = {
  lesson_plan: 'Lesson plan',
  worksheet: 'Worksheet',
  exam_questions: 'Exam questions',
  explanation: 'Topic explanation',
  revision_plan: 'Revision plan',
  activities: 'Activity ideas',
  outcome_map: 'Outcome mapping',
};

/** The feature name the AI service counts usage under; `teacher.*` gets the generation ceilings and the quota. */
export const featureOf = (k: Kind | 'section') => `teacher.${k}`;

const text = (n: number) => z.string().trim().min(1).max(n);

/** Curriculum inputs every kind takes. Nothing about a student ever belongs here. */
const base = {
  gradeLevel: text(40),
  subject: text(80),
  topic: text(200),
  language: z.enum(['en', 'ur']).default('en'),
  objectives: z.array(text(300)).max(8).default([]),
  /** Free text from the teacher: goes through the PII scrubber before anything is sent. */
  notes: z.string().trim().max(1000).default(''),
};

export const QUESTION_KINDS = [
  'mcq',
  'true_false',
  'short_answer',
  'long_answer',
  'fill_blank',
  'matching',
] as const;
export type AiQuestionType = (typeof QUESTION_KINDS)[number];

const parts = z
  .array(
    z.object({
      type: z.enum(QUESTION_KINDS),
      count: z.number().int().min(1).max(15),
      /** Marks for each question of this type. */
      marks: z.number().min(0.5).max(20).multipleOf(0.5),
    }),
  )
  .min(1)
  .max(6)
  .refine((p) => new Set(p.map((x) => x.type)).size === p.length, 'each question type once')
  .refine((p) => p.reduce((n, x) => n + x.count, 0) <= 30, 'at most 30 questions in all');
const difficulty = z.enum(['easy', 'medium', 'hard', 'mixed']).default('mixed');

export const INPUTS = {
  lesson_plan: z.object({
    ...base,
    durationMinutes: z.number().int().min(10).max(180).default(40),
  }),
  worksheet: z.object({ ...base, parts, difficulty }),
  exam_questions: z.object({
    ...base,
    parts,
    difficulty,
    /** Which paper the suggestions are for (lets the page offer "add to paper"). */
    paper: z.object({ examId: z.uuid(), subjectId: z.uuid() }).optional(),
  }),
  explanation: z.object({ ...base, depth: z.enum(['simple', 'detailed']).default('simple') }),
  revision_plan: z.object({
    ...base,
    days: z.number().int().min(1).max(30).default(7),
    minutesPerDay: z.number().int().min(15).max(240).default(60),
    weakAreas: z.string().trim().max(500).default(''),
  }),
  activities: z.object({
    ...base,
    count: z.number().int().min(1).max(8).default(3),
    minutes: z.number().int().min(5).max(90).default(20),
    materials: z.string().trim().max(300).default(''),
  }),
  outcome_map: z.object({
    ...base,
    objectives: z.array(text(300)).min(1).max(8),
    activities: z.array(text(300)).min(1).max(10),
  }),
} satisfies Record<Kind, z.ZodType>;

export type Inputs<K extends Kind = Kind> = z.infer<(typeof INPUTS)[K]>;
