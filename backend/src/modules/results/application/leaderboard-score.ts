/** The parts of a class leaderboard score (spec 2026-12-08), each 0-100. */
export const PARTS = ['exams', 'tests', 'quizzes', 'attendance', 'homework', 'behaviour'] as const;
export type Part = (typeof PARTS)[number];
export type Weights = Record<Part, number>;
export const DEFAULT_WEIGHTS: Weights = {
  exams: 30,
  tests: 20,
  quizzes: 15,
  attendance: 15,
  homework: 10,
  behaviour: 10,
};

/** One student's part scores; a missing or null part means no data for that student. */
export interface Raw {
  userId: string;
  name: string;
  parts: Partial<Record<Part, number | null>>;
}

export interface Ranked {
  rank: number;
  userId: string;
  name: string;
  score: number;
  /** null when the part is not used for this class (no data at all, or weight 0). */
  parts: Record<Part, number | null>;
}

const r1 = (n: number) => Math.round(n * 10) / 10;

/**
 * Weighted score per student. A part nobody in the class has data for drops out and the other
 * weights scale up; a student without data in a part that is used scores 0 there. Equal scores
 * share a rank (1, 1, 3).
 */
export function rankClass(students: Raw[], weights: Weights): { used: Part[]; rows: Ranked[] } {
  const used = PARTS.filter(
    (p) => weights[p] > 0 && students.some((s) => typeof s.parts[p] === 'number'),
  );
  const total = used.reduce((n, p) => n + weights[p], 0);
  const scored = students.map((s) => {
    const parts = Object.fromEntries(
      PARTS.map((p) => [
        p,
        used.includes(p) ? r1(Math.min(100, Math.max(0, s.parts[p] ?? 0))) : null,
      ]),
    ) as Record<Part, number | null>;
    const score = total
      ? r1(used.reduce((n, p) => n + weights[p] * (parts[p] ?? 0), 0) / total)
      : 0;
    return { userId: s.userId, name: s.name, score, parts };
  });
  scored.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  const rows: Ranked[] = [];
  scored.forEach((s, i) => {
    const prev = rows[i - 1];
    rows.push({ rank: prev && prev.score === s.score ? prev.rank : i + 1, ...s });
  });
  return { used, rows };
}
