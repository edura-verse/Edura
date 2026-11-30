import { z } from 'zod';

/**
 * The question-type registry. Each type says how its authoring body is validated, what a student's
 * answer looks like, what a student may see (solutions removed) and how an answer is marked.
 * Adding a type means adding one entry here and one renderer in the web app; nothing else changes.
 *
 * Marks are a fraction from 0 to 1 of the question's points. `null` means "needs the teacher".
 */

export const QUESTION_TYPES = [
  'mcq',
  'multi',
  'true_false',
  'short_answer',
  'fill_blank',
  'numeric',
  'long_answer',
  'matching',
  'ordering',
  'categorize',
  'drawing',
  'passage',
] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];

const key = z.string().trim().min(1).max(40);
const label = z.string().trim().min(1).max(500);
const unique = (ids: string[]) => new Set(ids).size === ids.length;

const mcqBody = z
  .object({
    options: z
      .array(z.object({ id: key, text: label }))
      .min(2)
      .max(8),
    correctId: key,
  })
  .refine((b) => unique(b.options.map((o) => o.id)), 'option ids must be unique')
  .refine((b) => b.options.some((o) => o.id === b.correctId), 'the correct option is not listed');

const multiBody = z
  .object({
    options: z
      .array(z.object({ id: key, text: label }))
      .min(2)
      .max(8),
    correctIds: z.array(key).min(1).max(8),
  })
  .refine((b) => unique(b.options.map((o) => o.id)), 'option ids must be unique')
  .refine(
    (b) => unique(b.correctIds) && b.correctIds.every((c) => b.options.some((o) => o.id === c)),
    'correct options must be listed once each',
  );

const accepted = z.array(z.string().trim().min(1).max(200)).min(1).max(20);

const shortBody = z.object({ accepted, caseSensitive: z.boolean().optional() });

const blankMarker = /\{\{([A-Za-z0-9_]{1,20})\}\}/g;
const fillBody = z
  .object({
    text: z.string().trim().min(3).max(2000),
    blanks: z.record(z.string(), z.object({ accepted, caseSensitive: z.boolean().optional() })),
  })
  .refine((b) => {
    const inText = new Set([...b.text.matchAll(blankMarker)].map((m) => m[1]));
    const defined = Object.keys(b.blanks);
    return inText.size > 0 && inText.size === defined.length && defined.every((k) => inText.has(k));
  }, 'every {{blank}} in the text needs accepted answers, and the other way round');

const numericBody = z.object({
  answer: z.number().finite(),
  tolerance: z.number().finite().min(0).max(1_000_000).default(0),
  unit: z.string().trim().max(20).optional(),
});

const longBody = z.object({
  maxWords: z.number().int().min(1).max(5000).optional(),
  /** Marking guide for the teacher; never shown to students. */
  rubric: z.string().trim().max(2000).optional(),
});

const matchingBody = z
  .object({
    pairs: z
      .array(z.object({ id: key, left: label, right: label }))
      .min(2)
      .max(12),
  })
  .refine((b) => unique(b.pairs.map((p) => p.id)), 'pair ids must be unique');

const orderingBody = z
  .object({
    items: z
      .array(z.object({ id: key, text: label }))
      .min(2)
      .max(12),
  })
  .refine((b) => unique(b.items.map((i) => i.id)), 'item ids must be unique');

const categorizeBody = z
  .object({
    buckets: z
      .array(z.object({ id: key, name: label }))
      .min(2)
      .max(6),
    items: z
      .array(z.object({ id: key, text: label, bucketId: key }))
      .min(2)
      .max(24),
  })
  .refine(
    (b) => unique(b.buckets.map((x) => x.id)) && unique(b.items.map((x) => x.id)),
    'ids must be unique',
  )
  .refine(
    (b) => b.items.every((i) => b.buckets.some((x) => x.id === i.bucketId)),
    'an item names a bucket that does not exist',
  );

const passageBody = z.object({ text: z.string().trim().min(1).max(8000) });

const drawingBody = z.object({
  width: z.number().int().min(200).max(1200).default(600),
  height: z.number().int().min(150).max(900).default(400),
});

