// Message templates and campaign bodies use {placeholder} (single braces). Every name is checked
// against a fixed list before a template can be saved, so a typo never reaches a parent's phone.

/** Filled in per recipient from the database. */
export const SYSTEM_PLACEHOLDERS = [
  'recipient_name',
  'institute_name',
  'campus_name',
  'today',
] as const;
/** Need a child: only for audiences made of students and guardians. */
export const CHILD_PLACEHOLDERS = ['student_name', 'class_name'] as const;
/** Need a fee condition on the audience (overdue, due in N days, ...). */
export const FEE_PLACEHOLDERS = ['amount_due', 'due_date', 'voucher_title'] as const;
/** Typed by the sender on the Compose page, the same for everyone. */
export const SENDER_PLACEHOLDERS = [
  'event_name',
  'event_date',
  'event_time',
  'venue',
  'details',
] as const;

export const ALL_PLACEHOLDERS: readonly string[] = [
  ...SYSTEM_PLACEHOLDERS,
  ...CHILD_PLACEHOLDERS,
  ...FEE_PLACEHOLDERS,
  ...SENDER_PLACEHOLDERS,
];

/** What a person sees beside each name in the editor. */
export const PLACEHOLDER_HELP: Record<string, string> = {
  recipient_name: 'The name of the person receiving the message',
  institute_name: 'Your institute',
  campus_name: 'The campus of the student, or your institute for staff',
  today: "Today's date",
  student_name: "The child's name (all their children in this audience)",
  class_name: "The child's class",
  amount_due: 'Total overdue or due amount, in PKR',
  due_date: 'The earliest due date among the vouchers reached',
  voucher_title: 'The fee voucher title',
  event_name: 'You type this when sending',
  event_date: 'You type this when sending',
  event_time: 'You type this when sending',
  venue: 'You type this when sending',
  details: 'You type this when sending',
};

const RE = /\{([^{}]*)\}/g;

/** Placeholder names in order of first appearance, without repeats. */
export function placeholdersOf(body: string): string[] {
  const out: string[] = [];
  for (const m of body.matchAll(RE)) {
    const n = (m[1] ?? '').trim();
    if (!out.includes(n)) out.push(n);
  }
  return out;
}

export interface TemplateProblems {
  unknown: string[];
  /** A stray "{" or "}" that does not form a {name}. */
  unbalanced: boolean;
}

export function checkBody(body: string): TemplateProblems {
  const unknown = placeholdersOf(body).filter((n) => !ALL_PLACEHOLDERS.includes(n));
  const stripped = body.replace(RE, '');
  return { unknown, unbalanced: /[{}]/.test(stripped) };
}

/**
 * One pass: text put in by a value is never read again as a placeholder. A name with no value
 * becomes '' (callers check beforehand with `missingValues`).
 */
export const render = (body: string, values: Record<string, string>): string =>
  body.replace(RE, (_, name: string) =>
    Object.hasOwn(values, name.trim()) ? (values[name.trim()] as string) : '',
  );

/** Placeholders the sender must type in for this body. */
export const senderAsks = (body: string): string[] =>
  placeholdersOf(body).filter((n) => (SENDER_PLACEHOLDERS as readonly string[]).includes(n));

/** Placeholders of the body that this kind of audience cannot supply. */
export function unsupportedFor(
  body: string,
  audience: { roles: string[]; hasFeeCondition: boolean },
): string[] {
  const kids = audience.roles.every((r) => r === 'students' || r === 'guardians');
  return placeholdersOf(body).filter((n) => {
    if ((CHILD_PLACEHOLDERS as readonly string[]).includes(n)) return !kids;
    if ((FEE_PLACEHOLDERS as readonly string[]).includes(n))
      return !kids || !audience.hasFeeCondition;
    return false;
  });
}

/**
 * WhatsApp (Meta) templates number their variables {{1}}, {{2}}, ... in the order the approved text
 * uses them. Ours are named, so variable i is the i-th distinct placeholder of the body.
 * Meta refuses a template that starts or ends with a variable or puts two together.
 */
export function whatsappShapeProblem(body: string): string | undefined {
  const t = body.trim();
  if (/^\{[^{}]*\}/.test(t)) return 'A WhatsApp template cannot start with a placeholder.';
  if (/\{[^{}]*\}$/.test(t)) return 'A WhatsApp template cannot end with a placeholder.';
  if (/\{[^{}]*\}\s*\{[^{}]*\}/.test(t)) return 'Two placeholders cannot sit next to each other.';
  if (t.length > 1024) return 'A WhatsApp template body is at most 1024 characters.';
  return undefined;
}

/** SMS: 160 characters per part (GSM), 70 when the text has Urdu or other non-GSM characters. */
export function smsParts(text: string): number {
  const unicode = /[^\x20-\x7e\n\r]/.test(text);
  const single = unicode ? 70 : 160;
  const multi = unicode ? 67 : 153;
  return text.length <= single ? 1 : Math.ceil(text.length / multi);
}
