import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/theme.dart';
import '../../core/api.dart';
import '../../core/format.dart';
import '../../core/widgets.dart';
import '../auth/session.dart';
import '../fees/fees.dart' show Json;
import '../history/history.dart';
import '../letters/letters.dart';
import '../results/leaderboard.dart' show rowsOf;

/// One student, as the website's student page (frontend/web/app/(app)/students/[userId]) for staff
/// with people:read: details and the school's custom fields, Letters (letters:issue) and History
/// (audit:read). Editing a profile stays on the website.

/// The student's row from `GET /people/students` (the website finds it the same way: there is no
/// single-student read; ponytail: add one if school lists grow too big for a phone) and the school's active custom fields for students.
final studentProvider = FutureProvider.autoDispose.family<(Json?, List<Json>), String>((ref, userId) async {
  final dio = ref.read(dioProvider);
  final (students, defs) = await (
    dio.get<Object?>('/people/students'),
    softGet(dio, '/custom-fields', {'audience': 'student'}),
  ).wait;
  return (
    rowsOf(students.data).where((r) => r['userId'] == userId).firstOrNull,
    [
      for (final d in rowsOf(defs))
        if (d['archivedAt'] == null) d,
    ]..sort((a, b) => n(a['position']).compareTo(n(b['position']))),
  );
});

/// A custom value as people read it: Yes / No, a date, or the text itself.
String _customText(Json def, Object? v) {
  if (v == null || '$v'.isEmpty) return '—';
  return switch (def['type']) {
    'boolean' => v == true || v == 'true' ? 'Yes' : 'No',
    'date' => fmtDate('$v'),
    _ => '$v',
  };
}

Widget _line(String label, String value) => Padding(
  padding: const EdgeInsets.symmetric(vertical: 6),
  child: Text.rich(
    TextSpan(
      children: [
        TextSpan(
          text: '$label: ',
          style: const TextStyle(color: Edu.muted),
        ),
        TextSpan(
          text: value,
          style: const TextStyle(fontWeight: FontWeight.w500),
        ),
      ],
    ),
  ),
);

class StudentProfileScreen extends ConsumerWidget {
  const StudentProfileScreen(this.userId, {super.key});
  final String userId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final s = ref.watch(sessionProvider).value;
    if (s == null) return const SizedBox();
    // Checked before anything is fetched; the backend refuses the same request anyway.
    if (!s.can('people:read')) {
      return const Center(
        child: EmptyView(icon: 'lock', title: 'No access', message: 'You do not have access to this page.'),
      );
    }
    final v = ref.watch(studentProvider(userId));
    final row = v.value?.$1;
    return LoadedPage(
      value: v,
      reload: () => ref.invalidate(studentProvider(userId)),
      title: '${row?['name'] ?? 'Student'}',
      sub: row == null
          ? null
          : [
              if (row['username'] != null) '@${row['username']}',
              if (row['className'] == null)
                'No class yet'
              else
                '${[row['className'], row['sectionName']].whereType<String>().join(' · ')}${row['rollNo'] == null ? '' : ', roll ${row['rollNo']}'}',
            ].join(' · '),
      content: ((Json?, List<Json>) d) {
        final (st, defs) = d;
        if (st == null) {
          return const [
            Text(
              'That student was not found. They may have been archived.',
              style: TextStyle(color: Edu.muted),
            ),
          ];
        }
        final custom = st['custom'] is Map ? st['custom'] as Map : const {};
        final gender = '${st['gender'] ?? ''}';
        final emergency = [st['emergencyName'], st['emergencyPhone']].whereType<String>().join(' · ');
        return [
          SectionCard(
            title: 'Details',
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                if (st['admissionNo'] != null) _line('Admission no', '${st['admissionNo']}'),
                if (gender.isNotEmpty) _line('Gender', gender[0].toUpperCase() + gender.substring(1)),
                if (st['dateOfBirth'] != null) _line('Date of birth', fmtDate('${st['dateOfBirth']}')),
                if (st['phone'] != null) _line('Phone', '${st['phone']}'),
                if (st['address'] != null) _line('Address', '${st['address']}'),
                if (emergency.isNotEmpty) _line('Emergency contact', emergency),
                for (final g in rowsOf(st['guardians']))
                  _line('Guardian', [g['name'], g['phone']].whereType<String>().join(' · ')),
                for (final def in defs) _line('${def['label']}', _customText(def, custom[def['key']])),
              ],
            ),
          ),
          if (s.can('letters:issue')) LettersSection(userId),
          if (s.can('audit:read')) HistoryList(type: 'user', id: userId),
        ];
      },
    );
  }
}
