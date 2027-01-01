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
  | 'inventory' // os-s8
  | 'other';
export type Changes = Record<string, [unknown, unknown]>;
type Meta = Record<string, unknown>;

export const AREAS: { key: Area; label: string; prefixes: string[] }[] = [
  { key: 'fees', label: 'Fees', prefixes: ['fees.'] },
  { key: 'finance', label: 'Finance', prefixes: ['finance.', 'payroll.', 'franchise.'] }, // os-s4: payroll., os-s10: franchise.
  {
    key: 'results',
    label: 'Results and marks',
    prefixes: ['results.', 'assessment.', 'certificate', 'leaderboard.'],
  },
  {
    key: 'people',
    label: 'People',
    prefixes: [
      'people.',
      'promotions.',
      'graduated',
      'archive',
      'letters.',
      'custom_fields.',
      // os-s3
      'hr.',
      'leave.',
      'appraisal.',
      'admissions.', // os-s5
    ],
  },
  {
    key: 'signin',
    label: 'Sign-in and security',
    prefixes: ['auth.', 'mcp.', 'integrations.', 'member.', 'role.'],
  },
  {
    key: 'settings',
    label: 'Settings and plan',
    prefixes: [
      'policy.',
      'billing.',
      'institution.',
      'organization.',
      'settings.',
      'campus',
      'approval.', // os-s1
      'job.', // os-s1
      'provider_credential.', // os-s1
      'org.', // os-s10
      'report.', // os-s10
    ],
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
      'meeting.',
      'ai.', // os-s9
    ],
  },
  // os-s8
  { key: 'inventory', label: 'Inventory and assets', prefixes: ['inventory.'] },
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

/** A custom-fields object's changes, one entry per field as `custom.<key>` (a cleared field too). */
export function customChanges(before: unknown, after: unknown): Changes {
  const b: Meta = isObj(before) ? before : {};
  const c: Meta = isObj(after) ? after : {};
  const out: Changes = {};
  for (const k of new Set([...Object.keys(b), ...Object.keys(c)]))
    if (JSON.stringify(b[k] ?? null) !== JSON.stringify(c[k] ?? null))
      out[`custom.${k}`] = [b[k] ?? null, c[k] ?? null];
  return out;
}

