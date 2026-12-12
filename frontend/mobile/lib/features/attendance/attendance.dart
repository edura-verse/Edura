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
import '../dashboard/dashboard_data.dart';
import '../dashboard/role_homes.dart';

/// Daily class attendance, as the website's Attendance page (frontend/web/app/(app)/academics/
/// attendance): staff pick one of their classes and mark its register; students and guardians see
/// their own totals. Only the class's daily register of the current year: course registers, other
/// years and the monthly summary stay on the website.

typedef RegisterClass = ({String id, String label, int students});

/// The classes this person may take a register for: every class for administrators
/// (academics:manage), otherwise the ones they are class teacher of or teach a course in. The
/// backend checks the same rule on every read and save.
final registerClassesProvider = FutureProvider.autoDispose<List<RegisterClass>>((ref) async {
  final s = ref.watch(sessionProvider).value;
  if (s == null) return const [];
  final dio = ref.read(dioProvider);
  final r = await Future.wait([softGet(dio, '/academics/classes'), softGet(dio, '/courses')]);
  final admin = s.can('academics:manage');
  final taught = {
    for (final c in _rows(r[1]))
      if (c['classId'] != null && c['teacherUserId'] == s.userId) c['classId'],
  };
  return [
    for (final c in _rows(r[0]))
      if (admin || c['classTeacherUserId'] == s.userId || taught.contains(c['id']))
        (id: '${c['id']}', label: classLabel(c), students: n(c['students']).toInt()),
  ];
});

String classLabel(Map c) => c['sectionName'] == null ? '${c['name']}' : '${c['name']} · ${c['sectionName']}';

List<Map<String, dynamic>> _rows(Object? v) => [
  if (v is List)
    for (final e in v)
      if (e is Map) Map<String, dynamic>.from(e),
];

/// `GET /class-attendance/sheet`: the class's students in roll order with the day's marks.
final sheetProvider = FutureProvider.autoDispose.family<Map<String, dynamic>, (String, String)>((
  ref,
  args,
) async {
  final r = await ref
      .read(dioProvider)
      .get<Map<String, dynamic>>(
        '/class-attendance/sheet',
        queryParameters: {'classId': args.$1, 'date': args.$2},
      );
  return r.data!;
});

/// Students' and guardians' own totals (`GET /me/class-attendance`).
final myAttendanceProvider = FutureProvider.autoDispose<List<Map<String, dynamic>>>(
  (ref) async => _rows(await softGet(ref.read(dioProvider), '/me/class-attendance')),
);

class AttendanceScreen extends ConsumerWidget {
  const AttendanceScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final s = ref.watch(sessionProvider).value;
    if (s == null) return const SizedBox();
    if (!s.can('attendance:read')) return const _Mine();
    final admin = s.can('academics:manage');
    return LoadedPage(
      value: ref.watch(registerClassesProvider),
      reload: () => ref.invalidate(registerClassesProvider),
      title: 'Attendance',
      sub: admin
          ? 'Take or correct daily attendance for any class.'
          : 'Take daily attendance for the classes you teach.',
      content: (List<RegisterClass> classes) => [
        if (classes.isEmpty)
          Text(
            admin ? 'Create a class and add students first.' : 'You do not teach any class yet: no class has you as its class teacher or as the teacher of one of its courses.',
            style: const TextStyle(color: Edu.muted),
          )
        else
          Card(
            child: DividedColumn(
              children: [
                for (final c in classes)
                  ListTile(
                    title: Text(c.label, style: const TextStyle(fontWeight: FontWeight.w500)),
                    subtitle: Text(plural(c.students, 'student')),
                    trailing: const EduIcon('arrow', size: 18, color: Edu.muted),
                    onTap: () => context.go('/attendance/${c.id}'),
                  ),
              ],
            ),
          ),
      ],
    );
  }
}

class _Mine extends ConsumerWidget {
  const _Mine();

