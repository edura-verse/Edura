/**
 * The ONLY place error codes are defined. Every API error is an `AppError` carrying one of these
 * codes; clients branch on `code`, never on `title`/`detail` text or on the HTTP status alone.
 *
 * Rules: codes are UPPER_SNAKE, prefixed by domain, stable once released (never renamed or reused;
 * retire by leaving the entry in place), and each maps to exactly one HTTP status.
 * docs/api-errors.md lists every code and a test keeps the two in sync.
 */
export const ERROR_CATALOG = {
  // ── Generic ──────────────────────────────────────────────────────────────
  BAD_REQUEST: { status: 400, title: 'The request is malformed' },
  VALIDATION_FAILED: { status: 400, title: 'The request body or parameters failed validation' },
  RESOURCE_NOT_FOUND: { status: 404, title: 'The resource was not found' },
  METHOD_NOT_ALLOWED: { status: 405, title: 'The HTTP method is not allowed for this resource' },
  RESOURCE_CONFLICT: { status: 409, title: 'The request conflicts with the current state' },
  PAYLOAD_TOO_LARGE: { status: 413, title: 'The request body is too large' },
  UNSUPPORTED_MEDIA_TYPE: { status: 415, title: 'The content type is not supported' },
  RATE_LIMITED: { status: 429, title: 'Too many requests; try again later' },
  ORIGIN_NOT_ALLOWED: { status: 403, title: 'The request origin is not allowed' },
  INTERNAL_ERROR: { status: 500, title: 'An unexpected error occurred' },
  SERVICE_NOT_READY: { status: 503, title: 'The service is not ready' },
  SERVICE_UNAVAILABLE: { status: 503, title: 'The service is temporarily unavailable' },

  // ── Authentication ───────────────────────────────────────────────────────
  AUTH_UNAUTHENTICATED: { status: 401, title: 'A valid session is required' },
  AUTH_INVALID_CREDENTIALS: { status: 401, title: 'The credentials are invalid' },
  AUTH_WRONG_SIGN_IN_DOOR: {
    status: 403,
    title: 'This account signs in through a different door',
  },
  AUTH_MFA_CODE_REQUIRED: {
    status: 401,
    title: 'A one-time or recovery code is required to sign in',
  },
  AUTH_MFA_INVALID_CODE: { status: 401, title: 'The one-time code is invalid or already used' },
  AUTH_MFA_VERIFICATION_REQUIRED: {
    status: 403,
    title: 'Multi-factor authentication must be completed before this action',
  },
  AUTH_MFA_ALREADY_ENABLED: {
    status: 409,
    title: 'Multi-factor authentication is already enabled',
  },
  AUTH_MFA_NOT_STARTED: { status: 409, title: 'Multi-factor enrolment has not been started' },

  AUTH_PASSWORD_CHANGE_REQUIRED: {
    status: 403,
    title: 'The temporary password must be changed before using the application',
  },
  AUTH_CURRENT_PASSWORD_INCORRECT: { status: 400, title: 'The current password is incorrect' },
  AUTH_EMAIL_VERIFICATION_REQUIRED: {
    status: 403,
    title: 'Confirm your email address before using the application',
  },
  AUTH_PHONE_VERIFICATION_REQUIRED: {
    status: 403,
    title: 'Confirm your phone number before using the application',
  },
  AUTH_EMAIL_CODE_INCORRECT: { status: 400, title: 'The code is wrong or has expired' },
  EMAIL_NOT_CONFIGURED: { status: 503, title: 'Email is not set up on this server' },
  EMAIL_NOT_SENT: { status: 503, title: 'The email could not be sent. Try again in a few minutes' },
  WHATSAPP_NOT_CONFIGURED: { status: 503, title: 'WhatsApp codes are not set up on this server' },
  WHATSAPP_NOT_SENT: {
    status: 503,
    title: 'The WhatsApp message could not be sent. Try again in a few minutes',
  },
  WHATSAPP_NUMBER_NOT_FOUND: { status: 400, title: 'That number is not on WhatsApp' },
  AUTH_PHONE_CODE_INCORRECT: { status: 400, title: 'That code is wrong or has expired' },
  AUTH_CONTACT_LOCKED: {
    status: 409,
    title: 'Your school added this. Ask the Super Admin to change it.',
  },
  MCP_CONNECTION_LIMIT: {
    status: 409,
    title: 'You already have 5 AI app connections; remove one first',
  },

  // ── People ───────────────────────────────────────────────────────────────
  PEOPLE_USERNAME_TAKEN: {
    status: 409,
    title: 'That username is already used in this institution',
  },
  PEOPLE_ACCOUNT_SHARED: {
    status: 409,
    title:
      'This person also belongs to another institute, so their sign-in email cannot be changed here',
  },
  PEOPLE_EMAIL_IN_USE: {
    status: 409,
    title: 'That email address already belongs to another account',
  },
  PEOPLE_NO_GUARDIAN_EMAIL: {
    status: 409,
    title: 'No parent of this student has an email address',
  },
  LETTER_TEMPLATE_INVALID: {
    status: 400,
    title: 'The letter template uses an unknown placeholder',
  },
  // os-s3: HR, leave and appraisals
  HR_EXITED_USE_REHIRE: {
    status: 409,
    title: 'This person has left; rehire them to bring them back',
  },
  HR_EXIT_ALREADY_STARTED: { status: 409, title: 'An exit is already in progress for this person' },
  HR_EXIT_NOT_STARTED: { status: 409, title: 'No exit has been started for this person' },
  HR_EXIT_NOT_DUE: { status: 409, title: 'The last working day has not come yet' },
  HR_CLEARANCE_INCOMPLETE: {
    status: 409,
    title: 'Every clearance item must be cleared or waived first',
  },
  HR_NOT_REHIREABLE: { status: 409, title: 'Only someone who has left can be rehired' },
  LEAVE_INSUFFICIENT_BALANCE: { status: 409, title: 'Not enough leave balance for these days' },
  LEAVE_OVERLAP: { status: 409, title: 'Leave is already booked on one of these days' },
  LEAVE_NO_WORKING_DAYS: { status: 400, title: 'Those dates contain no working days' },
  LEAVE_DOCUMENT_REQUIRED: {
    status: 400,
    title: 'A supporting document is needed for leave this long',
  },
  LEAVE_NOT_PENDING: {
    status: 409,
    title: 'This leave application has already been decided or cancelled',
  },
  LEAVE_OWN_REQUEST: { status: 403, title: 'You cannot decide your own leave' },
  LEAVE_CANNOT_CANCEL: {
    status: 409,
    title: 'This leave has already started and can only be cancelled by an approver',
  },
  APPRAISAL_CYCLE_STATE: {
    status: 409,
    title: 'The appraisal cycle is not in the right state for that',
  },
  APPRAISAL_LOCKED: {
    status: 409,
    title: 'This appraisal belongs to a closed cycle and cannot change',
  },
  APPRAISAL_WEIGHTS: { status: 400, title: 'Criteria weights must add up to exactly 100%' },
  APPRAISAL_INCOMPLETE: { status: 400, title: 'Rate every criterion before submitting' },

  // ── Courses, attendance, assessments, fees ───────────────────────────────
  STUDENT_NOT_ACTIVE: {
    status: 409,
    title: 'The student is not active yet (payment for the student is pending)',
  },
  COURSE_TEACHER_INVALID: { status: 400, title: 'The chosen person is not a teacher here' },
  ATTENDANCE_DATE_IN_FUTURE: {
    status: 400,
    title: 'Attendance cannot be marked for a future date',
  },
  ASSESSMENT_PUBLISHED: { status: 409, title: 'Published results can no longer be changed' },
  ASSESSMENT_HAS_ATTEMPTS: {
    status: 409,
    title: 'Students have attempted this quiz, so it cannot be deleted',
  },
  ASSESSMENT_IN_LESSON: {
    status: 409,
    title: 'A lesson uses this assessment; take it out of the lesson first',
  },
  RESULT_MARKS_EXCEED_TOTAL: { status: 400, title: 'Marks cannot be more than the total marks' },
  FEE_OVERPAYMENT: { status: 409, title: 'The payment is more than the amount still owed' },
  VOUCHER_HAS_RECORDS: {
    status: 409,
    title: 'Payments or adjustments are recorded on this voucher, so it cannot be deleted',
  },

  STORAGE_NOT_CONFIGURED: { status: 503, title: 'File storage is not set up yet' },

  CONTENT_HAS_PROGRESS: {
    status: 409,
    title: 'Students have already worked on this, so it cannot be deleted',
  },
  PATHWAY_NOT_ELIGIBLE: { status: 409, title: 'The pathway is not finished yet' },

  // ── Play & Learn games ───────────────────────────────────────────────────
  GAMES_OLD_FILE_FORMAT: {
    status: 415,
    title: 'Old .doc and .ppt files cannot be read; save the file as .docx or .pptx',
  },
  GAMES_NO_TEXT: {
    status: 422,
    title: 'No text could be read from the file (a scanned document has only pictures of pages)',
  },
  GAMES_LOCKED: { status: 409, title: 'This level or quiz is not open yet' },
  GAMES_NOT_PLAYABLE: {
    status: 409,
    title: 'This level does not have enough questions for that game',
  },
  GAMES_ROUND_ANSWERED: { status: 409, title: 'That round has already been answered' },
  GAMES_CLASS_NOT_ENABLED: {
    status: 409,
    title: 'Play & Learn is not switched on for this course’s class',
  },

  // ── Online quizzes ───────────────────────────────────────────────────────
  QUIZ_NOT_A_QUIZ: {
    status: 400,
    title: 'Only an assessment of kind quiz or test can have a quiz',
  },
  QUIZ_INVALID: { status: 400, title: 'The quiz is not ready to open to students' },
  QUIZ_NOT_LIVE: { status: 409, title: 'The quiz is not open to students' },
  QUIZ_NOT_OPEN: { status: 409, title: 'The quiz is outside its opening and closing times' },
  QUIZ_NO_ATTEMPTS_LEFT: { status: 409, title: 'No attempts are left on this quiz' },
  QUIZ_HAS_ATTEMPTS: {
    status: 409,
    title: 'Questions cannot change once students have attempted the quiz',
  },
  QUIZ_ATTEMPT_CLOSED: {
    status: 409,
    title: 'This attempt has ended and no longer accepts answers',
  },
  QUIZ_ATTEMPTS_OPEN: { status: 409, title: 'Some attempts are still in progress' },
  QUIZ_PENDING_REVIEW: {
    status: 409,
    title: 'Some answers still need to be marked before results can be published',
  },

  // ── Academics ────────────────────────────────────────────────────────────
  ACADEMICS_NO_CURRENT_SESSION: {
    status: 409,
    title: 'Set a current academic session before doing this',
  },
  ACADEMICS_CLASS_FULL: { status: 409, title: 'The class has reached its capacity' },
  ACADEMICS_CLASS_HAS_STUDENTS: { status: 409, title: 'The class has (or had) students' },
  ACADEMICS_CLASS_IN_USE: { status: 409, title: 'Records already use this class' },
  ACADEMICS_ROLL_NO_TAKEN: { status: 409, title: 'That roll no. is already used in this class' },
  ACADEMICS_DATES_REVERSED: { status: 400, title: 'The end date must be after the start date' },
  ACADEMICS_TERM_OUTSIDE_SESSION: {
    status: 400,
    title: 'Term dates must fall within the session',
  },
  ACADEMICS_SESSION_EXCLUDES_TERMS: {
    status: 400,
    title: 'The session dates would leave one of its terms outside',
  },
  ACADEMICS_SESSION_IS_CURRENT: {
    status: 409,
    title: 'Make another session current before deleting this one',
  },
  ACADEMICS_PERIOD_IN_USE: { status: 409, title: 'Records already use this session or term' },
  HOMEWORK_ALREADY_GRADED: {
    status: 409,
    title: 'This homework has already been marked, so it can no longer be changed',
  },
  ACADEMICS_ALREADY_ENROLLED: {
    status: 409,
    title: 'The student already has a class in that academic year',
  },
  ACADEMICS_WRONG_YEAR: {
    status: 409,
    title: 'That class belongs to a different academic year',
  },
  ACADEMICS_PERIOD_OVERLAP: { status: 409, title: 'That period overlaps another period' },
  TIMETABLE_CLASS_CONFLICT: { status: 409, title: 'The class already has a lesson in that slot' },
  TIMETABLE_TEACHER_CONFLICT: {
    status: 409,
    title: 'The teacher is already teaching another class in that slot',
  },
  TIMETABLE_ROOM_CONFLICT: {
    status: 409,
    title: 'The room is already used by another class in that slot',
  },
  TIMETABLE_BREAK_PERIOD: { status: 400, title: 'Lessons cannot be placed in a break period' },
  // os-s7: timetable generator
  TIMETABLE_NOT_WORKING_DAY: {
    status: 400,
    title: 'That day is not a working day of the institute',
  },
  TIMETABLE_ROOM_TOO_SMALL: {
    status: 409,
    title: 'The room has fewer seats than the class has students',
  },
  TIMETABLE_NOTHING_TO_GENERATE: {
    status: 400,
    title: 'No class has subjects with periods per week to schedule',
  },
  TIMETABLE_VERSION_LOCKED: {
    status: 409,
    title: 'Only a draft timetable version can be changed',
  },
  TIMETABLE_GENERATION_BUSY: {
    status: 409,
    title: 'A timetable is already being generated for that campus',
  },
  TIMETABLE_PUBLISH_BLOCKED: {
    status: 409,
    title: 'The version clashes with live lessons or breaks a rule, so it cannot be published',
  },
  ATTENDANCE_FINALIZED: {
    status: 409,
    title: 'Attendance for that day is finalised; only an administrator can correct it',
  },
  STUDENT_NOT_IN_CLASS: { status: 409, title: 'The student is not enrolled in that class' },
  // Face check-in (spec 2026-12-05).
  FACE_NOT_ENROLLED: { status: 409, title: 'Set up face check-in before checking in' },
  FACE_ALREADY_ENROLLED: {
    status: 409,
    title: 'A face is already on file; ask the Owner to allow a re-scan',
  },
  FACE_NOT_FOUND: { status: 422, title: 'Exactly one clear face must be visible in every photo' },
  FACE_NOT_MATCHED: { status: 403, title: 'The face does not match the one on file' },
  LIVENESS_FAILED: { status: 403, title: 'The head turns did not follow the instructions' },
  LOCATION_OUTSIDE_SCHOOL: { status: 403, title: 'You are not on campus' },
  LOCATION_TOO_IMPRECISE: { status: 422, title: 'Your location is not precise enough' },
  SCHOOL_WIFI_REQUIRED: { status: 403, title: 'Check in on the campus Wi-Fi' },
  FACE_CHECK_IN_REQUIRED: {
    status: 409,
    title: 'This organization checks staff in with face and location',
  },
  CHECK_IN_CHALLENGE_INVALID: { status: 409, title: 'The check-in expired; start again' },
  FACE_ENGINE_UNAVAILABLE: { status: 503, title: 'Face check-in is not available right now' },

  // ── Finance and results ──────────────────────────────────────────────────
  FEE_ADJUSTMENT_EXCEEDS: {
    status: 409,
    title: 'The adjustment would take the voucher below zero or below what was already paid',
  },
  // os-s2: fees and collections
  FEE_REFUND_EXCEEDS: {
    status: 409,
    title: 'The refund is more than was received and not yet refunded for this voucher',
  },
  FEE_REQUEST_NOT_PENDING: { status: 409, title: 'That request was already decided' },
  FEE_VOUCHER_SPLIT: {
    status: 409,
    title: 'This voucher cannot be split into installments',
  },
  FEE_HEAD_NAME_TAKEN: { status: 409, title: 'A fee head with that name already exists' },
  PAYMENT_GATEWAY_NOT_AVAILABLE: {
    status: 409,
    title: 'Online payment is not available for this organization',
  },
  PAYMENT_WEBHOOK_REJECTED: {
    status: 401,
    title: 'The payment provider notification could not be verified',
  },
  RESULTS_LOCKED: { status: 409, title: 'Marks can only be changed while the exam is a draft' },
  RESULTS_INVALID_TRANSITION: {
    status: 409,
    title: 'That change is not allowed from the exam’s current status',
  },
  RESULTS_INCOMPLETE: {
    status: 409,
    title: 'Every subject needs marks for every student before the exam can move on',
  },
  RESULTS_NOT_YOUR_SUBJECT: { status: 403, title: 'You do not teach that subject in this class' },
  PAPER_LOCKED: {
    status: 409,
    title: 'The exam paper is submitted; it can be changed only after it is returned',
  },
  PAPER_EMPTY: { status: 409, title: 'Add at least one question before submitting the paper' },
  // ── AI teacher suite (os-s9) ──────────────────────────────────────────────
  AI_UNAVAILABLE: {
    status: 503,
    title: 'The AI service is not available right now; nothing was saved',
  },
  AI_QUOTA_EXCEEDED: {
    status: 429,
    title: 'The AI allowance for this period is used; nothing was saved',
  },
  AI_BAD_OUTPUT: {
    status: 503,
    title: 'The AI answered in a form that could not be used; nothing was saved',
  },
  AI_DISABLED: { status: 403, title: 'AI tools are switched off for you in AI Settings' },
  AI_NOT_READY: { status: 409, title: 'That generation is still being written or has failed' },
  AI_PDF_NO_TEXT: { status: 422, title: 'No text could be read from that PDF' },

  // ── Library, requisitions, incidents, plans ──────────────────────────────
  LIBRARY_NO_COPIES: { status: 409, title: 'No copy of that book is available' },
  LIBRARY_ALREADY_RETURNED: { status: 409, title: 'That loan has already been returned' },
  LIBRARY_COPIES_IN_USE: { status: 409, title: 'More copies are on loan than the new total' },
  REQUISITION_INVALID_TRANSITION: {
    status: 409,
    title: 'That change is not allowed from the requisition’s current status',
  },
  // os-s8: inventory and assets
  INVENTORY_INSUFFICIENT_STOCK: { status: 409, title: 'There is not enough stock for that' },
  INVENTORY_WRONG_ITEM_KIND: {
    status: 409,
    title: 'That works on counted stock only; assets are tracked one by one',
  },
  INVENTORY_ARCHIVED: { status: 409, title: 'That item, place or supplier is archived' },
  INVENTORY_NEGATIVE_STOCK_IN_USE: {
    status: 409,
    title: 'Some stock is already below zero; correct it before turning negative stock off',
  },
  INVENTORY_PO_INVALID_TRANSITION: {
    status: 409,
    title: 'That change is not allowed from the purchase order’s current status',
  },
  INVENTORY_RECEIPT_EXCEEDS_ORDER: {
    status: 409,
    title: 'More was received than is still outstanding on the purchase order',
  },
  INVENTORY_ASSET_INVALID_TRANSITION: {
    status: 409,
    title: 'That change is not allowed from the asset’s current status',
  },
  INVENTORY_ASSET_NOT_ASSIGNED: { status: 409, title: 'The asset is not assigned to anyone' },
  INVENTORY_WRITE_OFF_NOT_PENDING: {
    status: 409,
    title: 'That write-off has already been decided',
  },
  INVENTORY_LINE_NEEDS_ITEM: {
    status: 409,
    title: 'Every line needs an item from the catalog before a purchase order can be made',
  },
  PLAN_FEATURE_NOT_INCLUDED: { status: 403, title: 'Your plan does not include this feature' },
  PLAN_CAMPUS_LIMIT: {
    status: 409,
    title: 'Your plan allows fewer campuses; archive a campus or choose a bigger plan',
  },
  PLAN_STUDENT_LIMIT: {
    status: 409,
    title: 'Your plan allows fewer students; archive students or ask for a bigger plan',
  },
  PLAN_TEACHER_LIMIT: {
    status: 409,
    title: 'Your plan allows fewer teachers; archive teachers or ask for a bigger plan',
  },
  PLAN_INSTITUTE_LIMIT: {
    status: 409,
    title: 'Only the Enterprise plan has more than one institute in an organization',
  },
  INTEGRATION_LIMIT: {
    status: 409,
    title: 'The organization already has the most API keys or webhooks allowed',
  },
  WEBHOOK_URL_NOT_ALLOWED: { status: 400, title: 'The webhook address is not allowed' },

  // ── Live meetings ────────────────────────────────────────────────────────
  MEETING_NOT_LIVE: { status: 409, title: 'The meeting has not started or has already ended' },
  MEETING_BANNED: { status: 403, title: 'The teacher has removed you from this meeting' },
  // os-s6: communication hub
  COMMS_TEMPLATE_INVALID: { status: 400, title: 'The message template is not valid' }, // os-s6
  COMMS_NO_RECIPIENTS: { status: 400, title: 'The audience has nobody in it' }, // os-s6
  COMMS_CHANNEL_NOT_READY: { status: 409, title: 'A chosen channel is not set up and switched on' }, // os-s6
  COMMS_SANDBOX_REFUSED: {
    status: 403,
    title: 'Test mode cannot be used on the live service',
  }, // os-s6
  COMMS_CAMPAIGN_STATE: {
    status: 409,
    title: 'That change is not allowed from the campaign’s current status',
  }, // os-s6
  MEETING_LOCKED: { status: 403, title: 'The teacher has locked this meeting' },
  MEETING_NOT_IN_ROOM: { status: 409, title: 'Join the meeting before doing this' },
  MEETING_SCREEN_BUSY: { status: 409, title: 'Someone else is already sharing their screen' },
  MEETING_NO_STUDENTS: { status: 400, title: 'Choose at least one student for the meeting' },
  MEETING_VIDEO_NOT_CONFIGURED: {
    status: 503,
    title: 'Video is not set up for Edura yet; the whiteboard and chat still work',
  },
  RECORDING_NOT_CONFIGURED: { status: 503, title: 'Recording is not set up for Edura yet' },
  RECORDING_BUSY: { status: 409, title: 'This meeting is already being recorded' },
  RECORDING_NOT_RUNNING: { status: 409, title: 'Nothing is being recorded right now' },
  RECORDING_NOT_READY: { status: 409, title: 'This recording is still being made' },
  RECORDING_EXPIRED: { status: 410, title: 'This recording was deleted after 72 hours' },

  // ── Admissions (os-s5) ───────────────────────────────────────────────────
  ADMISSIONS_NOT_APPROVED: { status: 409, title: 'Only an approved enquiry can be enrolled' },
  ADMISSIONS_ALREADY_ENROLLED: { status: 409, title: 'This enquiry has already been enrolled' },
  ADMISSIONS_CLOSED: {
    status: 409,
    title: 'This enquiry is enrolled or merged and can no longer be changed',
  },
  ADMISSIONS_DECISION_PENDING: {
    status: 409,
    title: 'A decision on this enquiry is already waiting for approval',
  },
  ADMISSIONS_REOPEN_REQUIRED: {
    status: 409,
    title: 'This enquiry has a decision; confirm that moving it back cancels the decision',
  },
  ADMISSIONS_STAGE_IN_USE: {
    status: 409,
    title: 'Enquiries are in this stage, or it is the last one of its kind',
  },
  ADMISSIONS_BOT_CHECK_FAILED: { status: 400, title: 'The security check was not passed' },

  // ── Organizations ────────────────────────────────────────────────────────
  ORG_SUPER_ADMIN_ONLY: {
    status: 403,
    title: 'Only a Super Admin of the organization can do this',
  },
  ORG_LAST_SUPER_ADMIN: {
    status: 409,
    title: 'An organization must keep at least one Super Admin',
  },
  ORG_DEFAULT_PAYMENT_IN_USE: {
    status: 409,
    title: 'Make another payment entry the default before deleting this one',
  },

  // ── Approvals and background jobs (os-s1) ────────────────────────────────
  APPROVAL_KIND_UNKNOWN: { status: 400, title: 'That kind of approval does not exist' }, // os-s1
  APPROVAL_DISABLED: { status: 409, title: 'Approval is switched off for this kind of request' }, // os-s1
  APPROVAL_ALREADY_PENDING: {
    status: 409,
    title: 'This item is already waiting for approval',
  }, // os-s1
  APPROVAL_NOT_PENDING: { status: 409, title: 'This request has already been decided' }, // os-s1
  APPROVAL_OWN_REQUEST: { status: 403, title: 'Nobody can approve their own request' }, // os-s1
  APPROVAL_NOT_ELIGIBLE: {
    status: 403,
    title: 'You are not an approver for the current step of this request',
  }, // os-s1
  APPROVAL_SAME_APPROVER: {
    status: 403,
    title: 'Each step needs a different approver; you already approved an earlier step',
  }, // os-s1
  JOB_KIND_UNKNOWN: { status: 400, title: 'That kind of background task is not registered' }, // os-s1
  PROVIDER_SECRETS_NOT_CONFIGURED: {
    status: 503,
    title: 'Provider credentials cannot be stored: the server has no secrets key',
  }, // os-s1
  WEBHOOK_SIGNATURE_INVALID: { status: 401, title: 'The webhook signature is not valid' }, // os-s1
  WEBHOOK_TOO_OLD: { status: 400, title: 'The webhook is outside the allowed time window' }, // os-s1
  // ── Payroll (os-s4) ──────────────────────────────────────────────────────
  PAYROLL_RUN_EXISTS: {
    status: 409,
    title: 'This campus already has a payroll run for that month',
  },
  PAYROLL_RUN_NOT_DRAFT: { status: 409, title: 'Only a draft payroll run can be changed' },
  PAYROLL_RUN_LOCKED: {
    status: 409,
    title: 'An approved payroll run is locked; correct it with an adjustment run',
  },
  PAYROLL_RUN_INVALID_TRANSITION: {
    status: 409,
    title: 'That change is not allowed from the payroll run’s current status',
  },
  PAYROLL_RUN_EMPTY: { status: 409, title: 'The payroll run has no payslips' },
  PAYROLL_NEGATIVE_NET: {
    status: 409,
    title: 'A payslip has a negative net pay; fix it before submitting the run',
  },
  PAYROLL_NOT_APPROVED: { status: 409, title: 'Only an approved payroll run can be paid' },
  PAYROLL_ALREADY_PAID: { status: 409, title: 'That payslip has already been paid' },
  PAYROLL_STALE_RUN: {
    status: 409,
    title: 'Loans or pay changed since this run was calculated; recalculate it',
  },
  PAYROLL_ADJUSTMENT_TARGET: {
    status: 409,
    title: 'Only an approved or paid payroll run can be corrected by an adjustment run',
  },
  PAYROLL_LOAN_STATE: {
    status: 409,
    title: 'That change is not possible for the loan as it stands',
  },
  PAYROLL_NOT_CONFIGURED: {
    status: 409,
    title: 'Approvals are not available yet, so a payroll run cannot be submitted',
  },
  // os-s10: head office
  ORG_SHARED_KIND_UNAVAILABLE: {
    status: 409,
    title: 'This kind of shared item cannot be copied into an institute on this installation',
  },
  FRANCHISE_NO_AGREEMENT: {
    status: 409,
    title: 'This institute has no active franchise agreement',
  },
  FRANCHISE_INVOICE_EXISTS: {
    status: 409,
    title: 'An invoice for this institute and month already exists',
  },
  FRANCHISE_OVERPAYMENT: {
    status: 409,
    title: 'The payment is more than the invoice still owes',
  },
  FRANCHISE_INVOICE_VOID: { status: 409, title: 'This invoice has been voided' },
  FRANCHISE_HAS_PAYMENTS: {
    status: 409,
    title: 'An invoice with payments cannot be voided; record a credit adjustment instead',
  },
  REPORT_UNKNOWN: { status: 404, title: 'There is no such report' },
  REPORT_TOO_LARGE: {
    status: 409,
    title: 'The report has too many rows to export; narrow the date range or the campus',
  },
  REPORT_RECIPIENT_NOT_ALLOWED: {
    status: 400,
    title: 'Every recipient must be staff who may open this report',
  },

  // ── Sign-up ──────────────────────────────────────────────────────────────
  SIGNUP_CODE_UNAVAILABLE: { status: 409, title: 'That organization code is not available' },

  // ── Tenancy ──────────────────────────────────────────────────────────────
  TENANT_NOT_A_MEMBER: { status: 403, title: 'The user is not a member of that institution' },
  TENANT_NOT_SELECTED: { status: 403, title: 'Select an institution before using this resource' },
  TENANT_MISMATCH: { status: 403, title: 'The requested institution does not match the session' },
  CAMPUS_NOT_SELECTED: { status: 403, title: 'Choose a campus before doing this' },
  CAMPUS_NOT_ALLOWED: { status: 403, title: 'You do not have access to that campus' },
  CAMPUS_CODE_TAKEN: { status: 409, title: 'Another campus already uses this code' },
  CAMPUS_LAST_ACTIVE: {
    status: 409,
    title: 'An organization must keep at least one active campus',
  },
  CAMPUS_ARCHIVED: { status: 409, title: 'The campus is archived' },
  QUOTE_LOCKED: { status: 409, title: 'This quote is approved and can no longer be changed' },
  QUOTE_EMPTY: { status: 409, title: 'A quote needs at least one student' },
  TRIAL_NOT_AVAILABLE: {
    status: 409,
    title: 'The free trial has ended or has no places left',
  },
  CAMPUS_SHARED_OWNER_ONLY: {
    status: 403,
    title: 'Only the owner can add a record shared by all campuses',
  },
  CAMPUS_KEY_CLASH: {
    status: 409,
    title: 'That name or code is already used in this campus or by a record shared by all campuses',
  },

  // ── Authorization ────────────────────────────────────────────────────────
  AUTHZ_PERMISSION_DENIED: {
    status: 403,
    title: 'You do not have permission to perform this action',
  },
  AUTHZ_ROUTE_UNDECLARED: {
    status: 403,
    title: 'The route has no access declaration (denied by default)',
  },
  ROLE_UNKNOWN_PERMISSION: {
    status: 400,
    title: 'The role references a permission that does not exist',
  },
  ROLE_GRANT_EXCEEDS_HELD: {
    status: 403,
    title: 'A role cannot grant permissions the actor does not hold',
  },
  // Public sign-up: one answer for a taken email or school code, so it never tells whether an
  // email has an Edura account.
  SIGNUP_UNAVAILABLE: {
    status: 409,
    title: 'That email address or organization code cannot be used to sign up',
  },
  // Own domains (Branding tab): off until Edura's own domain is connected; one verified owner each.
  CUSTOM_DOMAIN_UNAVAILABLE: {
    status: 409,
    title: 'Own domains are not switched on yet',
  },
  DOMAIN_TAKEN: {
    status: 409,
    title: 'That domain is already connected to another organization',
  },
} as const satisfies Record<string, { status: number; title: string }>;

