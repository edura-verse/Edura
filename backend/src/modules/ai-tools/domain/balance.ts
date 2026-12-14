/**
 * Section and marks balancing for an exam paper. Pure functions over the paper JSON the exam-paper
 * builder stores (results/papers.service.ts), so they are easy to check by hand.
 */
export interface BQuestion {
  id: string;
  type: string;
  marks: number;
  difficulty?: 'easy' | 'medium' | 'hard';
}
export interface BSection {
  id: string;
  heading: string;
  attemptAny?: number;
  questions: BQuestion[];
}
export interface BPaper {
  sections: BSection[];
}

/** Marks a section counts: all of them, or the N highest for "attempt any N". */
export function sectionMarks(s: BSection): number {
  const m = s.questions.map((q) => q.marks).sort((a, b) => b - a);
  return (s.attemptAny ? m.slice(0, s.attemptAny) : m).reduce((n, x) => n + x, 0);
}
export const paperMarks = (p: BPaper) => p.sections.reduce((n, s) => n + sectionMarks(s), 0);

export interface Analysis {
  totalMarks: number;
  maxMarks: number;
  /** totalMarks - maxMarks: positive = the paper asks for more than the exam is worth. */
  difference: number;
  sections: { id: string; heading: string; questions: number; marks: number; share: number }[];
  byType: { type: string; questions: number; marks: number }[];
  byDifficulty: { difficulty: string; marks: number; share: number }[];
  warnings: string[];
}

const pctOf = (part: number, whole: number) => (whole ? Math.round((part / whole) * 1000) / 10 : 0);

/** How the paper's marks are spread, and what looks wrong with it. */
export function analyse(p: BPaper, maxMarks: number): Analysis {
  const total = paperMarks(p);
  const sections = p.sections.map((s) => {
    const marks = sectionMarks(s);
    return {
      id: s.id,
      heading: s.heading,
      questions: s.questions.length,
      marks,
      share: pctOf(marks, total),
    };
  });
  const types = new Map<string, { questions: number; marks: number }>();
  const levels = new Map<string, number>();
  for (const s of p.sections)
    for (const q of s.questions) {
      const t = types.get(q.type) ?? { questions: 0, marks: 0 };
      types.set(q.type, { questions: t.questions + 1, marks: t.marks + q.marks });
      const d = q.difficulty ?? 'unrated';
      levels.set(d, (levels.get(d) ?? 0) + q.marks);
    }
  const warnings: string[] = [];
  if (total !== maxMarks)
    warnings.push(
      `The paper is worth ${total} marks but the exam is out of ${maxMarks} (${total > maxMarks ? '+' : ''}${total - maxMarks}).`,
    );
  for (const s of p.sections) {
    if (s.attemptAny && s.attemptAny > s.questions.length)
      warnings.push(
        `${s.heading}: "attempt any ${s.attemptAny}" but it has only ${s.questions.length} questions.`,
      );
    if (s.questions.length === 0) warnings.push(`${s.heading} has no questions.`);
  }
  for (const s of sections)
    if (sections.length > 1 && s.share > 60)
      warnings.push(`${s.heading} carries ${s.share}% of all the marks.`);
  const rated = [...levels.entries()].filter(([d]) => d !== 'unrated');
  if (rated.length && !levels.get('hard')) warnings.push('There are no hard questions.');
  if (rated.length && !levels.get('easy')) warnings.push('There are no easy questions.');
  return {
    totalMarks: total,
    maxMarks,
    difference: total - maxMarks,
    sections,
    byType: [...types.entries()].map(([type, v]) => ({ type, ...v })),
    byDifficulty: [...levels.entries()].map(([difficulty, marks]) => ({
      difficulty,
      marks,
      share: pctOf(marks, total),
    })),
    warnings,
  };
}

/**
 * Rescales every question's marks so the paper adds up to `target`, in steps of half a mark, by the
 * largest-remainder rule (so the total is exact). Question order and structure are untouched.
 * `exact` is false when the target cannot be reached (an empty paper, or "attempt any" ties).
 */
export function scaleMarks<P extends BPaper>(p: P, target: number): { paper: P; exact: boolean } {
  const units = (m: number) => Math.round(m * 2);
  const list = p.sections.flatMap((s) => s.questions).filter((q) => q.marks > 0);
  const sum = list.reduce((n, q) => n + units(q.marks), 0);
  const T = Math.round(target * 2);
  if (!list.length || !sum) return { paper: p, exact: paperMarks(p) === target };
  // For "attempt any N" the counted questions are the N highest; scale all by one factor so their
  // sum is T (uncounted ones follow the same factor and are rounded to the nearest half mark).
  const counted = new Set<string>();
  for (const s of p.sections) {
    const m = [...s.questions].sort((a, b) => b.marks - a.marks);
    for (const q of s.attemptAny ? m.slice(0, s.attemptAny) : m) counted.add(q.id);
  }
  const base = list.filter((q) => counted.has(q.id));
  const baseSum = base.reduce((n, q) => n + units(q.marks), 0);
  const exact = base.map((q) => (units(q.marks) * T) / baseSum);
  const floor = exact.map(Math.floor);
  let rest = T - floor.reduce((n, x) => n + x, 0);
  const order = exact
    .map((x, i) => ({ i, frac: x - Math.floor(x) }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (const { i } of order) {
    if (rest <= 0) break;
    floor[i] = (floor[i] as number) + 1;
    rest--;
  }
  // A question must keep at least half a mark: take the units back from the biggest question.
  for (let i = 0; i < floor.length; i++) {
    while ((floor[i] as number) < 1 && T >= floor.length) {
      const big = floor.indexOf(Math.max(...floor));
      floor[big] = (floor[big] as number) - 1;
      floor[i] = (floor[i] as number) + 1;
    }
  }
  const next = new Map(base.map((q, i) => [q.id, (floor[i] as number) / 2]));
  const factor = T / baseSum;
  const marksOf = (q: BQuestion) =>
    next.get(q.id) ?? Math.max(0.5, Math.round(units(q.marks) * factor) / 2);
  const paper = {
    ...p,
    sections: p.sections.map((s) => ({
      ...s,
      questions: s.questions.map((q) => (q.marks > 0 ? { ...q, marks: marksOf(q) } : q)),
    })),
  } as P;
  return { paper, exact: paperMarks(paper) === target };
}
