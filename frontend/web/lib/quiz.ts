// Shared by the quiz screens: the question types, and readable text for answers and solutions.

export const TYPES = [
  ['mcq', 'Multiple choice'],
  ['multi', 'Multiple select'],
  ['true_false', 'True or false'],
  ['short_answer', 'Short answer'],
  ['fill_blank', 'Fill in the blanks'],
  ['numeric', 'Numerical answer'],
  ['long_answer', 'Long answer (you mark it)'],
  ['matching', 'Matching'],
  ['ordering', 'Ordering'],
  ['categorize', 'Sort into groups'],
  ['drawing', 'Drawing (you mark it)'],
  ['passage', 'Reading passage'],
] as const;
export type QType = (typeof TYPES)[number][0];
export const typeLabel = (t: string) => TYPES.find(([k]) => k === t)?.[1] ?? t;

interface Piece {
  id: string;
  text: string;
}
/** What names an answer's ids: the same shape whether it came from a student view or a teacher body. */
export interface Pieces {
  options?: Piece[];
  lefts?: Piece[];
  rights?: Piece[];
  items?: Piece[];
  buckets?: Piece[];
}

type Json = Record<string, unknown> | undefined;
const list = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);

/** Normalises a teacher body or a student view into the pieces an answer refers to. */
export function pieces(type: string, v: unknown): Pieces {
  const o = (v ?? {}) as Json;
  if (type === 'matching' && o?.pairs) {
    const pairs = list<{ id: string; left: string; right: string }>(o.pairs);
    return {
      lefts: pairs.map((p) => ({ id: p.id, text: p.left })),
      rights: pairs.map((p) => ({ id: p.id, text: p.right })),
    };
  }
  if (type === 'categorize') {
    return {
      buckets: list<{ id: string; name: string }>(o?.buckets).map((b) => ({
        id: b.id,
        text: b.name,
      })),
      items: list<Piece>(o?.items),
    };
  }
  return {
    options: list<Piece>(o?.options),
    lefts: list<Piece>(o?.lefts),
    rights: list<Piece>(o?.rights),
    items: list<Piece>(o?.items),
  };
}

const name = (xs: Piece[] | undefined, id: string) => xs?.find((x) => x.id === id)?.text ?? id;

/** A student's answer as a sentence, for the teacher's marking screen and the student's review. */
export function describeAnswer(type: string, p: Pieces, answer: unknown): string {
  if (answer === null || answer === undefined || answer === '') return 'No answer';
  switch (type) {
    case 'mcq':
      return name(p.options, String(answer));
    case 'multi':
      return list<string>(answer).length
        ? list<string>(answer)
            .map((id) => name(p.options, id))
            .join(', ')
        : 'No answer';
    case 'true_false':
      return answer === true ? 'True' : 'False';
    case 'fill_blank':
      return Object.entries(answer as Record<string, string>)
        .map(([k, v]) => `${k}: ${v || '—'}`)
        .join(' · ');
    case 'matching':
      return (
        Object.entries(answer as Record<string, string>)
          .map(([l, r]) => `${name(p.lefts, l)} → ${name(p.rights, r)}`)
          .join(' · ') || 'No answer'
      );
    case 'ordering':
      return list<string>(answer)
        .map((id, i) => `${i + 1}. ${name(p.items, id)}`)
        .join('  ');
    case 'categorize':
      return (
        Object.entries(answer as Record<string, string>)
          .map(([i, b]) => `${name(p.items, i)} → ${name(p.buckets, b)}`)
          .join(' · ') || 'No answer'
      );
    case 'drawing':
      return `A drawing of ${list<unknown>((answer as { strokes?: unknown[] }).strokes).length} strokes`;
    default:
      return String(answer);
  }
}

/** The right answer, from a teacher body or a published solution. */
export function describeSolution(type: string, body: unknown): string {
  const b = (body ?? {}) as Record<string, unknown>;
  const p = pieces(type, body);
  switch (type) {
    case 'mcq':
      return name(p.options, String(b.correctId));
    case 'multi':
      return list<string>(b.correctIds)
        .map((id) => name(p.options, id))
        .join(', ');
    case 'true_false':
      return b.correct ? 'True' : 'False';
    case 'short_answer':
      return list<string>(b.accepted).join(' or ');
    case 'fill_blank':
      return Object.entries((b.blanks ?? {}) as Record<string, { accepted: string[] }>)
        .map(([k, v]) => `${k}: ${v.accepted.join(' or ')}`)
        .join(' · ');
    case 'numeric': {
      const tol = Number(b.tolerance ?? 0);
      return `${b.answer}${tol ? ` (± ${tol})` : ''}${b.unit ? ` ${b.unit}` : ''}`;
    }
    case 'long_answer':
      return typeof b.rubric === 'string' && b.rubric
        ? `Guide: ${b.rubric}`
        : 'Marked by the teacher';
    case 'matching':
      return list<{ left: string; right: string }>(b.pairs)
        .map((x) => `${x.left} → ${x.right}`)
        .join(' · ');
    case 'ordering':
      return list<Piece>(b.items)
        .map((x, i) => `${i + 1}. ${x.text}`)
        .join('  ');
    case 'categorize':
      return list<{ text: string; bucketId: string }>(b.items)
        .map((x) => `${x.text} → ${name(p.buckets, x.bucketId)}`)
        .join(' · ');
    case 'drawing':
      return 'Marked by the teacher';
    default:
      return '';
  }
}

export const STATUS_LABEL: Record<string, [string, string]> = {
  in_progress: ['In progress', 'warn'],
  submitted: ['Needs marking', 'warn'],
  graded: ['Marked', 'ok'],
};

/** "18 Nov 2026, 10:30 pm" in Pakistan time, from an ISO timestamp. */
export const when = (iso: string | null | undefined): string =>
  iso
    ? new Date(iso).toLocaleString('en-GB', {
        timeZone: 'Asia/Karachi',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
      })
    : '';
