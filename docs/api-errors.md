# API error codes

Mirrors `backend/src/platform/errors/error-codes.ts` (the single source of truth). Update this page by hand when the catalog changes; a test fails if the two disagree (missing code, extra code, or different HTTP status).

## Response format

Every error is `application/problem+json` (RFC 9457):

```json
{
  "type": "urn:edura:error:AUTH_INVALID_CREDENTIALS",
  "title": "The credentials are invalid",
  "status": 401,
  "code": "AUTH_INVALID_CREDENTIALS",
  "detail": null,
  "requestId": "req-1"
}
```

- Clients branch on **`code`**. `title` and `detail` are for humans and may change; `detail` carries field errors for `VALIDATION_FAILED`.
- Codes are UPPER_SNAKE, domain-prefixed, **never renamed or reused** once released; each maps to exactly one HTTP status.
- Internal failures are always `INTERNAL_ERROR` with no internals exposed; `requestId` correlates with server logs.
- Database unique-constraint violations surface as `RESOURCE_CONFLICT`; framework errors (unknown route, malformed body) map to the generic codes by status.
- New errors: add the code to the catalog, throw `new AppError('CODE')`, add a row here. Throwing bare Nest exceptions is rejected by a test.

## Generic

| Code | HTTP | Meaning |
| ---- | ---- | ------- |
| `BAD_REQUEST` | 400 | The request is malformed |
| `VALIDATION_FAILED` | 400 | The request body or parameters failed validation |
| `RESOURCE_NOT_FOUND` | 404 | The resource was not found |
| `METHOD_NOT_ALLOWED` | 405 | The HTTP method is not allowed for this resource |
| `RESOURCE_CONFLICT` | 409 | The request conflicts with the current state |
| `PAYLOAD_TOO_LARGE` | 413 | The request body is too large |
| `UNSUPPORTED_MEDIA_TYPE` | 415 | The content type is not supported |
| `RATE_LIMITED` | 429 | Too many requests; try again later |
| `ORIGIN_NOT_ALLOWED` | 403 | The request origin is not allowed |
| `INTERNAL_ERROR` | 500 | An unexpected error occurred |
| `SERVICE_NOT_READY` | 503 | The service is not ready |
| `SERVICE_UNAVAILABLE` | 503 | The service is temporarily unavailable |

## Authentication

| Code | HTTP | Meaning |
| ---- | ---- | ------- |
| `AUTH_UNAUTHENTICATED` | 401 | A valid session is required |
| `AUTH_INVALID_CREDENTIALS` | 401 | The credentials are invalid |
| `AUTH_WRONG_SIGN_IN_DOOR` | 403 | This account signs in through a different door |
| `AUTH_MFA_CODE_REQUIRED` | 401 | A one-time or recovery code is required to sign in |
| `AUTH_MFA_INVALID_CODE` | 401 | The one-time code is invalid or already used |
| `AUTH_MFA_VERIFICATION_REQUIRED` | 403 | Multi-factor authentication must be completed before this action |
| `AUTH_MFA_ALREADY_ENABLED` | 409 | Multi-factor authentication is already enabled |
| `AUTH_MFA_NOT_STARTED` | 409 | Multi-factor enrolment has not been started |
| `AUTH_PASSWORD_CHANGE_REQUIRED` | 403 | The temporary password must be changed before using the application |
| `AUTH_CURRENT_PASSWORD_INCORRECT` | 400 | The current password is incorrect |
| `MCP_CONNECTION_LIMIT` | 409 | You already have 5 AI app connections; remove one first |

## People

| Code | HTTP | Meaning |
| ---- | ---- | ------- |
| `PEOPLE_USERNAME_TAKEN` | 409 | That username is already used in this institution |
| `PEOPLE_EMAIL_IN_USE` | 409 | That email address already belongs to another account |
| `LETTER_TEMPLATE_INVALID` | 400 | The letter template uses an unknown placeholder |

## Courses, attendance, assessments and fees

