/** What the issuer types when issuing a letter; a template says which it needs by using the placeholder. */
export type Ask = 'reason' | 'conduct' | 'leaving_date' | 'note';
export const ASKS: readonly Ask[] = ['reason', 'conduct', 'leaving_date', 'note'];
export const PLACEHOLDERS: readonly string[] = [
  'name',
  'father_name',
  'admission_no',
  'class',
  'date_of_birth',
  'gender',
  'employee_id',
  'designation',
  'joined_on',
  'fees_status',
  'school',
  'campus',
  'today',
  'serial',
  ...ASKS,
];

const RE = /\{\{([^{}]*)\}\}/g;
const names = (body: string) => [...body.matchAll(RE)].map((m) => (m[1] ?? '').trim());

/** Placeholders in `body` Edura does not know: base names, or `custom.<key>` for a key the school has. */
export function unknownPlaceholders(body: string, customKeys: string[]): string[] {
  const out: string[] = [];
  for (const n of names(body)) {
    const known =
      PLACEHOLDERS.includes(n) || (n.startsWith('custom.') && customKeys.includes(n.slice(7)));
    if (!known && !out.includes(n)) out.push(n);
  }
  return out;
}

export function asksOf(body: string): Ask[] {
  const out: Ask[] = [];
  for (const n of names(body))
    if ((ASKS as readonly string[]).includes(n) && !out.includes(n as Ask)) out.push(n as Ask);
  return out;
}

/** One pass: text put in by a value is never read again as a placeholder. Unknown names become ''. */
export const fill = (body: string, values: Record<string, string>): string =>
  body.replace(RE, (_, name: string) =>
    Object.hasOwn(values, name.trim()) ? (values[name.trim()] as string) : '',
  );

const BUILT_IN_BODIES: {
  key: string;
  title: string;
  audience: 'student' | 'staff';
  body: string;
}[] = [
  {
    key: 'leaving',
    title: 'Leaving Certificate',
    audience: 'student',
    body:
      'This is to certify that {{name}}, son/daughter of {{father_name}}, admission number {{admission_no}}, ' +
      'date of birth {{date_of_birth}}, was a student of {{school}} and studied in {{class}}.\n\n' +
      'He/She left the institution on {{leaving_date}}. Reason for leaving: {{reason}}.\n\n' +
      'Conduct and character: {{conduct}}. Fees: {{fees_status}}.\n\nWe wish him/her every success.',
  },
  {
    key: 'character',
    title: 'Character Certificate',
    audience: 'student',
    body:
      'This is to certify that {{name}}, son/daughter of {{father_name}}, admission number {{admission_no}}, ' +
      'is a bona fide student of {{school}} in {{class}}.\n\nTo the best of our knowledge he/she bears a {{conduct}} ' +
      'moral character and has not taken part in any activity against the rules of the institution.\n\n{{note}}',
  },
  {
    key: 'fee_clearance',
    title: 'Fee Clearance Certificate',
    audience: 'student',
    body:
      'This is to certify that {{name}}, son/daughter of {{father_name}}, admission number {{admission_no}}, ' +
      'of {{class}} at {{school}}: {{fees_status}} as on {{today}}.\n\n{{note}}',
  },
  {
    key: 'bonafide',
    title: 'Bonafide Certificate',
    audience: 'student',
    body:
      'This is to certify that {{name}}, son/daughter of {{father_name}}, date of birth {{date_of_birth}}, ' +
      'admission number {{admission_no}}, is a regular student of {{school}}, {{campus}}, currently studying in {{class}}.\n\n' +
      'This certificate is issued on request for {{reason}}.',
  },
  {
    key: 'experience',
    title: 'Experience Letter',
    audience: 'staff',
    body:
      'This is to certify that {{name}}, employee number {{employee_id}}, has worked at {{school}} as {{designation}} ' +
      'since {{joined_on}}.\n\nDuring this time we found him/her hardworking and of {{conduct}} character.\n\n{{note}}\n\n' +
      'We wish him/her the best for the future.',
  },
];

/** The five templates every school starts with; a school's edited copy is stored under the same key. */
export const BUILT_INS = BUILT_IN_BODIES.map((t) => ({ ...t, asks: asksOf(t.body) }));
