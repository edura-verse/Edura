/**
 * Every threshold the learning features use, in one place and documented, so the rules are
 * transparent and a number can be changed without hunting. These are rules, not predictions:
 * each is computed from recorded answers and results.
 */

/** Points are given by the server only, once per event (a unique key stops repeats). */
export const POINTS = {
  lessonCompleted: 5,
  quizSubmitted: 10,
  revisionAnswered: 2,
  /** Passing a Play & Learn topic quiz (75%+), once per topic. */
  gameTopicMastered: 20,
  /** The most a teacher can give in one award. */
  teacherAwardMax: 50,
} as const;

/** Extra points once a quiz's results are published: one per 10% scored (0 to 10). */
export const quizScorePoints = (percent: number) =>
  Math.round(Math.min(100, Math.max(0, percent)) / 10);

/**
 * Mastery of a skill, from the share of marks earned on its questions:
 * mastered: at least 5 answered and 85% or better; weak: at least 3 answered and under 50%;
 * anything else is still being learned. Skipped questions are not counted as answered.
 */
export const MASTERY = { minToJudge: 3, minToMaster: 5, mastered: 0.85, weak: 0.5 } as const;
export type SkillStatus = 'mastered' | 'weak' | 'learning';
export function skillStatus(answered: number, accuracy: number): SkillStatus {
  if (answered >= MASTERY.minToMaster && accuracy >= MASTERY.mastered) return 'mastered';
  if (answered >= MASTERY.minToJudge && accuracy < MASTERY.weak) return 'weak';
  return 'learning';
}

/** Trophy for a published quiz result: Platinum 90%+, Gold 80%+, Silver 65%+, Bronze 50%+. */
export const TROPHIES = [
  ['platinum', 90],
  ['gold', 80],
  ['silver', 65],
  ['bronze', 50],
] as const;
export type Trophy = (typeof TROPHIES)[number][0];
export const trophyFor = (percent: number): Trophy | null =>
  TROPHIES.find(([, min]) => percent >= min)?.[0] ?? null;

/** Learning activities (a lesson, a quiz, a revision question) a student aims for each day. */
export const DAILY_GOAL = 3;

/** A "week" for leaderboards and activity checks. */
export const WEEK_DAYS = 7;

export const addDays = (date: string, n: number): string => {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};

/**
 * Days in a row with learning activity, ending today. If today has none yet, yesterday still keeps
 * the streak alive (the day is not over); a missed day ends it. Days are the school's own dates
 * (its time zone), so it is correct wherever the school is.
 */
export function streakFrom(days: Iterable<string>, today: string): number {
  const set = new Set(days);
  let cur = set.has(today) ? today : addDays(today, -1);
  let n = 0;
  while (set.has(cur)) {
    n++;
    cur = addDays(cur, -1);
  }
  return n;
}

/** The standard badges every campus starts with; administrators can add, edit or switch off. */
export const DEFAULT_BADGES = [
  {
    code: 'first_lesson',
    name: 'First Steps',
    description: 'Finish your first lesson.',
    metric: 'lessons_completed',
    threshold: 1,
  },
  {
    code: 'lessons_10',
    name: 'Bookworm',
    description: 'Finish 10 lessons.',
    metric: 'lessons_completed',
    threshold: 10,
  },
  {
    code: 'first_quiz',
    name: 'Quiz Starter',
    description: 'Take your first quiz.',
    metric: 'quizzes_completed',
    threshold: 1,
  },
  {
    code: 'quizzes_10',
    name: 'Quiz Regular',
    description: 'Take 10 quizzes.',
    metric: 'quizzes_completed',
    threshold: 10,
  },
  {
    code: 'perfect_quiz',
    name: 'Perfect Score',
    description: 'Get full marks on a quiz.',
    metric: 'perfect_quizzes',
    threshold: 1,
  },
  {
    code: 'streak_3',
    name: 'On a Roll',
    description: 'Learn 3 days in a row.',
    metric: 'streak_days',
    threshold: 3,
  },
  {
    code: 'streak_7',
    name: 'Week Warrior',
    description: 'Learn 7 days in a row.',
    metric: 'streak_days',
    threshold: 7,
  },
  {
    code: 'points_100',
    name: 'Century',
    description: 'Earn 100 points.',
    metric: 'points_total',
    threshold: 100,
  },
  {
    code: 'revisions_20',
    name: 'Revision Hero',
    description: 'Answer 20 revision questions.',
    metric: 'revisions_done',
    threshold: 20,
  },
] as const;
export const BADGE_METRICS = [
  'lessons_completed',
  'quizzes_completed',
  'perfect_quizzes',
  'streak_days',
  'points_total',
  'revisions_done',
] as const;

/** One decimal place, for percentages shown to people. */
export const round1 = (n: number) => Math.round(n * 10) / 10;
