import { randomUUID } from 'node:crypto';

// What Rahbar may PROPOSE (agent.ts). Each entry is one existing write route, used exactly as its
// screen uses it: the route still checks permission, plan, campus and every value when the person
// presses Confirm. `permission` only keeps an action out of the list for people who could not use it.
// Adding an action: copy the body rules from the route's zod schema; actions.test.ts checks routes exist.

export interface Field {
  /** Body key (dotted for nested: guardian.email) or a ":param" name in path. */
  key: string;
  label: string;
  type: 'text' | 'email' | 'tel' | 'date' | 'number' | 'money' | 'textarea' | 'list';
  required?: boolean;
  /** Fixed choices. */
  options?: { value: string; label: string }[];
  /** Choices read from a GET route with the person's session (shown to the person, never the model). */
  from?: {
    path: string;
    rows?: (data: unknown) => unknown[];
    value: (row: never) => string;
    label: (row: never) => string;
  };
  /** Send the one chosen value as a one-item array. */
  wrap?: boolean;
}

export interface Action {
  name: string;
  /** Card heading. */
  title: string;
  /** For the model: when to use it. */
  description: string;
  method: 'POST' | 'PUT' | 'PATCH';
  path: string;
  permission?: string;
  /** Staff only (students and parents never see it). */
  staff?: boolean;
  fields: Field[];
  /** Body values the person does not choose. */
  fixed?: () => Record<string, unknown>;
  /** Shown after it is done. */
  done: string;
  /** Response values to show (one-time passwords, receipt numbers): dotted key -> label. */
  result?: Record<string, string>;
  /** Edura screen for "Open in Edura". */
  screen?: string;
}

type Row = Record<string, string>;
const CLASSES: Field['from'] = {
  path: '/academics/classes',
  value: (r: Row) => r.id ?? '',
  label: (r: Row) => (r.sectionName ? `${r.name} (${r.sectionName})` : (r.name ?? '')),
};
const STUDENTS: Field['from'] = {
  path: '/people/students',
  value: (r: Row) => r.userId ?? '',
  label: (r: Row) => r.name ?? '',
};
const TEACHERS: Field['from'] = {
  path: '/people/staff',
  rows: (d) => (Array.isArray(d) ? d.filter((r) => (r as { isTeacher?: boolean }).isTeacher) : []),
  value: (r: Row) => r.userId ?? '',
  label: (r: Row) => r.name ?? '',
};
const opts = (...v: string[]) =>
  v.map((x) => ({ value: x, label: x.replaceAll('_', ' ').replace(/^./, (c) => c.toUpperCase()) }));

const staffDetails: Field[] = [
  { key: 'details.salaryMinor', label: 'Monthly salary (Rs)', type: 'money', required: true },
  { key: 'details.phone', label: 'Phone', type: 'tel' },
  { key: 'details.designation', label: 'Designation', type: 'text' },
];

