// GENERATED from frontend/web/lib/hints.ts by frontend/web/test/hints.test.ts. Do not edit by hand:
// change the web file, then run UPDATE_HINTS=1 corepack pnpm --filter web exec vitest run test/hints.test.ts

/// What each button does: shown on a long press (Tooltip) and by the ⓘ (InfoHint).
class Hints {
  Hints._();

  /// common.back
  static const commonBack = 'Goes back to the previous page. Nothing is changed.';

  /// common.cancel
  static const commonCancel = 'Leaves without saving anything you typed.';

  /// common.clear
  static const commonClear = 'Clears the search and filters so the whole list shows again.';

  /// common.close
  static const commonClose = 'Closes this window. Anything not saved is lost.';

  /// common.select_all
  static const commonSelectAll = 'Selects every item shown in the list.';

  /// common.change_date
  static const commonChangeDate = 'Picks a different date.';

  /// common.later
  static const commonLater = 'Closes this for now. You can do it later.';

  /// attendance.class.open
  static const attendanceClassOpen = 'Opens the attendance register of the chosen class for the chosen date.';

  /// attendance.all_present
  static const attendanceAllPresent =
      'Sets every student in the list to present. Nothing is saved until you press Save.';

  /// attendance.class.save
  static const attendanceClassSave =
      'Saves the marks. Guardians of students marked absent get a notification. You can still change the marks until the day is finalised.';

  /// attendance.class.finalise (with ⓘ)
  static const attendanceClassFinalise =
      'Saves the marks and locks the day. Teachers cannot change it afterwards; only an administrator can correct it, and the correction is recorded.';

  /// attendance.class.take
  static const attendanceClassTake = 'Opens this class\'s attendance register for today.';

  /// attendance.take
  static const attendanceTake = 'Opens the attendance register to mark today\'s attendance.';

  /// attendance.mark.present
  static const attendanceMarkPresent = 'Marks the student present.';

  /// attendance.mark.late
  static const attendanceMarkLate = 'Marks the student late. Late counts as attended.';

  /// attendance.mark.absent
  static const attendanceMarkAbsent = 'Marks the student absent.';

  /// attendance.mark.leave
  static const attendanceMarkLeave = 'Marks the student on leave: an approved absence.';

  /// attendance.subject.save (with ⓘ)
  static const attendanceSubjectSave =
      'Saves this lesson\'s marks; you can change them later. When this is the class teacher\'s lesson (or, failing that, the day\'s first lesson) it also saves the class\'s full-day attendance, and asks you to confirm first.';

  /// attendance.staff.check_in
  static const attendanceStaffCheckIn = 'Records that you have arrived today, with the time.';

  /// attendance.staff.face_setup
  static const attendanceStaffFaceSetup =
      'Takes a few photos of your face once, so you can check in with your face from now on.';

  /// attendance.staff.rescan
  static const attendanceStaffRescan =
      'Takes new photos of your face, replacing the old ones. Allowed once, when the Owner permits it.';

  /// attendance.staff.check_out
  static const attendanceStaffCheckOut = 'Records the time you leave today.';

  /// attendance.staff.view_mine
  static const attendanceStaffViewMine = 'Opens your attendance: check-ins, check-outs and hours.';

  /// attendance.staff.start
  static const attendanceStaffStart = 'Starts the camera and location check for checking in.';

  /// attendance.staff.month
  static const attendanceStaffMonth =
      'Shows every staff member\'s attendance and working hours for the chosen month.';

  /// attendance.staff.day
  static const attendanceStaffDay = 'Shows who checked in and out on the chosen date.';

  /// attendance.staff.record
  static const attendanceStaffRecord =
      'Saves this person\'s attendance for that day, replacing what was there. Use it to mark someone absent, on leave or late, or to correct a day.';

  /// students.tools
  static const studentsTools =
      'Opens the import, export and bulk tools: add many people from a file, download lists, archive or restore several students at once.';

  /// students.enrol
  static const studentsEnrol = 'Opens the Student Store to add new students and pay for their enrolment.';

  /// students.export.students
  static const studentsExportStudents = 'Downloads every student as an Excel file.';

  /// students.export.staff
  static const studentsExportStaff = 'Downloads every staff member as an Excel file.';

  /// students.import
  static const studentsImport = 'Adds many students at once from a file.';

  /// staff.import
  static const staffImport = 'Adds many staff members at once from a file.';

  /// students.import.check
  static const studentsImportCheck = 'Checks the file and shows what would be added. Nothing is added yet.';

  /// students.import.add
  static const studentsImportAdd = 'Adds everyone in the file who passed the check.';

  /// students.import.failed
  static const studentsImportFailed =
      'Saves the rows that were left out, each with its reason, to correct and upload again.';

  /// students.import.quotes
  static const studentsImportQuotes = 'Opens the quotes for the students who are waiting for payment.';

  /// students.import.passwords (with ⓘ)
  static const studentsImportPasswords =
      'Downloads the new temporary passwords as a CSV file. They are shown only this once.';

  /// students.sign_in.email
  static const studentsSignInEmail =
      'Emails the sign-in details to the parent, with a new temporary password.';

  /// students.sign_in.name
  static const studentsSignInName = 'Saves the corrected spelling of the student’s name.';

  /// students.sign_in.sheet
  static const studentsSignInSheet =
      'Makes new temporary passwords for students who never chose their own, ready to print.';

  /// students.view_as
  static const studentsViewAs = 'Shows Edura the way this student sees it. Nothing changes for the student.';

  /// students.archive (with ⓘ)
  static const studentsArchive =
      'Stops the student signing in and takes them off class lists. Their results, fees and attendance are kept, and they can be restored.';

