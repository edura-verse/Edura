import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:edura_mobile/core/format.dart';

/// Stands in for the website's /api in tests. Each route answers (status, body, set-cookie);
/// every request is recorded so tests can check what the app sent.
class FakeApi implements HttpClientAdapter {
  FakeApi(this.routes);

  /// 'GET /auth/me' -> answer. Replace entries during a test to change what the server says.
  final Map<String, Answer Function(RequestOptions)> routes;
  final requests = <RequestOptions>[];

  List<String> get calls => [for (final r in requests) '${r.method} ${r.path}'];

  @override
  Future<ResponseBody> fetch(RequestOptions o, Stream<Uint8List>? body, Future<void>? cancel) async {
    requests.add(o);
    final route = routes['${o.method} ${o.path}'];
    if (route == null) throw DioException.connectionError(requestOptions: o, reason: 'offline');
    final a = route(o);
    return ResponseBody.fromString(
      a.body == null ? '' : jsonEncode(a.body),
      a.status,
      headers: {
        'content-type': [a.status >= 400 ? 'application/problem+json' : 'application/json'],
        if (a.setCookie != null) 'set-cookie': [a.setCookie!],
        if (a.retryAfter != null) 'retry-after': ['${a.retryAfter}'],
      },
    );
  }

  @override
  void close({bool force = false}) {}
}

class Answer {
  const Answer(this.status, [this.body, this.setCookie, this.retryAfter]);
  final int status;
  final Object? body;
  final String? setCookie;
  final int? retryAfter;
}

Answer ok(Object? body, {String? cookie}) => Answer(200, body, cookie);
Answer problem(int status, String code) => Answer(status, {'status': status, 'code': code, 'title': code});

const sessionCookie = 'edura_session=tok123; Max-Age=86400; Path=/; HttpOnly; SameSite=Lax';
const clearedCookie =
    'edura_session=; Max-Age=0; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; SameSite=Lax';

/// `GET /auth/me` for a school administrator who may see the overview and the audit log.
Map<String, Object?> adminMe({
  bool mfaRequired = false,
  bool mfaVerified = false,
  List<String> morePermissions = const [],
}) => {
  'displayName': 'Hassan Raza',
  'institutionName': 'Greenfield School',
  'institutionSlug': 'greenfield',
  'permissions': [
    'people:read',
    'people:manage',
    'audit:read',
    'attendance:mark',
    'fees:read',
    'fees:manage',
    ...morePermissions,
  ],
  'roles': ['principal'],
  'campus': {'id': 'c1', 'name': 'Main campus'},
  'orgLevel': false,
  'mfaRequired': mfaRequired,
  'mfaVerified': mfaVerified,
  'mustChangePassword': false,
  'plan': {'key': 'standard', 'features': <String>[]},
};

/// `GET /auth/me` for a student: no school overview.
const studentMe = {
  'userId': 's1',
  'displayName': 'Ayesha Khan',
  'institutionName': 'Greenfield School',
  'permissions': <String>[],
  'roles': ['student'],
  'campus': null,
  'orgLevel': false,
  'mfaRequired': false,
  'mfaVerified': false,
  'mustChangePassword': false,
  'plan': {'features': <String>[]},
};

/// `GET /dashboard`, shaped like DashboardService.summary (money in paisa, bigint as strings).
const dashboard = {
  'institution': {'name': 'Greenfield School'},
  'session': '2026–27',
  'term': 'Winter',
  'today': '2026-12-08',
  'stats': {
    'activeStudents': 428,
    'pendingStudents': 3,
    'classes': 14,
    'staff': 31,
    'attendanceToday': {'marked': 416, 'present': 392, 'percent': 94},
    'feeCollectedThisMonthMinor': 84250000,
    'outstandingMinor': 12600000,
  },
  'studentsByClass': [
    {'id': 'k1', 'name': 'Class 7-B', 'count': 32, 'markedToday': false},
    {'id': 'k2', 'name': 'Class 5-A', 'count': 28, 'markedToday': true},
  ],
  'attendanceTrend': [
    {'date': '2026-12-04', 'marked': 400, 'present': 360, 'percent': 90},
    {'date': '2026-12-05', 'marked': 400, 'present': 372, 'percent': 93},
    {'date': '2026-12-08', 'marked': 416, 'present': 392, 'percent': 94},
  ],
  'feesByMonth': [
    {'month': '2026-11', 'collectedMinor': 80300000},
    {'month': '2026-12', 'collectedMinor': 84250000},
  ],
  'feeStatus': [
    {'status': 'paid', 'vouchers': 304, 'balanceMinor': 0},
    {'status': 'overdue', 'vouchers': 28, 'balanceMinor': 9000000},
  ],
  'gender': <Object>[],
  'recentPayments': [
    {
      'id': 'p1',
      'student': 'Ayesha Khan',
      'amountMinor': '450000',
      'receivedOn': '2026-12-02',
      'method': 'cash',
    },
  ],
  'recentStudents': <Object>[],
};

