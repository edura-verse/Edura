/**
 * Plain-English wording for audit entries (spec 2026-12-08 §2). One table maps an action to a
 * sentence; anything not in it still reads as words. Pure: no database, safe on old rows.
 */
export type Area =
  | 'fees'
  | 'finance'
  | 'results'
  | 'people'
  | 'signin'
  | 'settings'
  | 'learning'
  | 'other';
export type Changes = Record<string, [unknown, unknown]>;
type Meta = Record<string, unknown>;

export const AREAS: { key: Area; label: string; prefixes: string[] }[] = [
  { key: 'fees', label: 'Fees', prefixes: ['fees.'] },
  { key: 'finance', label: 'Finance', prefixes: ['finance.'] },
  { key: 'results', label: 'Results and marks', prefixes: ['results.', 'assessment.'] },
  {
    key: 'people',
    label: 'People',
    prefixes: ['people.', 'promoted', 'graduated', 'archive', 'letters.', 'custom_fields.'],
  },
  { key: 'signin', label: 'Sign-in and security', prefixes: ['auth.', 'mcp.', 'integrations.'] },
  {
    key: 'settings',
    label: 'Settings and plan',
    prefixes: ['billing.', 'institution.', 'organization.', 'settings.', 'campus'],
  },
  {
    key: 'learning',
    label: 'Courses and learning',
    prefixes: [
      'course.',
      'content.',
      'quiz.',
      'pathway.',
      'learning.',
      'literacy.',
      'games.',
      'discussion.',
    ],
  },
];

export const areaOf = (action: string): Area =>
  AREAS.find((a) => a.prefixes.some((p) => action.startsWith(p)))?.key ?? 'other';

export const areaPrefixes = (area: Area): string[] =>
  AREAS.find((a) => a.key === area)?.prefixes ?? [];

export const HIDDEN = '•';

/** Only keys present in `after` whose value differs from `before`; `secret` keys keep no value. */
export function changes(before: Meta, after: Meta, opts: { secret?: string[] } = {}): Changes {
  const out: Changes = {};
  for (const [k, v] of Object.entries(after)) {
    if (v === undefined) continue;
    const was = before[k] ?? null;
    if (JSON.stringify(was) === JSON.stringify(v ?? null)) continue;
    out[k] = opts.secret?.includes(k) ? [HIDDEN, HIDDEN] : [was, v ?? null];
  }
  return out;
}

