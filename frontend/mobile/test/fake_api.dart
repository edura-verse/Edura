import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';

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
      },
    );
  }

  @override
  void close({bool force = false}) {}
}

class Answer {
  const Answer(this.status, [this.body, this.setCookie]);
  final int status;
  final Object? body;
  final String? setCookie;
}

Answer ok(Object? body, {String? cookie}) => Answer(200, body, cookie);
Answer problem(int status, String code) => Answer(status, {'status': status, 'code': code, 'title': code});

const sessionCookie = 'edura_session=tok123; Max-Age=86400; Path=/; HttpOnly; SameSite=Lax';
const clearedCookie =
    'edura_session=; Max-Age=0; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; SameSite=Lax';

/// `GET /auth/me` for a school administrator who may see the overview and the audit log.
Map<String, Object?> adminMe({bool mfaRequired = false, bool mfaVerified = false}) => {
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