const notifications = [
  {
    'id': 'n1',
    'kind': 'notice',
    'title': 'December vouchers are ready',
    'body': 'Send them to guardians.',
    'link': null,
    'read': false,
    'at': '2026-12-08 09:15:00.123+05',
  },
];

/// `GET /auth/me` for another role without the school overview.
Map<String, Object?> roleMe(
  String role, {
  String userId = 'u1',
  String name = 'Sana Malik',
  List<String> permissions = const [],
}) => {
  ...studentMe,
  'userId': userId,
  'displayName': name,
  'roles': [role],
  'permissions': permissions,
  'campus': {'id': 'c1', 'name': 'Main campus'},
};

/// Today in Pakistan, as the app's role homes see it (1 = Monday).
int get todayPk => nowPk().weekday;

/// What a teacher's home reads: two lessons today (shown in time order), one on another day, one
/// register still open, homework with work to review and unread messages.
Map<String, Answer Function(RequestOptions)> teacherRoutes() => {
  'GET /auth/me': (_) => ok(
    roleMe(
      'teacher',
      userId: 't1',
      permissions: [
        'academics:read',
        'attendance:read',
        'attendance:mark',
        'courses:read',
        'homework:manage',
      ],
    ),
  ),
  'GET /communications/notifications': (_) => ok(<Object>[]),
  'GET /timetable/view': (_) => ok([
    {
      'classId': 'k2',
      'className': 'Grade 5',
      'day': todayPk,
      'periodId': 'p2',
      'subject': 'Science',
      'teacherUserId': 't1',
      'room': 'Lab',
    },
    {
      'classId': 'k1',
      'className': 'Grade 7',
      'day': todayPk,
      'periodId': 'p1',
      'subject': 'Mathematics',
      'teacherUserId': 't1',
      'room': null,
    },
    {
      'classId': 'k1',
      'className': 'Grade 7',
      'day': todayPk % 7 + 1,
      'periodId': 'p1',
      'subject': 'English',
      'teacherUserId': 't1',
      'room': null,
    },
  ]),
  'GET /timetable/periods': (_) => ok([
    {'id': 'p1', 'periodNo': 1, 'name': '1', 'startsAt': '00:00:00', 'endsAt': '00:40:00', 'isBreak': false},
    {'id': 'p2', 'periodNo': 2, 'name': '2', 'startsAt': '23:59:00', 'endsAt': '23:59:30', 'isBreak': false},
  ]),
  'GET /academics/classes': (_) => ok([
    {'id': 'k1', 'name': 'Grade 7', 'sectionName': 'B', 'classTeacherUserId': 't1', 'students': 2},
    {'id': 'k2', 'name': 'Grade 5', 'sectionName': 'A', 'classTeacherUserId': null, 'students': 1},
    {'id': 'k3', 'name': 'Grade 9', 'sectionName': 'C', 'classTeacherUserId': 'other', 'students': 30},
  ]),
  // Grade 5 is hers through a course; Grade 9 is someone else's.
  'GET /courses': (_) => ok([
    {'id': 'c1', 'name': 'Science 5', 'classId': 'k2', 'teacherUserId': 't1'},
    {'id': 'c2', 'name': 'Physics 9', 'classId': 'k3', 'teacherUserId': 'other'},
  ]),
  'PUT /class-attendance': (_) => const Answer(200, {'ok': true}),
  'GET /class-attendance/sheet': (o) => ok({
    'finalized': false,
    'students': o.queryParameters['classId'] == 'k1'
        ? [
            {'studentUserId': 's1', 'name': 'Ayesha Khan', 'rollNo': '1', 'status': null},
            {'studentUserId': 's2', 'name': 'Bilal Ahmed', 'rollNo': null, 'status': 'late'},
          ]
        : [
            {'studentUserId': 's3', 'name': 'Zara Ali', 'rollNo': '4', 'status': 'present'},
          ],
  }),
  'GET /homework': (_) => ok([
    {
      'id': 'h1',
      'title': 'Fractions worksheet',
      'className': 'Grade 7',
      'subject': 'Mathematics',
      'submitted': 5,
      'graded': 2,
    },
    {
      'id': 'h2',
      'title': 'Plant cells',
      'className': 'Grade 5',
      'subject': 'Science',
      'submitted': 4,
      'graded': 4,
    },
  ]),
  'GET /messages/unread': (_) => ok({'count': 2}),
};