  /// students.open
  static const studentsOpen = 'Opens the student\'s page.';

  /// students.save_profile
  static const studentsSaveProfile = 'Saves the changes to this student\'s details.';

  /// students.note.add
  static const studentsNoteAdd = 'Adds this note to the student\'s record, with today\'s date.';

  /// students.family.save
  static const studentsFamilySave = 'Saves how this guardian is related to the student.';

  /// students.delete_unpaid (with ⓘ)
  static const studentsDeleteUnpaid =
      'Deletes a student who was never paid for, with their account (and their guardian\'s, if they have no other child here). This cannot be undone.';

  /// students.quote.open
  static const studentsQuoteOpen = 'Opens the quote this student is on, to see or pay it.';

  /// students.quote.create
  static const studentsQuoteCreate =
      'Makes a quote for the selected students, so their enrolment can be paid.';

  /// students.bulk.show_active
  static const studentsBulkShowActive = 'Lists active students, to choose who to archive.';

  /// students.bulk.show_archived
  static const studentsBulkShowArchived = 'Lists archived students, to choose who to restore.';

  /// students.bulk.run (with ⓘ)
  static const studentsBulkRun =
      'Archives or restores the selected students. Archived students cannot sign in; their records are kept.';

  /// fees.new
  static const feesNew = 'Makes fee vouchers: choose the students, the charges and the due date.';

  /// fees.charge.add
  static const feesChargeAdd = 'Adds another charge line, such as a lab or transport fee.';

  /// fees.charge.remove
  static const feesChargeRemove = 'Removes this charge line from the voucher.';

  /// fees.create (with ⓘ)
  static const feesCreate = 'Creates one voucher for each chosen student, with these charges and due date.';

  /// fees.download
  static const feesDownload = 'Downloads the voucher as a PDF to print or send.';

  /// fees.download_selected
  static const feesDownloadSelected = 'Downloads the selected vouchers as PDF files.';

  /// fees.delete_selected (with ⓘ)
  static const feesDeleteSelected =
      'Deletes the selected vouchers that have no payments or adjustments. This cannot be undone.';

  /// fees.delete (with ⓘ)
  static const feesDelete =
      'Deletes this voucher. Only possible while it has no payments or adjustments. This cannot be undone.';

  /// fees.payment.record (with ⓘ)
  static const feesPaymentRecord =
      'Records money received against this voucher and updates its balance. A recorded payment cannot be edited later.';

  /// fees.adjustment.apply
  static const feesAdjustmentApply =
      'Applies a scholarship, discount, waiver or extra charge to this voucher and updates its balance.';

  /// fees.pay_online
  static const feesPayOnline =
      'Opens the payment page of your organization\'s online payment provider to pay what is still due on this voucher.';

  /// fees.receipt.download
  static const feesReceiptDownload = 'Downloads this receipt as a PDF to print or share.';

  /// fees.sandbox.pay
  static const feesSandboxPay =
      'Test only: completes this payment as if the provider had accepted it. No real money moves.';

  /// fees.sandbox.decline
  static const feesSandboxDecline =
      'Test only: ends this payment as if the provider had declined it. Nothing is charged.';

  /// fees.collect.student
  static const feesCollectStudent =
      'Collects one amount from this student\'s family and spreads it over their oldest open vouchers.';

  /// fees.collect.preview
  static const feesCollectPreview =
      'Shows which vouchers the amount would pay and what would still be due. Nothing is recorded yet.';

  /// fees.collect.confirm (with ⓘ)
  static const feesCollectConfirm =
      'Records the payment on those vouchers under one receipt. A recorded payment cannot be edited later.';

  /// fees.installments.split
  static const feesInstallmentsSplit =
      'Splits this voucher into the installments shown. The original voucher is kept as the record; each installment becomes its own voucher.';

  /// fees.refund.send
  static const feesRefundSend =
      'Sends this refund request for approval. Nothing is handed back until it is approved.';

  /// fees.receipts.open
  static const feesReceiptsOpen = 'Opens your receipts and the history of what has been paid.';

  /// fees.sandbox.copy_address
  static const feesSandboxCopyAddress =
      'Copies the payment provider\'s page address so you can open it in your phone\'s browser.';

  /// fees.collect.find
  static const feesCollectFind = 'Finds the voucher with this number, to record a payment.';

  /// fees.collect.open
  static const feesCollectOpen = 'Opens the voucher to record a payment or see its history.';

  /// account.mfa.setup
  static const accountMfaSetup =
      'Turns on two-step verification for your account. Your role needs it to keep using Edura.';

  /// dashboard.continue_setup
  static const dashboardContinueSetup = 'Opens the next setup step that is not done yet.';

  /// dashboard.homework
  static const dashboardHomework = 'Opens Homework to set work for your classes.';

  /// dashboard.continue_learning
  static const dashboardContinueLearning = 'Opens your learning, where you left off.';

  /// dashboard.continue_lesson
  static const dashboardContinueLesson = 'Opens the next lesson of this course.';

  /// dashboard.pathway
  static const dashboardPathway = 'Shows your learning pathway and what comes next.';

  /// dashboard.message_teacher
  static const dashboardMessageTeacher = 'Opens Messages to write to your child\'s teachers.';

  /// dashboard.open_menu
  static const dashboardOpenMenu = 'Opens the menu with every screen your role can use.';

  /// dashboard.notifications
  static const dashboardNotifications = 'Opens all your notifications.';

  /// dashboard.messages
  static const dashboardMessages = 'Opens your messages.';
}
