import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/api.dart';
import '../../core/format.dart';
import '../auth/session.dart';

/// The school office overview: `GET /dashboard` (needs people:read), plus recent activity from
/// `GET /audit` when the person holds audit:read, as on the website's dashboard page.
class DashboardData {
  DashboardData(this.j, this.activity);
  final Map<String, dynamic> j;
  final List<Map<String, dynamic>> activity;

  Map<String, dynamic> get _stats => j['stats'] as Map<String, dynamic>? ?? const {};
  List<Map<String, dynamic>> _list(String key) =>
      List<Map<String, dynamic>>.from(j[key] as List? ?? const []);

  String get institution => (j['institution'] as Map?)?['name'] as String? ?? '';
  String? get sessionName => j['session'] as String?;

  /// "Session 2026-27 · Term 1", worded as the website's dashboard: a year already named "Session …"
  /// is not prefixed again, and a term named like its year is not repeated.
  String? get period {
    final year = sessionName, term = j['term'] as String?;
    if (year == null) return null;
    return [
      year.toLowerCase().startsWith('session') ? year : 'Session $year',
      if (term != null && term.toLowerCase() != year.toLowerCase()) term,
    ].join(' · ');
  }

  String get today => j['today'] as String? ?? '';
  int get activeStudents => n(_stats['activeStudents']).toInt();
  int get pendingStudents => n(_stats['pendingStudents']).toInt();
  int get classes => n(_stats['classes']).toInt();
  int get staff => n(_stats['staff']).toInt();
  Map<String, dynamic> get _att => _stats['attendanceToday'] as Map<String, dynamic>? ?? const {};
  int get marked => n(_att['marked']).toInt();
  int get present => n(_att['present']).toInt();
  num? get attendancePercent => _att['percent'] == null ? null : n(_att['percent']);
  num get collectedMinor => n(_stats['feeCollectedThisMonthMinor']);
  num get outstandingMinor => n(_stats['outstandingMinor']);

  /// Classes with students and no attendance mark yet today.
  List<(String id, String name, int students)> get toMark => [
    for (final c in _list('studentsByClass'))
      if (c['markedToday'] != true && n(c['count']) > 0)
        ('${c['id']}', c['name'] as String? ?? '', n(c['count']).toInt()),
  ];
  bool get hasClasses => _list('studentsByClass').isNotEmpty;

  List<(String day, num percent)> get attendanceTrend => [
    for (final d in _list('attendanceTrend')) (dayMonth(d['date'] as String), n(d['percent'])),
  ];
  List<(String month, num minor)> get feesByMonth => [
    for (final m in _list('feesByMonth')) (m['month'] as String, n(m['collectedMinor'])),
  ];
  int vouchers(String status) =>
      n(_list('feeStatus').where((f) => f['status'] == status).firstOrNull?['vouchers']).toInt();
  int get totalVouchers => _list('feeStatus').fold(0, (s, f) => s + n(f['vouchers']).toInt());
  List<(String student, String detail, num minor)> get recentPayments => [
    for (final p in _list('recentPayments'))
      (
        p['student'] as String? ?? '',
        '${fmtDate(p['receivedOn'] as String?)} · ${p['method'] ?? ''}',
        n(p['amountMinor']),
      ),
  ];
}

final dashboardProvider = FutureProvider<DashboardData?>((ref) async {
  final s = ref.watch(sessionProvider).value;
  if (s == null || !s.can('people:read')) return null; // other roles get their own home
  final dio = ref.read(dioProvider);
  final summary = dio.get<Map<String, dynamic>>('/dashboard');
  // Activity is extra: if it fails, the dashboard still shows.
  final activity = s.can('audit:read')
      ? dio
            .get<List<dynamic>>('/audit', queryParameters: {'limit': 6})
            .then((r) => r.data ?? const <dynamic>[], onError: (Object _) => const <dynamic>[])
      : Future.value(const <dynamic>[]);
  return DashboardData((await summary).data!, List<Map<String, dynamic>>.from(await activity));
});
