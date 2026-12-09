import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../app/theme.dart';
import '../../core/api.dart';
import '../../core/format.dart';
import '../../core/widgets.dart';
import '../auth/session.dart';
import '../fees/fees.dart' show Json;

/// The class leaderboard (spec 2026-12-08), as the website's Results → Class Leaderboard: staff with
/// results:read rank a class they may see, part by part; students and guardians see the top 10 of
/// their class and their own place. Managers (results:manage) set how much each part counts.

const leaderboardParts = [
  ('exams', 'Exams'),
  ('tests', 'Tests'),
  ('quizzes', 'Quizzes'),
  ('attendance', 'Attendance'),
  ('homework', 'Homework'),
  ('behaviour', 'Behaviour'),
];

List<Json> rowsOf(Object? v) => [
  if (v is List)
    for (final e in v)
      if (e is Map) Map<String, dynamic>.from(e),
];

/// A guardian's linked children; none for a student, who sees their own.
final kidsProvider = FutureProvider.autoDispose<List<Json>>((ref) async {
  final s = ref.watch(sessionProvider).value;
  if (s == null || !s.roles.contains('guardian')) return const [];
  return rowsOf(await softGet(ref.read(dioProvider), '/me/students'));
});

bool isGuardian(WidgetRef ref) => ref.watch(sessionProvider).value?.roles.contains('guardian') ?? false;

/// One chip per child, when a guardian has more than one (as the guardian's home).
Widget kidChips(List<Json> kids, String? picked, void Function(String) pick) => Wrap(
  spacing: 8,
  runSpacing: 8,
  children: [
    for (final k in kids)
      ChoiceChip(
        label: Text('${k['name']}'),
        selected: k['userId'] == (picked ?? kids.first['userId']),
        onSelected: (_) => pick('${k['userId']}'),
      ),
  ],
);

const noChild = 'No child is linked to your account yet. Ask the office to link them.';

/// The terms of the school year, then the whole year (`year`). The board says which it shows.
Widget termChips(Json board, void Function(String) pick) {
  final shown = (board['period'] as Map?)?['termId'] as String? ?? 'year';
  return Wrap(
    spacing: 8,
    runSpacing: 8,
    children: [
      for (final (id, name) in [
        for (final t in rowsOf(board['terms'])) ('${t['id']}', '${t['name']}'),
        ('year', 'Whole year'),
      ])
        ChoiceChip(label: Text(name), selected: shown == id, onSelected: (_) => pick(id)),
    ],
  );
}

String _score(Object? v) => v == null ? '—' : '${n(v)}';

Widget _rank(Object? rank) => CircleAvatar(
  radius: 16,
  backgroundColor: n(rank) <= 3 ? Edu.primarySoft : Edu.surface2,
  foregroundColor: n(rank) <= 3 ? Edu.primary : Edu.muted,
  child: Text('${n(rank)}', style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600)),
);

/// One student's class: the top 10 and their own place (`null` = the signed-in student).
final myBoardProvider = FutureProvider.autoDispose.family<Json?, (String?, String?)>((ref, a) async {
  final r = await ref
      .read(dioProvider)
      .get<Object?>('/results/leaderboard/mine', queryParameters: {'studentId': ?a.$1, 'termId': ?a.$2});
  return r.data is Map ? Map<String, dynamic>.from(r.data as Map) : null;
});

final boardClassesProvider = FutureProvider.autoDispose<List<Json>>(
  (ref) async => rowsOf(await softGet(ref.read(dioProvider), '/results/leaderboard/classes')),
);

final boardProvider = FutureProvider.autoDispose.family<Json, (String, String?)>(
  (ref, a) async =>
      (await ref
              .read(dioProvider)
              .get<Json>('/results/leaderboard', queryParameters: {'classId': a.$1, 'termId': ?a.$2}))
          .data!,
);

final weightsProvider = FutureProvider.autoDispose<Json>(
  (ref) async => (await ref.read(dioProvider).get<Json>('/results/leaderboard/weights')).data!,
);

/// My Class Rank, as the website's /results/my-class: a student's class, or one section per child
/// for a guardian, each with its own term.
class MyClassScreen extends ConsumerWidget {
  const MyClassScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final guardian = isGuardian(ref);
    return LoadedPage(
      value: ref.watch(kidsProvider),
      reload: () => ref
        ..invalidate(kidsProvider)
        ..invalidate(myBoardProvider),
      title: 'My Class Rank',
      sub: 'Exams, tests, quizzes, attendance, homework and behaviour together, as your organization weighs them.',
      content: (List<Json> kids) => [
        if (!guardian)
          const _Rank(null, null)
        else if (kids.isEmpty)
          const Text(noChild, style: TextStyle(color: Edu.muted))
        else
          for (final k in kids)
            SectionCard(title: '${k['name']}', child: _Rank('${k['userId']}', '${k['name']}')),
      ],
    );
  }
}