export type ErrorCode = keyof typeof ERROR_CATALOG;

/** Google's standard error codes (google.rpc.Code, AIP-193). Sent beside `code` as `canonicalCode`. */
export type CanonicalCode =
  | 'CANCELLED'
  | 'UNKNOWN'
  | 'INVALID_ARGUMENT'
  | 'DEADLINE_EXCEEDED'
  | 'NOT_FOUND'
  | 'ALREADY_EXISTS'
  | 'PERMISSION_DENIED'
  | 'RESOURCE_EXHAUSTED'
  | 'FAILED_PRECONDITION'
  | 'ABORTED'
  | 'OUT_OF_RANGE'
  | 'UNIMPLEMENTED'
  | 'INTERNAL'
  | 'UNAVAILABLE'
  | 'DATA_LOSS'
  | 'UNAUTHENTICATED';

/** By HTTP status. Our 409s are mostly "not in the right state", which Google calls FAILED_PRECONDITION. */
const CANONICAL_BY_STATUS: Record<number, CanonicalCode> = {
  400: 'INVALID_ARGUMENT',
  401: 'UNAUTHENTICATED',
  403: 'PERMISSION_DENIED',
  404: 'NOT_FOUND',
  405: 'UNIMPLEMENTED',
  409: 'FAILED_PRECONDITION',
  413: 'INVALID_ARGUMENT',
  415: 'INVALID_ARGUMENT',
  422: 'INVALID_ARGUMENT',
  429: 'RESOURCE_EXHAUSTED',
  500: 'INTERNAL',
  503: 'UNAVAILABLE',
};