/// What a student's home reads, with the school's learning switched on.
Map<String, Answer Function(RequestOptions)> studentRoutes({bool learning = true}) => {
  'GET /auth/me': (_) => ok(studentMe),
  'GET /communications/notifications': (_) => ok(<Object>[]),
  'GET /learning/me': (_) => learning
      ? ok({
          'points': {'total': 1250, 'thisWeek': 40},
          'streak': {'days': 3},
          'badges': {
            'earned': [
              {'name': 'First steps', 'description': '', 'awardedAt': '2026-12-01'},
            ],
            'next': <Object>[],
          },
          'courses': [
            {'id': 'c1', 'name': 'Mathematics', 'total': 10, 'done': 3, 'percent': 30},
          ],
          'recommended': [
            {'id': 'l4', 'title': 'Adding fractions', 'course': 'Mathematics', 'skill': null},
          ],
        })
      : problem(403, 'AUTHZ_PERMISSION_DENIED'),
  'GET /homework/mine': (_) => ok([
    {
      'id': 'h1',
      'title': 'Fractions worksheet',
      'dueOn': '2026-12-10',
      'subject': 'Mathematics',
      'className': 'Grade 7',
      'studentUserId': 's1',
      'status': 'overdue',
    },
    {
      'id': 'h2',
      'title': 'Plant cells',
      'dueOn': '2026-12-01',
      'subject': 'Science',
      'className': 'Grade 7',
      'studentUserId': 's1',
      'status': 'graded',
    },
  ]),
  'GET /quizzes/mine': (_) => ok([
    {
      'id': 'q1',
      'title': 'Times tables',
      'course': 'Mathematics',
      'status': 'live',
      'closesAt': '2026-12-12T10:00:00Z',
      'attemptsUsed': 0,
    },
    {
      'id': 'q2',
      'title': 'Old quiz',
      'course': 'Mathematics',
      'status': 'live',
      'closesAt': null,
      'attemptsUsed': 1,
    },
  ]),
  'GET /me/timetable': (_) => ok([
    {
      'studentUserId': 's1',
      'studentName': 'Ayesha Khan',
      'entries': [
        {
          'classId': 'k1',
          'className': 'Grade 7',
          'day': todayPk,
          'periodId': 'p1',
          'periodName': '1', // os-s7
          'startsAt': '08:00',
          'endsAt': '08:45',
          'subject': 'Mathematics',
          'teacher': 'Sana Malik',
          'room': 'Room 4',
        },
      ],
    },
  ]),
};

/// What a guardian of two children reads.
Map<String, Answer Function(RequestOptions)> guardianRoutes() => {
  'GET /auth/me': (_) => ok(roleMe('guardian', userId: 'g1', name: 'Imran Khan')),
  'GET /communications/notifications': (_) => ok(<Object>[]),
  'GET /me/students': (_) => ok([
    {'userId': 's1', 'name': 'Ayesha Khan'},
    {'userId': 's2', 'name': 'Bilal Khan'},
  ]),
  'GET /me/class-attendance': (_) => ok([
    {
      'studentUserId': 's1',
      'studentName': 'Ayesha Khan',
      'present': 40,
      'absent': 1,
      'late': 2,
      'leave': 0,
      'percent': 95,
    },
    {
      'studentUserId': 's2',
      'studentName': 'Bilal Khan',
      'present': 10,
      'absent': 5,
      'late': 0,
      'leave': 1,
      'percent': 60,
    },
  ]),
  'GET /me/exam-results': (_) => ok([
    {
      'studentUserId': 's1',
      'exam': {'name': 'Mid-term', 'className': 'Grade 7', 'sessionName': '2026–27', 'status': 'published'},
      'subjects': [
        {'id': 'm', 'name': 'Mathematics', 'maxMarks': 50, 'passMarks': 20},
        {'id': 'e', 'name': 'English', 'maxMarks': 50, 'passMarks': 20},
      ],
      'result': {
        'percent': 81,
        'grade': 'A',
        'marks': {
          'm': {'marks': 45, 'absent': false},
          'e': {'marks': null, 'absent': true},
        },
      },
    },
  ]),
  'GET /me/fees': (_) => ok([
    {
      'id': 'v1',
      'title': 'December fee',
      'balanceMinor': '450000',
      'dueOn': '2026-12-15',
      'studentUserId': 's1',
      'status': 'unpaid',
    },
    {
      'id': 'v2',
      'title': 'Exam fee',
      'balanceMinor': 50000,
      'dueOn': '2026-12-10',
      'studentUserId': 's1',
      'status': 'unpaid',
    },
    {
      'id': 'v3',
      'title': 'November fee',
      'balanceMinor': 0,
      'dueOn': '2026-11-15',
      'studentUserId': 's2',
      'status': 'paid',
    },
  ]),
  'GET /homework/mine': (_) => ok([
    {
      'id': 'h1',
      'title': 'Fractions worksheet',
      'dueOn': '2026-12-10',
      'subject': 'Mathematics',
      'className': 'Grade 7',
      'studentUserId': 's1',
      'status': 'pending',
    },
  ]),
  'GET /calendar': (_) => ok([
    {
      'id': 'e1',
      'title': 'Winter break',
      'category': 'holiday',
      'startsOn': '2026-12-22',
      'description': null,
    },
  ]),
};