| Code | HTTP | Meaning |
| ---- | ---- | ------- |
| `STUDENT_NOT_ACTIVE` | 409 | The student is not active yet (payment for the student is pending) |
| `COURSE_TEACHER_INVALID` | 400 | The chosen person is not a teacher here |
| `ATTENDANCE_DATE_IN_FUTURE` | 400 | Attendance cannot be marked for a future date |
| `ASSESSMENT_PUBLISHED` | 409 | Published results can no longer be changed |
| `RESULT_MARKS_EXCEED_TOTAL` | 400 | Marks cannot be more than the total marks |
| `FEE_OVERPAYMENT` | 409 | The payment is more than the amount still owed |
| `STORAGE_NOT_CONFIGURED` | 503 | File storage is not set up yet |
| `CONTENT_HAS_PROGRESS` | 409 | Students have already worked on this, so it cannot be deleted |
| `PATHWAY_NOT_ELIGIBLE` | 409 | The pathway is not finished yet |
| `GAMES_OLD_FILE_FORMAT` | 415 | Old .doc and .ppt files cannot be read; save the file as .docx or .pptx |
| `GAMES_NO_TEXT` | 422 | No text could be read from the file (a scanned document has only pictures of pages) |
| `GAMES_LOCKED` | 409 | This level or quiz is not open yet |
| `GAMES_NOT_PLAYABLE` | 409 | This level does not have enough questions for that game |
| `GAMES_ROUND_ANSWERED` | 409 | That round has already been answered |
| `GAMES_CLASS_NOT_ENABLED` | 409 | Play & Learn is not switched on for this course’s class |
| `QUIZ_NOT_A_QUIZ` | 400 | Only an assessment of kind quiz or test can have a quiz |
| `QUIZ_INVALID` | 400 | The quiz is not ready to open to students |
| `QUIZ_NOT_LIVE` | 409 | The quiz is not open to students |
| `QUIZ_NOT_OPEN` | 409 | The quiz is outside its opening and closing times |
| `QUIZ_NO_ATTEMPTS_LEFT` | 409 | No attempts are left on this quiz |
| `QUIZ_HAS_ATTEMPTS` | 409 | Questions cannot change once students have attempted the quiz |
| `QUIZ_ATTEMPT_CLOSED` | 409 | This attempt has ended and no longer accepts answers |
| `QUIZ_ATTEMPTS_OPEN` | 409 | Some attempts are still in progress |
| `QUIZ_PENDING_REVIEW` | 409 | Some answers still need to be marked before results can be published |

## Sign-up

| Code | HTTP | Meaning |
| ---- | ---- | ------- |
| `SIGNUP_UNAVAILABLE` | 409 | That email address or school code cannot be used to sign up (one answer for both) |
| `SIGNUP_CODE_UNAVAILABLE` | 409 | That school code is not available |

## Tenancy

| Code | HTTP | Meaning |
| ---- | ---- | ------- |
| `TENANT_NOT_A_MEMBER` | 403 | The user is not a member of that institution |
| `TENANT_NOT_SELECTED` | 403 | Select an institution before using this resource |
| `TENANT_MISMATCH` | 403 | The requested institution does not match the session |
| `CAMPUS_NOT_SELECTED` | 403 | Choose a campus before doing this |
| `CAMPUS_NOT_ALLOWED` | 403 | You do not have access to that campus |
| `CAMPUS_CODE_TAKEN` | 409 | Another campus already uses this code |
| `CAMPUS_LAST_ACTIVE` | 409 | An organization must keep at least one active campus |
| `CAMPUS_ARCHIVED` | 409 | The campus is archived |
| `QUOTE_LOCKED` | 409 | This quote is approved and can no longer be changed |
| `QUOTE_EMPTY` | 409 | A quote needs at least one student |
| `CAMPUS_SHARED_OWNER_ONLY` | 403 | Only the owner can add a record shared by all campuses |
| `CAMPUS_KEY_CLASH` | 409 | That name or code is already used in this campus or by a record shared by all campuses |

## Authorization

| Code | HTTP | Meaning |
| ---- | ---- | ------- |
| `AUTHZ_PERMISSION_DENIED` | 403 | You do not have permission to perform this action |
| `AUTHZ_ROUTE_UNDECLARED` | 403 | The route has no access declaration (denied by default) |
| `ROLE_UNKNOWN_PERMISSION` | 400 | The role references a permission that does not exist |
| `ROLE_GRANT_EXCEEDS_HELD` | 403 | A role cannot grant permissions the actor does not hold |

## Academics, finance, results, library, requisitions, plans

