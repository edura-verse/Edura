// Browser-side helper for writes. The browser only ever talks to this origin (/api is proxied).
const COMMON: Record<string, string> = {
  // os-s4: payroll
  PAYROLL_RUN_EXISTS:
    'This campus already has a payroll run for that month. Open it from Payroll History.',
  PAYROLL_RUN_NOT_DRAFT: 'Only a draft payroll run can be changed.',
  PAYROLL_RUN_LOCKED: 'This payroll run is approved and locked. Correct it with an adjustment run.',
  PAYROLL_RUN_INVALID_TRANSITION: 'That step is not possible from the run’s current status.',
  PAYROLL_RUN_EMPTY: 'The run has no payslips. Set up salary profiles for staff first.',
  PAYROLL_NEGATIVE_NET:
    'A payslip has a negative net pay. Fix it (for example skip a loan installment), then submit again.',
  PAYROLL_NOT_APPROVED: 'Only an approved payroll run can be paid.',
  PAYROLL_ALREADY_PAID: 'That payslip has already been paid.',
  PAYROLL_STALE_RUN: 'Pay or loans changed after this run was calculated. Recalculate it first.',
  PAYROLL_ADJUSTMENT_TARGET: 'Only an approved or paid payroll run can be corrected.',
  PAYROLL_LOAN_STATE:
    'That change is not possible for this loan right now (another change may be waiting for approval).',
  PAYROLL_NOT_CONFIGURED: 'Approvals are not available yet, so the run cannot be submitted.',
  PLAN_FEATURE_NOT_INCLUDED:
    'Your plan does not include this feature. The super admin can upgrade under Finance → Upgrade Plan.',
  PLAN_CAMPUS_LIMIT:
    'Your plan allows fewer campuses. Archive a campus, or ask for a bigger plan under Finance, Upgrade Plan.',
  PLAN_STUDENT_LIMIT:
    'Your plan allows fewer students. Archive students who have left, or ask for a bigger plan under Finance, Upgrade Plan.',
  PLAN_TEACHER_LIMIT:
    'Your plan allows fewer teachers. Archive teachers who have left, or ask for a bigger plan under Finance, Upgrade Plan.',
  PLAN_INSTITUTE_LIMIT:
    'Only the Enterprise plan allows more than one institute in an organization.',
  ORG_SUPER_ADMIN_ONLY: 'Only a Super Admin of the organization can do that.',
  ORG_LAST_SUPER_ADMIN: 'The organization must keep at least one Super Admin.',
  ORG_DEFAULT_PAYMENT_IN_USE: 'Make another entry the default before deleting this one.',
  // os-s1: approvals and background tasks
  APPROVAL_KIND_UNKNOWN: 'Edura does not know that kind of approval.',
  APPROVAL_DISABLED: 'Approval is switched off for this, so it was applied without one.',
  APPROVAL_ALREADY_PENDING: 'This is already waiting for approval.',
  APPROVAL_NOT_PENDING: 'This request has already been decided or withdrawn.',
  APPROVAL_OWN_REQUEST: 'You cannot decide your own request. Someone else has to.',
  APPROVAL_NOT_ELIGIBLE: 'You are not one of the people who can decide this step.',
  APPROVAL_SAME_APPROVER:
    'You already approved an earlier step. A different person has to approve this one.',
  JOB_NOT_RETRYABLE: 'Only a task that failed can be tried again.',
  // os-s10: head office, franchise billing and the reports hub
  ORG_SHARED_KIND_UNAVAILABLE: 'This kind of shared item cannot be copied into an institute yet.',
  FRANCHISE_INVOICE_EXISTS: 'That month has already been invoiced for this institute.',
  FRANCHISE_OVERPAYMENT: 'That is more than the invoice still owes.',
  FRANCHISE_INVOICE_VOID: 'This invoice has been voided.',
  FRANCHISE_HAS_PAYMENTS:
    'An invoice with payments cannot be voided. Record a credit adjustment instead.',
  REPORT_UNKNOWN: 'There is no such report.',
  REPORT_TOO_LARGE: 'That report is too big to export. Narrow the dates or pick one campus.',
  REPORT_RECIPIENT_NOT_ALLOWED:
    'Every recipient must be a staff member who is allowed to open this report.',
  RATE_LIMITED: 'Too many attempts. Please wait a moment and try again.',
  MCP_CONNECTION_LIMIT: 'You already have 5 AI app connections. Remove one first.',
  LETTER_TEMPLATE_INVALID:
    'The template uses a placeholder Edura does not know. Check the spelling inside {{ }}.',
  WEBHOOK_URL_NOT_ALLOWED: 'That address cannot receive webhooks. Use a public https:// address.',
  INTEGRATION_LIMIT: 'You already have the most allowed. Revoke or delete one first.',
  AUTH_CURRENT_PASSWORD_INCORRECT: 'That password is not right.',
  AUTH_MFA_CODE_REQUIRED: 'Enter the 6-digit code from your authenticator app.',
  AUTH_MFA_INVALID_CODE:
    'That code is not right or was already used. Wait for the next code and try again.',
  AUTH_MFA_VERIFICATION_REQUIRED:
    'Your role needs two-step verification. Turn it on from your account (the round button at the top right), then try again.',
  AUTH_STEP_UP_REQUIRED: 'Please confirm your password to do this.',
  AUTH_STEP_UP_FAILED: 'That password or code is not right.',
  AUTH_PASSWORD_CHANGE_REQUIRED: 'Change your temporary password first, then try again.',
  AUTH_UNAUTHENTICATED: 'Your session has ended. Sign in again.',
  VALIDATION_FAILED: 'Please check the details you entered.',
  RESOURCE_NOT_FOUND: 'That item was not found. It may have been removed.',
  AUTHZ_PERMISSION_DENIED: 'You do not have permission to do that.',
  STUDENT_NOT_ACTIVE: 'That student is not active yet (their payment is pending).',
  ACADEMICS_NO_CURRENT_SESSION:
    'Set a current academic session first (Academics, then Academic Periods).',
  ACADEMICS_CLASS_FULL: 'That class is full. Raise its capacity or choose another class.',
  ACADEMICS_CLASS_HAS_STUDENTS:
    'This class has students (now or in the past), so it cannot be deleted. Move them to another class first.',
  ACADEMICS_CLASS_IN_USE:
    'This class is already used by attendance, exams, homework, fees, the timetable or courses, so it cannot be deleted.',
  ACADEMICS_ROLL_NO_TAKEN: 'Another student in this class already has that roll no.',
  ACADEMICS_WRONG_YEAR:
    'That class belongs to a different academic year. Choose a class of the same year.',
  ACADEMICS_ALREADY_ENROLLED:
    'That student already has a class in the new year. Remove them from it first.',
  HOMEWORK_ALREADY_GRADED: 'This homework has already been marked, so it can no longer be changed.',
  LIBRARY_NO_COPIES: 'No copies of that book are available right now.',
  LIBRARY_ALREADY_RETURNED: 'That book has already been returned.',
  LIBRARY_COPIES_IN_USE: 'Some copies are still lent out, so the total cannot go below that.',
  // os-s8: inventory and assets
  INVENTORY_INSUFFICIENT_STOCK: 'There is not enough stock for that. Check the quantity on hand.',
  INVENTORY_WRONG_ITEM_KIND:
    'That works on counted stock only. Assets are tracked one by one in the Asset Register.',
  INVENTORY_ARCHIVED: 'That item, place or supplier is archived. Restore it first.',
  INVENTORY_NEGATIVE_STOCK_IN_USE:
    'Some stock is already below zero. Correct it (receive stock or count it) before turning negative stock off.',
  INVENTORY_PO_INVALID_TRANSITION: 'That is not possible from the purchase order’s current status.',
  INVENTORY_RECEIPT_EXCEEDS_ORDER: 'That is more than is still outstanding on the purchase order.',
  INVENTORY_ASSET_INVALID_TRANSITION:
    'That is not possible from the asset’s current status. For example, return it before assigning it again.',
  INVENTORY_ASSET_NOT_ASSIGNED: 'Nobody has this asset right now.',
  INVENTORY_WRITE_OFF_NOT_PENDING: 'That write-off has already been decided.',
  INVENTORY_LINE_NEEDS_ITEM:
    'Every line needs an item from the Item Catalog before a purchase order can be made. Choose one for each line.',
  FEE_OVERPAYMENT: 'That is more than the balance still owed on this voucher.',
  FEE_REFUND_EXCEEDS:
    'That is more than was received on this voucher (counting refunds already asked for).', // os-s2
  FEE_REQUEST_NOT_PENDING: 'That request has already been decided or withdrawn.', // os-s2
  FEE_VOUCHER_SPLIT:
    'This voucher was split into installments. Work with its installments instead.', // os-s2
  FEE_HEAD_NAME_TAKEN: 'A fee head with that name already exists.', // os-s2
  PAYMENT_GATEWAY_NOT_AVAILABLE: 'Online payment is not available for your organization right now.', // os-s2
  VOUCHER_HAS_RECORDS:
    'A payment or adjustment is recorded on this voucher, so it cannot be deleted. To cancel what is still owed, add a waiver in Fee Adjustments.',
  FEE_ADJUSTMENT_EXCEEDS:
    'That adjustment would take the fee below zero or below what is already paid.',
  RESULTS_LOCKED: 'These results are no longer in draft, so marks cannot be changed.',
  RESULTS_INCOMPLETE: 'Every subject needs marks (or an absence) for every student first.',
  RESULTS_INVALID_TRANSITION: 'That step is not allowed from the exam’s current status.',
  RESULTS_NOT_YOUR_SUBJECT: 'You can enter marks only for the subjects you teach in this class.',
  RESULT_MARKS_EXCEED_TOTAL: 'Marks cannot be higher than the maximum for this paper.',
  ACADEMICS_PERIOD_OVERLAP: 'That period overlaps another period in the day.',
  TIMETABLE_CLASS_CONFLICT: 'That class already has a lesson in this slot.',
  TIMETABLE_TEACHER_CONFLICT: 'That teacher is already teaching another class in this slot.',
  TIMETABLE_ROOM_CONFLICT: 'That room is already in use by another class in this slot.',
  TIMETABLE_BREAK_PERIOD: 'Lessons cannot be placed in a break.',
  // os-s7: timetable generator
  TIMETABLE_NOT_WORKING_DAY: 'That is not a working day of your organization (see Settings).',
  TIMETABLE_ROOM_TOO_SMALL: 'That room has fewer seats than the class has students.',
  TIMETABLE_NOTHING_TO_GENERATE:
    'There is nothing to generate yet. Set the periods per week for the subjects in Scheduling Setup first.',
  TIMETABLE_VERSION_LOCKED:
    'This timetable can no longer be changed (it is waiting for approval or already published).',
  TIMETABLE_GENERATION_BUSY:
    'A timetable is already being made for this campus. Wait for it to finish.',
  TIMETABLE_PUBLISH_BLOCKED:
    'This timetable breaks a rule (a double-booking, a closed day or a room that is too small), so it cannot be published.',
  ATTENDANCE_FINALIZED: 'This day is finalised. Ask an administrator to correct it.',
  ATTENDANCE_DATE_IN_FUTURE: 'Attendance cannot be marked for a future date.',
  STUDENT_NOT_IN_CLASS: 'That student is not in this class.',
  FACE_NOT_ENROLLED: 'Set up face check-in first.',
  FACE_ALREADY_ENROLLED:
    'Your face is already set up. Ask the Owner to allow a re-scan if you need to change it.',
  FACE_NOT_FOUND:
    'We could not see exactly one clear face in every photo. Face the camera in good light and try again.',
  FACE_NOT_MATCHED: 'Your face did not match the one on file. Try again in better light.',
  LIVENESS_FAILED:
    'The head turns did not follow the instructions. Try again, turning a little more.',
  LOCATION_OUTSIDE_SCHOOL:
    'You are not on campus. Check in from the campus, or connect to the campus Wi-Fi.',
  LOCATION_TOO_IMPRECISE:
    'Your location is not precise enough. Turn on precise location (GPS) or use the campus Wi-Fi.',
  SCHOOL_WIFI_REQUIRED: 'Your organization asks you to check in on the campus Wi-Fi.',
  FACE_CHECK_IN_REQUIRED:
    'Your organization checks staff in with face and location. Use Check in now.',
  CHECK_IN_CHALLENGE_INVALID: 'That took too long. Start the check-in again.',
  FACE_ENGINE_UNAVAILABLE:
    'Face check-in is not available right now. Ask an administrator to record your attendance.',
  RESOURCE_CONFLICT:
    'That conflicts with something that already exists (a duplicate name or number, or it is still in use).',
  PEOPLE_EMAIL_IN_USE: 'That email address already belongs to another account.',
  ROLE_GRANT_EXCEEDS_HELD: 'You cannot give someone more access than you have yourself.',
  CAMPUS_NOT_SELECTED: 'Choose a campus first: pick one from the menu at the top, then try again.',
  CAMPUS_NOT_ALLOWED: 'You do not have access to that campus.',
  CAMPUS_CODE_TAKEN: 'Another campus already uses that code. Choose a different one.',
  CAMPUS_LAST_ACTIVE: 'Your organization must keep at least one active campus.',
  CAMPUS_ARCHIVED: 'That campus is archived. Restore it first.',
  CAMPUS_SHARED_OWNER_ONLY:
    'Only the super admin can add something for all campuses. Choose one campus instead.',
  CAMPUS_KEY_CLASH:
    'That name or code is already used, either in this campus or by something shared by all campuses. Use a different one.',
  QUIZ_NOT_LIVE: 'This quiz is not open to students.',
  QUIZ_NOT_OPEN: 'This quiz is not open right now. Check its opening and closing times.',
  QUIZ_NO_ATTEMPTS_LEFT: 'You have used all your attempts on this quiz.',
  QUIZ_HAS_ATTEMPTS:
    'Students have already attempted this quiz, so its questions can no longer change.',
  QUIZ_ATTEMPT_CLOSED:
    'Time is up or the quiz has closed, so your last answers could not be saved. Your earlier answers were kept.',
  QUIZ_ATTEMPTS_OPEN:
    'Some students are still taking the quiz. Close the quiz first, or wait until they finish.',
  QUIZ_PENDING_REVIEW:
    'Some answers still need your marks. Mark them from Attempts and marking, then publish.',
  QUIZ_INVALID: 'The quiz is not ready to open yet. Add at least one question and check its times.',
  ASSESSMENT_PUBLISHED: 'These results are published and can no longer be changed.',
  CONTENT_HAS_PROGRESS:
    'Students have already worked on this, so it cannot be deleted. Set it back to draft to hide it instead.',
  PATHWAY_NOT_ELIGIBLE:
    'The pathway is not finished yet: complete every lesson and reach the pass mark first.',
  STORAGE_NOT_CONFIGURED: 'File uploads are not switched on for this organization yet.',
  UNSUPPORTED_MEDIA_TYPE: 'That file type is not allowed.',
  PAYLOAD_TOO_LARGE: 'That is too large.',
  // os-s3: HR, leave and appraisals
  HR_EXITED_USE_REHIRE:
    'This person left through the HR exit. Use Rehire on their HR page to bring them back.',
  HR_EXIT_ALREADY_STARTED: 'An exit is already in progress for this person.',
  HR_EXIT_NOT_STARTED: 'No exit is in progress for this person.',
  HR_EXIT_NOT_DUE: 'The last working day has not come yet, so the exit cannot be completed.',
  HR_CLEARANCE_INCOMPLETE:
    'Some clearance items are still open. Clear or waive each one (with a reason) first.',
  HR_NOT_REHIREABLE: 'Only someone who has left can be rehired.',
  LEAVE_INSUFFICIENT_BALANCE:
    'There is not enough leave left for those days. Check the balance, or choose unpaid leave.',
  LEAVE_OVERLAP: 'Leave is already booked on one of those days.',
  LEAVE_NO_WORKING_DAYS: 'Those dates have no working days (days off and holidays do not count).',
  LEAVE_DOCUMENT_REQUIRED:
    'Leave this long needs a supporting document, such as a medical certificate. Attach one.',
  LEAVE_NOT_PENDING: 'That leave has already been decided or cancelled. Refresh the page.',
  LEAVE_OWN_REQUEST: 'You cannot decide your own leave. Ask another approver.',
  LEAVE_CANNOT_CANCEL: 'That leave has already started. Ask an approver to cancel it.',
  APPRAISAL_CYCLE_STATE: 'That is not possible in the appraisal cycle’s current state.',
  APPRAISAL_LOCKED: 'This appraisal belongs to a closed cycle, so it can no longer change.',
  APPRAISAL_WEIGHTS: 'The criteria weights must add up to exactly 100%.',
  APPRAISAL_INCOMPLETE: 'Rate every criterion before submitting.',
  // os-s5: admissions
  ADMISSIONS_NOT_APPROVED: 'Only an approved enquiry can be enrolled. Approve it first.',
  ADMISSIONS_ALREADY_ENROLLED: 'This enquiry has already been enrolled as a student.',
  ADMISSIONS_CLOSED: 'This enquiry is enrolled or merged, so it can no longer be changed.',
  ADMISSIONS_DECISION_PENDING:
    'A decision on this enquiry is waiting for approval. It cannot change until that is decided.',
  ADMISSIONS_STAGE_IN_USE:
    'Enquiries are still in this stage, or it is the last one of its kind. Move them first.',
  ADMISSIONS_BOT_CHECK_FAILED: 'The security check did not pass. Please try again.',
  COMMS_TEMPLATE_INVALID:
    'The template has a problem. Check the placeholders, the subject and the WhatsApp rules.', // os-s6
  COMMS_NO_RECIPIENTS: 'Nobody is in that audience. Change who it goes to.', // os-s6
  COMMS_CHANNEL_NOT_READY:
    'A channel you chose is not set up or switched on. Ask an administrator to check Provider Settings.', // os-s6
  COMMS_SANDBOX_REFUSED: 'The sandbox provider cannot be used on the live service.', // os-s6
  COMMS_CAMPAIGN_STATE:
    'That cannot be done now: the message has already moved on. Refresh and check.', // os-s6
  // os-s9: AI teacher suite and the exam builder
  AI_UNAVAILABLE:
    'The AI service is not available right now. Nothing was saved or counted. Please try again later.',
  AI_QUOTA_EXCEEDED:
    'Your organization has used all its AI generations for this month. An administrator can see the limit under AI Settings; it resets next month.',
  AI_BAD_OUTPUT:
    'The AI did not give a usable answer, even after a second try. Nothing was saved. Try again, or change the topic a little.',
  AI_DISABLED:
    'The AI tools are switched off for your organization or for your role. An administrator can change this under AI Settings.',
  AI_NOT_READY: 'That is not finished yet, or it cannot be changed in its current state.',
  PAPER_LOCKED: 'This paper is submitted and locked. It can be changed again once it is returned.',
  NETWORK: 'Could not reach the server. Please try again.',
};