// ── answers ───────────────────────────────────────────────────────────────
const idMap = z.record(z.string().max(40), z.string().max(40));
const answerSchemas = {
  mcq: z.string().max(40),
  multi: z.array(z.string().max(40)).max(8),
  true_false: z.boolean(),
  short_answer: z.string().max(500),
  fill_blank: z.record(z.string().max(20), z.string().max(200)),
  numeric: z.string().max(40),
  long_answer: z.string().max(20_000),
  matching: idMap,
  ordering: z.array(z.string().max(40)).max(12),
  categorize: idMap,
  // Pen strokes as flat x,y lists; the size is bounded so an answer stays a small JSON document.
  drawing: z
    .object({
      strokes: z
        .array(
          z.object({
            c: z.string().max(9),
            w: z.number().min(1).max(40),
            p: z.array(z.number()).max(6000),
          }),
        )
        .max(300),
    })
    .refine((d) => JSON.stringify(d).length <= 200_000, 'the drawing is too large'),
} as const;

// ── helpers ───────────────────────────────────────────────────────────────
/** Trim, collapse spaces, Unicode-normalise (Urdu and accents), lower-case unless asked not to. */
export function normalise(s: string, caseSensitive = false): string {
  const t = s.normalize('NFC').trim().replace(/\s+/g, ' ');
  return caseSensitive ? t : t.toLowerCase();
}
const matches = (given: string, list: string[], caseSensitive?: boolean) => {
  const g = normalise(given, caseSensitive);
  return list.some((a) => normalise(a, caseSensitive) === g);
};

/** Small seeded generator so each attempt gets its own stable order that the client cannot choose. */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function shuffled<T>(items: readonly T[], seed: number): T[] {
  const out = [...items];
  const next = rng(seed);
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}

/** Opaque id of the j-th piece in a student's shuffled view (matching rights, ordering items). */
const token = (j: number) => `t${j}`;

const parse = <T>(schema: z.ZodType<T>, v: unknown): T => schema.parse(v);
const ratio = (right: number, total: number) => (total === 0 ? 0 : right / total);

interface Def<B> {
  /** Authoring body. */
  body: z.ZodType<B>;
  /** A student's answer (absent for containers). */
  answer?: z.ZodType;
  /** Counts toward the score. */
  scorable: boolean;
  /** True when only the teacher can mark it. */
  manual: boolean;
  /** What the student is shown: no solutions. `shuffle` and `seed` come from the attempt. */
  view(body: B, o: { shuffle: boolean; seed: number }): unknown;
  /** 0..1 of the points. Auto-marked types only. */
  mark(body: B, answer: unknown): number;
  /** True when nothing was answered (counted as skipped). */
  blank(answer: unknown): boolean;
}

const emptyAnswer = (a: unknown): boolean => {
  if (a === undefined || a === null) return true;
  if (typeof a === 'string') return a.trim() === '';
  if (Array.isArray(a)) return a.length === 0;
  if (typeof a === 'object') return Object.values(a as object).every((v) => emptyAnswer(v));
  return false; // booleans are always an answer
};

type Bodies = {
  mcq: z.infer<typeof mcqBody>;
  multi: z.infer<typeof multiBody>;
  true_false: { correct: boolean };
  short_answer: z.infer<typeof shortBody>;
  fill_blank: z.infer<typeof fillBody>;
  numeric: z.infer<typeof numericBody>;
  long_answer: z.infer<typeof longBody>;
  matching: z.infer<typeof matchingBody>;
  ordering: z.infer<typeof orderingBody>;
  categorize: z.infer<typeof categorizeBody>;
  drawing: z.infer<typeof drawingBody>;
  passage: z.infer<typeof passageBody>;
};