class _Rank extends ConsumerStatefulWidget {
  const _Rank(this.studentId, this.name);
  final String? studentId, name; // null: the signed-in student

  @override
  ConsumerState<_Rank> createState() => _RankState();
}

class _RankState extends ConsumerState<_Rank> {
  String? _term;

  @override
  Widget build(BuildContext context) => switch (ref.watch(myBoardProvider((widget.studentId, _term)))) {
    AsyncData(value: final b) => _loaded(b),
    AsyncError(:final error) => Text(friendlyError(error), style: const TextStyle(color: Edu.danger)),
    _ => const LoadingView(),
  };

  Widget _loaded(Json? b) {
    if (b == null) {
      return const Text(
        'Not in a class this academic year, so there is no class rank yet.',
        style: TextStyle(color: Edu.muted),
      );
    }
    final you = b['you'] as Map?;
    final top = rowsOf(b['top']);
    final who = widget.name == null ? 'You are' : '${widget.name!.split(' ').first} is';
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        termChips(b, (t) => setState(() => _term = t)),
        const SizedBox(height: 12),
        StatCard(
          label: '${(b['class'] as Map?)?['name'] ?? 'Class'} · ${(b['period'] as Map?)?['name'] ?? ''}',
          value: you == null ? 'Not ranked yet' : '$who #${n(you['rank'])} of ${n(you['of'])}',
          note: you == null ? 'Shown once there are marks or attendance' : 'Score ${_score(you['score'])}',
        ),
        const SizedBox(height: 12),
        if (top.isEmpty)
          const Text('No scores yet for this period.', style: TextStyle(color: Edu.muted))
        else
          Card(
            clipBehavior: Clip.antiAlias,
            child: DividedColumn(
              children: [
                for (final r in top)
                  ListTile(
                    tileColor: r['you'] == true ? Edu.primarySoft : null,
                    leading: _rank(r['rank']),
                    title: Text('${r['name']}', style: const TextStyle(fontWeight: FontWeight.w500)),
                    subtitle: r['you'] == true ? Text(widget.name == null ? 'You' : 'Your child') : null,
                    trailing: Text(_score(r['score']), style: const TextStyle(fontWeight: FontWeight.w600)),
                  ),
              ],
            ),
          ),
      ],
    );
  }
}

/// Class Leaderboard (staff with results:read): a class they may rank, the term, every student with
/// the score; a row shows the parts.
class LeaderboardScreen extends ConsumerStatefulWidget {
  const LeaderboardScreen({super.key});

  @override
  ConsumerState<LeaderboardScreen> createState() => _ClassBoardState();
}

class _ClassBoardState extends ConsumerState<LeaderboardScreen> {
  String? _classId, _term;

  @override
  Widget build(BuildContext context) {
    final s = ref.watch(sessionProvider).value!;
    return LoadedPage(
      value: ref.watch(boardClassesProvider),
      reload: () => ref
        ..invalidate(boardClassesProvider)
        ..invalidate(boardProvider),
      title: 'Class leaderboard',
      sub: 'Ranks a class on exams, tests, quizzes, attendance, homework and behaviour, weighted as your organization sets.',
      content: (List<Json> classes) {
        final id = classes.any((c) => c['id'] == _classId) ? _classId! : '${classes.firstOrNull?['id']}';
        return [
          if (classes.isEmpty)
            const Text(
              'No class to rank: you are not the class teacher or a subject teacher of any class this year.',
              style: TextStyle(color: Edu.muted),
            )
          else ...[
            DropdownButtonFormField<String>(
              initialValue: id,
              isExpanded: true,
              decoration: const InputDecoration(labelText: 'Class'),
              items: [
                for (final c in classes) DropdownMenuItem(value: '${c['id']}', child: Text('${c['name']}')),
              ],
              onChanged: (v) => setState(() {
                _classId = v;
                _term = null;
              }),
            ),
            if (s.can('results:manage'))
              Align(
                alignment: Alignment.centerLeft,
                child: OutlinedButton(
                  style: OutlinedButton.styleFrom(minimumSize: const Size(0, 36)),
                  onPressed: () => context.go('/results/leaderboard/weights'),
                  child: const Text('Leaderboard weights'),
                ),
              ),
            _board(s, id),
          ],
        ];
      },
    );
  }

  Widget _board(Session s, String classId) => switch (ref.watch(boardProvider((classId, _term)))) {
    AsyncData(value: final b) => _loaded(s, classId, b),
    AsyncError(:final error) => Text(friendlyError(error), style: const TextStyle(color: Edu.danger)),
    _ => const LoadingView(),
  };