/** For codes this file has no words for: Google's standard code (`canonicalCode`) says what kind of error it is. */
const CANONICAL: Record<string, string> = {
  INVALID_ARGUMENT: 'Please check the details you entered.',
  FAILED_PRECONDITION:
    'That cannot be done while it is in its current state. Refresh and check it.',
  NOT_FOUND: 'That item was not found. It may have been removed.',
  ALREADY_EXISTS: 'That already exists. Use a different name or number.',
  PERMISSION_DENIED: 'You do not have permission to do that.',
  UNAUTHENTICATED: 'Your session has ended. Sign in again.',
  RESOURCE_EXHAUSTED: 'A limit has been reached. Wait a moment, or ask about a bigger plan.',
  UNAVAILABLE: 'That is not available right now. Please try again shortly.',
  UNIMPLEMENTED: 'That is not available.',
};

/** code -> canonicalCode as the server sent them; each code always has the same canonical code. */
const canonicalOf = new Map<string, string>();

type ErrorBody = { code?: unknown; canonicalCode?: unknown };

function remember(data: ErrorBody) {
  if (typeof data.code === 'string' && typeof data.canonicalCode === 'string')
    canonicalOf.set(data.code, data.canonicalCode);
}

type Sent = { ok: boolean; data: Record<string, unknown> & { code?: string } };