| Code | HTTP | Meaning |
| ---- | ---- | ------- |
| `ACADEMICS_NO_CURRENT_SESSION` | 409 | Set a current academic session before doing this |
| `ACADEMICS_CLASS_FULL` | 409 | The class has reached its capacity |
| `ACADEMICS_CLASS_HAS_STUDENTS` | 409 | The class has (or had) students |
| `ACADEMICS_CLASS_IN_USE` | 409 | Records already use this class |
| `ACADEMICS_ROLL_NO_TAKEN` | 409 | That roll no. is already used in this class |
| `HOMEWORK_ALREADY_GRADED` | 409 | This homework has already been marked, so it can no longer be changed |
| `ACADEMICS_ALREADY_ENROLLED` | 409 | The student already has a class in that academic year |
| `ACADEMICS_WRONG_YEAR` | 409 | That class belongs to a different academic year |
| `ACADEMICS_PERIOD_OVERLAP` | 409 | That period overlaps another period |
| `TIMETABLE_CLASS_CONFLICT` | 409 | The class already has a lesson in that slot |
| `TIMETABLE_TEACHER_CONFLICT` | 409 | The teacher is already teaching another class in that slot |
| `TIMETABLE_ROOM_CONFLICT` | 409 | The room is already used by another class in that slot |
| `TIMETABLE_BREAK_PERIOD` | 400 | Lessons cannot be placed in a break period |
| `ATTENDANCE_FINALIZED` | 409 | Attendance for that day is finalised; only an administrator can correct it |
| `FACE_NOT_ENROLLED` | 409 | Set up face check-in before checking in |
| `FACE_ALREADY_ENROLLED` | 409 | A face is already on file; ask the Owner to allow a re-scan |
| `FACE_NOT_FOUND` | 422 | Exactly one clear face must be visible in every photo |
| `FACE_NOT_MATCHED` | 403 | The face does not match the one on file |
| `LIVENESS_FAILED` | 403 | The head turns did not follow the instructions |
| `LOCATION_OUTSIDE_SCHOOL` | 403 | You are not at school |
| `LOCATION_TOO_IMPRECISE` | 422 | Your location is not precise enough |
| `SCHOOL_WIFI_REQUIRED` | 403 | Check in on the school Wi-Fi |
| `FACE_CHECK_IN_REQUIRED` | 409 | This school checks staff in with face and location |
| `CHECK_IN_CHALLENGE_INVALID` | 409 | The check-in expired; start again |
| `FACE_ENGINE_UNAVAILABLE` | 503 | Face check-in is not available right now |
| `STUDENT_NOT_IN_CLASS` | 409 | The student is not enrolled in that class |
| `FEE_ADJUSTMENT_EXCEEDS` | 409 | The adjustment would take the voucher below zero or below what was already paid |
| `RESULTS_LOCKED` | 409 | Marks can only be changed while the exam is a draft |
| `RESULTS_INVALID_TRANSITION` | 409 | That change is not allowed from the exam’s current status |
| `RESULTS_INCOMPLETE` | 409 | Every subject needs marks for every student before the exam can move on |
| `RESULTS_NOT_YOUR_SUBJECT` | 403 | You do not teach that subject in this class |
| `LIBRARY_NO_COPIES` | 409 | No copy of that book is available |
| `LIBRARY_ALREADY_RETURNED` | 409 | That loan has already been returned |
| `LIBRARY_COPIES_IN_USE` | 409 | More copies are on loan than the new total |
| `REQUISITION_INVALID_TRANSITION` | 409 | That change is not allowed from the requisition’s current status |
| `PLAN_FEATURE_NOT_INCLUDED` | 403 | Your plan does not include this feature |
| `PLAN_CAMPUS_LIMIT` | 409 | Your plan allows fewer campuses; archive a campus or choose a bigger plan |
| `PLAN_STUDENT_LIMIT` | 409 | Your plan allows fewer students; archive students or ask for a bigger plan |
| `PLAN_TEACHER_LIMIT` | 409 | Your plan allows fewer teachers; archive teachers or ask for a bigger plan |
| `PLAN_INSTITUTE_LIMIT` | 409 | Only the Enterprise plan has more than one institute in an organization |
| `MEETING_NOT_LIVE` | 409 | The meeting has not started or has already ended |
| `MEETING_BANNED` | 403 | The teacher has removed you from this meeting |
| `MEETING_LOCKED` | 403 | The teacher has locked this meeting |
| `MEETING_NOT_IN_ROOM` | 409 | Join the meeting before doing this |
| `MEETING_SCREEN_BUSY` | 409 | Someone else is already sharing their screen |
| `MEETING_NO_STUDENTS` | 400 | Choose at least one student for the meeting |
| `MEETING_VIDEO_NOT_CONFIGURED` | 503 | Video is not set up for Edura yet; the whiteboard and chat still work |
| `INTEGRATION_LIMIT` | 409 | The organization already has the most API keys or webhooks allowed |
| `WEBHOOK_URL_NOT_ALLOWED` | 400 | The webhook address is not allowed |
| `ORG_SUPER_ADMIN_ONLY` | 403 | Only a Super Admin of the organization can do this |
| `ORG_LAST_SUPER_ADMIN` | 409 | An organization must keep at least one Super Admin |
