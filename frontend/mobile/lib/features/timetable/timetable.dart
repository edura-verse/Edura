import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/theme.dart';
import '../../core/api.dart';
import '../../core/format.dart';
import '../../core/widgets.dart';
import '../auth/session.dart';
import '../fees/fees.dart' show Json;
import '../results/leaderboard.dart' show isGuardian, kidChips, noChild, rowsOf;

// os-s7: the published (live) timetable. Generating a timetable is a website-only job; the app
// shows the result: a teacher's own week, a student's, or each child's for a guardian.

const _dayNames = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

/// One person's week: [userId] and [name] are the student's for a family member, null for a teacher.
typedef Week = ({String? userId, String? name, List<Json> entries});

/// A teacher's own lessons, or the lessons of a student (every child, for a guardian).
final myTimetableProvider = FutureProvider.autoDispose<List<Week>>((ref) async {
  final s = ref.watch(sessionProvider).value;
  if (s == null) return const [];
  final dio = ref.read(dioProvider);
  final family = s.roles.contains('student') || s.roles.contains('guardian');
  if (family) {
    return [
      for (final w in rowsOf(await softGet(dio, '/me/timetable')))
        (userId: '${w['studentUserId']}', name: '${w['studentName']}', entries: rowsOf(w['entries'])),
    ];
  }
  if (!s.roles.contains('teacher')) return const [];
  return [(userId: null, name: null, entries: rowsOf(await softGet(dio, '/timetable/view', {'teacherUserId': s.userId})))];
});

/// Lessons of one weekday, earliest first (lessons without a time keep their order).
List<Json> lessonsOn(List<Json> entries, int day) =>
    [
      for (final e in entries)
        if (e['day'] == day) e,
    ]..sort((a, b) => '${a['startsAt'] ?? ''}'.compareTo('${b['startsAt'] ?? ''}'));

String _time(Json e) => e['startsAt'] == null ? '' : '${e['startsAt']}–${e['endsAt']}';

class TimetableScreen extends ConsumerStatefulWidget {
  const TimetableScreen({super.key});

  @override
  ConsumerState<TimetableScreen> createState() => _TimetableState();
}

class _TimetableState extends ConsumerState<TimetableScreen> {
  String? _kid;

  @override
  Widget build(BuildContext context) {
    final guardian = isGuardian(ref);
    final today = nowPk().weekday;
    return LoadedPage(
      value: ref.watch(myTimetableProvider),
      reload: () => ref.invalidate(myTimetableProvider),
      title: 'Timetable',
      sub: 'Your weekly lessons.',
      content: (List<Week> weeks) {
        final kids = [
          for (final w in weeks)
            if (w.userId != null) {'userId': w.userId, 'name': w.name},
        ];
        if (guardian && kids.isEmpty) return const [Text(noChild, style: TextStyle(color: Edu.muted))];
        final week = weeks.where((w) => w.userId == (_kid ?? kids.firstOrNull?['userId'])).firstOrNull ?? weeks.firstOrNull;
        if (week == null) {
          return const [
            EmptyView(
              icon: 'attendance',
              title: 'No timetable here',
              message: 'Your own lessons appear here once you teach a class. Class timetables are on the website.',
            ),
          ];
        }
        if (week.entries.isEmpty) {
          return [
            if (kids.length > 1) kidChips(kids, _kid, (id) => setState(() => _kid = id)),
            const EmptyView(
              icon: 'attendance',
              title: 'No timetable yet',
              message: 'No timetable has been published for this class yet.',
            ),
          ];
        }
        return [
          if (kids.length > 1) kidChips(kids, _kid, (id) => setState(() => _kid = id)),
          for (var d = 1; d <= 7; d++)
            if (lessonsOn(week.entries, d).isNotEmpty)
              SectionCard(
                title: _dayNames[d],
                subtitle: d == today ? 'Today' : null,
                child: DividedColumn(
                  children: [
                    for (final e in lessonsOn(week.entries, d))
                      InfoRow(
                        title: '${e['subject']}',
                        subtitle: [
                          _time(e),
                          if (e['className'] != null) '${e['className']}',
                          if (e['teacher'] != null) '${e['teacher']}',
                          if (e['room'] != null) '${e['room']}',
                        ].where((x) => x.isNotEmpty).join(' · '),
                        trailing: e['periodName'] == null ? null : StatusPill('${e['periodName']}', tone: Tone.neutral),
                      ),
                  ],
                ),
              ),
        ];
      },
    );
  }
}
