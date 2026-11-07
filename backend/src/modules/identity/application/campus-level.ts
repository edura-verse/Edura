import type { CampusAccess } from '../../tenancy/application/tenancy.service.js';

/**
 * Spec §4.2. The stored choice if still allowed; organization level only for an org-wide member
 * of an organization with 2+ campuses (single-campus organizations see no difference); otherwise
 * the first allowed campus. A member with no campus gets neither (actorOf then refuses).
 */
export function pickLevel(
  stored: string | null,
  access: CampusAccess,
): { campusId: string | null; orgLevel: boolean } {
  if (stored && access.campuses.some((c) => c.id === stored)) {
    return { campusId: stored, orgLevel: false };
  }
  if (canUseOrgLevel(access)) return { campusId: null, orgLevel: true };
  return { campusId: access.campuses[0]?.id ?? null, orgLevel: false };
}

/** Whether this member may choose organization level at all. */
export const canUseOrgLevel = (access: CampusAccess): boolean =>
  access.orgWide && access.campuses.length > 1;