const pkr = (minor: number) =>
  `PKR ${(minor / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;

/** camelCase / snake_case key -> words, without a trailing "minor". */
const words = (k: string) =>
  k
    .replace(/^custom\./, '')
    .replace(/Minor$/, '')
    .replace(/_/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .trim();

const isObj = (v: unknown): v is Meta => typeof v === 'object' && v !== null && !Array.isArray(v);

function value(k: string, v: unknown): string {
  if (v === null || v === undefined || v === '') return 'blank';
  if (typeof v === 'number' && /Minor$/.test(k)) return pkr(v);
  if (typeof v === 'boolean') return v ? 'yes' : 'no';
  if (typeof v === 'object')
    return Array.isArray(v) ? v.map((x) => value('', x)).join(', ') : 'details';
  return String(v);
}

/** `changes` as "late fee from PKR 0 to PKR 200". Anything that is not a [before, after] pair is skipped. */
function changeText(c: unknown): string {
  if (!isObj(c)) return '';
  return Object.entries(c)
    .flatMap(([k, pair]) => {
      if (!Array.isArray(pair) || pair.length !== 2) return [];
      const [a, b] = pair;
      return a === HIDDEN
        ? [`${words(k)} changed`]
        : [`${words(k)} from ${value(k, a)} to ${value(k, b)}`];
    })
    .join(', ');
}

const MORE = 5;
/** "Ali 40 → 45, Sana blank → absent and 3 more" */
function marksText(marks: unknown): string {
  if (!Array.isArray(marks)) return '';
  const rows = marks.filter(isObj);
  const shown = rows
    .slice(0, MORE)
    .map(
      (x) =>
        `${typeof x.student === 'string' && x.student ? x.student : 'a student'} ${value('', x.from)} → ${value('', x.to)}`,
    )
    .join(', ');
  return rows.length > MORE ? `${shown} and ${rows.length - MORE} more` : shown;
}

// ── Small readers over the meta an entry carries ─────────────────────────
const s = (m: Meta, k: string) =>
  typeof m[k] === 'string' || typeof m[k] === 'number' ? String(m[k]) : '';
const num = (m: Meta, k: string) => (typeof m[k] === 'number' ? (m[k] as number) : undefined);
const len = (m: Meta, k: string) => (Array.isArray(m[k]) ? (m[k] as unknown[]).length : undefined);
const money = (m: Meta, k: string) => (typeof m[k] === 'number' ? pkr(m[k] as number) : '');
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const voucher = (m: Meta) => (s(m, 'voucherNo') ? `voucher ${s(m, 'voucherNo')}` : 'a voucher');
const who = (m: Meta, fallback: string) => s(m, 'name') || s(m, 'studentName') || fallback;
/** What the entry is about: the name stored with it, or the one looked up from its record. */
const nm = (m: Meta) => s(m, 'name') || s(m, 'title');
const the = (kind: string, m: Meta) => (nm(m) ? `the ${kind} ${nm(m)}` : `a ${kind}`);
/** The other person the entry names (a teacher, a borrower, a reviewer...), looked up when read. */
const person = (m: Meta, fallback: string) => s(m, 'person') || fallback;
const reason = (m: Meta) => (s(m, 'reason') ? ` (reason: ${s(m, 'reason')})` : '');
const countOf = (m: Meta, one: string, many?: string) => {
  const n = num(m, 'count');
  return n === undefined ? '' : plural(n, one, many);
};
const day = (v: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(v)
    ? new Date(`${v}T00:00:00Z`).toLocaleDateString('en-GB', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        timeZone: 'UTC',
      })
    : v;
const onDay = (m: Meta) => (s(m, 'date') ? ` on ${day(s(m, 'date'))}` : '');
const WEEKDAY = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const weekday = (m: Meta) => {
  const d = num(m, 'day');
  return d && WEEKDAY[d - 1] ? ` on ${WEEKDAY[d - 1]}` : '';
};
const METHOD: Record<string, string> = {
  cash: 'cash',
  bank_transfer: 'bank transfer',
  mobile_wallet: 'mobile wallet',
  cheque: 'cheque',
  other: 'another method',
};
/** "2 promoted, 1 repeated" for the named counters that are above zero. */
const tally = (m: Meta, keys: string[]) =>
  keys
    .filter((k) => (num(m, k) ?? 0) > 0)
    .map((k) => `${num(m, k)} ${k}`)
    .join(', ');
const examStep = (verb: string) => (m: Meta) => `${verb} ${s(m, 'exam') || 'an exam'}`;

/** Sentence after the actor's name. Keep alphabetical by action. */
/** `fee_refund` -> `fee refund` (the kind an approval entry is about). */
const kindWords = (m: Meta) => (s(m, 'kind') || 'approval').replace(/_/g, ' '); // os-s1

const TEXT: Record<string, (m: Meta, entityType: string | null) => string> = {
  'academics.structure_copied': (m) =>
    `copied the sections, classes and subjects into ${the('academic year', m)}`,
  // os-s5: admissions
  'admissions.activity_logged': () => 'logged a note or call on an admission enquiry',
  'admissions.assessment_removed': () => 'removed an entrance test result from an enquiry',
  'admissions.assessment_saved': () => 'saved an entrance test result on an enquiry',
  'admissions.decision_not_approved': () => 'did not approve a proposed admission decision',
  'admissions.decision_proposed': (m) =>
    `proposed to ${s(m, 'decision') === 'reject' ? 'reject' : 'approve'} an admission enquiry (waiting for approval)`,
  'admissions.decision_withdrawn': () => 'withdrew a proposed admission decision',
  'admissions.document_added': () => 'added a document to an admission enquiry',
  'admissions.document_removed': () => 'removed a document from an admission enquiry',
  'admissions.document_viewed': () => 'opened a document on an admission enquiry',
  'admissions.decision_cancelled': () => 'cancelled the decision on an admission enquiry',
  'admissions.enquiry_approved': () => 'approved an admission enquiry',
  'admissions.enquiry_created': () => 'added an admission enquiry',
  'admissions.enquiry_enrolled': () => 'enrolled an admission enquiry as a student',
  'admissions.enquiry_merged': () => 'merged two admission enquiries',
  'admissions.enquiry_rejected': () => 'rejected an admission enquiry',
  'admissions.enquiry_submitted_public': () => 'a family sent an enquiry from the public form',
  'admissions.enquiry_updated': () => 'changed the details of an admission enquiry',
  'admissions.exported': () => 'exported the admission enquiries',
  'admissions.settings_changed': () => 'changed the admission settings',
  'admissions.stage_archived': () => 'archived an admission stage',
  'admissions.stage_changed': (m) =>
    s(m, 'from') && s(m, 'to')
      ? `moved an admission enquiry from ${s(m, 'from')} to ${s(m, 'to')}`
      : 'moved an admission enquiry to another stage',
  'admissions.stage_created': () => 'added an admission stage',
  'admissions.stage_renamed': () => 'renamed an admission stage',
  'admissions.stages_reordered': () => 'reordered the admission stages',
  // os-s1: approvals, background tasks and provider credentials
  'approval.approved': (m) =>
    `approved ${m.finished === false ? 'a step of ' : ''}a ${kindWords(m)} request`,
  'approval.cancelled': (m) => `withdrew a ${kindWords(m)} request`,
  'approval.delegated': (m) =>
    `handed approvals over to a colleague${s(m, 'fromDate') ? ` from ${s(m, 'fromDate')} to ${s(m, 'toDate')}` : ''}`,
  'approval.delegation_revoked': () => 'ended an approval delegation early',
  'approval.escalated': (m) => `${kindWords(m)} request was flagged as overdue`,
  'approval.policy_changed': (m) =>
    `changed the approval rules for ${s(m, 'kind') || 'a request type'}`,
  'approval.policy_reset': () => 'set an approval rule back to its default',
  'approval.rejected': (m) => `rejected a ${kindWords(m)} request`,
  'approval.requested': (m) => `asked for approval of a ${kindWords(m)} request`,
  'job.retried': (m) => `retried the background task ${s(m, 'kind') || ''}`.trim(),
  'provider_credential.removed': () => 'removed a saved provider credential',
  'provider_credential.set': () => 'saved a provider credential',
  'assessment.deleted': (m) =>
    s(m, 'title') ? `deleted the assessment ${s(m, 'title')}` : 'deleted an assessment',
  'assessment.updated': () => 'edited an assessment',
  'assessment.created': (m) => `created ${the('assessment', m)}`,
  'assessment.published': (m) => `published ${the('assessment', m)}`,
  'assessment.results_saved': (m) => `saved results for ${the('assessment', m)}`,
  // Never the question itself: a student's words are not shown to everyone who can read the log.
  'assistant.asked': () => 'asked Rahbar a question',
  'assistant.tool_called': (m) =>
    `had Rahbar read ${s(m, 'tool') || 'a list'}${m.ok === false ? ' (it failed)' : ''}`,
  'attendance.corrected': (m) =>
    `corrected the daily attendance of ${nm(m) || 'a class'}${onDay(m)}`,
  // A course row is subject attendance; a class row is the daily register (filled from a lesson's
  // subject attendance when it carries fromCourseId).
  'attendance.marked': (m, type) =>
    `marked the ${type === 'course' ? 'subject' : 'daily'} attendance of ${nm(m) || (type === 'course' ? 'a course' : 'a class')}${onDay(m)}${num(m, 'count') === undefined ? '' : ` (${countOf(m, 'student')})`}${s(m, 'fromCourseId') ? ' from subject attendance' : ''}`,
  'auth.mfa_enabled': () => 'turned on two-step verification',
  'auth.session_started': () => 'signed in',
  'billing.plan_changed': (m) =>
    s(m, 'from') && s(m, 'to')
      ? `changed the plan from ${s(m, 'from')} to ${s(m, 'to')}`
      : 'changed the plan',
  'billing.plan_requested': (m) =>
    s(m, 'from') && s(m, 'to')
      ? `asked to move from ${s(m, 'from')} to ${s(m, 'to')}`
      : 'asked to change the plan',
  'calendar.event_created': (m) => `created ${the('calendar event', m)}`,
  'calendar.event_deleted': (m) => `deleted ${the('calendar event', m)}`,
  'calendar.event_published': (m) => `published ${the('calendar event', m)}`,
  'calendar.event_unpublished': (m) => `took ${the('calendar event', m)} off the calendar`,
  'calendar.event_updated': (m) => `updated ${the('calendar event', m)}`,
  'campus.admin_appointed': (m) =>
    `appointed ${person(m, 'someone')} as admin of ${the('campus', m)}`,
  'campus.admin_removed': (m) => `removed ${person(m, 'someone')} as admin of ${the('campus', m)}`,
  'campus.archived': (m) => `archived ${the('campus', m)}`,
  'campus.created': (m) => `created ${the('campus', m)}`,
  'campus.location_updated': (m) => `changed the location of ${the('campus', m)}`,
  'campus.network_added': (m) => `added a campus network to ${the('campus', m)}`,
  'campus.restored': (m) => `restored ${the('campus', m)}`,
  'campus.updated': (m) => `updated ${the('campus', m)}`,
  'class.created': (m) => `created ${the('class', m)}`,
  'class.deleted': (m) => `deleted ${the('class', m)}`,
  'class.roll_no_changed': (m) =>
    `changed the roll number of ${person(m, 'a student')} in ${nm(m) || 'a class'}${s(m, 'rollNo') ? ` to ${s(m, 'rollNo')}` : ''}`,
  'class.student_removed': (m) => `removed ${person(m, 'a student')} from ${nm(m) || 'a class'}`,
  'class.students_enrolled': (m) =>
    `enrolled ${num(m, 'added') === undefined ? 'students' : plural(num(m, 'added') as number, 'student')} in ${nm(m) || 'a class'}`,
  'class.subject_assigned': (m) =>
    `assigned ${s(m, 'subject') || 'a subject'} to ${nm(m) || 'a class'}${s(m, 'person') ? ` (taught by ${s(m, 'person')})` : ''}`,
  'class.subject_removed': (m) =>
    `removed ${s(m, 'subject') || 'a subject'} from ${nm(m) || 'a class'}`,
  'class.updated': (m) => `updated ${the('class', m)}`,
  // os-s6: the Communications hub
  'comms.automations_saved': () => 'changed the automatic fee reminders and absence alerts',
  'comms.campaign_cancelled': () => 'cancelled a message before it was sent',
  'comms.campaign_created': (m) =>
    m.emergency ? 'wrote an emergency message' : 'wrote a message for a chosen audience',
  'comms.campaign_deleted': () => 'deleted a draft message',
  'comms.campaign_scheduled': (m) =>
    s(m, 'at') ? `scheduled a message for ${s(m, 'at')}` : 'scheduled a message',
  'comms.campaign_sent': (m) =>
    `sent a message${num(m, 'recipients') === undefined ? '' : ` to ${plural(num(m, 'recipients') as number, 'person', 'people')}`}`,
  'comms.emergency_sent': (m) =>
    `sent an EMERGENCY message${num(m, 'recipients') === undefined ? '' : ` to ${plural(num(m, 'recipients') as number, 'person', 'people')}`}${(num(m, 'optOutBypassed') ?? 0) > 0 ? `, reaching ${plural(num(m, 'optOutBypassed') as number, 'delivery', 'deliveries')} that people had opted out of` : ''}`,
  'comms.preference_changed': (m) =>
    `${m.optedOut ? 'stopped' : 'allowed'} ${words(s(m, 'channel')) || 'outside'} messages for themselves`,
  'comms.provider_saved': (m) =>
    `${m.enabled ? 'set up' : 'switched off'} ${words(s(m, 'channel')) || 'a message channel'}${s(m, 'provider') ? ` with ${s(m, 'provider')}` : ''}`,
  'comms.retry_failed': (m) =>
    `asked to send ${num(m, 'requeued') === undefined ? 'the failed messages' : plural(num(m, 'requeued') as number, 'failed message')} again`,
  'comms.template_archived': () => 'archived a message template',
  'comms.template_created': (m) => `created the message template ${s(m, 'name')}`,
  'comms.template_restored': () => 'restored a message template',
  'comms.template_updated': (m) => `updated ${the('message template', m)}`,
  'comms.fee_reminders': (m) =>
    `sent fee reminders${num(m, 'vouchers') === undefined ? '' : ` for ${plural(num(m, 'vouchers') as number, 'voucher')}`}`,
  'comms.sent': (m) =>
    `sent ${the('announcement', m)}${num(m, 'recipients') === undefined ? '' : ` to ${plural(num(m, 'recipients') as number, 'person', 'people')}`}`,
  'content.copied': (m) =>
    `copied ${num(m, 'nodes') === undefined ? 'lessons and topics' : plural(num(m, 'nodes') as number, 'lesson or topic')} into ${the('course', m)}`,
  'content.lesson_saved': (m) => `saved ${the('lesson', m)}`,
  'content.node_created': (m) => `added ${the(words(s(m, 'kind')) || 'lesson or topic', m)}`,
  'content.node_deleted': (m) =>
    `deleted ${the('lesson or topic', m)}${(num(m, 'removed') ?? 1) > 1 ? ` and ${plural((num(m, 'removed') as number) - 1, 'item')} under it` : ''}`,
  'content.node_updated': (m) =>
    `updated ${the('lesson or topic', m)}${s(m, 'status') ? ` (now ${words(s(m, 'status'))})` : ''}`,
  'content.shared': (m) => `shared ${the('course', m)} with the other campuses`,
  'content.unshared': (m) => `stopped sharing ${the('course', m)} with the other campuses`,
  'course.copied_to_campuses': (m) =>
    `copied ${num(m, 'copied') === undefined ? 'courses' : plural(num(m, 'copied') as number, 'course')} from ${the('campus', m)} to ${plural(len(m, 'to') ?? 0, 'campus', 'campuses')}`,
  'course.created': (m) => `created ${the('course', m)}`,
  'course.students_added': (m) =>
    `added ${countOf(m, 'student') || 'students'} to ${the('course', m)}`,
  'course.updated': (m) => `updated ${the('course', m)}`,
  'custom_fields.archived': (m) => `archived the custom field ${s(m, 'label')}`,
  'custom_fields.restored': (m) => `restored the custom field ${s(m, 'label')}`,
  'custom_fields.saved': (m) => `saved the custom field ${s(m, 'label')}`,
  'discussion.channel_created': (m) => `opened ${the('discussion channel', m)}`,
  'discussion.post_removed': () => 'removed a discussion post',
  'fees.payment_recorded': (m) =>
    `recorded a payment of ${money(m, 'amountMinor')} on ${voucher(m)}${s(m, 'method') ? ` (by ${METHOD[s(m, 'method')] ?? words(s(m, 'method'))})` : ''}`,
  'fees.vouchers_created': (m) => `created ${countOf(m, 'fee voucher') || 'new fee vouchers'}`,
  'fees.vouchers_deleted': (m) => `deleted ${countOf(m, 'fee voucher') || 'some fee vouchers'}`,
  'finance.adjustment': (m) =>
    `adjusted ${voucher(m)}${s(m, 'kind') && money(m, 'amountMinor') ? ` (${words(s(m, 'kind'))} of ${pkr(Math.abs(num(m, 'amountMinor') as number))})` : ''}`, // older rows
  'finance.adjustment_added': (m) => `adjusted ${voucher(m)}${reason(m)}`,
  'finance.late_fees_applied': (m) => {
    const n = num(m, 'count') ?? num(m, 'charged');
    return n === 0
      ? `ran the late fee check: no voucher needed a late fee of ${money(m, 'amountMinor')}`
      : `applied a late fee of ${money(m, 'amountMinor')} to ${n === undefined ? 'overdue vouchers' : plural(n, 'voucher')}${reason(m)}`;
  },
  'finance.ledger_added': (m) =>
    `added ${m.kind === 'income' ? 'an income' : m.kind === 'expense' ? 'an expense' : 'a ledger'} entry of ${money(m, 'amountMinor')}${s(m, 'category') ? ` for ${s(m, 'category')}` : ''}`,
  'finance.ledger_voided': (m) =>
    `voided a ledger entry${s(m, 'reason') ? ` (${s(m, 'reason')})` : ''}`,
  'finance.structure_active_set': (m) =>
    `${m.active ? 'turned on' : 'turned off'} the fee structure ${s(m, 'name')}`,
  'finance.structure_created': (m) => `created the fee structure ${s(m, 'name')}`,
  'finance.structure_toggled': (m) => `${m.active ? 'turned on' : 'turned off'} a fee structure`, // older rows
  'finance.vouchers_generated': (m) =>
    `generated ${countOf(m, 'voucher') || 'vouchers'} from ${s(m, 'name') || 'a fee structure'} for ${s(m, 'period')}`,
  'games.classes_set': (m) =>
    `chose which classes can use Play and Learn${nm(m) ? ` at ${nm(m)}` : ''}`,
  'games.file_read': (m) =>
    `read a teaching document for Play and Learn${nm(m) ? ` in ${nm(m)}` : ''}${num(m, 'topics') === undefined ? '' : ` (${plural(num(m, 'topics') as number, 'topic')} found)`}`,
  'games.topic_published': (m) => `published ${the('game topic', m)}`,
  'identity.contact_change_approved': (m) =>
    `approved a change of ${person(m, 'someone')}'s ${m.field === 'phone' ? 'phone number' : 'email'}`,
  'identity.contact_change_rejected': (m) =>
    `declined a change of ${person(m, 'someone')}'s ${m.field === 'phone' ? 'phone number' : 'email'}`,
  'identity.contact_change_requested': (m) =>
    `asked to change their ${m.field === 'phone' ? 'phone number' : 'email'}`,
  'identity.contact_email_confirmed': () => 'confirmed their email',
  'identity.contact_phone_confirmed': () => 'confirmed their WhatsApp number',
  'homework.created': (m) => `set ${the('homework', m)}`,
  'homework.updated': (m) => `changed ${the('homework', m)}`,
  'homework.deleted': (m) => `deleted ${the('homework', m)}`,
  'homework.graded': (m) => `graded ${the('homework', m)} for ${person(m, 'a student')}`,
  'homework.submitted': (m) => `handed in ${the('homework', m)}${m.late ? ' late' : ''}`,
  'incident.assigned': (m) => `assigned an incident to ${person(m, 'a reviewer')}`,
  'incident.reported': (m) =>
    `reported ${s(m, 'severity') ? `a ${words(s(m, 'severity'))}-severity` : 'an'} incident`,
  'incident.status': (m) =>
    `moved an incident${s(m, 'from') ? ` from ${words(s(m, 'from'))}` : ''}${s(m, 'to') ? ` to ${words(s(m, 'to'))}` : ''}`,
  'institution.created': () => 'created the organization',
  'integrations.key_created': (m) =>
    `created the API key ${s(m, 'label')}${
      Array.isArray(m.scopes) && m.scopes.length
        ? ` (reads ${m.scopes.map((x) => String(x).replace('_', ' ')).join(', ')})`
        : ''
    }`,
  'integrations.key_revoked': (m) => `revoked the API key ${s(m, 'label')}`,
  'integrations.webhook_deleted': (m) => `deleted the webhook ${s(m, 'origin') || s(m, 'url')}`,
  'integrations.webhook_saved': (m) => `saved the webhook ${s(m, 'origin') || s(m, 'url')}`,
  'learning.badge_created': (m) => `created ${the('badge', m)}`,
  'learning.badge_updated': (m) => `updated ${the('badge', m)}`,
  'learning.points_awarded': (m) =>
    `awarded ${num(m, 'points') === undefined ? 'points' : plural(num(m, 'points') as number, 'point')} to ${nm(m) || 'a student'}`,
  'certificate.issued': (m) => {
    const n = num(m, 'count');
    return `issued ${n === undefined || n === 1 ? 'a certificate' : plural(n, 'certificate')}${s(m, 'kind') ? ` (${s(m, 'kind')})` : ''}`;
  },
  'certificate.revoked': () => 'revoked a certificate',
  'certificate_design.archived': (m) => `archived ${the('certificate design', m)}`,
  'certificate_design.created': (m) => `added ${the('certificate design', m)}`,
  'leaderboard.weights_changed': () => 'changed how the class leaderboard is weighted',
  // os-s8: inventory and assets
  'inventory.asset_added': (m) =>
    `added the asset ${s(m, 'tagNo') || 'a new asset'} to the register`,
  'inventory.asset_assigned': (m) =>
    `gave the asset ${s(m, 'tagNo') || 'an asset'} to ${person(m, s(m, 'toKind') ? `a ${words(s(m, 'toKind'))}` : 'someone')}`,
  'inventory.asset_changed': (m) =>
    `changed the details of the asset ${s(m, 'tagNo') || 'an asset'}`,
  'inventory.asset_returned': (m) =>
    `took back the asset ${s(m, 'tagNo') || 'an asset'}${s(m, 'condition') ? ` (${s(m, 'condition')})` : ''}`,
  'inventory.category_added': (m) => `added the stock category ${s(m, 'name') || ''}`.trim(),
  'inventory.category_changed': () => 'changed a stock category',
  'inventory.counted': () => 'booked a stock count',
  'inventory.goods_received': (m) =>
    `received goods${s(m, 'poNo') ? ` for purchase order ${s(m, 'poNo')}` : ''}`,
  'inventory.issued': (m) =>
    `issued ${num(m, 'qty') === undefined ? 'stock' : `${num(m, 'qty')} unit${num(m, 'qty') === 1 ? '' : 's'}`} from the store`,
  'inventory.item_added': (m) => `added ${the('stock item', m)}`,
  'inventory.item_changed': () => 'changed a stock item',
  'inventory.location_added': (m) => `added ${the('store location', m)}`,
  'inventory.location_changed': () => 'changed a store location',
  'inventory.maintenance_finished': (m) =>
    `finished the maintenance of the asset ${s(m, 'tagNo') || 'an asset'}`,
  'inventory.maintenance_started': (m) =>
    `sent the asset ${s(m, 'tagNo') || 'an asset'} for maintenance`,
  'inventory.po_approved': (m) => `approved purchase order ${s(m, 'poNo')}`.trim(),
  'inventory.po_cancelled': (m) => `cancelled purchase order ${s(m, 'poNo')}`.trim(),
  'inventory.po_changed': () => 'changed a purchase order',
  'inventory.po_closed': (m) => `closed purchase order ${s(m, 'poNo')}`.trim(),
  'inventory.po_created': (m) => `created purchase order ${s(m, 'poNo')}`.trim(),
  'inventory.po_ordered': (m) => `marked purchase order ${s(m, 'poNo')} as ordered`.trim(),
  'inventory.po_rejected': (m) => `rejected purchase order ${s(m, 'poNo')}`.trim(),
  'inventory.po_reopened': (m) => `reopened purchase order ${s(m, 'poNo')}`.trim(),
  'inventory.po_submitted': (m) =>
    `sent purchase order ${s(m, 'poNo')}${num(m, 'totalMinor') === undefined ? '' : ` (${money(m, 'totalMinor')})`} for approval`,
  'inventory.settings_changed': () => 'changed the inventory settings',
  'inventory.supplier_added': (m) => `added the supplier ${s(m, 'name')}`.trim(),
  'inventory.supplier_changed': () => 'changed a supplier',
  'inventory.transferred': () => 'moved stock between two store locations',
  'inventory.write_off_approved': () => 'approved a write-off',
  'inventory.write_off_cancelled': () => 'withdrew a write-off request',
  'inventory.write_off_rejected': () => 'rejected a write-off',
  'inventory.write_off_requested': (m) =>
    `asked to write off ${s(m, 'summary') || 'stock or an asset'}`,
  // os-s9: AI teacher tools
  'ai.archived': () => 'archived an AI-generated draft',
  'ai.edited': () => 'edited an AI-generated draft',
  'ai.generated': (m) =>
    `had the AI write ${s(m, 'kind') ? `a ${words(s(m, 'kind'))}` : 'a draft'}`,
  'ai.generation_failed': (m) =>
    `asked the AI for ${s(m, 'kind') ? `a ${words(s(m, 'kind'))}` : 'a draft'}, but it could not be written`,
  'ai.regenerated': () => 'had the AI rewrite one part of a draft',
  'ai.saved_to_bank': (m) =>
    `saved ${num(m, 'saved') === undefined ? 'questions' : plural(num(m, 'saved') as number, 'question')} from an AI draft into the question bank`,
  'ai.settings_changed': (m) =>
    `${m.enabled === false ? 'turned the AI tools off' : 'changed the AI tools settings'}${num(m, 'monthlyQuota') === undefined ? '' : ` (monthly limit ${num(m, 'monthlyQuota')})`}`,
  'ai.template_removed': () => 'removed an AI prompt template',
  'ai.template_saved': (m) =>
    `saved an AI prompt template${m.shared === true ? ' shared with the staff' : ''}`,
  // os-s2: fee heads, concessions, refunds, split vouchers, bank statements, online payments
  'fees.adjustment_requested': (m) =>
    `asked to reduce ${voucher(m)}${m.amountMinor === undefined ? '' : ` by ${money(m, 'amountMinor')}`}${reason(m)} (waiting for approval)`,
  'fees.adjustment_threshold_set': (m) =>
    num(m, 'thresholdMinor') === undefined
      ? 'turned off the extra approval for large fee reductions'
      : `set large fee reductions, from ${money(m, 'thresholdMinor')}, to need an extra approval`,
  'fees.concession_ended': () => 'ended a fee concession',
  'fees.concession_requested': (m) =>
    `gave a fee concession${s(m, 'reason') ? ` (${s(m, 'reason')})` : ''}`,
  'fees.gateway_set': (m) =>
    `${m.enabled === true ? 'turned on' : 'turned off'} online payments${s(m, 'provider') ? ` with ${s(m, 'provider')}` : ''}`,
  'fees.head_created': (m) => `added the fee head ${s(m, 'name')}`.trim(),
  'fees.head_updated': (m) => `changed the fee head ${s(m, 'name')}`.trim(),
  'fees.online_payment_applied': (m) =>
    `recorded an online payment${s(m, 'detail') ? ` (${s(m, 'detail')})` : ''}`,
  'fees.online_payment_duplicate': () =>
    'ignored an online payment message that had already arrived',
  'fees.online_payment_failed': (m) =>
    `an online payment did not go through${s(m, 'detail') ? ` (${s(m, 'detail')})` : ''}`,
  'fees.online_payment_ignored': () => 'ignored an online payment message that matched nothing',
  'fees.online_payment_received': () => 'received an online payment into a fee voucher',
  'fees.online_payment_started': (m) =>
    `started an online payment for ${voucher(m)}${m.amountMinor === undefined ? '' : ` of ${money(m, 'amountMinor')}`}`,
  'fees.refund_requested': (m) =>
    `asked to refund ${m.amountMinor === undefined ? 'money' : money(m, 'amountMinor')} on ${voucher(m)}${reason(m)}`,
  'fees.request_cancelled': () => 'withdrew a fee request',
  'fees.sibling_rule_set': (m) =>
    m.enabled === false ? 'turned off the sibling discount' : 'changed the sibling discount',
  'fees.statement_line_confirmed': () => 'matched a bank statement line to a payment',
  'fees.statement_line_ignored': () => 'set aside a bank statement line',
  'fees.statement_uploaded': (m) =>
    `uploaded a bank statement${s(m, 'filename') ? ` (${s(m, 'filename')})` : ''}${num(m, 'lines') === undefined ? '' : ` with ${plural(num(m, 'lines') as number, 'line')}`}`,
  'fees.voucher_split': (m) =>
    `split ${voucher(m)} into ${num(m, 'installments') === undefined ? 'installments' : plural(num(m, 'installments') as number, 'installment')}`,
  // os-s10: head office and franchise
  'franchise.adjustment_recorded': (m) =>
    `recorded an adjustment${m.amountMinor === undefined ? '' : ` of ${money(m, 'amountMinor')}`} on a franchise invoice${reason(m)}`,
  'franchise.agreement_created': () => 'created a franchise agreement',
  'franchise.agreement_updated': () => 'changed a franchise agreement',
  'franchise.invoice_issued': (m) =>
    `issued franchise invoice ${s(m, 'invoiceNo')}${s(m, 'period') ? ` for ${s(m, 'period')}` : ''}`.replace(
      'invoice  ',
      'invoice ',
    ),
  'franchise.invoice_voided': (m) => `voided a franchise invoice${reason(m)}`,
  'franchise.payment_recorded': (m) =>
    `recorded a franchise payment${m.amountMinor === undefined ? '' : ` of ${money(m, 'amountMinor')}`}`,
  'org.defaults_push': (m) =>
    `copied the organization defaults to ${num(m, 'institutes') === undefined ? 'its institutes' : plural(num(m, 'institutes') as number, 'institute')}`,
  'org.defaults_pushed': () => 'received the organization defaults from head office',
  'org.defaults_saved': () => 'saved the organization defaults',
  'identity.name_changed': () => 'changed their own name',
  'identity.email_changed': () => 'changed their own sign-in email',
  'policy.added': (m) => `added the policy ${s(m, 'title')}`,
  'policy.replaced': (m) => `replaced the policy ${s(m, 'title')} with a new version`,
  'policy.visibility': (m) => `changed who can see the policy ${s(m, 'title')}`,
  'policy.deleted': (m) => `deleted the policy ${s(m, 'title')}`,
  'org.shared_item_added': (m) => `shared ${s(m, 'title') || 'an item'} with the institutes`,
  'org.shared_item_archived': () => 'withdrew an item from the shared library',
  'org.shared_item_copied': () => 'copied a shared library item into an institute',
  'org.shared_item_received': (m) =>
    `received ${s(m, 'title') || 'an item'} from the shared library`,
  // os-s7/os-s10: reports
  'report.exported': (m) =>
    `downloaded a report${s(m, 'format') ? ` (${s(m, 'format')})` : ''}${num(m, 'rows') === undefined ? '' : ` of ${plural(num(m, 'rows') as number, 'row')}`}`,
  'report.run_downloaded': () => 'downloaded a scheduled report',
  'report.schedule_created': (m) =>
    `scheduled a report${s(m, 'frequency') ? ` (${s(m, 'frequency')})` : ''}`,
  'report.schedule_deleted': () => 'deleted a report schedule',
  'report.schedule_paused': () => 'paused a report schedule',
  'report.schedule_resumed': () => 'resumed a report schedule',
  'report.scheduled_run': () => 'a scheduled report was made',
  'report.scheduled_run_failed': () => 'a scheduled report could not be made',
  // os-s5/exam papers
  'results.paper_approved': () => 'approved an exam paper',
  'results.paper_assigned': () => 'asked a teacher to set an exam paper',
  'results.paper_returned': () => 'sent an exam paper back to its setter',
  'results.paper_submitted': () => 'sent an exam paper for review',
  'letters.issued': (m) => `issued ${s(m, 'title')} ${s(m, 'serial')} to ${who(m, 'someone')}`,
  'letters.revoked': (m) => `revoked letter ${s(m, 'serial')}`,
  'letters.template_archived': (m) => `archived the letter template ${s(m, 'title')}`,
  'letters.template_restored': (m) =>
    `restored the letter template ${s(m, 'title')} to its original wording`,
  'letters.template_saved': (m) => `saved the letter template ${s(m, 'title')}`,
  // os-s3: HR, leave and appraisals
  'hr.employment_saved': (m) => `updated the employment record of ${person(m, 'a staff member')}`,
  'hr.contact_added': (m) => `added an emergency contact for ${person(m, 'a staff member')}`,
  'hr.contact_removed': (m) => `removed an emergency contact of ${person(m, 'a staff member')}`,
  'hr.document_added': (m) =>
    `added the document ${s(m, 'title')} to the file of ${person(m, 'a staff member')}`,
  'hr.document_removed': (m) =>
    `removed a document from the file of ${person(m, 'a staff member')}`,
  'hr.exit_started': (m) =>
    `started the exit of ${person(m, 'a staff member')} (${words(s(m, 'kind'))}, last day ${day(s(m, 'lastWorkingDay'))})`,
  'hr.exit_completed': (m) => `completed the exit of ${person(m, 'a staff member')}`,
  'hr.exit_cancelled': (m) => `cancelled the exit of ${person(m, 'a staff member')}`,
  'hr.clearance_cleared': (m) => `cleared ${words(s(m, 'key'))} for ${person(m, 'a staff member')}`,
  'hr.clearance_waived': (m) => `waived ${words(s(m, 'key'))} for ${person(m, 'a staff member')}`,
  'hr.clearance_reopened': (m) =>
    `reopened ${words(s(m, 'key'))} for ${person(m, 'a staff member')}`,
  'hr.rehired': (m) => `rehired ${person(m, 'a staff member')}`,
  'leave.applied': (m) =>
    `applied for ${num(m, 'days') === undefined ? '' : `${plural(num(m, 'days') as number, 'day')} of `}${s(m, 'type') || 'leave'} (${day(s(m, 'from'))} to ${day(s(m, 'to'))})`,
  'leave.approved': (m) => `approved the leave of ${person(m, 'a staff member')}`,
  'leave.rejected': (m) =>
    `rejected the leave of ${person(m, 'a staff member')}${s(m, 'note') ? ` (${s(m, 'note')})` : ''}`,
  'leave.cancelled': (m) => `cancelled the leave of ${person(m, 'a staff member')}`,
  'leave.adjusted': (m) =>
    `adjusted the leave balance of ${person(m, 'a staff member')} by ${s(m, 'days')} days (${s(m, 'note')})`,
  'leave.type_saved': (m) => `saved the leave type ${s(m, 'name')}`,
  'leave.type_archived': () => 'archived a leave type',
  'leave.type_restored': () => 'restored a leave type',
  'leave.standard_types_added': (m) =>
    `added ${plural(num(m, 'added') ?? 0, 'standard leave type')}`,
  'appraisal.cycle_created': (m) => `created the appraisal cycle ${s(m, 'name')}`,
  'appraisal.cycle_updated': (m) => `changed the appraisal cycle ${s(m, 'name')}`,
  'appraisal.cycle_deleted': () => 'deleted a draft appraisal cycle',
  'appraisal.cycle_opened': (m) =>
    `opened the appraisal cycle ${s(m, 'name')} for ${plural(num(m, 'people') ?? 0, 'person', 'people')}`,
  'appraisal.cycle_closed': (m) => `closed the appraisal cycle ${s(m, 'name')}`,
  'appraisal.reviewer_assigned': (m) =>
    `assigned a reviewer for the appraisal of ${person(m, 'a staff member')}`,
  'appraisal.self_submitted': () => 'submitted their self-assessment',
  'appraisal.completed': (m) => `completed the appraisal of ${person(m, 'a staff member')}`,
  'library.book_added': (m) => `added ${the('book', m)} to the library`,
  'library.books_imported': (m) =>
    `imported books into the library: ${num(m, 'added') ?? 0} added, ${num(m, 'updated') ?? 0} updated`,
  'library.copies_set': (m) =>
    `set the number of copies of ${nm(m) || 'a book'}${num(m, 'copies') === undefined ? '' : ` to ${num(m, 'copies')}`}`,
  'library.issued': (m) => `issued ${nm(m) || 'a book'} to ${person(m, 'a borrower')}`,
  'library.returned': (m) => {
    const late = num(m, 'daysLate') ?? 0;
    const fine = num(m, 'fineMinor') ?? 0;
    return `took back ${nm(m) || 'a book'}${late > 0 ? ` (${plural(late, 'day')} late${fine > 0 ? `, fine ${pkr(fine)}` : ''})` : ''}`;
  },
  'literacy.assigned': (m) =>
    `assigned reading practice${num(m, 'students') === undefined ? '' : ` to ${plural(num(m, 'students') as number, 'student')}`}`,
  'mcp.codes_revealed': (m) =>
    `revealed the names behind AI app codes${s(m, 'label') ? ` (${s(m, 'label')})` : ''}`,
  'mcp.connection_created': (m) =>
    `connected an AI app${s(m, 'label') ? ` called ${s(m, 'label')}` : ''}`,
  'mcp.connection_removed': () => 'disconnected an AI app',
  'mcp.tool_called': (m) =>
    `used an AI app to run ${s(m, 'tool') || 'a tool'}${m.ok === false ? ' (it failed)' : ''}`,
  'meeting.banned': (m) => `banned ${person(m, 'a student')} from ${the('meeting', m)}`,
  'meeting.cancelled': (m) => `cancelled ${the('meeting', m)}`,
  'meeting.created': (m) => `created ${the('meeting', m)}`,
  'meeting.ended': (m) => `ended ${the('meeting', m)}`,
  'meeting.recording_started': (m) => `started recording ${the('meeting', m)}`,
  'meeting.recording_stopped': (m) => `stopped recording ${the('meeting', m)}`,
  'member.activated': (m) => `reactivated ${nm(m) || 'a member'}`,
  'member.campuses_set': (m) => `changed the campuses of ${nm(m) || 'a member'}`,
  'member.deactivated': (m) => `deactivated ${nm(m) || 'a member'}`,
  'member.role_assigned': (m) =>
    `gave ${nm(m) || 'a member'} the ${words(s(m, 'role')) || 'new'} role`,
  'member.role_removed': (m) =>
    `removed the ${words(s(m, 'role')) || 'a'} role from ${nm(m) || 'a member'}`,
  'messages.review.open': () => 'opened a private conversation to review it',
  'messages.review.search': () => 'searched private conversations',
  'organization.institute_admin_appointed': (m) =>
    `made ${nm(m) || 'someone'} an admin of an institute`,
  'organization.institute_admin_removed': (m) =>
    `removed ${nm(m) || 'someone'} as an admin of an institute`,
  'organization.institute_added': (m) =>
    `added an institute${s(m, 'code') ? ` (${s(m, 'code')})` : ''}`,
  'organization.payment_detail_added': (m) =>
    `added a ${s(m, 'kind') === 'note' ? 'payment note' : 'bank account'} for fee vouchers`,
  'organization.payment_detail_assigned': () => 'changed where families pay for a place',
  'organization.payment_detail_default': () => 'changed the default for where families pay',
  'organization.payment_detail_deleted': () => 'deleted an entry for where families pay',
  'organization.payment_detail_updated': (m) =>
    `changed a ${s(m, 'kind') === 'note' ? 'payment note' : 'bank account'} for fee vouchers`,
  'organization.renamed': (m) =>
    `renamed the organization${s(m, 'name') ? ` to ${s(m, 'name')}` : ''}`,
  'organization.super_admin_added': (m) => `made ${nm(m) || 'someone'} a super admin`,
  'organization.super_admin_removed': (m) => `removed ${nm(m) || 'someone'} as a super admin`,
  'pathway.assigned': (m) =>
    `assigned ${the('pathway', m)}${num(m, 'students') === undefined ? '' : ` to ${plural(num(m, 'students') as number, 'student')}`}`,
  'pathway.certificate_issued': (m) => `issued a certificate for ${the('pathway', m)}`,
  'pathway.created': (m) => `created ${the('pathway', m)}`,
  'pathway.updated': (m) =>
    `updated ${the('pathway', m)}${s(m, 'status') ? ` (now ${words(s(m, 'status'))})` : ''}`,
  'people.account_corrected': (m) =>
    `corrected the ${s(m, 'fields').replace(', ', ' and ') || 'account details'} of ${who(m, 'a member')}`,
  'people.archived': (m) => `archived ${who(m, 'a member')}`,
  'people.note_added': (m) =>
    `added a ${s(m, 'category') ? `${words(s(m, 'category'))} ` : ''}note about ${nm(m) || 'a student'}`,
  'people.password_reset': (m) => `reset the password of ${who(m, 'a member')}`,
  'people.pending_student_deleted': (m) => `deleted the pending student ${nm(m)}`.trim(),
  'people.relationship_set': (m) => `linked a guardian to ${nm(m) || 'a student'}`,
  'people.restored': (m) => `restored ${who(m, 'a member')}`,
  'people.sign_in_emailed': (m) =>
    `emailed the sign-in details of ${who(m, 'a student')} to a parent`,
  'people.sign_in_sheet_made': (m) => {
    const n = num(m, 'students');
    return `made new sign-in details for ${n === undefined ? 'students' : plural(n, 'student')}`;
  },
  'people.staff_added': (m) => `added staff member ${who(m, '')}`.trim(),
  'people.staff_profile_updated': (m) => `updated ${who(m, 'a staff member')}'s profile`,
  'people.student_added': (m) => `added student ${who(m, '')}`.trim(),
  'people.student_profile_updated': (m) => `updated ${who(m, 'a student')}'s profile`,
  'people.teacher_added': (m) => `added teacher ${who(m, '')}`.trim(),
  'phone_alert.collected': () => 'closed a phone alert as collected',
  'phone_alert.school_device': () =>
    'closed a phone alert and marked the phone as an organization device',
  'promotions.decided': (m) => {
    const t = tally(m, ['promoted', 'repeated', 'transferred', 'left']);
    return `recorded year-end decisions for ${nm(m) || 'a class'}${t ? ` (${t})` : ''}`;
  },
  // os-s4: payroll
  'payroll.adjustment_added': (m) =>
    `added ${m.kind === 'earning' ? 'an earning' : 'a deduction'}${s(m, 'label') ? ` (${s(m, 'label')})` : ''} to a payroll correction`,
  'payroll.adjustment_removed': () => 'removed a line from a payroll correction',
  'payroll.bank_file_exported': (m) =>
    `downloaded the bank transfer file for payroll ${s(m, 'period')}${num(m, 'rows') === undefined ? '' : ` (${plural(num(m, 'rows') as number, 'payment')})`}`,
  'payroll.component_saved': (m) => `saved the salary component ${nm(m)}`,
  'payroll.loan_cancelled': () => 'cancelled a staff loan before anything was deducted',
  'payroll.loan_change_applied': (m) =>
    `approved ${m.kind === 'skip' ? 'skipping a month of' : 'settling early'} a staff loan`,
  'payroll.loan_change_rejected': (m) =>
    `declined a change to a staff loan${s(m, 'note') ? ` (${s(m, 'note')})` : ''}`,
  'payroll.loan_change_requested': (m) =>
    `asked to ${m.kind === 'skip' ? 'skip a month of' : 'settle early'} a staff loan${reason(m)}`,
  'payroll.loan_created': (m) =>
    `gave ${m.kind === 'advance' ? 'a salary advance' : 'a loan'} to be repaid in ${plural(num(m, 'installments') ?? 1, 'installment')}`,
  'payroll.profile_saved': (m) =>
    `saved a salary profile${s(m, 'effectiveFrom') ? ` effective ${day(s(m, 'effectiveFrom'))}` : ''}`,
  'payroll.register_exported': (m) => `downloaded the payroll register for ${s(m, 'period')}`,
  'payroll.run_approved': (m) =>
    `approved payroll ${s(m, 'period')}${money(m, 'netMinor') ? ` (net ${money(m, 'netMinor')})` : ''}, which is now locked`,
  'payroll.run_calculated': (m) => `recalculated the draft payroll for ${s(m, 'period')}`,
  'payroll.run_created': (m) =>
    `started ${m.kind === 'adjustment' ? 'a payroll correction' : 'the payroll'} for ${s(m, 'period')}`,
  'payroll.run_discarded': (m) => `discarded the draft payroll for ${s(m, 'period')}`,
  'payroll.run_paid': (m) =>
    `finished paying payroll ${s(m, 'period')} (${money(m, 'amountMinor')} recorded under Salaries)`,
  'payroll.run_rejected': (m) => `sent payroll ${s(m, 'period')} back${reason(m)}`,
  'payroll.run_submitted': (m) =>
    `sent payroll ${s(m, 'period')} for approval${money(m, 'netMinor') ? ` (net ${money(m, 'netMinor')})` : ''}`,
  'payroll.settings_saved': () => 'changed the payroll settings',
  'payroll.slip_paid': (m) =>
    `recorded ${plural(num(m, 'count') ?? 0, 'salary payment')} by ${METHOD[s(m, 'method')] ?? 'another method'}`,
  'payroll.structure_saved': (m) => `saved the salary structure ${nm(m)}`,
  'payroll.tax_table_saved': (m) => `saved the tax table ${nm(m)}`,
  'promotions.hold_set': (m) =>
    `${m.holdBack ? 'held back' : 'cleared the hold on'} ${nm(m) || 'a student'} at year end`,
  'promotions.rollover': (m) => {
    const t = tally(m, ['promoted', 'repeated', 'graduated']);
    return `moved ${nm(m) || 'the organization'} on to the next year${m.auto ? ' (automatic)' : ''}${t ? ` (${t})` : ''}`;
  },
  'quiz.attempt_marked': () => 'marked a quiz attempt',
  'quiz.closed': (m) => `closed ${the('quiz', m)}`,
  'quiz.live': (m) => `made ${the('quiz', m)} live`,
  'quiz.questions_saved': (m) =>
    `saved ${countOf(m, 'question') || 'the questions'} of ${the('quiz', m)}`,
  'quiz.settings_saved': (m) => `changed the settings of ${the('quiz', m)}`,
  'quote.deleted': (m) => `withdrew ${nm(m) ? `quote ${nm(m)}` : 'a quote'}`,
  'quote.forwarded': (m) => `sent ${nm(m) ? `quote ${nm(m)}` : 'a quote'} on to Edura`,
  'quote.payment_proof_uploaded': (m) =>
    `uploaded proof of payment for ${nm(m) ? `quote ${nm(m)}` : 'a quote'}`,
  'quote.posted': (m) =>
    `posted ${nm(m) ? `quote ${nm(m)}` : 'a quote'}${num(m, 'students') === undefined ? '' : ` for ${plural(num(m, 'students') as number, 'student')}`}`,
  'quote.returned': (m) => `returned ${nm(m) ? `quote ${nm(m)}` : 'a quote'}${reason(m)}`,
  'quote.student_removed': (m) => `removed a student from ${nm(m) ? `quote ${nm(m)}` : 'a quote'}`,
  'quote.trial_enrolled': (m) => {
    const n = num(m, 'students');
    return `enrolled ${n === undefined ? 'students' : plural(n, 'student')} free during the trial`;
  },
  'quote.students_added': (m) => `added students to ${nm(m) ? `quote ${nm(m)}` : 'a quote'}`,
  'requisition.approved': (m) => `approved ${the('requisition', m)}`,
  'requisition.created': (m) => `saved a draft of ${the('requisition', m)}`,
  'requisition.fulfilled': (m) => `marked ${the('requisition', m)} as fulfilled`,
  'requisition.rejected': (m) => `rejected ${the('requisition', m)}${reason(m)}`,
  'requisition.submitted': (m) => `sent ${the('requisition', m)} for approval`,
  'requisition.under_review': (m) => `started reviewing ${the('requisition', m)}`,
  'results.bands_saved': () => 'changed the grading bands',
  'results.exam_approved': examStep('approved'),
  'results.exam_created': (m) => `created the exam ${s(m, 'exam')}`,
  'results.exam_dates_announced': (m) => `announced the dates of ${s(m, 'exam') || 'an exam'}`,
  'results.exams_batch_created': (m) =>
    `scheduled the exam ${s(m, 'exam')} for ${typeof m.classes === 'number' ? m.classes : 'several'} classes`,
  'results.exam_draft': examStep('returned'), // older rows
  'results.exam_published': examStep('published'),
  'results.exam_returned': (m) => `returned ${s(m, 'exam') || 'an exam'} to draft`,
  'results.exam_submitted': (m) => `submitted ${s(m, 'exam') || 'an exam'} marks`,
  'results.exam_under_review': (m) => `submitted ${s(m, 'exam') || 'an exam'} marks`, // older rows
  'results.grading_scale_set': () => 'changed the grading bands', // older rows
  'results.marks_saved': (m) =>
    `changed ${s(m, 'subject') || 'exam'} marks in ${s(m, 'exam') || nm(m) || 'an exam'}`,
  'results.rated': (m) => `rated ${nm(m) || 'a student'} on a skill`,
  'results.remark_added': (m) => `added a remark about ${nm(m) || 'a student'}`,
  'results.skill_added': (m) => `added the skill ${nm(m)}`.trim(),
  'role.created': (m) =>
    `created ${the('role', m)}${len(m, 'permissions') === undefined ? '' : ` with ${plural(len(m, 'permissions') as number, 'permission')}`}`,
  'role.template_added': (m) => `added the ${words(s(m, 'key')) || 'standard'} role`,
  'room.created': (m) => `added ${the('room', m)}`,
  'room.updated': (m) => `updated ${the('room', m)}`, // os-s7
  'section.created': (m) => `created ${the('section', m)}`,
  'section.deleted': (m) => `deleted ${the('section', m)}`,
  'session.created': (m) => `created ${the('academic year', m)}`,
  'session.deleted': (m) => `deleted ${the('academic year', m)}`,
  'session.updated': (m) => `updated ${the('academic year', m)}`,
  'session.set_current': (m) => `made ${nm(m) || 'an academic year'} the current academic year`,
  'settings.branding_saved': () => 'saved the organization’s branding (name, logo and colour)',
  'settings.domain_added': (m) =>
    `added the domain ${typeof m.domain === 'string' ? m.domain : ''} to the organization (not yet verified)`,
  'settings.domain_verified': (m) =>
    `verified the domain ${typeof m.domain === 'string' ? m.domain : ''}; people can sign in at its edura address`,
  'settings.domain_removed': (m) =>
    `removed the domain ${typeof m.domain === 'string' ? m.domain : ''} from the organization`,
  'settings.updated': (m) =>
    `changed the organization settings${
      Array.isArray(m.fields) && m.fields.length
        ? ` (${m.fields
            .filter((f): f is string => typeof f === 'string')
            .map(words)
            .join(', ')})`
        : ''
    }`,
  'staff_attendance.check_in': (m) =>
    `checked in${m.method === 'face' ? ' with face check-in' : ''}${m.late ? ' (late)' : ''}`,
  'staff_attendance.check_out': () => 'checked out',
  'staff_attendance.recorded': (m) =>
    `recorded staff attendance for ${nm(m) || 'a staff member'}${s(m, 'status') ? ` as ${words(s(m, 'status'))}` : ''}${onDay(m)}`,
  'staff_face.deleted': (m) => `deleted the face data of ${nm(m) || 'a staff member'}`,
  'staff_face.enrolled': () => 'set up their face for check-in',
  'staff_face.rescan_granted': (m) =>
    `allowed ${nm(m) || 'a staff member'} to scan their face again`,
  'staff_face.rescanned': () => 'scanned their face again for check-in',
  'subject.created': (m) => `added ${the('subject', m)}`,
  'subject.updated': (m) => `updated ${the('subject', m)}`,
  'term.created': (m) => `created ${the('term', m)}`,
  'term.deleted': (m) => `deleted ${the('term', m)}`,
  'term.updated': (m) => `updated ${the('term', m)}`,
  'term.set_current': (m) => `made ${nm(m) || 'a term'} the current term`,
  'timetable.entry_cleared': (m) =>
    `cleared a lesson from the timetable of ${nm(m) || 'a class'}${weekday(m)}`,
  'timetable.entry_set': (m) =>
    `set a lesson in the timetable of ${nm(m) || 'a class'}${weekday(m)}`,
  'timetable.period_created': (m) => `added ${the('timetable period', m)}`,
  'timetable.period_deleted': (m) => `deleted ${the('timetable period', m)}`,
  // os-s7: timetable generator
  'timetable.requirements_set': (m) =>
    `set the weekly periods and rooms of ${plural(num(m, 'count') ?? 0, 'subject')} for the timetable`,
  'timetable.availability_set': (m) => `set the hours ${nm(m) || 'a teacher'} can teach`,
  'timetable.limits_set': (m) => `set the teaching limits of ${nm(m) || 'a teacher'}`,
  'timetable.fixed_added': (m) => `pinned a lesson for ${nm(m) || 'a class'}${weekday(m)}`,
  'timetable.fixed_removed': () => 'removed a pinned lesson',
  'timetable.generation_started': (m) =>
    `started making a timetable${s(m, 'name') ? ` (${s(m, 'name')})` : ''}`,
  'timetable.generation_finished': (m) =>
    `finished making a timetable${s(m, 'outcome') === 'partial' ? ' with some lessons left out' : ''}`,
  'timetable.generation_failed': () => 'a timetable could not be made',
  'timetable.version_created': () => 'started a timetable draft',
  'timetable.version_entry_set': (m) => `set a lesson in a timetable draft${weekday(m)}`,
  'timetable.version_entry_cleared': (m) => `cleared a lesson from a timetable draft${weekday(m)}`,
  'timetable.version_deleted': (m) => `deleted the timetable draft ${s(m, 'name')}`.trim(),
  'timetable.version_submitted': () => 'sent a timetable for approval',
  'timetable.version_withdrawn': () => 'took a timetable back from approval',
  'timetable.version_rejected': () => 'sent a timetable back for changes',
  'timetable.version_published': (m) => `published the timetable ${s(m, 'name')}`.trim(),
};

