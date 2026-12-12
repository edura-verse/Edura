import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../app/icons.dart';
import '../../app/theme.dart';
import '../../core/api.dart';
import '../../core/format.dart';
import '../../core/hints.dart';
import '../../core/widgets.dart';
import '../auth/session.dart';

/// Home for teachers, students and guardians: the website's role dashboards
/// (frontend/web/app/(app)/dashboard/roles.tsx), from the same endpoints, with the same figures and
/// wording. A call the server refuses leaves its block with the empty line, as on the website.

typedef Json = Map<String, dynamic>;

List<Json> _rows(Object? v) => [
  if (v is List)
    for (final e in v)
      if (e is Map) Map<String, dynamic>.from(e),
];
String _s(Object? v) => v == null ? '' : '$v';
String _time(Object? t) => _s(t).length >= 5 ? _s(t).substring(0, 5) : _s(t);
String _join(List<Object?> parts) => parts.map(_s).where((p) => p.isNotEmpty).join(' · ');
String _first(String name) => name.trim().split(RegExp(r'\s+')).first;

/// Several GETs at once; a null entry is a call this person may not make (answered as null).
Future<List<Object?>> _getAll(Dio dio, List<(String, Map<String, Object?>?)?> calls) =>
    Future.wait([for (final c in calls) c == null ? Future<Object?>.value() : softGet(dio, c.$1, c.$2)]);

/// One line in a card: a title, a grey line, an optional status pill.
typedef Item = ({String title, String note, String? pill, Tone tone});

// ---------- teacher ----------

typedef Lesson = ({String subject, String place, String starts, String ends});

class TeacherHome {
  const TeacherHome(this.lessons, this.next, this.toMark, this.toReview, this.unread);
  final List<Lesson> lessons;
  final Lesson? next;
  final List<(String name, int students)> toMark;
  final List<(String title, String className, int waiting)> toReview;
  final int unread;
  int get reviewCount => toReview.fold(0, (n, h) => n + h.$3);
}

final teacherHomeProvider = FutureProvider<TeacherHome?>((ref) async {
  final s = ref.watch(sessionProvider).value;
  if (s == null) return null;
  final dio = ref.read(dioProvider);
  final now = nowPk();
  final r = await _getAll(dio, [
    ('/timetable/view', {'teacherUserId': s.userId}),
    ('/timetable/periods', null),
    ('/academics/classes', null),
    s.can('homework:manage') ? ('/homework', null) : null,
    ('/messages/unread', null),
  ]);
  final period = {for (final p in _rows(r[1])) p['id']: p};
  // Class names repeat across sections, so the website labels them "Grade 1 · A".
  final label = {for (final c in _rows(r[2])) c['id']: '${c['name']} · ${c['sectionName']}'};
  String startOf(Json l) => _s(period[l['periodId']]?['startsAt']);
  final today = _rows(r[0]).where((l) => l['day'] == now.weekday && l['teacherUserId'] == s.userId).toList()
    ..sort((a, b) => startOf(a).compareTo(startOf(b)));
  final lessons = [
    for (final l in today)
      (
        subject: _s(l['subject']),
        place: _join([label[l['classId']] ?? l['className'], l['room']]),
        starts: _time(period[l['periodId']]?['startsAt']),
        ends: _time(period[l['periodId']]?['endsAt']),
      ),
  ];
  final at = hhmm(now);
  final next = lessons.where((l) => l.starts.isNotEmpty && l.starts.compareTo(at) > 0).firstOrNull;

  // Registers still open today, for the classes this teacher teaches today (one call per class).
  final classIds = {for (final l in today) _s(l['classId'])}.toList();
  final sheets = s.can('attendance:read')
      ? await Future.wait([
          for (final id in classIds)
            softGet(dio, '/class-attendance/sheet', {'classId': id, 'date': isoDay(now)}),
        ])
      : const <Object?>[];
  final toMark = <(String, int)>[
    for (final (i, sheet) in sheets.indexed)
      if (sheet is Map &&
          sheet['finalized'] != true &&
          _rows(sheet['students']).any((st) => st['status'] == null))
        (label[classIds[i]] ?? 'Class', _rows(sheet['students']).length),
  ];
  final toReview = [
    for (final h in _rows(r[3]))
      if (n(h['submitted']) > n(h['graded']))
        (_s(h['title']), _s(h['className']), (n(h['submitted']) - n(h['graded'])).toInt()),
  ];
  return TeacherHome(lessons, next, toMark, toReview, n((r[4] as Map?)?['count']).toInt());
});

class TeacherHomeScreen extends ConsumerWidget {
  const TeacherHomeScreen(this.s, {super.key});
  final Session s;

