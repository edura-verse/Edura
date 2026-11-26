/** Friendly names for the built-in role keys; custom roles show by name on the account page. */
export function roleLabel(key: string): string {
  const known: Record<string, string> = {
    owner: 'Owner',
    institute_admin: 'Institute administrator',
    administrator: 'School administrator',
    campus_admin: 'Campus administrator',
    principal: 'Principal',
    accountant: 'Accountant',
    librarian: 'Librarian',
    teacher: 'Teacher',
    student: 'Student',
    guardian: 'Guardian',
  };
  return known[key] ?? 'Custom role';
}