/** Codes whose Google meaning differs from what their HTTP status suggests. */
const CANONICAL_OVERRIDES: Partial<Record<ErrorCode, CanonicalCode>> = {
  AUTH_MFA_ALREADY_ENABLED: 'ALREADY_EXISTS',
  PEOPLE_USERNAME_TAKEN: 'ALREADY_EXISTS',
  PEOPLE_ACCOUNT_SHARED: 'FAILED_PRECONDITION',
  PEOPLE_EMAIL_IN_USE: 'ALREADY_EXISTS',
  ACADEMICS_ROLL_NO_TAKEN: 'ALREADY_EXISTS',
  ACADEMICS_SESSION_IS_CURRENT: 'FAILED_PRECONDITION',
  ACADEMICS_PERIOD_IN_USE: 'FAILED_PRECONDITION',
  TRIAL_NOT_AVAILABLE: 'FAILED_PRECONDITION',
  PEOPLE_NO_GUARDIAN_EMAIL: 'FAILED_PRECONDITION',
  ACADEMICS_ALREADY_ENROLLED: 'ALREADY_EXISTS',
  FACE_ALREADY_ENROLLED: 'ALREADY_EXISTS',
  CAMPUS_CODE_TAKEN: 'ALREADY_EXISTS',
  CAMPUS_KEY_CLASH: 'ALREADY_EXISTS',
  FEE_HEAD_NAME_TAKEN: 'ALREADY_EXISTS', // os-s2
  MCP_CONNECTION_LIMIT: 'RESOURCE_EXHAUSTED',
  QUIZ_NO_ATTEMPTS_LEFT: 'RESOURCE_EXHAUSTED',
  PLAN_CAMPUS_LIMIT: 'RESOURCE_EXHAUSTED',
  PLAN_STUDENT_LIMIT: 'RESOURCE_EXHAUSTED',
  PLAN_TEACHER_LIMIT: 'RESOURCE_EXHAUSTED',
  PLAN_INSTITUTE_LIMIT: 'RESOURCE_EXHAUSTED',
  AUTH_PASSWORD_CHANGE_REQUIRED: 'FAILED_PRECONDITION',
  AUTH_EMAIL_VERIFICATION_REQUIRED: 'FAILED_PRECONDITION',
  AUTH_PHONE_VERIFICATION_REQUIRED: 'FAILED_PRECONDITION',
  EMAIL_NOT_CONFIGURED: 'FAILED_PRECONDITION',
  EMAIL_NOT_SENT: 'UNAVAILABLE',
  WHATSAPP_NOT_CONFIGURED: 'FAILED_PRECONDITION',
  WHATSAPP_NOT_SENT: 'UNAVAILABLE',
  WHATSAPP_NUMBER_NOT_FOUND: 'INVALID_ARGUMENT',
  AUTH_PHONE_CODE_INCORRECT: 'INVALID_ARGUMENT',
  AUTH_CONTACT_LOCKED: 'FAILED_PRECONDITION',
  TENANT_NOT_SELECTED: 'FAILED_PRECONDITION',
  CAMPUS_NOT_SELECTED: 'FAILED_PRECONDITION',
  STORAGE_NOT_CONFIGURED: 'FAILED_PRECONDITION',
  RECORDING_EXPIRED: 'NOT_FOUND',
  PAYROLL_RUN_EXISTS: 'ALREADY_EXISTS', // os-s4
  PAYROLL_ALREADY_PAID: 'ALREADY_EXISTS', // os-s4
  DOMAIN_TAKEN: 'ALREADY_EXISTS',
};

export const canonicalCode = (code: ErrorCode): CanonicalCode =>
  CANONICAL_OVERRIDES[code] ?? CANONICAL_BY_STATUS[ERROR_CATALOG[code].status] ?? 'UNKNOWN';
