/**
 * Button hints: one short explanation per button, shown on hover, keyboard focus or a long press on
 * the web, and on a long press in the Flutter app. `info: true` also puts a visible ⓘ beside the
 * button (<InfoHint id="…" /> on the web, InfoHint(Hints.…) in the app) for buttons whose result is
 * not obvious or cannot be undone.
 *
 * This file is the only source. The app's frontend/mobile/lib/core/hints.dart is generated from it:
 *   UPDATE_HINTS=1 corepack pnpm --filter web exec vitest run test/hints.test.ts
 * and that test fails when the two differ, when a hint is not used anywhere, or when a button in a
 * covered area has no hint (COVERED in the test).
 *
 * Wording: what happens when the button is pressed, and anything that cannot be undone. One or two
 * plain sentences; "organization", never "school".
 */
interface Hint {
  text: string;
  info?: true;
}

export const HINTS = {
  // Shared
  'common.back': { text: 'Goes back to the previous page. Nothing is changed.' },
  'common.cancel': { text: 'Leaves without saving anything you typed.' },
  'common.clear': { text: 'Clears the search and filters so the whole list shows again.' },
  'common.close': { text: 'Closes this window. Anything not saved is lost.' },
  'common.select_all': { text: 'Selects every item shown in the list.' },
  'common.change_date': { text: 'Picks a different date.' },
  'common.later': { text: 'Closes this for now. You can do it later.' },

  // Attendance: daily (class) register
  'attendance.class.open': {
    text: 'Opens the attendance register of the chosen class for the chosen date.',
  },
  'attendance.all_present': {
    text: 'Sets every student in the list to present. Nothing is saved until you press Save.',
  },
  'attendance.class.save': {
    text: 'Saves the marks. Guardians of students marked absent get a notification. You can still change the marks until the day is finalised.',
  },
  'attendance.class.finalise': {
    text: 'Saves the marks and locks the day. Teachers cannot change it afterwards; only an administrator can correct it, and the correction is recorded.',
    info: true,
  },
  'attendance.class.take': { text: "Opens this class's attendance register for today." },
  'attendance.take': { text: "Opens the attendance register to mark today's attendance." },

  // Attendance: subject (course) register
  'attendance.mark.present': { text: 'Marks the student present.' },
  'attendance.mark.late': { text: 'Marks the student late. Late counts as attended.' },
  'attendance.mark.absent': { text: 'Marks the student absent.' },
  'attendance.mark.leave': { text: 'Marks the student on leave: an approved absence.' },
  'attendance.subject.save': {
    text: "Saves this lesson's marks; you can change them later. When this is the class teacher's lesson (or, failing that, the day's first lesson) it also saves the class's full-day attendance, and asks you to confirm first.",
    info: true,
  },

  // Attendance: staff
  'attendance.staff.check_in': { text: 'Records that you have arrived today, with the time.' },
  'attendance.staff.face_setup': {
    text: 'Takes a few photos of your face once, so you can check in with your face from now on.',
  },
  'attendance.staff.rescan': {
    text: 'Takes new photos of your face, replacing the old ones. Allowed once, when the Owner permits it.',
  },
  'attendance.staff.check_out': { text: 'Records the time you leave today.' },
  'attendance.staff.view_mine': { text: 'Opens your attendance: check-ins, check-outs and hours.' },
  'attendance.staff.start': { text: 'Starts the camera and location check for checking in.' },
  'attendance.staff.month': {
    text: "Shows every staff member's attendance and working hours for the chosen month.",
  },
  'attendance.staff.day': { text: 'Shows who checked in and out on the chosen date.' },
  'attendance.staff.record': {
    text: "Saves this person's attendance for that day, replacing what was there. Use it to mark someone absent, on leave or late, or to correct a day.",
  },

  // Students
  'students.tools': {
    text: 'Opens the import, export and bulk tools: add many people from a file, download lists, archive or restore several students at once.',
  },
  'students.enrol': {
    text: 'Opens the Student Store to add new students and pay for their enrolment.',
  },
  'students.export.students': { text: 'Downloads every student as an Excel file.' },
  'students.export.staff': { text: 'Downloads every staff member as an Excel file.' },
  'students.import': { text: 'Adds many students at once from a file.' },
  'staff.import': { text: 'Adds many staff members at once from a file.' },
  'students.import.check': {
    text: 'Checks the file and shows what would be added. Nothing is added yet.',
  },
  'students.import.add': { text: 'Adds everyone in the file who passed the check.' },
  'students.import.failed': {
    text: 'Saves the rows that were left out, each with its reason, to correct and upload again.',
  },
  'students.import.quotes': {
    text: 'Opens the quotes for the students who are waiting for payment.',
  },
  'students.import.passwords': {
    text: 'Downloads the new temporary passwords as a CSV file. They are shown only this once.',
    info: true,
  },
  'students.sign_in.email': {
    text: 'Emails the sign-in details to the parent, with a new temporary password.',
  },
  'students.sign_in.name': { text: 'Saves the corrected spelling of the student’s name.' },
  'students.sign_in.sheet': {
    text: 'Makes new temporary passwords for students who never chose their own, ready to print.',
  },
  'students.view_as': {
    text: 'Shows Edura the way this student sees it. Nothing changes for the student.',
  },
  'students.archive': {
    text: 'Stops the student signing in and takes them off class lists. Their results, fees and attendance are kept, and they can be restored.',
    info: true,
  },
  'students.open': { text: "Opens the student's page." },
  'students.save_profile': { text: "Saves the changes to this student's details." },
  'students.note.add': { text: "Adds this note to the student's record, with today's date." },
  'students.family.save': { text: 'Saves how this guardian is related to the student.' },
  'students.delete_unpaid': {
    text: "Deletes a student who was never paid for, with their account (and their guardian's, if they have no other child here). This cannot be undone.",
    info: true,
  },
  'students.quote.open': { text: 'Opens the quote this student is on, to see or pay it.' },
  'students.quote.create': {
    text: 'Makes a quote for the selected students, so their enrolment can be paid.',
  },
  'students.bulk.show_active': { text: 'Lists active students, to choose who to archive.' },
  'students.bulk.show_archived': { text: 'Lists archived students, to choose who to restore.' },
  'students.bulk.run': {
    text: 'Archives or restores the selected students. Archived students cannot sign in; their records are kept.',
    info: true,
  },

  // Fees and vouchers
  'fees.new': { text: 'Makes fee vouchers: choose the students, the charges and the due date.' },
  'fees.charge.add': { text: 'Adds another charge line, such as a lab or transport fee.' },
  'fees.charge.remove': { text: 'Removes this charge line from the voucher.' },
  'fees.create': {
    text: 'Creates one voucher for each chosen student, with these charges and due date.',
    info: true,
  },
  'fees.download': { text: 'Downloads the voucher as a PDF to print or send.' },
  'fees.download_selected': { text: 'Downloads the selected vouchers as PDF files.' },
  'fees.delete_selected': {
    text: 'Deletes the selected vouchers that have no payments or adjustments. This cannot be undone.',
    info: true,
  },
  'fees.delete': {
    text: 'Deletes this voucher. Only possible while it has no payments or adjustments. This cannot be undone.',
    info: true,
  },
  'fees.payment.record': {
    text: 'Records money received against this voucher and updates its balance. A recorded payment cannot be edited later.',
    info: true,
  },
  'fees.adjustment.apply': {
    text: 'Applies a scholarship, discount, waiver or extra charge to this voucher and updates its balance.',
  },
  'fees.pay_online': {
    text: "Opens the payment page of your organization's online payment provider to pay what is still due on this voucher.",
  },
  'fees.receipt.download': { text: 'Downloads this receipt as a PDF to print or share.' },
  'fees.sandbox.pay': {
    text: 'Test only: completes this payment as if the provider had accepted it. No real money moves.',
  },
  'fees.sandbox.decline': {
    text: 'Test only: ends this payment as if the provider had declined it. Nothing is charged.',
  },
  'fees.collect.student': {
    text: "Collects one amount from this student's family and spreads it over their oldest open vouchers.",
  },
  'fees.collect.preview': {
    text: 'Shows which vouchers the amount would pay and what would still be due. Nothing is recorded yet.',
  },
  'fees.collect.confirm': {
    text: 'Records the payment on those vouchers under one receipt. A recorded payment cannot be edited later.',
    info: true,
  },
  'fees.installments.split': {
    text: 'Splits this voucher into the installments shown. The original voucher is kept as the record; each installment becomes its own voucher.',
  },
  'fees.refund.send': {
    text: 'Sends this refund request for approval. Nothing is handed back until it is approved.',
  },
  'fees.receipts.open': { text: 'Opens your receipts and the history of what has been paid.' },
  'fees.sandbox.copy_address': {
    text: "Copies the payment provider's page address so you can open it in your phone's browser.",
  },
  'fees.collect.find': { text: 'Finds the voucher with this number, to record a payment.' },
  'fees.collect.open': { text: 'Opens the voucher to record a payment or see its history.' },

  // Dashboard
  'account.mfa.setup': {
    text: 'Turns on two-step verification for your account. Your role needs it to keep using Edura.',
  },
  'dashboard.continue_setup': { text: 'Opens the next setup step that is not done yet.' },
  'dashboard.homework': { text: 'Opens Homework to set work for your classes.' },
  'dashboard.continue_learning': { text: 'Opens your learning, where you left off.' },
  'dashboard.continue_lesson': { text: 'Opens the next lesson of this course.' },
  'dashboard.pathway': { text: 'Shows your learning pathway and what comes next.' },
  'dashboard.message_teacher': { text: "Opens Messages to write to your child's teachers." },
  'dashboard.open_menu': { text: 'Opens the menu with every screen your role can use.' },
  'dashboard.notifications': { text: 'Opens all your notifications.' },
  'dashboard.messages': { text: 'Opens your messages.' },
} as const satisfies Record<string, Hint>;

export type HintId = keyof typeof HINTS;

declare const hintBrand: unique symbol;
/** Hint text that came from this list (so a client component cannot be handed any string). */
export type HintText = string & { readonly [hintBrand]: true };

export const hint = (id: HintId) => HINTS[id].text as HintText;

/** Spread on a button or link: the hover bubble's text and the screen-reader description. */
export const hintAttrs = (text: HintText | undefined) =>
  text ? { 'data-hint': text, 'aria-description': text } : {};

export const hintProps = (id: HintId) => hintAttrs(hint(id));
