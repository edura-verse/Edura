/**
 * The sign-in page a person picked. The web app sends it so the Owner page only admits Owners,
 * the Administrator page only admits other staff, and so on. It is not a permission: access
 * always comes from the account's roles. A client that sends no door signs in as before.
 */
export const SIGN_IN_DOORS = ['teacher', 'student', 'guardian', 'administrator', 'owner'] as const;
export type SignInDoor = (typeof SIGN_IN_DOORS)[number];

const FIXED = new Set(['owner', 'teacher', 'student', 'guardian']);

/** Owner, teacher, student and guardian match their own role. Any other role is "administrator". */
export function doorAllows(door: SignInDoor, roleKeys: readonly string[]): boolean {
  return door === 'administrator' ? roleKeys.some((k) => !FIXED.has(k)) : roleKeys.includes(door);
}