const DEFS: { [K in QuestionType]: Def<Bodies[K]> } = {
  mcq: {
    body: mcqBody,
    answer: answerSchemas.mcq,
    scorable: true,
    manual: false,
    view: (b, o) => ({
      options: o.shuffle ? shuffled(b.options, o.seed) : b.options,
    }),
    mark: (b, a) => (a === b.correctId ? 1 : 0),
    blank: emptyAnswer,
  },
  multi: {
    body: multiBody,
    answer: answerSchemas.multi,
    scorable: true,
    manual: false,
    view: (b, o) => ({ options: o.shuffle ? shuffled(b.options, o.seed) : b.options }),
    mark: (b, a) => {
      const chosen = new Set(parse(answerSchemas.multi, a));
      const right = b.correctIds.filter((c) => chosen.has(c)).length;
      const wrong = [...chosen].filter((c) => !b.correctIds.includes(c)).length;
      return Math.max(0, ratio(right - wrong, b.correctIds.length));
    },
    blank: emptyAnswer,
  },
  true_false: {
    body: z.object({ correct: z.boolean() }),
    answer: answerSchemas.true_false,
    scorable: true,
    manual: false,
    view: () => ({}),
    mark: (b, a) => (a === b.correct ? 1 : 0),
    blank: emptyAnswer,
  },
  short_answer: {
    body: shortBody,
    answer: answerSchemas.short_answer,
    scorable: true,
    manual: false,
    view: () => ({}),
    mark: (b, a) => (typeof a === 'string' && matches(a, b.accepted, b.caseSensitive) ? 1 : 0),
    blank: emptyAnswer,
  },
  fill_blank: {
    body: fillBody,
    answer: answerSchemas.fill_blank,
    scorable: true,
    manual: false,
    view: (b) => ({ text: b.text }),
    mark: (b, a) => {
      const given = parse(answerSchemas.fill_blank, a);
      const keys = Object.keys(b.blanks);
      const right = keys.filter((k) => {
        const blank = b.blanks[k];
        const v = given[k];
        return blank && typeof v === 'string' && matches(v, blank.accepted, blank.caseSensitive);
      }).length;
      return ratio(right, keys.length);
    },
    blank: emptyAnswer,
  },
  numeric: {
    body: numericBody,
    answer: answerSchemas.numeric,
    scorable: true,
    manual: false,
    view: (b) => ({ unit: b.unit ?? null }),
    mark: (b, a) => {
      const n = Number(String(a).trim().replace(',', '.'));
      if (!Number.isFinite(n) || String(a).trim() === '') return 0;
      return Math.abs(n - b.answer) <= b.tolerance + 1e-9 ? 1 : 0;
    },
    blank: emptyAnswer,
  },
  long_answer: {
    body: longBody,
    answer: answerSchemas.long_answer,
    scorable: true,
    manual: true,
    view: (b) => ({ maxWords: b.maxWords ?? null }),
    mark: () => 0,
    blank: emptyAnswer,
  },
  matching: {
    body: matchingBody,
    answer: answerSchemas.matching,
    scorable: true,
    manual: false,
    view: (b, o) => ({
      lefts: b.pairs.map((p) => ({ id: p.id, text: p.left })),
      // Right-hand items carry a token for their shuffled position, never the pair id (that would
      // be the answer key); answerFromView maps tokens back.
      rights: shuffled(b.pairs, o.seed).map((p, j) => ({ id: token(j), text: p.right })),
    }),
    mark: (b, a) => {
      const given = parse(answerSchemas.matching, a);
      return ratio(b.pairs.filter((p) => given[p.id] === p.id).length, b.pairs.length);
    },
    blank: emptyAnswer,
  },
  ordering: {
    body: orderingBody,
    answer: answerSchemas.ordering,
    scorable: true,
    manual: false,
    // Tokens, not authoring ids: editor ids follow creation order, which is the solution.
    view: (b, o) => ({
      items: shuffled(b.items, o.seed).map((it, j) => ({ id: token(j), text: it.text })),
    }),
    mark: (b, a) => {
      const given = parse(answerSchemas.ordering, a);
      return ratio(b.items.filter((it, i) => given[i] === it.id).length, b.items.length);
    },
    blank: emptyAnswer,
  },
  categorize: {
    body: categorizeBody,
    answer: answerSchemas.categorize,
    scorable: true,
    manual: false,
    view: (b, o) => ({
      buckets: b.buckets,
      items: shuffled(
        b.items.map((i) => ({ id: i.id, text: i.text })),
        o.seed,
      ),
    }),
    mark: (b, a) => {
      const given = parse(answerSchemas.categorize, a);
      return ratio(b.items.filter((i) => given[i.id] === i.bucketId).length, b.items.length);
    },
    blank: emptyAnswer,
  },
  drawing: {
    body: drawingBody,
    answer: answerSchemas.drawing,
    scorable: true,
    manual: true,
    view: (b) => ({ width: b.width, height: b.height }),
    mark: () => 0,
    blank: (a) =>
      !(
        a &&
        Array.isArray((a as { strokes?: unknown[] }).strokes) &&
        (a as { strokes: unknown[] }).strokes.length
      ),
  },
  passage: {
    body: passageBody,
    scorable: false,
    manual: false,
    view: (b) => ({ text: b.text }),
    mark: () => 0,
    blank: () => true,
  },
};