  @override
  Widget build(BuildContext context, WidgetRef ref) => LoadedPage(
    value: ref.watch(myAttendanceProvider),
    reload: () => ref.invalidate(myAttendanceProvider),
    title: 'Attendance',
    sub: 'Daily class attendance.',
    content: (List<Map<String, dynamic>> mine) => [
      if (mine.isEmpty)
        const Text('No attendance has been recorded yet.', style: TextStyle(color: Edu.muted))
      else
        for (final m in mine)
          SectionCard(
            title: '${m['studentName'] ?? ''}',
            subtitle: [
              'Present ${n(m['present'])}',
              'Late ${n(m['late'])}',
              'Absent ${n(m['absent'])}',
              'Leave ${n(m['leave'])}',
            ].join(' · '),
            child: Align(
              alignment: Alignment.centerLeft,
              child: m['percent'] == null
                  ? const Text('—')
                  : StatusPill('${n(m['percent'])}%', tone: n(m['percent']) >= 75 ? Tone.ok : Tone.warn),
            ),
          ),
    ],
  );
}

/// One class's register for one day.
class RegisterScreen extends ConsumerWidget {
  const RegisterScreen({super.key, required this.classId, this.date});
  final String classId;
  final String? date;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final today = isoDay(nowPk());
    final asked = DateTime.tryParse(date ?? '');
    final day = asked == null || isoDay(asked).compareTo(today) > 0 ? today : isoDay(asked);
    final label =
        ref.watch(registerClassesProvider).value?.where((c) => c.id == classId).firstOrNull?.label ??
        'Class register';
    return LoadedPage(
      value: ref.watch(sheetProvider((classId, day))),
      reload: () => ref.invalidate(sheetProvider((classId, day))),
      title: label,
      sub: null,
      content: (Map<String, dynamic> sheet) => [
        Row(
          children: [
            Expanded(
              child: Text(longDate(DateTime.parse(day)), style: const TextStyle(color: Edu.muted)),
            ),
            Tooltip(
              message: Hints.commonChangeDate,
              child: TextButton(
                onPressed: () async {
                  final last = DateTime.parse(today);
                  final shown = DateTime.parse(day);
                  final first = last.subtract(const Duration(days: 366));
                  final picked = await showDatePicker(
                    context: context,
                    initialDate: shown.isBefore(first) ? first : shown,
                    firstDate: shown.isBefore(first) ? shown : first,
                    lastDate: last, // the backend refuses future dates
                  );
                  if (picked != null && context.mounted) {
                    context.go('/attendance/$classId?date=${isoDay(picked)}');
                  }
                },
                child: const Text('Change date'),
              ),
            ),
          ],
        ),
        _Sheet(key: ObjectKey(sheet), classId: classId, date: day, sheet: sheet),
      ],
    );
  }
}

const _statuses = [('present', 'Present'), ('absent', 'Absent'), ('late', 'Late'), ('leave', 'Leave')];

class _Sheet extends ConsumerStatefulWidget {
  const _Sheet({super.key, required this.classId, required this.date, required this.sheet});
  final String classId, date;
  final Map<String, dynamic> sheet;

  @override
  ConsumerState<_Sheet> createState() => _SheetState();
}

class _SheetState extends ConsumerState<_Sheet> {
  late final _rows_ = _rows(widget.sheet['students']);
  late final _marks = <String, String?>{
    for (final r in _rows_) '${r['studentUserId']}': r['status'] as String?,
  };
  bool _busy = false;
  String? _error;

  bool get _finalized => widget.sheet['finalized'] == true;