  @override
  Widget build(BuildContext context, WidgetRef ref) => _Loaded(teacherHomeProvider, (TeacherHome d) {
    final now = nowPk();
    return [
      _Head(
        school: s.institution,
        place: 'Teacher',
        title: '${greeting(now.hour)}, ${_first(s.name)}',
        sub: '${longDate(now)} · A little planning. More room for teaching.',
      ),
      _Kpis([
        (
          'Lessons today',
          '${d.lessons.length}',
          d.next == null ? 'No more lessons today' : 'Next lesson at ${d.next!.starts}',
        ),
        (
          'Attendance to mark',
          plural(d.toMark.length, 'class', 'classes'),
          d.toMark.isEmpty ? 'Every register is done' : d.toMark.map((c) => c.$1).join(' and '),
        ),
        ('Work to review', '${d.reviewCount}', plural(d.toReview.length, 'homework task')),
      ]),
      SectionCard(
        title: 'Your teaching day',
        subtitle: _join([_weekday(now), s.campus]),
        child: d.lessons.isEmpty
            ? const _Empty('No lessons on your timetable today.')
            : DividedColumn(
                children: [
                  for (final l in d.lessons)
                    InfoRow(
                      title: l.subject,
                      subtitle: l.place.isEmpty ? null : l.place,
                      trailing: l.starts.isEmpty
                          ? null
                          : StatusPill('${l.starts}–${l.ends}', tone: l == d.next ? Tone.ok : Tone.neutral),
                    ),
                ],
              ),
      ),
      _Items(
        title: 'Before the bell',
        sub: 'The small things that keep today moving.',
        empty: 'Nothing waiting. Enjoy your lessons.',
        items: [
          for (final (name, students) in d.toMark)
            (
              title: '$name attendance',
              note: '${plural(students, 'student')} · today’s register',
              pill: 'To do',
              tone: Tone.warn,
            ),
          for (final (title, className, waiting) in d.toReview.take(4))
            (
              title: title,
              note: '$waiting submissions to review · $className',
              pill: 'Review',
              tone: Tone.warn,
            ),
          if (d.unread > 0) (title: 'Messages', note: '${d.unread} unread', pill: 'Unread', tone: Tone.info),
        ],
        action: d.toMark.isNotEmpty && s.can('attendance:mark')
            ? ('check', 'Take attendance', Hints.attendanceTake, () => context.go('/attendance'))
            : d.unread > 0
            ? ('chat', 'Open messages', Hints.dashboardMessages, () => context.go('/messages'))
            : null,
      ),
    ];
  });
}

const _weekdays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
String _weekday(DateTime d) => _weekdays[d.weekday - 1];

// ---------- student ----------

const _homeworkPill = {
  'pending': ('Open', Tone.warn),
  'overdue': ('Overdue', Tone.danger),
  'submitted': ('Submitted', Tone.ok),
  'graded': ('Marked', Tone.ok),
};

class StudentHome {
  const StudentHome(this.learning, this.homework, this.quizzes, this.timetable);

  /// `/learning/me`: points, streak, badges, courses. Null when the school's learning is not on.
  final Json? learning;
  final List<Json> homework, quizzes;
  final List<Json> timetable; // this student's entries, every day
}

final studentHomeProvider = FutureProvider<StudentHome?>((ref) async {
  final s = ref.watch(sessionProvider).value;
  if (s == null) return null;
  final r = await _getAll(ref.read(dioProvider), [
    ('/learning/me', null),
    ('/homework/mine', null),
    ('/quizzes/mine', null),
    ('/me/timetable', null),
  ]);
  final timetables = _rows(r[3]);
  final mine = timetables.where((t) => t['studentUserId'] == s.userId).firstOrNull ?? timetables.firstOrNull;
  return StudentHome(
    r[0] is Map ? Map<String, dynamic>.from(r[0] as Map) : null,
    _rows(r[1]),
    _rows(r[2]),
    _rows(mine?['entries']),
  );
});

class StudentHomeScreen extends ConsumerWidget {
  const StudentHomeScreen(this.s, {super.key});
  final Session s;

