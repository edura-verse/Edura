/** The learning profile the API returns for one student (own, a child, or a preview). */
export interface Profile {
  student: { id: string; name: string };
  points: { total: number; thisWeek: number };
  streak: { days: number };
  today: { done: number; goal: number };
  badges: {
    earned: { name: string; description: string; awardedAt: string }[];
    next: { name: string; description: string; current: number; threshold: number }[];
  };
  trophies: Record<'platinum' | 'gold' | 'silver' | 'bronze', number>;
  skills: {
    skill: string;
    answered: number;
    skipped: number;
    accuracy: number;
    status: 'mastered' | 'weak' | 'learning';
  }[];
  courses: { id: string; name: string; total: number; done: number; percent: number }[];
  recommended: { id: string; title: string; course: string; skill: string | null }[];
  revisionsDue: number;
}

export const TROPHY_LABEL = {
  platinum: 'Platinum',
  gold: 'Gold',
  silver: 'Silver',
  bronze: 'Bronze',
} as const;
/** "literacy.counting" shown as "Counting (early literacy)". */
export const skillLabel = (s: string) =>
  s.startsWith('literacy.')
    ? `${s.slice(9).replace(/^./, (c) => c.toUpperCase())} (early literacy)`
    : s;