const def = (t: QuestionType): Def<unknown> => DEFS[t] as Def<unknown>;

/** Validates and returns the authoring body, or throws a ZodError the HTTP layer reports as 400. */
export const parseBody = (t: QuestionType, body: unknown): unknown => def(t).body.parse(body);
export const isScorable = (t: QuestionType) => def(t).scorable;
export const isManual = (t: QuestionType) => def(t).manual;
export const viewFor = (t: QuestionType, body: unknown, o: { shuffle: boolean; seed: number }) =>
  def(t).view(body, o);
export const isBlank = (t: QuestionType, a: unknown) => def(t).blank(a);

/** A student's answer, validated for its type. Throws a ZodError when the shape is wrong. */
export function parseAnswer(t: QuestionType, a: unknown): unknown {
  const schema = def(t).answer;
  if (!schema)
    throw new z.ZodError([{ code: 'custom', path: [], message: 'not answerable', input: a }]);
  return schema.parse(a);
}

/** Fraction of the points earned, 0 to 1, for an auto-marked question. */
export function markFraction(t: QuestionType, body: unknown, answer: unknown): number {
  if (isBlank(t, answer)) return 0;
  try {
    return Math.min(1, Math.max(0, def(t).mark(body, answer)));
  } catch {
    return 0; // a malformed answer earns nothing; it never crashes the submit
  }
}

/** Points for one answer: whole points times the fraction, to two decimals. */
export const pointsFor = (points: number, fraction: number) =>
  Math.round(points * fraction * 100) / 100;

/** The pieces a student sees under view tokens, in view order; null for types without tokens. */
const viewPieces = (t: QuestionType, body: unknown, seed: number): { id: string }[] | null =>
  t === 'matching'
    ? shuffled((body as Bodies['matching']).pairs, seed)
    : t === 'ordering'
      ? shuffled((body as Bodies['ordering']).items, seed)
      : null;

function mapPieces(
  t: QuestionType,
  body: unknown,
  seed: number,
  answer: unknown,
  toIds: boolean,
): unknown {
  const pieces = viewPieces(t, body, seed);
  if (!pieces || answer === null || typeof answer !== 'object') return answer;
  const f = toIds
    ? (v: string) => pieces[Number(/^t(\d{1,2})$/.exec(v)?.[1] ?? -1)]?.id ?? ''
    : (v: string) => {
        const j = pieces.findIndex((p) => p.id === v);
        return j < 0 ? '' : token(j);
      };
  return Array.isArray(answer)
    ? answer.map((v) => f(String(v)))
    : Object.fromEntries(Object.entries(answer).map(([k, v]) => [k, f(String(v))]));
}

/** A parsed answer given in view tokens -> authoring ids (same seed as the view). Unknown tokens become ''. */
export const answerFromView = (t: QuestionType, body: unknown, seed: number, answer: unknown) =>
  mapPieces(t, body, seed, answer, true);

/** A stored answer (authoring ids) -> view tokens, so echoing it never pairs a token with its id. */
export const answerToView = (t: QuestionType, body: unknown, seed: number, answer: unknown) =>
  mapPieces(t, body, seed, answer, false);