  @override
  Widget build(BuildContext context, WidgetRef ref) => _Loaded(studentHomeProvider, (StudentHome d) {
    final now = nowPk();
    final me = d.learning;
    final lessons = d.timetable.where((e) => e['day'] == now.weekday).toList();
    final cls = d.timetable.firstOrNull?['className'];
    final next = _rows(me?['recommended']).firstOrNull;
    final course = _rows(me?['courses']).where((c) => c['name'] == next?['course']).firstOrNull;
    final todo = <Item>[
      for (final h in d.homework)
        if (h['status'] == 'pending' || h['status'] == 'overdue')
          (
            title: _s(h['title']),
            note: _join(['Homework', h['subject'], 'Due ${fmtDate(h['dueOn'] as String?)}']),
            pill: _homeworkPill[h['status']]!.$1,
            tone: _homeworkPill[h['status']]!.$2,
          ),
      for (final q in d.quizzes)
        if (q['status'] == 'live' && n(q['attemptsUsed']) == 0)
          (
            title: _s(q['title']),
            note: [
              'Quiz · ${q['course']}',
              if (q['closesAt'] != null) 'Due ${fmtDate(_s(q['closesAt']))}',
            ].join(' · '),
            pill: 'Start',
            tone: Tone.info,
          ),
    ];
    final earned = _rows((me?['badges'] as Map?)?['earned']);
    final streak = n((me?['streak'] as Map?)?['days']).toInt();
    final points = me?['points'] as Map?;
    return [
      _Head(
        school: s.institution,
        place: 'Student',
        title: 'A good day to learn, ${_first(s.name)}',
        sub: _join([cls, longDate(now)]),
      ),
      if (s.features.contains('phone_alerts'))
        const Callout(
          'bell',
          'Your organization is notified when Edura is used on a phone during class hours.',
        ),
      _Kpis(
        me != null
            ? [
                (
                  'Learning points',
                  groupDigits(n(points?['total']).toInt()),
                  '${n(points?['thisWeek'])} earned this week',
                ),
                ('Your streak', plural(streak, 'day'), 'A little practice, every day'),
                (
                  'Badges earned',
                  '${earned.length}',
                  earned.isEmpty ? 'Your first one is close' : 'Latest: ${earned.first['name']}',
                ),
              ]
            : [
                (
                  'Lessons today',
                  '${lessons.length}',
                  lessons.isEmpty ? 'No lessons today' : 'Starting with ${lessons.first['subject']}',
                ),
                (
                  'Things to finish',
                  '${todo.length}',
                  todo.isEmpty ? 'All caught up' : 'Homework and quizzes',
                ),
                (
                  'Marked work',
                  '${d.homework.where((h) => h['status'] == 'graded').length}',
                  'Homework your teachers have marked',
                ),
              ],
      ),
      if (me != null)
        SectionCard(
          title: 'Your next small step',
          child: next == null
              ? const _Empty('You’re all caught up. New lessons will appear here.')
              : Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    StatusPill(_s(next['course']), tone: Tone.ok),
                    const SizedBox(height: 8),
                    Text(_s(next['title']), style: Theme.of(context).textTheme.titleMedium),
                    if (course != null) ...[
                      const SizedBox(height: 4),
                      Text(
                        'Lesson ${(n(course['done']) + 1).clamp(0, n(course['total']))} of ${n(course['total'])} · '
                        'Pick up where you left off. You’re doing well.',
                        style: Theme.of(context).textTheme.bodySmall,
                      ),
                      const SizedBox(height: 10),
                      Semantics(
                        label: '${course['name']} progress',
                        value: '${n(course['percent'])}%',
                        child: LinearProgressIndicator(
                          value: n(course['percent']) / 100,
                          minHeight: 6,
                          borderRadius: BorderRadius.circular(3),
                          backgroundColor: Edu.surface2,
                        ),
                      ),
                    ],
                    const SizedBox(height: 14),
                    Tooltip(
                      message: Hints.dashboardContinueLesson,
                      child: FilledButton.icon(
                        onPressed: () => notInAppYet(context, 'Lessons'),
                        icon: const EduIcon('arrow', size: 18, color: Colors.white),
                        label: const Text('Continue lesson'),
                      ),
                    ),
                  ],
                ),
        ),
      _Items(
        title: 'Today’s lessons',
        empty: 'No lessons on your timetable today.',
        items: [
          for (final l in lessons)
            (title: _s(l['subject']), note: _join([l['teacher'], l['room']]), pill: null, tone: Tone.ok),
        ],
      ),
      _Items(
        title: 'A few things to finish',
        empty: 'Nothing due. Nicely done.',
        items: todo.take(6).toList(),
      ),
      if (me != null)
        SectionCard(
          title: 'Keep going, at your pace',
          child: Text(
            streak > 1
                ? 'You practised on $streak class days in a row. Small steps add up.'
                : 'A few minutes of practice today starts a new streak.',
          ),
        ),
    ];
  });
}

// ---------- guardian ----------