async function request(
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  body?: unknown,
): Promise<Sent> {
  try {
    const res = await fetch(`/api${path}`, {
      method,
      credentials: 'same-origin',
      ...(body === undefined
        ? {}
        : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    });
    const data = (res.status === 204 ? {} : await res.json().catch(() => ({}))) as Sent['data'];
    remember(data);
    return { ok: res.ok, data };
  } catch {
    return { ok: false, data: { code: 'NETWORK' } };
  }
}

/** Set by the pop-up mounted in the signed-in layout (step-up-dialog.tsx); resolves true once the password is confirmed. */
let askStepUp: (() => Promise<boolean>) | null = null;
export function setStepUpAsker(ask: (() => Promise<boolean>) | null) {
  askStepUp = ask;
}
/** One pop-up at a time: writes that need the password together wait for the same answer. */
let stepUp: Promise<boolean> | null = null;

/**
 * Every write goes through here. A risky action answers AUTH_STEP_UP_REQUIRED when the password was
 * last confirmed too long ago: the person is asked for it, then the write is sent once more. If they
 * cancel (or no pop-up is mounted, as on a public page) the first answer is returned unchanged.
 */
export async function send(
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  body?: unknown,
) {
  const first = await request(method, path, body);
  if (first.data.code !== 'AUTH_STEP_UP_REQUIRED') return first;
  return (await confirmStepUp()) ? request(method, path, body) : first;
}

/** Opens the password pop-up (one at a time); false when cancelled or none is mounted. */
function confirmStepUp(): Promise<boolean> {
  if (!askStepUp) return Promise.resolve(false);
  stepUp ??= askStepUp().finally(() => {
    stepUp = null;
  });
  return stepUp;
}

/**
 * Saves a file from a GET route (exports), asking for the password first when the route needs a
 * step-up. A plain link cannot do that: the browser would save the refusal as the file. Returns
 * null once saved, else the message to show.
 */
export async function download(path: string, fallbackName: string): Promise<string | null> {
  try {
    const get = () => fetch(`/api${path}`, { credentials: 'same-origin' });
    let res = await get();
    let error = res.ok ? null : ((await res.json().catch(() => ({}))) as ErrorBody);
    if (error?.code === 'AUTH_STEP_UP_REQUIRED' && (await confirmStepUp())) {
      res = await get();
      error = res.ok ? null : ((await res.json().catch(() => ({}))) as ErrorBody);
    }
    if (error) return messageFor(error);
    const name =
      /filename="?([^";]+)"?/.exec(res.headers.get('content-disposition') ?? '')?.[1] ??
      fallbackName;
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return null;
  } catch {
    return messageFor('NETWORK');
  }
}