/// `GET /fees/vouchers` (and, for families, `/me/fees`): shaped like FeesService.list.
const vouchers = [
  {
    'id': 'v1',
    'voucherNo': 1041,
    'issuedOn': '2026-12-01',
    'title': 'December fee',
    'amountMinor': 520000,
    'grossMinor': 550000,
    'adjustmentsMinor': -30000,
    'paidMinor': 200000,
    'balanceMinor': '320000',
    'dueOn': '2026-12-10',
    'studentName': 'Ayesha Khan',
    'status': 'partial',
    'baseMinor': 450000,
    'charges': [
      {'label': 'Transport', 'amountMinor': 100000},
    ],
    'lateFee': {'mode': 'day', 'amountMinor': 5000},
    'lateFeeChargedMinor': 0,
  },
  {
    'id': 'v2',
    'voucherNo': 1042,
    'issuedOn': '2026-11-01',
    'title': 'November fee',
    'amountMinor': 450000,
    'paidMinor': 0,
    'balanceMinor': 450000,
    'dueOn': '2026-11-10',
    'studentName': 'Bilal Ahmed',
    'status': 'overdue',
    'baseMinor': 450000,
    'charges': <Object>[],
    'lateFee': null,
    'lateFeeChargedMinor': 0,
  },
];

/// One row of `GET /people/students`, shaped like PeopleService.listStudents plus the custom values.
const studentRow = {
  'userId': 's1',
  'name': 'Ayesha Khan',
  'username': 'ayesha.khan',
  'status': 'active',
  'admissionNo': 'ADM-1042',
  'gender': 'female',
  'dateOfBirth': '2014-03-09',
  'phone': null,
  'address': null,
  'emergencyName': null,
  'emergencyPhone': null,
  'className': 'Grade 7',
  'sectionName': 'B',
  'rollNo': '12',
  'guardians': [
    {'name': 'Imran Khan', 'email': 'imran@example.com', 'phone': '0300 1234567'},
  ],
  'custom': {'blood_group': 'A+', 'twin': true, 'old_note': 'kept but hidden'},
};

/// `GET /custom-fields?audience=student`: an archived field is not shown.
const customFields = [
  {
    'id': 'f1',
    'key': 'blood_group',
    'label': 'Blood group',
    'type': 'choice',
    'options': ['A+', 'B+'],
    'required': false,
    'position': 0,
    'archivedAt': null,
  },
  {
    'id': 'f2',
    'key': 'twin',
    'label': 'Twin',
    'type': 'boolean',
    'options': <String>[],
    'required': false,
    'position': 1,
    'archivedAt': null,
  },
  {
    'id': 'f3',
    'key': 'old_note',
    'label': 'Old note',
    'type': 'text',
    'options': <String>[],
    'required': false,
    'position': 2,
    'archivedAt': '2026-11-01',
  },
];

/// `GET /letters/templates`: one for staff, which a student's profile does not offer.
const letterTemplates = [
  {
    'key': 'leaving',
    'title': 'School Leaving Certificate',
    'audience': 'student',
    'body': 'This is to certify that {{name}} left on {{leaving_date}}. Reason: {{reason}}. Conduct: {{conduct}}.',
    'asks': ['reason', 'conduct', 'leaving_date'],
    'builtIn': true,
    'edited': false,
  },
  {
    'key': 'character',
    'title': 'Character Certificate',
    'audience': 'student',
    'body': 'This is to certify that {{name}} bears a {{conduct}} character. {{note}}',
    'asks': ['conduct', 'note'],
    'builtIn': true,
    'edited': false,
  },
  {
    'key': 'experience',
    'title': 'Experience Certificate',
    'audience': 'staff',
    'body': '{{name}} worked at {{school}}.',
    'asks': <String>[],
    'builtIn': true,
    'edited': false,
  },
];

/// `GET /letters?userId=` (and `/letters/mine`).
const issuedLetters = [
  {
    'id': 'l1',
    'title': 'School Leaving Certificate',
    'serial': 'LTR-2026-0001',
    'issuedAt': '2026-12-05 10:30:00+05',
    'issuedBy': 'Sara Ahmed',
    'revokedAt': null,
    'templateKey': 'leaving',
  },
];