  Widget _loaded(Session s, String classId, Json b) {
    final rows = rowsOf(b['rows']);
    final top3 = [
      for (final r in rows)
        if (n(r['rank']) <= 3) '${r['userId']}',
    ].take(3).join(',');
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        termChips(b, (t) => setState(() => _term = t)),
        const SizedBox(height: 8),
        Text('${(b['period'] as Map?)?['name'] ?? ''}', style: const TextStyle(color: Edu.muted)),
        const SizedBox(height: 12),
        if (rows.isEmpty)
          const Text('No students are enrolled in this class.', style: TextStyle(color: Edu.muted))
        else ...[
          if (s.can('results:enter') || s.can('results:manage')) ...[
            FilledButton(
              onPressed: () => context.go('/results/certificates/new?classId=$classId&top3=$top3'),
              child: const Text('Issue certificates to top 3'),
            ),
            const SizedBox(height: 12),
          ],
          Card(
            child: DividedColumn(
              children: [
                for (final r in rows)
                  ListTile(
                    leading: _rank(r['rank']),
                    title: Text('${r['name']}', style: const TextStyle(fontWeight: FontWeight.w500)),
                    trailing: Text(_score(r['score']), style: const TextStyle(fontWeight: FontWeight.w600)),
                    onTap: () => _parts(b, r),
                  ),
              ],
            ),
          ),
        ],
      ],
    );
  }

  /// The parts behind a score: only the ones in use for this class, with their weights.
  void _parts(Json b, Json r) {
    final used = {...(b['parts'] as List? ?? const [])};
    final parts = r['parts'] as Map? ?? const {};
    final weights = b['weights'] as Map? ?? const {};
    showModalBottomSheet<void>(
      context: context,
      builder: (context) => SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(20, 20, 20, 12),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text('${r['name']}', style: Theme.of(context).textTheme.titleMedium),
              Text(
                '#${n(r['rank'])} · Score ${_score(r['score'])}',
                style: const TextStyle(color: Edu.muted),
              ),
              const SizedBox(height: 8),
              if (used.isEmpty)
                const Text(
                  'No marks, attendance or ratings yet for this period.',
                  style: TextStyle(color: Edu.muted),
                )
              else
                DividedColumn(
                  children: [
                    for (final (key, label) in leaderboardParts)
                      if (used.contains(key))
                        InfoRow(
                          title: label,
                          subtitle: 'Weight ${weights[key] ?? '—'}',
                          trailing: Text(_score(parts[key])),
                        ),
                  ],
                ),
            ],
          ),
        ),
      ),
    );
  }
}

/// How much each part counts (results:manage): six whole numbers 0–100, at least one above 0.
class WeightsScreen extends ConsumerWidget {
  const WeightsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) => LoadedPage(
    value: ref.watch(weightsProvider),
    reload: () => ref.invalidate(weightsProvider),
    title: 'Leaderboard weights',
    sub: 'How much each part counts, from 0 to 100. A part set to 0, or with no data in a class, is left out and the others scale up.',
    content: (Json w) => [_WeightsForm(key: ObjectKey(w), weights: w)],
  );
}

class _WeightsForm extends ConsumerStatefulWidget {
  const _WeightsForm({super.key, required this.weights});
  final Json weights;

  @override
  ConsumerState<_WeightsForm> createState() => _WeightsFormState();
}

class _WeightsFormState extends ConsumerState<_WeightsForm> {
  late final _c = {
    for (final (key, _) in leaderboardParts) key: TextEditingController(text: '${n(widget.weights[key])}'),
  };
  String? _error;
  bool _busy = false;

  @override
  void dispose() {
    for (final c in _c.values) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _save() async {
    final w = {for (final e in _c.entries) e.key: int.tryParse(e.value.text.trim())};
    if (w.values.any((v) => v == null || v > 100)) {
      setState(() => _error = 'Each weight is a whole number from 0 to 100.');
      return;
    }
    if (w.values.every((v) => v == 0)) {
      setState(() => _error = 'Give at least one part a weight.');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await ref.read(dioProvider).put<void>('/results/leaderboard/weights', data: w);
      if (!mounted) return;
      ScaffoldMessenger.of(context)
        ..hideCurrentSnackBar()
        ..showSnackBar(const SnackBar(content: Text('Weights saved.')));
      ref
        ..invalidate(weightsProvider)
        ..invalidate(boardProvider);
      context.go('/results/leaderboard');
    } on DioException catch (e) {
      if (mounted) setState(() => _error = friendlyError(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      for (final (key, label) in leaderboardParts) ...[
        TextField(
          controller: _c[key],
          keyboardType: TextInputType.number,
          inputFormatters: [FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(3)],
          decoration: InputDecoration(labelText: label),
        ),
        const SizedBox(height: 12),
      ],
      if (_error != null) ...[
        Text(_error!, style: const TextStyle(color: Edu.danger)),
        const SizedBox(height: 8),
      ],
      FilledButton(onPressed: _busy ? null : _save, child: Text(_busy ? 'Saving…' : 'Save weights')),
    ],
  );
}