/**
 * For VALIDATION_FAILED: which fields the server refused and why, e.g. "Phone: must be a
 * Pakistani mobile number". `labels` maps field names to what the form calls them.
 */
export function fieldProblems(
  data: { code?: string; detail?: unknown },
  labels: Record<string, string>,
): string | null {
  if (data.code !== 'VALIDATION_FAILED' || !Array.isArray(data.detail)) return null;
  const parts = (data.detail as { path?: string; message?: string }[])
    .filter((i) => i.path)
    .map((i) => {
      const key = String(i.path).split('.').pop() ?? '';
      const label = labels[key] ?? labels[String(i.path).split('.')[0] ?? ''] ?? key;
      return `${label}: ${i.message ?? 'not valid'}`;
    });
  return parts.length ? `Please check ${parts.join('; ')}.` : null;
}

/**
 * Clients branch on the stable error `code`, never on message text (docs/api-errors.md). Pass the
 * error body itself where it did not come through `send`, so its `canonicalCode` is seen.
 */
export function messageFor(
  error: string | undefined | ErrorBody,
  own: Record<string, string> = {},
) {
  if (error && typeof error === 'object') remember(error);
  const code = String((typeof error === 'object' ? error?.code : error) ?? '');
  return (
    own[code] ??
    COMMON[code] ??
    CANONICAL[canonicalOf.get(code) ?? ''] ??
    'Something went wrong. Please try again.'
  );
}

/**
 * Ends this session (or, with `all`, every session of the account) and goes to the sign-in page.
 * A 401 means the session had already ended, which is just as good. On any other failure it stays
 * put and says so, rather than leaving the person signed in while looking signed out.
 */
export async function signOut(all = false) {
  const res = await send('POST', all ? '/auth/logout-all' : '/auth/logout');
  if (res.ok || res.data.code === 'AUTH_UNAUTHENTICATED') window.location.assign('/login');
  else window.alert('Could not sign out. Check your connection and try again.');
  return res.ok;
}
