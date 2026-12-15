/** Friendly names for the built-in role keys; custom roles show by name on the account page. */
export function roleLabel(key: string): string {
  const known: Record<string, string> = {
    owner: 'Owner',
    institute_admin: 'Institute administrator',
    administrator: 'Administrator',
    campus_admin: 'Campus administrator',
    principal: 'Principal',
    accountant: 'Accountant',
    librarian: 'Librarian',
    admission_officer: 'Admission officer', // os-s5
    teacher: 'Teacher',
    student: 'Student',
    guardian: 'Guardian',
  };
  return known[key] ?? 'Custom role';
}