/** True when the action has its own sentence (the test keeps every action in the code on this list). */
export const hasText = (action: string) => Object.hasOwn(TEXT, action);

const SHOWN = ['name', 'title', 'date', 'count', 'label'];

/** Words for an action with no sentence, plus any of the plain details it carries. */
function plainText(e: { action: string; meta: Meta }): string {
  const plain = String(e.action).replace(/[._]/g, ' ').trim();
  const bits = SHOWN.filter((k) => s(e.meta, k)).map((k) => `${k} ${s(e.meta, k)}`);
  return bits.length ? `${plain} (${bits.join(', ')})` : plain;
}

/** One readable line for an audit row. Never throws: an odd or old row falls back to the action's words. */
export function describeEntry(e: {
  actor: string | null;
  action: string;
  entityType: string | null;
  entityId: string | null;
  meta: Meta | null;
}): string {
  const actor = typeof e?.actor === 'string' && e.actor ? e.actor : 'System';
  try {
    const m: Meta = isObj(e.meta) ? e.meta : {};
    const known = hasText(e.action) ? TEXT[e.action] : undefined;
    if (!known) return `${actor}: ${plainText({ action: e.action, meta: m })}`;
    const body = known(m, e.entityType)
      .replace(/\s{2,}/g, ' ') // a missing value must not leave a double space
      .trim();
    const tail = [changeText(m.changes), marksText(m.marks)].filter(Boolean).join('; ');
    return `${actor} ${body}${tail ? `: ${tail}` : ''}`;
  } catch {
    return `${actor}: ${String(e?.action ?? 'something happened')
      .replace(/[._]/g, ' ')
      .trim()}`;
  }
}
