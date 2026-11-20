import { addDays } from './rules.js';

/**
 * Spaced repetition by the SM-2 algorithm (SuperMemo 2, Wozniak 1987), the published scheme behind
 * most flashcard systems. After each answer a quality from 0 to 5 is given:
 *   quality < 3 (a miss): the streak of correct answers restarts and the item returns tomorrow;
 *   otherwise the gap grows: 1 day, then 6 days, then the previous gap times the ease factor.
 * The ease factor falls after hard answers and rises after easy ones, never below 1.3.
 */
export interface Sm2State {
  ease: number;
  intervalDays: number;
  reps: number;
  lapses: number;
}
export const NEW_ITEM: Sm2State = { ease: 2.5, intervalDays: 0, reps: 0, lapses: 0 };

/** 0 (nothing) to 5 (perfect) from the share of marks earned. */
export const qualityOf = (fraction: number) => Math.round(Math.min(1, Math.max(0, fraction)) * 5);

export function sm2(prev: Sm2State, quality: number, today: string): Sm2State & { dueOn: string } {
  const q = Math.min(5, Math.max(0, Math.round(quality)));
  let { reps, intervalDays, lapses } = prev;
  if (q < 3) {
    reps = 0;
    intervalDays = 1;
    lapses += 1;
  } else {
    reps += 1;
    intervalDays = reps === 1 ? 1 : reps === 2 ? 6 : Math.round(prev.intervalDays * prev.ease);
  }
  const ease = Math.max(
    1.3,
    Math.round((prev.ease + 0.1 - (5 - q) * (0.08 + (5 - q) * 0.02)) * 100) / 100,
  );
  return { ease, intervalDays, reps, lapses, dueOn: addDays(today, intervalDays) };
}
