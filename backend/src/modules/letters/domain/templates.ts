/** What the issuer types when issuing a letter; a template says which it needs by using the placeholder. */
export type Ask =
  | 'reason'
  | 'conduct'
  | 'leaving_date'
  | 'note'
  // os-s3: typed for the HR letters
  | 'new_designation'
  | 'effective_date'
  | 'new_contract_end';
export const ASKS: readonly Ask[] = [
  'reason',
  'conduct',
  'leaving_date',
  'note',
  'new_designation',
  'effective_date',
  'new_contract_end',
];
/** Asks that are dates (the issuer picks a day; the letter prints it in words). */
export const DATE_ASKS: readonly Ask[] = ['leaving_date', 'effective_date', 'new_contract_end'];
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
  // os-s3: filled from the staff member's employment record and latest approved leave
  'department',
  'reporting_manager',
  'employment_status',
  'contract_type',
  'contract_start',
  'contract_end',
  'probation_end',
  'contract_terms',
  'leave_type',
  'leave_from',
  'leave_to',
  'leave_days',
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
  // os-s3: HR letters, filled from the employment and leave records.
  {
    key: 'appointment',
    title: 'Appointment Letter',
    audience: 'staff',
    body:
      'Dear {{name}},\n\nWe are pleased to appoint you as {{designation}} in {{department}} at {{school}}, {{campus}}, ' +
      'with effect from {{joined_on}}. Your employee number is {{employee_id}}.\n\n' +
      'Terms of appointment: {{contract_terms}}. You will report to {{reporting_manager}}.\n\n{{note}}\n\n' +
      'Please sign and return a copy of this letter to confirm that you accept these terms.',
  },
  {
    key: 'employment_verification',
    title: 'Employment Verification Letter',
    audience: 'staff',
    body:
      'To whom it may concern,\n\nThis is to verify that {{name}}, employee number {{employee_id}}, is employed at {{school}} ' +
      'as {{designation}} in {{department}} and has been with us since {{joined_on}}. Employment status as on {{today}}: {{employment_status}}.\n\n' +
      '{{note}}\n\nThis letter is issued on request and does not carry any financial obligation for the institution.',
  },
  {
    key: 'promotion',
    title: 'Promotion Letter',
    audience: 'staff',
    body:
      'Dear {{name}},\n\nIn recognition of your work at {{school}}, we are pleased to promote you from {{designation}} to ' +
      '{{new_designation}} with effect from {{effective_date}}.\n\n{{note}}\n\nAll other terms of your employment remain unchanged. Congratulations.',
  },
  {
    key: 'warning',
    title: 'Warning Letter',
    audience: 'staff',
    body:
      'Dear {{name}},\n\nThis letter is a formal warning from {{school}} regarding the following matter: {{reason}}.\n\n' +
      '{{note}}\n\nYou are expected to correct this immediately. A repeat may lead to further disciplinary action in line with ' +
      "the institution's policy. You may reply in writing within seven days.",
  },
  {
    key: 'leave_approval',
    title: 'Leave Approval Letter',
    audience: 'staff',
    body:
      'Dear {{name}},\n\nYour application for {{leave_type}} from {{leave_from}} to {{leave_to}} ({{leave_days}} working days) ' +
      'has been approved.\n\n{{note}}\n\nPlease hand over your duties before you leave and report back on the next working day.',
  },
  {
    key: 'contract_renewal',
    title: 'Contract Renewal Letter',
    audience: 'staff',
    body:
      'Dear {{name}},\n\nYour contract as {{designation}} at {{school}} (current terms: {{contract_terms}}) is renewed until ' +
      '{{new_contract_end}}, with effect from {{effective_date}}.\n\n{{note}}\n\nAll other terms remain as before. ' +
      'Please sign and return a copy of this letter to accept the renewal.',
  },
];

const CONTRACT_LABEL: Record<string, string> = {
  permanent: 'Permanent',
  fixed_term: 'Fixed-term',
  part_time: 'Part-time',
  visiting: 'Visiting',
};
export const contractLabel = (t: string | null | undefined) => (t ? (CONTRACT_LABEL[t] ?? t) : '');

const STATUS_WORDS: Record<string, string> = {
  active: 'in active service',
  probation: 'on probation',
  notice: 'serving a notice period',
  exited: 'no longer employed',
};
export const statusWords = (s: string | null | undefined) => STATUS_WORDS[s ?? 'active'] ?? '';

/**
 * One sentence fragment about the contract from whatever is recorded, so a letter never has a gap:
 * "Fixed-term, from 1 January 2025 to 31 December 2026, with probation until 30 June 2025".
 * `fmt` writes a date (ISO in, words out).
 */
export function contractTerms(
  e: {
    type: string | null;
    start: string | null;
    end: string | null;
    probationEnd: string | null;
  },
  fmt: (iso: string) => string,
): string {
  const range =
    e.start && e.end
      ? `from ${fmt(e.start)} to ${fmt(e.end)}`
      : e.start
        ? `from ${fmt(e.start)}`
        : e.end
          ? `until ${fmt(e.end)}`
          : '';
  const head = [contractLabel(e.type), range].filter(Boolean).join(', ');
  const probation = e.probationEnd ? `with probation until ${fmt(e.probationEnd)}` : '';
  return [head, probation].filter(Boolean).join(', ');
}

/** The built-in templates every school starts with; a school's edited copy is stored under the same key. */
export const BUILT_INS = BUILT_IN_BODIES.map((t) => ({ ...t, asks: asksOf(t.body) }));
