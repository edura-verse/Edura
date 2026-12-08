// Sponsored full-screen ads (owner 2026-11-30). Shown when a menu feature is clicked, before it
// opens. Free and Basic: at most one every 3 minutes; Standard: every 7.5 minutes (60% fewer);
// Enterprise and schools still in their free trial: none.

const GAP_MS: Record<string, number> = {
  free: 3 * 60_000,
  basic: 3 * 60_000,
  standard: 7.5 * 60_000,
};

/** Pages an ad must never stand in front of: taking a quiz, paying fees, the plan page. */
const NO_AD = ['/quizzes', '/fees', '/admin/subscription'];

/** Minimum time between two ads for this plan, or null when the plan shows none. */
export const adGapMs = (plan: { key: string; trial: boolean } | null): number | null =>
  plan && !plan.trial ? (GAP_MS[plan.key] ?? null) : null;

/** Whether clicking the menu link `href` should first show an ad. */
export function shouldShowAd(
  gapMs: number | null,
  href: string,
  lastShownAt: number | null,
  now: number,
): boolean {
  if (gapMs === null) return false;
  if (NO_AD.some((p) => href === p || href.startsWith(`${p}/`))) return false;
  return lastShownAt === null || now - lastShownAt >= gapMs;
}

const KEY = 'edura_ad_at';

/** When this browser last showed an ad (storage can be blocked; then every gap counts as passed). */
export function lastAdAt(): number | null {
  try {
    const v = Number(localStorage.getItem(KEY));
    return v > 0 ? v : null;
  } catch {
    return null;
  }
}

export function markAdShown(now = Date.now()) {
  try {
    localStorage.setItem(KEY, String(now));
  } catch {
    // Private window or blocked storage: the next feature click may show another ad.
  }
}