export const ACTIONS: Action[] = [
  {
    name: 'add_student',
    title: 'Add a student',
    description:
      'Enrol a new student with a login and a parent account. Username: 3-30 lowercase letters, digits, dot, dash or underscore.',
    method: 'POST',
    path: '/people/students',
    permission: 'people:manage',
    fields: [
      { key: 'name', label: 'Student name', type: 'text', required: true },
      { key: 'username', label: 'Username', type: 'text', required: true },
      { key: 'guardian.name', label: 'Parent name', type: 'text', required: true },
      { key: 'guardian.email', label: 'Parent email', type: 'email', required: true },
      { key: 'guardian.phone', label: 'Parent mobile (03xx…)', type: 'tel', required: true },
      { key: 'placement.classId', label: 'Class', type: 'text', from: CLASSES },
      { key: 'placement.rollNo', label: 'Roll no. (needed with a class)', type: 'text' },
    ],
    done: 'Student added.',
    result: {
      username: 'Username',
      tempPassword: 'Temporary password',
      'guardian.email': 'Parent sign-in',
      'guardian.tempPassword': 'Parent temporary password',
    },
    screen: '/students',
  },
  {
    name: 'add_teacher',
    title: 'Add a teacher',
    description: 'Add a teacher with an Edura login.',
    method: 'POST',
    path: '/people/staff',
    permission: 'people:manage',
    fields: [
      { key: 'name', label: 'Name', type: 'text', required: true },
      { key: 'email', label: 'Email', type: 'email', required: true },
      ...staffDetails,
    ],
    fixed: () => ({ roleKey: 'teacher' }),
    done: 'Teacher added.',
    result: { email: 'Sign-in', tempPassword: 'Temporary password', employeeId: 'Employee ID' },
    screen: '/staff',
  },
  {
    name: 'add_staff',
    title: 'Add a staff member',
    description:
      'Add non-teaching staff (accountant, principal, librarian, ...) with an Edura login.',
    method: 'POST',
    path: '/people/staff',
    permission: 'people:manage',
    fields: [
      { key: 'name', label: 'Name', type: 'text', required: true },
      { key: 'email', label: 'Email', type: 'email', required: true },
      {
        key: 'roleKey',
        label: 'Role',
        type: 'text',
        required: true,
        options: opts(
          'administrator',
          'campus_admin',
          'principal',
          'accountant',
          'hr',
          'librarian',
          'admission_officer',
          'store_keeper',
        ),
      },
      ...staffDetails,
    ],
    done: 'Staff member added.',
    result: { email: 'Sign-in', tempPassword: 'Temporary password', employeeId: 'Employee ID' },
    screen: '/staff',
  },
  {
    name: 'edit_student_profile',
    title: "Update a student's profile",
    description: "Change a student's gender, date of birth, phone, address or admission number.",
    method: 'PATCH',
    path: '/people/students/:userId/profile',
    permission: 'people:manage',
    fields: [
      { key: 'userId', label: 'Student', type: 'text', required: true, from: STUDENTS },
      { key: 'gender', label: 'Gender', type: 'text', options: opts('male', 'female', 'other') },
      { key: 'dateOfBirth', label: 'Date of birth', type: 'date' },
      { key: 'phone', label: 'Phone (03xx…)', type: 'tel' },
      { key: 'address', label: 'Address', type: 'textarea' },
      { key: 'admissionNo', label: 'Admission no.', type: 'text' },
    ],
    done: 'Profile updated.',
    screen: '/students',
  },
  {
    name: 'create_class',
    title: 'Create a class',
    description: 'Create a class (for example Grade 5 A) in a section.',
    method: 'POST',
    path: '/academics/classes',
    permission: 'academics:manage',
    fields: [
      {
        key: 'sectionId',
        label: 'Section',
        type: 'text',
        required: true,
        from: {
          path: '/academics/sections',
          value: (r: Row) => r.id ?? '',
          label: (r: Row) => r.name ?? '',
        },
      },
      { key: 'name', label: 'Class name', type: 'text', required: true },
      { key: 'capacity', label: 'Capacity', type: 'number' },
      { key: 'classTeacherUserId', label: 'Class teacher', type: 'text', from: TEACHERS },
    ],
    done: 'Class created.',
    screen: '/academics/classes',
  },
  {
    name: 'create_course',
    title: 'Create a course',
    description: 'Create a course (a subject taught to a class), optionally with its teacher.',
    method: 'POST',
    path: '/courses',
    permission: 'courses:manage',
    fields: [
      { key: 'name', label: 'Course name', type: 'text', required: true },
      { key: 'classId', label: 'Class', type: 'text', required: true, from: CLASSES },
      { key: 'teacherUserId', label: 'Teacher', type: 'text', from: TEACHERS },
      { key: 'code', label: 'Code', type: 'text' },
    ],
    done: 'Course created.',
    screen: '/courses',
  },
  {
    name: 'create_homework',
    title: 'Set homework',
    description: 'Give homework to a class; the class is notified.',
    method: 'POST',
    path: '/homework',
    permission: 'homework:manage',
    fields: [
      { key: 'classId', label: 'Class', type: 'text', required: true, from: CLASSES },
      { key: 'title', label: 'Title', type: 'text', required: true },
      { key: 'instructions', label: 'Instructions', type: 'textarea' },
      { key: 'dueOn', label: 'Due on', type: 'date', required: true },
      { key: 'maxMarks', label: 'Marks', type: 'number' },
    ],
    done: 'Homework set.',
    screen: '/academics/homework',
  },
  {
    name: 'collect_fee',
    title: 'Collect a fee payment',
    description:
      "Record money received from a student's family; it pays their oldest vouchers first.",
    method: 'POST',
    path: '/fees/students/:id/collect',
    permission: 'fees:manage',
    fields: [
      { key: 'id', label: 'Student', type: 'text', required: true, from: STUDENTS },
      { key: 'amountMinor', label: 'Amount (Rs)', type: 'money', required: true },
      { key: 'receivedOn', label: 'Received on', type: 'date', required: true },
      {
        key: 'method',
        label: 'Paid by',
        type: 'text',
        required: true,
        options: opts('cash', 'bank_transfer', 'mobile_wallet', 'cheque', 'other'),
      },
      { key: 'reference', label: 'Reference', type: 'text' },
    ],
    fixed: () => ({ idempotencyKey: randomUUID() }),
    done: 'Payment recorded.',
    result: { receiptNo: 'Receipt no.' },
    screen: '/finance/collect',
  },
  {
    name: 'create_voucher',
    title: 'Create a fee voucher',
    description: 'Charge one student a fee (amount in whole rupees).',
    method: 'POST',
    path: '/fees/vouchers',
    permission: 'fees:manage',
    fields: [
      {
        key: 'studentUserIds',
        label: 'Student',
        type: 'text',
        required: true,
        from: STUDENTS,
        wrap: true,
      },
      { key: 'title', label: 'Title', type: 'text', required: true },
      { key: 'amountPkr', label: 'Amount (Rs)', type: 'number', required: true },
      { key: 'dueOn', label: 'Due on', type: 'date', required: true },
    ],
    done: 'Voucher created.',
    screen: '/fees',
  },
  {
    name: 'send_announcement',
    title: 'Send an announcement',
    description:
      'Announce something to staff, students and/or parents, optionally only one class. Audience: comma separated from staff, students, guardians.',
    method: 'POST',
    path: '/communications',
    permission: 'comms:send',
    fields: [
      {
        key: 'kind',
        label: 'Kind',
        type: 'text',
        required: true,
        options: opts('announcement', 'notice', 'event', 'exam'),
      },
      { key: 'title', label: 'Title', type: 'text', required: true },
      { key: 'body', label: 'Message', type: 'textarea', required: true },
      { key: 'audience', label: 'To (staff, students, guardians)', type: 'list', required: true },
      { key: 'classId', label: 'Only this class', type: 'text', from: CLASSES },
    ],
    done: 'Announcement sent.',
    result: { recipients: 'People reached' },
    screen: '/communications',
  },
  {
    name: 'send_message',
    title: 'Send a message',
    description: 'Start a private chat message to one person.',
    method: 'POST',
    path: '/messages/threads',
    fields: [
      {
        key: 'toUserId',
        label: 'To',
        type: 'text',
        required: true,
        from: {
          path: '/messages/recipients',
          value: (r: Row) => r.id ?? '',
          label: (r: Row) => (r.kind ? `${r.name} (${r.kind})` : (r.name ?? '')),
        },
      },
      { key: 'body', label: 'Message', type: 'textarea', required: true },
    ],
    done: 'Message sent.',
    screen: '/messages',
  },
  {
    name: 'add_enquiry',
    title: 'Add an admission enquiry',
    description: 'Record a family asking about admission.',
    method: 'POST',
    path: '/admissions/enquiries',
    permission: 'admissions:manage',
    fields: [
      { key: 'childName', label: 'Child name', type: 'text', required: true },
      { key: 'guardianName', label: 'Parent name', type: 'text', required: true },
      { key: 'guardianPhone', label: 'Parent mobile (03xx…)', type: 'tel', required: true },
      {
        key: 'source',
        label: 'Heard about us from',
        type: 'text',
        required: true,
        from: {
          path: '/admissions/settings',
          rows: (d) => (d as { sources?: string[] } | null)?.sources ?? [],
          value: (r: string) => r,
          label: (r: string) => r,
        },
      },
      { key: 'desiredClass', label: 'Class wanted', type: 'text' },
      { key: 'note', label: 'Note', type: 'textarea' },
    ],
    done: 'Enquiry added.',
    result: { ref: 'Reference' },
    screen: '/admissions/enquiries',
  },
  {
    name: 'apply_leave',
    title: 'Apply for leave',
    description: 'Apply for your own leave.',
    method: 'POST',
    path: '/me/leave/applications',
    staff: true,
    fields: [
      {
        key: 'leaveTypeId',
        label: 'Leave type',
        type: 'text',
        required: true,
        from: {
          path: '/me/leave/types',
          value: (r: Row) => r.id ?? '',
          label: (r: Row) => r.name ?? '',
        },
      },
      { key: 'from', label: 'From', type: 'date', required: true },
      { key: 'to', label: 'To', type: 'date', required: true },
      { key: 'reason', label: 'Reason', type: 'textarea' },
    ],
    fixed: () => ({ idempotencyKey: randomUUID() }),
    done: 'Leave applied for.',
    screen: '/leave',
  },
  {
    name: 'decide_leave',
    title: 'Approve or reject leave',
    description: "Decide a staff member's pending leave request. Rejecting needs a note.",
    method: 'POST',
    path: '/leave/applications/:id/decide',
    permission: 'leave:approve',
    fields: [
      {
        key: 'id',
        label: 'Request',
        type: 'text',
        required: true,
        from: {
          path: '/leave/applications?status=pending&pageSize=100',
          rows: (d) => (d as { items?: unknown[] } | null)?.items ?? [],
          value: (r: Row) => r.id ?? '',
          label: (r: Row) => `${r.name}: ${r.typeName}, ${r.from} to ${r.to}`,
        },
      },
      {
        key: 'decision',
        label: 'Decision',
        type: 'text',
        required: true,
        options: opts('approve', 'reject'),
      },
      { key: 'note', label: 'Note', type: 'text' },
    ],
    done: 'Decision saved.',
    screen: '/hr/leave',
  },
];
