import type { ExternalChannel } from './delivery.js';

/**
 * Ready-made wording for the messages schools send most: fees, absence, exams, results, holidays,
 * emergencies. They are not stored: "Use" copies one into the message box (or "Save as my template").
 * Texts are plain on purpose: short, polite, the same in SMS and in-app.
 */
export interface BuiltinTemplate {
  key: string;
  purpose: 'fee_reminder' | 'absence' | 'exam' | 'result' | 'holiday' | 'emergency' | 'general';
  name: string;
  subject: string;
  body: string;
  /** Fee conditions the audience should carry (so {amount_due} has a meaning). */
  fee?: 'due_in' | 'overdue';
}

export const BUILTIN_TEMPLATES: BuiltinTemplate[] = [
  {
    key: 'fee_due_soon',
    purpose: 'fee_reminder',
    name: 'Fee due soon',
    subject: 'Fee reminder: {student_name}',
    body: 'Dear {recipient_name}, a reminder that {amount_due} for {student_name} ({voucher_title}) is due on {due_date}. Please pay by the due date. {institute_name}',
    fee: 'due_in',
  },
  {
    key: 'fee_overdue',
    purpose: 'fee_reminder',
    name: 'Fee overdue',
    subject: 'Fee overdue: {student_name}',
    body: 'Dear {recipient_name}, {amount_due} for {student_name} ({voucher_title}) was due on {due_date} and is still unpaid. Please pay as soon as you can, or contact the office. {institute_name}',
    fee: 'overdue',
  },
  {
    key: 'absence',
    purpose: 'absence',
    name: 'Student absent today',
    subject: '{student_name} was absent today',
    body: 'Dear {recipient_name}, {student_name} was marked absent on {today}. If this is a mistake, please contact the office. {institute_name}',
  },
  {
    key: 'exam_schedule',
    purpose: 'exam',
    name: 'Exam announcement',
    subject: '{event_name} for {student_name}',
    body: 'Dear {recipient_name}, {event_name} for {student_name} starts on {event_date}. {details} {institute_name}',
  },
  {
    key: 'result_published',
    purpose: 'result',
    name: 'Result published',
    subject: '{event_name} results are ready',
    body: 'Dear {recipient_name}, the {event_name} results of {student_name} are now available in the Edura app. {institute_name}',
  },
  {
    key: 'holiday',
    purpose: 'holiday',
    name: 'Holiday notice',
    subject: 'Holiday: {event_name}',
    body: 'Dear {recipient_name}, {institute_name} will be closed for {event_name} on {event_date}. {details}',
  },
  {
    key: 'emergency',
    purpose: 'emergency',
    name: 'Emergency notice',
    subject: 'Urgent notice from {institute_name}',
    body: 'URGENT: {details} {institute_name}',
  },
];

/** WhatsApp cannot carry a built-in: Meta must approve the exact wording first. */
export const NO_BUILTIN_CHANNEL: ExternalChannel = 'whatsapp';
