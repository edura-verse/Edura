/** What a person must do before the portal opens, from the session the API returned. */
export type FirstRunStep = 'two-step' | 'branding';

export const TWO_STEP_PATH = '/security';
export const BRANDING_PATH = '/admin/settings/branding';

interface Who {
  roles: string[];
  mfaRequired: boolean;
  mfaVerified: boolean;
  mustChangePassword: boolean;
  mustVerifyEmail: boolean;
  mustSetBranding?: boolean;
}

/**
 * The owner of a new organization signs in to two steps before anything else: first two-step
 * verification (no "later"), then the organization's branding. Both come after the password and
 * email steps, which have their own pages. Other roles that need two-step verification keep the
 * pop-up with "Later". Returns null when nothing is in the way.
 */
export function firstRunStep(s: Who): FirstRunStep | null {
  if (s.mustChangePassword || s.mustVerifyEmail) return null;
  if (s.mfaRequired && !s.mfaVerified && s.roles.includes('owner')) return 'two-step';
  // Branding needs the settings permission, which needs two-step verification to be met first.
  if (s.mustSetBranding && (!s.mfaRequired || s.mfaVerified)) return 'branding';
  return null;
}

/** The page that carries out a step. */
export const stepPath = (step: FirstRunStep) =>
  step === 'two-step' ? TWO_STEP_PATH : BRANDING_PATH;