const _eventTone = {'holiday': Tone.info, 'exam': Tone.warn, 'meeting': Tone.warn, 'deadline': Tone.danger};
const _guardianHomework = {
  'pending': ('Not submitted', Tone.warn),
  'overdue': ('Overdue', Tone.danger),
  'submitted': ('Submitted', Tone.ok),
  'graded': ('Marked', Tone.ok),
};

class GuardianHome {
  const GuardianHome(this.children, this.attendance, this.results, this.fees, this.homework, this.events);
  final List<Json> children, attendance, results, fees, homework, events;
}

final guardianHomeProvider = FutureProvider<GuardianHome?>((ref) async {
  if (ref.watch(sessionProvider).value == null) return null;
  final r = await _getAll(ref.read(dioProvider), [
    ('/me/students', null),
    ('/me/class-attendance', null),
    ('/me/exam-results', null),
    ('/me/fees', null),
    ('/homework/mine', null),
    ('/calendar', {'from': isoDay(nowPk())}),
  ]);
  return GuardianHome(_rows(r[0]), _rows(r[1]), _rows(r[2]), _rows(r[3]), _rows(r[4]), _rows(r[5]));
});

class GuardianHomeScreen extends ConsumerStatefulWidget {
  const GuardianHomeScreen(this.s, {super.key});
  final Session s;

  @override
  ConsumerState<GuardianHomeScreen> createState() => _GuardianHomeState();
}

class _GuardianHomeState extends ConsumerState<GuardianHomeScreen> {
  String? _picked;

  @override
  Widget build(BuildContext context) => _Loaded(guardianHomeProvider, (GuardianHome d) {
    final s = widget.s;
    final child = d.children.where((k) => k['userId'] == _picked).firstOrNull ?? d.children.firstOrNull;
    if (child == null) {
      return [
        _Head(
          school: s.institution,
          place: 'Guardian',
          title: 'Your child’s day',
          sub: 'No child is linked to your account yet. Ask the office to link them.',
        ),
      ];
    }
    List<Json> mine(List<Json> rows) => rows.where((r) => r['studentUserId'] == child['userId']).toList();
    final att = mine(d.attendance).firstOrNull;
    final result = mine(d.results).lastOrNull;
    final exam = result?['exam'] as Map?;
    final res = result?['result'] as Map?;
    final due = mine(d.fees).where((f) => n(f['balanceMinor']) > 0).toList();
    final dueTotal = due.fold<num>(0, (t, f) => t + n(f['balanceMinor']));
    final nextDue = (due.map((f) => f['dueOn']).whereType<String>().toList()..sort()).firstOrNull;
    final hw = mine(d.homework);
    final name = _first(_s(child['name']));
    return [
      _Head(
        school: s.institution,
        place: 'Guardian',
        title: '$name’s day',
        sub: 'Stay close to the little things that matter.',
        action: (
          'chat',
          'Message a teacher',
          Hints.dashboardMessageTeacher,
          () => context.go('/messages/new'),
        ),
      ),
      if (d.children.length > 1)
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: [
            for (final k in d.children)
              ChoiceChip(
                label: Text(_s(k['name'])),
                selected: k['userId'] == child['userId'],
                onSelected: (_) => setState(() => _picked = k['userId'] as String?),
              ),
          ],
        ),
      _Kpis([
        (
          'Attendance',
          att?['percent'] == null ? 'Not marked' : '${n(att!['percent'])}%',
          att?['percent'] == null ? 'No days marked yet' : 'Of the days marked this year',
        ),
        (
          'Latest result',
          res == null ? 'None yet' : '${n(res['percent'])}%',
          res == null ? 'Shown once published' : '${exam?['name']} · Grade ${res['grade']}',
        ),
        ('Fees due', pkr(dueTotal), nextDue == null ? 'Nothing outstanding' : 'Due ${fmtDate(nextDue)}'),
      ]),
      _Items(
        title: 'What’s happening in class',
        sub: _s(hw.firstOrNull?['className'] ?? exam?['className']),
        empty: 'No homework set yet.',
        items: [
          for (final h in hw.take(5))
            (
              title: _s(h['title']),
              note: _join([h['subject'], 'Due ${fmtDate(h['dueOn'] as String?)}']),
              pill: _guardianHomework[h['status']]?.$1,
              tone: _guardianHomework[h['status']]?.$2 ?? Tone.neutral,
            ),
        ],
      ),
      if (result != null)
        _Items(
          title: 'Latest results',
          sub: _join([exam?['name'], exam?['sessionName']]),
          empty: 'No marks yet.',
          items: [
            for (final subject in _rows(result['subjects']))
              _mark(subject, ((res?['marks'] as Map?)?[subject['id']] as Map?)),
          ],
        ),
      _Items(
        title: 'From the organization',
        empty: 'Nothing new from the organization.',
        action: ('chat', 'Open messages', Hints.dashboardMessages, () => context.go('/messages')),
        items: [
          for (final e in d.events.take(4))
            (
              title: _s(e['title']),
              note: fmtDate(e['startsOn'] as String?),
              pill: _capital(_s(e['category'])),
              tone: _eventTone[e['category']] ?? Tone.info,
            ),
        ],
      ),
    ];
  });
}

