# API error codes

Mirrors `backend/src/platform/errors/error-codes.ts` (the single source of truth). Update this page by hand when the catalog changes; a test fails if the two disagree (missing code, extra code, or different HTTP status or Google code): `backend/test/error-codes.test.ts`.

## Response format

Every error is `application/problem+json` (RFC 9457):

```json
{
  "type": "urn:edura:error:AUTH_INVALID_CREDENTIALS",
  "title": "The credentials are invalid",
  "status": 401,
  "code": "AUTH_INVALID_CREDENTIALS",
  "canonicalCode": "UNAUTHENTICATED",
  "detail": null,
  "requestId": "req-1"
}
```

- Clients branch on **`code`**. `title` and `detail` are for humans and may change; `detail` carries field errors for `VALIDATION_FAILED`.
- **`canonicalCode`** is Google's standard error code for the same error (`google.rpc.Code`, [AIP-193](https://google.aip.dev/193)): one of `INVALID_ARGUMENT`, `FAILED_PRECONDITION`, `NOT_FOUND`, `ALREADY_EXISTS`, `PERMISSION_DENIED`, `UNAUTHENTICATED`, `RESOURCE_EXHAUSTED`, `UNAVAILABLE`, `UNIMPLEMENTED`, `INTERNAL`. `code` is the specific reason within it. Clients that do not know a `code` fall back on `canonicalCode` (web `messageFor`, mobile `friendlyError`). The HTTP status is unchanged, so a few differ from Google's own mapping (our "wrong state" errors are 409, Google's FAILED_PRECONDITION is 400).
- It comes from the HTTP status, except the codes listed in `CANONICAL_OVERRIDES` in the catalog.
- Codes are UPPER_SNAKE, domain-prefixed, **never renamed or reused** once released; each maps to exactly one HTTP status.
- Internal failures are always `INTERNAL_ERROR` with no internals exposed; `requestId` correlates with server logs.
- Database unique-constraint violations surface as `RESOURCE_CONFLICT`; framework errors (unknown route, malformed body) map to the generic codes by status.
- New errors: add the code to the catalog, throw `new AppError('CODE')`, add a row here (with its Google code). Throwing bare Nest exceptions is rejected by a test.

## Generic

| Code | HTTP | Google | Meaning |
| ---- | ---- | ------ | ------- |
| `BAD_REQUEST` | 400 | `INVALID_ARGUMENT` | The request is malformed |
| `VALIDATION_FAILED` | 400 | `INVALID_ARGUMENT` | The request body or parameters failed validation |
| `RESOURCE_NOT_FOUND` | 404 | `NOT_FOUND` | The resource was not found |
| `METHOD_NOT_ALLOWED` | 405 | `UNIMPLEMENTED` | The HTTP method is not allowed for this resource |
| `RESOURCE_CONFLICT` | 409 | `FAILED_PRECONDITION` | The request conflicts with the current state |
| `PAYLOAD_TOO_LARGE` | 413 | `INVALID_ARGUMENT` | The request body is too large |
| `UNSUPPORTED_MEDIA_TYPE` | 415 | `INVALID_ARGUMENT` | The content type is not supported |
| `RATE_LIMITED` | 429 | `RESOURCE_EXHAUSTED` | Too many requests; try again later |
| `ORIGIN_NOT_ALLOWED` | 403 | `PERMISSION_DENIED` | The request origin is not allowed |
| `INTERNAL_ERROR` | 500 | `INTERNAL` | An unexpected error occurred |
| `SERVICE_NOT_READY` | 503 | `UNAVAILABLE` | The service is not ready |
| `SERVICE_UNAVAILABLE` | 503 | `UNAVAILABLE` | The service is temporarily unavailable |

## Authentication

| Code | HTTP | Google | Meaning |
| ---- | ---- | ------ | ------- |
| `AUTH_UNAUTHENTICATED` | 401 | `UNAUTHENTICATED` | A valid session is required |
| `AUTH_INVALID_CREDENTIALS` | 401 | `UNAUTHENTICATED` | The credentials are invalid |
| `AUTH_WRONG_SIGN_IN_DOOR` | 403 | `PERMISSION_DENIED` | This account signs in through a different door |
| `AUTH_MFA_CODE_REQUIRED` | 401 | `UNAUTHENTICATED` | A one-time or recovery code is required to sign in |
| `AUTH_MFA_INVALID_CODE` | 401 | `UNAUTHENTICATED` | The one-time code is invalid or already used |
| `AUTH_MFA_VERIFICATION_REQUIRED` | 403 | `PERMISSION_DENIED` | Multi-factor authentication must be completed before this action |
| `AUTH_MFA_ALREADY_ENABLED` | 409 | `ALREADY_EXISTS` | Multi-factor authentication is already enabled |
| `AUTH_MFA_NOT_STARTED` | 409 | `FAILED_PRECONDITION` | Multi-factor enrolment has not been started |
| `AUTH_PASSWORD_CHANGE_REQUIRED` | 403 | `FAILED_PRECONDITION` | The temporary password must be changed before using the application |
| `AUTH_CURRENT_PASSWORD_INCORRECT` | 400 | `INVALID_ARGUMENT` | The current password is incorrect |
| `AUTH_EMAIL_VERIFICATION_REQUIRED` | 403 | `FAILED_PRECONDITION` | Confirm an email address before using the application |
| `AUTH_PHONE_VERIFICATION_REQUIRED` | 403 | `FAILED_PRECONDITION` | Confirm your phone number before using the application |
| `AUTH_EMAIL_CODE_INCORRECT` | 400 | `INVALID_ARGUMENT` | The code is wrong or has expired |
| `EMAIL_NOT_CONFIGURED` | 503 | `FAILED_PRECONDITION` | Email is not set up on this server |
| `EMAIL_NOT_SENT` | 503 | `UNAVAILABLE` | The email could not be sent. Try again in a few minutes |
| `WHATSAPP_NOT_CONFIGURED` | 503 | `FAILED_PRECONDITION` | WhatsApp codes are not set up on this server |
| `WHATSAPP_NOT_SENT` | 503 | `UNAVAILABLE` | The WhatsApp message could not be sent. Try again in a few minutes |
| `WHATSAPP_NUMBER_NOT_FOUND` | 400 | `INVALID_ARGUMENT` | That number is not on WhatsApp |
| `AUTH_PHONE_CODE_INCORRECT` | 400 | `INVALID_ARGUMENT` | That code is wrong or has expired |
| `AUTH_CONTACT_LOCKED` | 409 | `FAILED_PRECONDITION` | Your school added this. Ask the Super Admin to change it. |
| `MCP_CONNECTION_LIMIT` | 409 | `RESOURCE_EXHAUSTED` | You already have 5 AI app connections; remove one first |

## People

| Code | HTTP | Google | Meaning |
| ---- | ---- | ------ | ------- |
| `PEOPLE_USERNAME_TAKEN` | 409 | `ALREADY_EXISTS` | That username is already used in this institution |
| `PEOPLE_ACCOUNT_SHARED` | 409 | `FAILED_PRECONDITION` | This person also belongs to another institute, so their sign-in email cannot be changed here |
| `PEOPLE_EMAIL_IN_USE` | 409 | `ALREADY_EXISTS` | That email address already belongs to another account |
| `LETTER_TEMPLATE_INVALID` | 400 | `INVALID_ARGUMENT` | The letter template uses an unknown placeholder |
| `HR_EXITED_USE_REHIRE` | 409 | `FAILED_PRECONDITION` | This person has left; rehire them to bring them back |
| `HR_EXIT_ALREADY_STARTED` | 409 | `FAILED_PRECONDITION` | An exit is already in progress for this person |
| `HR_EXIT_NOT_STARTED` | 409 | `FAILED_PRECONDITION` | No exit has been started for this person |
| `HR_EXIT_NOT_DUE` | 409 | `FAILED_PRECONDITION` | The last working day has not come yet |
| `HR_CLEARANCE_INCOMPLETE` | 409 | `FAILED_PRECONDITION` | Every clearance item must be cleared or waived first |
| `HR_NOT_REHIREABLE` | 409 | `FAILED_PRECONDITION` | Only someone who has left can be rehired |
| `LEAVE_INSUFFICIENT_BALANCE` | 409 | `FAILED_PRECONDITION` | Not enough leave balance for these days |
| `LEAVE_OVERLAP` | 409 | `FAILED_PRECONDITION` | Leave is already booked on one of these days |
| `LEAVE_NO_WORKING_DAYS` | 400 | `INVALID_ARGUMENT` | Those dates contain no working days |
| `LEAVE_DOCUMENT_REQUIRED` | 400 | `INVALID_ARGUMENT` | A supporting document is needed for leave this long |
| `LEAVE_NOT_PENDING` | 409 | `FAILED_PRECONDITION` | This leave application has already been decided or cancelled |
| `LEAVE_OWN_REQUEST` | 403 | `PERMISSION_DENIED` | You cannot decide your own leave |
| `LEAVE_CANNOT_CANCEL` | 409 | `FAILED_PRECONDITION` | This leave has already started and can only be cancelled by an approver |
| `APPRAISAL_CYCLE_STATE` | 409 | `FAILED_PRECONDITION` | The appraisal cycle is not in the right state for that |
| `APPRAISAL_LOCKED` | 409 | `FAILED_PRECONDITION` | This appraisal belongs to a closed cycle and cannot change |
| `APPRAISAL_WEIGHTS` | 400 | `INVALID_ARGUMENT` | Criteria weights must add up to exactly 100% |
| `APPRAISAL_INCOMPLETE` | 400 | `INVALID_ARGUMENT` | Rate every criterion before submitting |

## Courses, attendance, assessments and fees

| Code | HTTP | Google | Meaning |
| ---- | ---- | ------ | ------- |
| `STUDENT_NOT_ACTIVE` | 409 | `FAILED_PRECONDITION` | The student is not active yet (payment for the student is pending) |
| `COURSE_TEACHER_INVALID` | 400 | `INVALID_ARGUMENT` | The chosen person is not a teacher here |
| `ATTENDANCE_DATE_IN_FUTURE` | 400 | `INVALID_ARGUMENT` | Attendance cannot be marked for a future date |
| `ASSESSMENT_PUBLISHED` | 409 | `FAILED_PRECONDITION` | Published results can no longer be changed |
| `ASSESSMENT_HAS_ATTEMPTS` | 409 | `FAILED_PRECONDITION` | Students have attempted this quiz, so it cannot be deleted |
| `ASSESSMENT_IN_LESSON` | 409 | `FAILED_PRECONDITION` | A lesson uses this assessment; take it out of the lesson first |
| `RESULT_MARKS_EXCEED_TOTAL` | 400 | `INVALID_ARGUMENT` | Marks cannot be more than the total marks |
| `FEE_OVERPAYMENT` | 409 | `FAILED_PRECONDITION` | The payment is more than the amount still owed |
| `VOUCHER_HAS_RECORDS` | 409 | `FAILED_PRECONDITION` | Payments or adjustments are recorded on this voucher, so it cannot be deleted |
| `STORAGE_NOT_CONFIGURED` | 503 | `FAILED_PRECONDITION` | File storage is not set up yet |
| `CONTENT_HAS_PROGRESS` | 409 | `FAILED_PRECONDITION` | Students have already worked on this, so it cannot be deleted |
| `PATHWAY_NOT_ELIGIBLE` | 409 | `FAILED_PRECONDITION` | The pathway is not finished yet |
| `GAMES_OLD_FILE_FORMAT` | 415 | `INVALID_ARGUMENT` | Old .doc and .ppt files cannot be read; save the file as .docx or .pptx |
| `GAMES_NO_TEXT` | 422 | `INVALID_ARGUMENT` | No text could be read from the file (a scanned document has only pictures of pages) |
| `GAMES_LOCKED` | 409 | `FAILED_PRECONDITION` | This level or quiz is not open yet |
| `GAMES_NOT_PLAYABLE` | 409 | `FAILED_PRECONDITION` | This level does not have enough questions for that game |
| `GAMES_ROUND_ANSWERED` | 409 | `FAILED_PRECONDITION` | That round has already been answered |
| `GAMES_CLASS_NOT_ENABLED` | 409 | `FAILED_PRECONDITION` | Play & Learn is not switched on for this course’s class |
| `QUIZ_NOT_A_QUIZ` | 400 | `INVALID_ARGUMENT` | Only an assessment of kind quiz or test can have a quiz |
| `QUIZ_INVALID` | 400 | `INVALID_ARGUMENT` | The quiz is not ready to open to students |
| `QUIZ_NOT_LIVE` | 409 | `FAILED_PRECONDITION` | The quiz is not open to students |
| `QUIZ_NOT_OPEN` | 409 | `FAILED_PRECONDITION` | The quiz is outside its opening and closing times |
| `QUIZ_NO_ATTEMPTS_LEFT` | 409 | `RESOURCE_EXHAUSTED` | No attempts are left on this quiz |
| `QUIZ_HAS_ATTEMPTS` | 409 | `FAILED_PRECONDITION` | Questions cannot change once students have attempted the quiz |
| `QUIZ_ATTEMPT_CLOSED` | 409 | `FAILED_PRECONDITION` | This attempt has ended and no longer accepts answers |
| `QUIZ_ATTEMPTS_OPEN` | 409 | `FAILED_PRECONDITION` | Some attempts are still in progress |
| `QUIZ_PENDING_REVIEW` | 409 | `FAILED_PRECONDITION` | Some answers still need to be marked before results can be published |

## Approvals, background tasks and provider webhooks

| Code | HTTP | Google | Meaning |
| ---- | ---- | ------ | ------- |
| `APPROVAL_KIND_UNKNOWN` | 400 | `INVALID_ARGUMENT` | That kind of approval does not exist |
| `APPROVAL_DISABLED` | 409 | `FAILED_PRECONDITION` | Approval is switched off for this kind of request |
| `APPROVAL_ALREADY_PENDING` | 409 | `FAILED_PRECONDITION` | This item is already waiting for approval |
| `APPROVAL_NOT_PENDING` | 409 | `FAILED_PRECONDITION` | This request has already been decided |
| `APPROVAL_OWN_REQUEST` | 403 | `PERMISSION_DENIED` | Nobody can approve their own request |
| `APPROVAL_NOT_ELIGIBLE` | 403 | `PERMISSION_DENIED` | You are not an approver for the current step of this request |
| `APPROVAL_SAME_APPROVER` | 403 | `PERMISSION_DENIED` | Each step needs a different approver; you already approved an earlier step |
| `JOB_KIND_UNKNOWN` | 400 | `INVALID_ARGUMENT` | That kind of background task is not registered |
| `PROVIDER_SECRETS_NOT_CONFIGURED` | 503 | `UNAVAILABLE` | Provider credentials cannot be stored: the server has no secrets key |
| `WEBHOOK_SIGNATURE_INVALID` | 401 | `UNAUTHENTICATED` | The webhook signature is not valid |
| `WEBHOOK_TOO_OLD` | 400 | `INVALID_ARGUMENT` | The webhook is outside the allowed time window |

## Sign-up

| Code | HTTP | Google | Meaning |
| ---- | ---- | ------ | ------- |
| `SIGNUP_UNAVAILABLE` | 409 | `FAILED_PRECONDITION` | That email address or school code cannot be used to sign up (one answer for both) |
| `SIGNUP_CODE_UNAVAILABLE` | 409 | `FAILED_PRECONDITION` | That school code is not available |
| `CUSTOM_DOMAIN_UNAVAILABLE` | 409 | `FAILED_PRECONDITION` | Own domains are not switched on yet (no Edura domain is connected) |
| `DOMAIN_TAKEN` | 409 | `ALREADY_EXISTS` | That domain is already connected to another organization |

## Tenancy

| Code | HTTP | Google | Meaning |
| ---- | ---- | ------ | ------- |
| `TENANT_NOT_A_MEMBER` | 403 | `PERMISSION_DENIED` | The user is not a member of that institution |
| `TENANT_NOT_SELECTED` | 403 | `FAILED_PRECONDITION` | Select an institution before using this resource |
| `TENANT_MISMATCH` | 403 | `PERMISSION_DENIED` | The requested institution does not match the session |
| `CAMPUS_NOT_SELECTED` | 403 | `FAILED_PRECONDITION` | Choose a campus before doing this |
| `CAMPUS_NOT_ALLOWED` | 403 | `PERMISSION_DENIED` | You do not have access to that campus |
| `CAMPUS_CODE_TAKEN` | 409 | `ALREADY_EXISTS` | Another campus already uses this code |
| `CAMPUS_LAST_ACTIVE` | 409 | `FAILED_PRECONDITION` | An organization must keep at least one active campus |
| `CAMPUS_ARCHIVED` | 409 | `FAILED_PRECONDITION` | The campus is archived |
| `QUOTE_LOCKED` | 409 | `FAILED_PRECONDITION` | This quote is approved and can no longer be changed |
| `QUOTE_EMPTY` | 409 | `FAILED_PRECONDITION` | A quote needs at least one student |
| `CAMPUS_SHARED_OWNER_ONLY` | 403 | `PERMISSION_DENIED` | Only the owner can add a record shared by all campuses |
| `CAMPUS_KEY_CLASH` | 409 | `ALREADY_EXISTS` | That name or code is already used in this campus or by a record shared by all campuses |

## Authorization

| Code | HTTP | Google | Meaning |
| ---- | ---- | ------ | ------- |
| `AUTHZ_PERMISSION_DENIED` | 403 | `PERMISSION_DENIED` | You do not have permission to perform this action |
| `AUTHZ_ROUTE_UNDECLARED` | 403 | `PERMISSION_DENIED` | The route has no access declaration (denied by default) |
| `ROLE_UNKNOWN_PERMISSION` | 400 | `INVALID_ARGUMENT` | The role references a permission that does not exist |
| `ROLE_GRANT_EXCEEDS_HELD` | 403 | `PERMISSION_DENIED` | A role cannot grant permissions the actor does not hold |

## Academics, finance, results, library, requisitions, plans

| Code | HTTP | Google | Meaning |
| ---- | ---- | ------ | ------- |
| `ACADEMICS_NO_CURRENT_SESSION` | 409 | `FAILED_PRECONDITION` | Set a current academic session before doing this |
| `ACADEMICS_CLASS_FULL` | 409 | `FAILED_PRECONDITION` | The class has reached its capacity |
| `ACADEMICS_CLASS_HAS_STUDENTS` | 409 | `FAILED_PRECONDITION` | The class has (or had) students |
| `ACADEMICS_CLASS_IN_USE` | 409 | `FAILED_PRECONDITION` | Records already use this class |
| `ACADEMICS_DATES_REVERSED` | 400 | `INVALID_ARGUMENT` | The end date must be after the start date |
| `ACADEMICS_TERM_OUTSIDE_SESSION` | 400 | `INVALID_ARGUMENT` | Term dates must fall within the session |
| `ACADEMICS_SESSION_EXCLUDES_TERMS` | 400 | `INVALID_ARGUMENT` | The session dates would leave one of its terms outside |
| `ACADEMICS_SESSION_IS_CURRENT` | 409 | `FAILED_PRECONDITION` | Make another session current before deleting this one |
| `ACADEMICS_PERIOD_IN_USE` | 409 | `FAILED_PRECONDITION` | Records already use this session or term |
| `TRIAL_NOT_AVAILABLE` | 409 | `FAILED_PRECONDITION` | The free trial has ended or has no places left |
| `PEOPLE_NO_GUARDIAN_EMAIL` | 409 | `FAILED_PRECONDITION` | No parent of this student has an email address |
| `ACADEMICS_ROLL_NO_TAKEN` | 409 | `ALREADY_EXISTS` | That roll no. is already used in this class |
| `HOMEWORK_ALREADY_GRADED` | 409 | `FAILED_PRECONDITION` | This homework has already been marked, so it can no longer be changed |
| `ACADEMICS_ALREADY_ENROLLED` | 409 | `ALREADY_EXISTS` | The student already has a class in that academic year |
| `ACADEMICS_WRONG_YEAR` | 409 | `FAILED_PRECONDITION` | That class belongs to a different academic year |
| `ACADEMICS_PERIOD_OVERLAP` | 409 | `FAILED_PRECONDITION` | That period overlaps another period |
| `TIMETABLE_CLASS_CONFLICT` | 409 | `FAILED_PRECONDITION` | The class already has a lesson in that slot |
| `TIMETABLE_TEACHER_CONFLICT` | 409 | `FAILED_PRECONDITION` | The teacher is already teaching another class in that slot |
| `TIMETABLE_ROOM_CONFLICT` | 409 | `FAILED_PRECONDITION` | The room is already used by another class in that slot |
| `TIMETABLE_BREAK_PERIOD` | 400 | `INVALID_ARGUMENT` | Lessons cannot be placed in a break period |
| `TIMETABLE_NOT_WORKING_DAY` | 400 | `INVALID_ARGUMENT` | That day is not a working day of the institute |
| `TIMETABLE_ROOM_TOO_SMALL` | 409 | `FAILED_PRECONDITION` | The room has fewer seats than the class has students |
| `TIMETABLE_NOTHING_TO_GENERATE` | 400 | `INVALID_ARGUMENT` | No class has subjects with periods per week to schedule |
| `TIMETABLE_VERSION_LOCKED` | 409 | `FAILED_PRECONDITION` | Only a draft timetable version can be changed |
| `TIMETABLE_GENERATION_BUSY` | 409 | `FAILED_PRECONDITION` | A timetable is already being generated for that campus |
| `TIMETABLE_PUBLISH_BLOCKED` | 409 | `FAILED_PRECONDITION` | The version clashes with live lessons or breaks a rule, so it cannot be published |
| `ATTENDANCE_FINALIZED` | 409 | `FAILED_PRECONDITION` | Attendance for that day is finalised; only an administrator can correct it |
| `FACE_NOT_ENROLLED` | 409 | `FAILED_PRECONDITION` | Set up face check-in before checking in |
| `FACE_ALREADY_ENROLLED` | 409 | `ALREADY_EXISTS` | A face is already on file; ask the Owner to allow a re-scan |
| `FACE_NOT_FOUND` | 422 | `INVALID_ARGUMENT` | Exactly one clear face must be visible in every photo |
| `FACE_NOT_MATCHED` | 403 | `PERMISSION_DENIED` | The face does not match the one on file |
| `LIVENESS_FAILED` | 403 | `PERMISSION_DENIED` | The head turns did not follow the instructions |
| `LOCATION_OUTSIDE_SCHOOL` | 403 | `PERMISSION_DENIED` | You are not at school |
| `LOCATION_TOO_IMPRECISE` | 422 | `INVALID_ARGUMENT` | Your location is not precise enough |
| `SCHOOL_WIFI_REQUIRED` | 403 | `PERMISSION_DENIED` | Check in on the school Wi-Fi |
| `FACE_CHECK_IN_REQUIRED` | 409 | `FAILED_PRECONDITION` | This school checks staff in with face and location |
| `CHECK_IN_CHALLENGE_INVALID` | 409 | `FAILED_PRECONDITION` | The check-in expired; start again |
| `FACE_ENGINE_UNAVAILABLE` | 503 | `UNAVAILABLE` | Face check-in is not available right now |
| `STUDENT_NOT_IN_CLASS` | 409 | `FAILED_PRECONDITION` | The student is not enrolled in that class |
| `FEE_ADJUSTMENT_EXCEEDS` | 409 | `FAILED_PRECONDITION` | The adjustment would take the voucher below zero or below what was already paid |
| `FEE_REFUND_EXCEEDS` | 409 | `FAILED_PRECONDITION` | The refund is more than was received and not yet refunded for this voucher |
| `FEE_REQUEST_NOT_PENDING` | 409 | `FAILED_PRECONDITION` | That request was already decided |
| `FEE_VOUCHER_SPLIT` | 409 | `FAILED_PRECONDITION` | This voucher cannot be split into installments |
| `FEE_HEAD_NAME_TAKEN` | 409 | `ALREADY_EXISTS` | A fee head with that name already exists |
| `PAYMENT_GATEWAY_NOT_AVAILABLE` | 409 | `FAILED_PRECONDITION` | Online payment is not available for this organization |
| `PAYMENT_WEBHOOK_REJECTED` | 401 | `UNAUTHENTICATED` | The payment provider notification could not be verified |
| `RESULTS_LOCKED` | 409 | `FAILED_PRECONDITION` | Marks can only be changed while the exam is a draft |
| `RESULTS_INVALID_TRANSITION` | 409 | `FAILED_PRECONDITION` | That change is not allowed from the exam’s current status |
| `RESULTS_INCOMPLETE` | 409 | `FAILED_PRECONDITION` | Every subject needs marks for every student before the exam can move on |
| `RESULTS_NOT_YOUR_SUBJECT` | 403 | `PERMISSION_DENIED` | You do not teach that subject in this class |
| `PAPER_LOCKED` | 409 | `FAILED_PRECONDITION` | The exam paper is submitted; it can be changed only after it is returned |
| `PAPER_EMPTY` | 409 | `FAILED_PRECONDITION` | Add at least one question before submitting the paper |
| `AI_UNAVAILABLE` | 503 | `UNAVAILABLE` | The AI service is not available right now; nothing was saved |
| `AI_QUOTA_EXCEEDED` | 429 | `RESOURCE_EXHAUSTED` | The AI allowance for this period is used; nothing was saved |
| `AI_BAD_OUTPUT` | 503 | `UNAVAILABLE` | The AI answered in a form that could not be used; nothing was saved |
| `AI_DISABLED` | 403 | `PERMISSION_DENIED` | AI tools are switched off for you in AI Settings |
| `AI_NOT_READY` | 409 | `FAILED_PRECONDITION` | That generation is still being written or has failed |
| `AI_PDF_NO_TEXT` | 422 | `INVALID_ARGUMENT` | The PDF has no text that can be read (for example a scan); nothing was saved |
| `LIBRARY_NO_COPIES` | 409 | `FAILED_PRECONDITION` | No copy of that book is available |
| `LIBRARY_ALREADY_RETURNED` | 409 | `FAILED_PRECONDITION` | That loan has already been returned |
| `LIBRARY_COPIES_IN_USE` | 409 | `FAILED_PRECONDITION` | More copies are on loan than the new total |
| `REQUISITION_INVALID_TRANSITION` | 409 | `FAILED_PRECONDITION` | That change is not allowed from the requisition’s current status |
| `INVENTORY_INSUFFICIENT_STOCK` | 409 | `FAILED_PRECONDITION` | There is not enough stock for that |
| `INVENTORY_WRONG_ITEM_KIND` | 409 | `FAILED_PRECONDITION` | That works on counted stock only; assets are tracked one by one |
| `INVENTORY_ARCHIVED` | 409 | `FAILED_PRECONDITION` | That item, place or supplier is archived |
| `INVENTORY_NEGATIVE_STOCK_IN_USE` | 409 | `FAILED_PRECONDITION` | Some stock is already below zero; correct it before turning negative stock off |
| `INVENTORY_PO_INVALID_TRANSITION` | 409 | `FAILED_PRECONDITION` | That change is not allowed from the purchase order’s current status |
| `INVENTORY_RECEIPT_EXCEEDS_ORDER` | 409 | `FAILED_PRECONDITION` | More was received than is still outstanding on the purchase order |
| `INVENTORY_ASSET_INVALID_TRANSITION` | 409 | `FAILED_PRECONDITION` | That change is not allowed from the asset’s current status |
| `INVENTORY_ASSET_NOT_ASSIGNED` | 409 | `FAILED_PRECONDITION` | The asset is not assigned to anyone |
| `INVENTORY_WRITE_OFF_NOT_PENDING` | 409 | `FAILED_PRECONDITION` | That write-off has already been decided |
| `INVENTORY_LINE_NEEDS_ITEM` | 409 | `FAILED_PRECONDITION` | Every line needs an item from the catalog before a purchase order can be made |
| `PLAN_FEATURE_NOT_INCLUDED` | 403 | `PERMISSION_DENIED` | Your plan does not include this feature |
| `PLAN_CAMPUS_LIMIT` | 409 | `RESOURCE_EXHAUSTED` | Your plan allows fewer campuses; archive a campus or choose a bigger plan |
| `PLAN_STUDENT_LIMIT` | 409 | `RESOURCE_EXHAUSTED` | Your plan allows fewer students; archive students or ask for a bigger plan |
| `PLAN_TEACHER_LIMIT` | 409 | `RESOURCE_EXHAUSTED` | Your plan allows fewer teachers; archive teachers or ask for a bigger plan |
| `PLAN_INSTITUTE_LIMIT` | 409 | `RESOURCE_EXHAUSTED` | Only the Enterprise plan has more than one institute in an organization |
| `MEETING_NOT_LIVE` | 409 | `FAILED_PRECONDITION` | The meeting has not started or has already ended |
| `MEETING_BANNED` | 403 | `PERMISSION_DENIED` | The teacher has removed you from this meeting |
| `COMMS_TEMPLATE_INVALID` | 400 | `INVALID_ARGUMENT` | The message template is not valid |
| `COMMS_NO_RECIPIENTS` | 400 | `INVALID_ARGUMENT` | The audience has nobody in it |
| `COMMS_CHANNEL_NOT_READY` | 409 | `FAILED_PRECONDITION` | A chosen channel is not set up and switched on |
| `COMMS_SANDBOX_REFUSED` | 403 | `PERMISSION_DENIED` | Test mode cannot be used on the live service |
| `COMMS_CAMPAIGN_STATE` | 409 | `FAILED_PRECONDITION` | That change is not allowed from the campaign’s current status |
| `MEETING_LOCKED` | 403 | `PERMISSION_DENIED` | The teacher has locked this meeting |
| `MEETING_NOT_IN_ROOM` | 409 | `FAILED_PRECONDITION` | Join the meeting before doing this |
| `MEETING_SCREEN_BUSY` | 409 | `FAILED_PRECONDITION` | Someone else is already sharing their screen |
| `MEETING_NO_STUDENTS` | 400 | `INVALID_ARGUMENT` | Choose at least one student for the meeting |
| `MEETING_VIDEO_NOT_CONFIGURED` | 503 | `UNAVAILABLE` | Video is not set up for Edura yet; the whiteboard and chat still work |
| `RECORDING_NOT_CONFIGURED` | 503 | `UNAVAILABLE` | Recording is not set up for Edura yet |
| `RECORDING_BUSY` | 409 | `FAILED_PRECONDITION` | This meeting is already being recorded |
| `RECORDING_NOT_RUNNING` | 409 | `FAILED_PRECONDITION` | Nothing is being recorded right now |
| `RECORDING_NOT_READY` | 409 | `FAILED_PRECONDITION` | This recording is still being made |
| `RECORDING_EXPIRED` | 410 | `NOT_FOUND` | This recording was deleted after 72 hours |
| `ADMISSIONS_NOT_APPROVED` | 409 | `FAILED_PRECONDITION` | Only an approved enquiry can be enrolled |
| `ADMISSIONS_ALREADY_ENROLLED` | 409 | `FAILED_PRECONDITION` | This enquiry has already been enrolled |
| `ADMISSIONS_CLOSED` | 409 | `FAILED_PRECONDITION` | This enquiry is enrolled or merged and can no longer be changed |
| `ADMISSIONS_DECISION_PENDING` | 409 | `FAILED_PRECONDITION` | A decision on this enquiry is already waiting for approval |
| `ADMISSIONS_REOPEN_REQUIRED` | 409 | `FAILED_PRECONDITION` | This enquiry has a decision; confirm that moving it back cancels the decision |
| `ADMISSIONS_STAGE_IN_USE` | 409 | `FAILED_PRECONDITION` | Enquiries are in this stage, or it is the last one of its kind |
| `ADMISSIONS_BOT_CHECK_FAILED` | 400 | `INVALID_ARGUMENT` | The security check was not passed |
| `INTEGRATION_LIMIT` | 409 | `FAILED_PRECONDITION` | The organization already has the most API keys or webhooks allowed |
| `WEBHOOK_URL_NOT_ALLOWED` | 400 | `INVALID_ARGUMENT` | The webhook address is not allowed |
| `ORG_SUPER_ADMIN_ONLY` | 403 | `PERMISSION_DENIED` | Only a Super Admin of the organization can do this |
| `ORG_LAST_SUPER_ADMIN` | 409 | `FAILED_PRECONDITION` | An organization must keep at least one Super Admin |
| `ORG_DEFAULT_PAYMENT_IN_USE` | 409 | `FAILED_PRECONDITION` | Make another payment entry the default before deleting this one |
| `ORG_SHARED_KIND_UNAVAILABLE` | 409 | `FAILED_PRECONDITION` | This kind of shared item cannot be copied into an institute on this installation |
| `FRANCHISE_NO_AGREEMENT` | 409 | `FAILED_PRECONDITION` | This institute has no active franchise agreement |
| `FRANCHISE_INVOICE_EXISTS` | 409 | `FAILED_PRECONDITION` | An invoice for this institute and month already exists |
| `FRANCHISE_OVERPAYMENT` | 409 | `FAILED_PRECONDITION` | The payment is more than the invoice still owes |
| `FRANCHISE_INVOICE_VOID` | 409 | `FAILED_PRECONDITION` | This invoice has been voided |
| `FRANCHISE_HAS_PAYMENTS` | 409 | `FAILED_PRECONDITION` | An invoice with payments cannot be voided; record a credit adjustment instead |
| `REPORT_UNKNOWN` | 404 | `NOT_FOUND` | There is no such report |
| `REPORT_TOO_LARGE` | 409 | `FAILED_PRECONDITION` | The report has too many rows to export; narrow the date range or the campus |
| `REPORT_RECIPIENT_NOT_ALLOWED` | 400 | `INVALID_ARGUMENT` | Every recipient must be staff who may open this report |

## Payroll (os-s4)

| Code | HTTP | Google | Meaning |
| ---- | ---- | ------ | ------- |
| `PAYROLL_RUN_EXISTS` | 409 | `ALREADY_EXISTS` | This campus already has a payroll run for that month |
| `PAYROLL_RUN_NOT_DRAFT` | 409 | `FAILED_PRECONDITION` | Only a draft payroll run can be changed |
| `PAYROLL_RUN_LOCKED` | 409 | `FAILED_PRECONDITION` | An approved payroll run is locked; correct it with an adjustment run |
| `PAYROLL_RUN_INVALID_TRANSITION` | 409 | `FAILED_PRECONDITION` | That change is not allowed from the payroll run’s current status |
| `PAYROLL_RUN_EMPTY` | 409 | `FAILED_PRECONDITION` | The payroll run has no payslips |
| `PAYROLL_NEGATIVE_NET` | 409 | `FAILED_PRECONDITION` | A payslip has a negative net pay; fix it before submitting the run |
| `PAYROLL_NOT_APPROVED` | 409 | `FAILED_PRECONDITION` | Only an approved payroll run can be paid |
| `PAYROLL_ALREADY_PAID` | 409 | `ALREADY_EXISTS` | That payslip has already been paid |
| `PAYROLL_STALE_RUN` | 409 | `FAILED_PRECONDITION` | Loans or pay changed since this run was calculated; recalculate it |
| `PAYROLL_ADJUSTMENT_TARGET` | 409 | `FAILED_PRECONDITION` | Only an approved or paid payroll run can be corrected by an adjustment run |
| `PAYROLL_LOAN_STATE` | 409 | `FAILED_PRECONDITION` | That change is not possible for the loan as it stands |
| `PAYROLL_NOT_CONFIGURED` | 409 | `FAILED_PRECONDITION` | Approvals are not available yet, so a payroll run cannot be submitted |