  Future<void> _save({required bool finalize}) async {
    if (finalize &&
        !await confirm(
          context,
          title: 'Save and finalise?',
          message: 'Finalising locks the day for teachers; only an administrator can correct it afterwards.',
          action: 'Finalise',
        )) {
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await ref
          .read(dioProvider)
          .put<void>(
            '/class-attendance',
            data: {
              'classId': widget.classId,
              'date': widget.date,
              'finalize': finalize,
              'marks': [
                for (final e in _marks.entries)
                  if (e.value != null) {'studentUserId': e.key, 'status': e.value},
              ],
            },
          );
      if (!mounted) return;
      ScaffoldMessenger.of(context)
        ..hideCurrentSnackBar()
        ..showSnackBar(SnackBar(content: Text(finalize ? 'Saved and finalised.' : 'Saved.')));
      // Home's "still to mark" figures change with the register.
      ref
        ..invalidate(sheetProvider((widget.classId, widget.date)))
        ..invalidate(teacherHomeProvider)
        ..invalidate(dashboardProvider);
    } on DioException catch (e) {
      if (mounted) setState(() => _error = friendlyError(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final admin = ref.watch(sessionProvider).value?.can('academics:manage') ?? false;
    final canMark = ref.watch(sessionProvider).value?.can('attendance:mark') ?? false;
    final canOpen = ref.watch(sessionProvider).value?.can('people:read') ?? false; // the student's profile
    final locked = (_finalized && !admin) || !canMark;
    if (_rows_.isEmpty) {
      return const Text(
        'No students are enrolled in this class for the current session.',
        style: TextStyle(color: Edu.muted),
      );
    }
    final marked = _marks.values.whereType<String>().length;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            Expanded(
              child: Align(
                alignment: Alignment.centerLeft,
                child: _finalized
                    ? StatusPill('Finalised${admin ? ' (you can correct it)' : ''}', tone: Tone.warn)
                    : Text('$marked of ${_rows_.length} marked', style: const TextStyle(color: Edu.muted)),
              ),
            ),
            if (!locked)
              Tooltip(
                message: Hints.attendanceAllPresent,
                child: OutlinedButton(
                  style: OutlinedButton.styleFrom(minimumSize: const Size(0, 36)),
                  onPressed: _busy ? null : () => setState(() => _marks.updateAll((_, _) => 'present')),
                  child: const Text('Mark all present'),
                ),
              ),
          ],
        ),
        const SizedBox(height: 12),
        Card(
          child: DividedColumn(
            children: [
              for (final r in _rows_)
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 12, 16, 12),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      InkWell(
                        onTap: canOpen ? () => context.push('/students/${r['studentUserId']}') : null,
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text('${r['name']}', style: const TextStyle(fontWeight: FontWeight.w500)),
                            Text(
                              r['rollNo'] == null ? 'No roll number' : 'Roll ${r['rollNo']}',
                              style: Theme.of(context).textTheme.bodySmall,
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(height: 8),
                      Semantics(
                        label: 'Attendance for ${r['name']}',
                        child: SegmentedButton<String>(
                          segments: [
                            for (final (value, text) in _statuses)
                              ButtonSegment(value: value, label: Text(text, maxLines: 1, softWrap: false)),
                          ],
                          selected: {?_marks['${r['studentUserId']}']},
                          // Only an unmarked student shows no choice: a mark cannot be taken back
                          // off (the backend keeps it), only changed, as the website's radios.
                          emptySelectionAllowed: true,
                          showSelectedIcon: false,
                          style: SegmentedButton.styleFrom(
                            visualDensity: VisualDensity.compact,
                            padding: const EdgeInsets.symmetric(horizontal: 4),
                            textStyle: const TextStyle(fontSize: 13),
                            selectedBackgroundColor: Edu.primarySoft,
                            selectedForegroundColor: Edu.primary,
                          ),
                          onSelectionChanged: locked || _busy
                              ? null
                              : (v) {
                                  if (v.isNotEmpty) setState(() => _marks['${r['studentUserId']}'] = v.first);
                                },
                        ),
                      ),
                    ],
                  ),
                ),
            ],
          ),
        ),
        if (!locked) ...[
          const SizedBox(height: 16),
          if (_error != null) ...[
            Text(_error!, style: const TextStyle(color: Edu.danger)),
            const SizedBox(height: 8),
          ],
          Tooltip(
            message: Hints.attendanceClassSave,
            child: FilledButton(
              onPressed: _busy ? null : () => _save(finalize: false),
              child: const Text('Save'),
            ),
          ),
          if (!_finalized) ...[
            const SizedBox(height: 8),
            Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Flexible(
                  child: Tooltip(
                    message: Hints.attendanceClassFinalise,
                    child: OutlinedButton(
                      onPressed: _busy ? null : () => _save(finalize: true),
                      child: const Text('Save and finalise'),
                    ),
                  ),
                ),
                InfoHint(Hints.attendanceClassFinalise),
              ],
            ),
            const SizedBox(height: 8),
            Text(
              'Finalising locks the day for teachers; only an administrator can correct it afterwards.',
              style: Theme.of(context).textTheme.bodySmall,
            ),
          ],
        ],
      ],
    );
  }
}