const pkr = (minor: number) =>
  `PKR ${(minor / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;

/** camelCase / snake_case key -> words, without a trailing "minor". */
const words = (k: string) =>
  k
    .replace(/Minor$/, '')
    .replace(/_/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .trim();

function value(k: string, v: unknown): string {
  if (v === null || v === undefined || v === '') return 'blank';
  if (typeof v === 'number' && /Minor$/.test(k)) return pkr(v);
  if (typeof v === 'boolean') return v ? 'yes' : 'no';
  if (typeof v === 'object')
    return Array.isArray(v) ? v.map((x) => value('', x)).join(', ') : 'details';
  return String(v);
}

function changeText(c: unknown): string {
  if (!c || typeof c !== 'object') return '';
  return Object.entries(c as Changes)
    .map(([k, [a, b]]) =>
      a === HIDDEN ? `${words(k)} changed` : `${words(k)} from ${value(k, a)} to ${value(k, b)}`,
    )
    .join(', ');
}

const s = (m: Meta, k: string) =>
  typeof m[k] === 'string' || typeof m[k] === 'number' ? String(m[k]) : '';
const money = (m: Meta, k: string) => (typeof m[k] === 'number' ? pkr(m[k] as number) : '');
const voucher = (m: Meta) => (s(m, 'voucherNo') ? `voucher ${s(m, 'voucherNo')}` : 'a voucher');
const who = (m: Meta, fallback: string) => s(m, 'name') || s(m, 'studentName') || fallback;

/** Sentence after the actor's name. Keep alphabetical by action. */
const TEXT: Record<string, (m: Meta) => string> = {
  'assessment.published': (m) => `published ${s(m, 'title') || 'an assessment'}`,
  'assessment.results_saved': (m) => `saved results for ${s(m, 'title') || 'an assessment'}`,
  'auth.mfa_enabled': () => 'turned on two-step verification',
  'auth.session_started': () => 'signed in',
  'billing.plan_changed': (m) => `changed the plan from ${s(m, 'from')} to ${s(m, 'to')}`,
  'billing.plan_requested': (m) => `asked to move from ${s(m, 'from')} to ${s(m, 'to')}`,
  'custom_fields.saved': (m) => `saved the custom field ${s(m, 'label')}`,
  'fees.payment_recorded': (m) =>
    `recorded a payment of ${money(m, 'amountMinor')} on ${voucher(m)}`,
  'fees.vouchers_created': (m) =>
    `created ${s(m, 'count') || 'new'} fee voucher${s(m, 'count') === '1' ? '' : 's'}`,
  'fees.vouchers_deleted': (m) => `deleted ${s(m, 'count') || 'some'} fee vouchers`,
  'finance.adjustment': (m) => `adjusted ${voucher(m)}`, // older rows
  'finance.adjustment_added': (m) => `adjusted ${voucher(m)}`,
  'finance.late_fees_applied': (m) =>
    `applied a late fee of ${money(m, 'amountMinor')} to ${s(m, 'count') || 'overdue'} vouchers`,
  'finance.ledger_added': (m) =>
    `added ${m.kind === 'income' ? 'an income' : m.kind === 'expense' ? 'an expense' : 'a ledger'} entry of ${money(m, 'amountMinor')}${s(m, 'category') ? ` for ${s(m, 'category')}` : ''}`,
  'finance.ledger_voided': (m) =>
    `voided a ledger entry${s(m, 'reason') ? ` (${s(m, 'reason')})` : ''}`,
  'finance.structure_active_set': (m) =>
    `${m.active ? 'turned on' : 'turned off'} the fee structure ${s(m, 'name')}`,
  'finance.structure_created': (m) => `created the fee structure ${s(m, 'name')}`,
  'finance.structure_toggled': (m) => `${m.active ? 'turned on' : 'turned off'} a fee structure`, // older rows
  'finance.vouchers_generated': (m) =>
    `generated ${s(m, 'count')} vouchers from ${s(m, 'name') || 'a fee structure'} for ${s(m, 'period')}`,
  'integrations.key_created': (m) => `created the API key ${s(m, 'label')}`,
  'integrations.key_revoked': (m) => `revoked the API key ${s(m, 'label')}`,
  'integrations.webhook_deleted': (m) => `deleted the webhook ${s(m, 'url')}`,
  'integrations.webhook_saved': (m) => `saved the webhook ${s(m, 'url')}`,
  'letters.issued': (m) => `issued ${s(m, 'title')} ${s(m, 'serial')} to ${who(m, 'someone')}`,
  'letters.revoked': (m) => `revoked letter ${s(m, 'serial')}`,
  'letters.template_saved': (m) => `saved the letter template ${s(m, 'title')}`,
  'people.archived': (m) => `archived ${who(m, 'a member')}`,
  'people.password_reset': (m) => `reset the password of ${who(m, 'a member')}`,
  'people.restored': (m) => `restored ${who(m, 'a member')}`,
  'people.staff_added': (m) => `added staff member ${who(m, '')}`.trim(),
  'people.staff_profile_updated': (m) => `updated ${who(m, 'a staff member')}'s profile`,
  'people.student_added': (m) => `added student ${who(m, '')}`.trim(),
  'people.student_profile_updated': (m) => `updated ${who(m, 'a student')}'s profile`,
  'people.teacher_added': (m) => `added teacher ${who(m, '')}`.trim(),
  'results.bands_saved': () => 'changed the grading bands',
  'results.exam_approved': (m) => `approved ${s(m, 'exam') || 'an exam'}`,
  'results.exam_created': (m) => `created the exam ${s(m, 'exam')}`,
  'results.exam_published': (m) => `published ${s(m, 'exam') || 'an exam'}`,
  'results.exam_returned': (m) => `returned ${s(m, 'exam') || 'an exam'} to draft`,
  'results.exam_submitted': (m) => `submitted ${s(m, 'exam') || 'an exam'} marks`,
  'results.grading_scale_set': () => 'changed the grading bands', // older rows
  'results.marks_saved': (m) =>
    `changed ${s(m, 'subject') || 'exam'} marks in ${s(m, 'exam') || 'an exam'}`,
};

export function describeEntry(e: {
  actor: string | null;
  action: string;
  entityType: string | null;
  entityId: string | null;
  meta: Meta | null;
}): string {
  const m: Meta = e.meta && typeof e.meta === 'object' ? e.meta : {};
  const actor = e.actor ?? 'System';
  const known = TEXT[e.action];
  const plain = e.action.replace(/[._]/g, ' ').trim();
  let body: string;
  try {
    body = known ? known(m) : plain;
  } catch {
    body = plain;
  }
  body = body.replace(/\s{2,}/g, ' ').trim(); // a missing value must not leave a double space
  const c = changeText(m.changes);
  const marks = Array.isArray(m.marks)
    ? (m.marks as { student?: string; from?: unknown; to?: unknown }[])
        .slice(0, 5)
        .map((x) => `${x.student ?? 'a student'} ${value('', x.from)} → ${value('', x.to)}`)
        .join(', ')
    : '';
  const tail = [c, marks].filter(Boolean).join('; ');
  return known
    ? `${actor} ${body}${tail ? `: ${tail}` : ''}`
    : `${actor}: ${body}${tail ? ` (${tail})` : ''}`;
}