Item _mark(Json subject, Map? m) {
  final max = n(subject['maxMarks']);
  final absent = m?['absent'] == true;
  final marks = m?['marks'];
  return (
    title: _s(subject['name']),
    note: absent ? 'Absent' : '${marks ?? '—'} of $max',
    pill: m != null && !absent && marks != null && max > 0 ? '${(100 * n(marks) / max).round()}%' : null,
    tone: Tone.ok,
  );
}

String _capital(String v) => v.isEmpty ? v : v[0].toUpperCase() + v.substring(1);

// ---------- shared pieces ----------

/// Loading, error with Try again, or the screen's cards with pull to refresh.
class _Loaded<T> extends ConsumerWidget {
  const _Loaded(this.provider, this.build_);
  final FutureProvider<T?> provider;
  final List<Widget> Function(T) build_;

  @override
  Widget build(BuildContext context, WidgetRef ref) => switch (ref.watch(provider)) {
    AsyncData(value: final d?) => RefreshIndicator(
      onRefresh: () => ref.refresh(provider.future),
      child: ListView(
        padding: const EdgeInsets.fromLTRB(20, 16, 20, 96), // room for the Rahbar button
        children: [
          for (final (i, w) in build_(d).indexed) ...[if (i > 0) SizedBox(height: i == 1 ? 20 : 16), w],
        ],
      ),
    ),
    AsyncError(:final error) => ErrorView(
      message: friendlyError(error),
      onRetry: () => ref.invalidate(provider),
    ),
    _ => const LoadingView(),
  };
}

class _Head extends StatelessWidget {
  const _Head({
    required this.school,
    required this.place,
    required this.title,
    required this.sub,
    this.action,
  });
  final String school, place, title, sub;
  final (String icon, String label, String hint, VoidCallback onTap)? action;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Crumbs(school, place),
        const SizedBox(height: 12),
        Text(title, style: t.displaySmall),
        const SizedBox(height: 6),
        Text(sub, style: t.bodyMedium?.copyWith(color: Edu.muted)),
        if (action case (final icon, final label, final hint, final onTap)) ...[
          const SizedBox(height: 16),
          Tooltip(
            message: hint,
            child: FilledButton.icon(
              onPressed: onTap,
              icon: EduIcon(icon, size: 18, color: Colors.white),
              label: Text(label),
            ),
          ),
        ],
      ],
    );
  }
}

class _Kpis extends StatelessWidget {
  const _Kpis(this.items);
  final List<(String label, String value, String note)> items;

  @override
  Widget build(BuildContext context) =>
      CardGrid([for (final (label, value, note) in items) StatCard(label: label, value: value, note: note)]);
}

class _Items extends StatelessWidget {
  const _Items({required this.title, this.sub, required this.empty, required this.items, this.action});
  final String title;
  final String? sub;
  final String empty;
  final List<Item> items;
  final (String icon, String label, String hint, VoidCallback onTap)? action;

  @override
  Widget build(BuildContext context) => SectionCard(
    title: title,
    subtitle: sub == null || sub!.isEmpty ? null : sub,
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (items.isEmpty)
          _Empty(empty)
        else
          DividedColumn(
            children: [
              for (final i in items)
                InfoRow(
                  title: i.title,
                  subtitle: i.note.isEmpty ? null : i.note,
                  trailing: i.pill == null ? null : StatusPill(i.pill!, tone: i.tone),
                ),
            ],
          ),
        if (action case (final icon, final label, final hint, final onTap)) ...[
          const SizedBox(height: 12),
          Align(
            alignment: Alignment.centerLeft,
            child: Tooltip(
              message: hint,
              child: OutlinedButton.icon(
                onPressed: onTap,
                icon: EduIcon(icon, size: 18, color: Edu.primary),
                label: Text(label),
              ),
            ),
          ),
        ],
      ],
    ),
  );
}

/// The website's plain `.empty` line.
class _Empty extends StatelessWidget {
  const _Empty(this.text);
  final String text;

  @override
  Widget build(BuildContext context) =>
      Text(text, style: Theme.of(context).textTheme.bodyMedium?.copyWith(color: Edu.muted));
}
