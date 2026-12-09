import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/icons.dart';
import '../../app/theme.dart';
import '../../core/api.dart';
import '../../core/format.dart';
import '../../core/widgets.dart';
import '../auth/session.dart';
import '../fees/fees.dart' show Json, openPdf;
import '../results/leaderboard.dart' show isGuardian, kidChips, kidsProvider, noChild, rowsOf;

/// Letters (leaving, character and other school letters), as the website's Letters panel on a
/// student's profile (letters:issue) and the family page: staff list, download and issue; students
/// and guardians see their own non-revoked letters. Template editing and revoking stay on the website.

Future<void> openLetter(BuildContext context, WidgetRef ref, Json l) =>
    openPdf(context, ref, '/letters/${l['id']}/pdf', 'letter-${l['serial']}.pdf');

String _issued(Json l) {
  final d = pkTime(l['issuedAt']);
  return d == null ? '—' : fmtDate(isoDay(d));
}

final lettersProvider = FutureProvider.autoDispose.family<List<Json>, String>(
  (ref, userId) async => rowsOf(
    (await ref.read(dioProvider).get<Object?>('/letters', queryParameters: {'userId': userId})).data,
  ),
);

/// Letters issued for one student, with Download and Issue a letter.
class LettersSection extends ConsumerWidget {
  const LettersSection(this.userId, {super.key});
  final String userId;

  Future<void> _issue(BuildContext context, WidgetRef ref) async {
    final messenger = ScaffoldMessenger.of(context);
    final List<Json> templates;
    try {
      final r = await ref.read(dioProvider).get<Object?>('/letters/templates');
      templates = [
        for (final t in rowsOf(r.data))
          if (t['audience'] == 'student') t,
      ];
    } on DioException catch (e) {
      messenger.showSnackBar(SnackBar(content: Text(friendlyError(e))));
      return;
    }
    if (!context.mounted) return;
    final made = await showModalBottomSheet<Json>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      builder: (_) => _IssueSheet(userId: userId, templates: templates),
    );
    if (made == null || !context.mounted) return;
    ref.invalidate(lettersProvider(userId));
    await openPdf(context, ref, '/letters/${made['id']}/pdf', 'letter-${made['serial']}.pdf');
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) => SectionCard(
    title: 'Letters',
    subtitle: 'Leaving, character and other letters issued for this student.',
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Align(
          alignment: Alignment.centerLeft,
          child: OutlinedButton.icon(
            style: OutlinedButton.styleFrom(minimumSize: const Size(0, 36)),
            onPressed: () => _issue(context, ref),
            icon: const EduIcon('plus', size: 16, color: Edu.primary),
            label: const Text('Issue a letter'),
          ),
        ),
        const SizedBox(height: 12),
        switch (ref.watch(lettersProvider(userId))) {
          AsyncData(:final value) when value.isEmpty => const Text(
            'No letters issued yet.',
            style: TextStyle(color: Edu.muted),
          ),
          AsyncData(:final value) => DividedColumn(
            children: [
              for (final l in value)
                InfoRow(
                  title: '${l['title']}',
                  subtitle: [
                    '${l['serial']}',
                    _issued(l),
                    if (l['issuedBy'] != null) 'Issued by ${l['issuedBy']}',
                  ].join(' · '),
                  trailing: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      if (l['revokedAt'] != null) const StatusPill('Revoked', tone: Tone.danger),
                      TextButton(
                        style: TextButton.styleFrom(minimumSize: const Size(0, 36)),
                        onPressed: () => openLetter(context, ref, l),
                        child: const Text('Download'),
                      ),
                    ],
                  ),
                ),
            ],
          ),
          AsyncError(:final error) => Text(friendlyError(error), style: const TextStyle(color: Edu.danger)),
          _ => const LoadingView(),
        },
      ],
    ),
  );
}

/// Pick a template, answer what it asks, Preview the filled text, edit it, Issue. Pops the new
/// letter's `{id, serial}`.
class _IssueSheet extends ConsumerStatefulWidget {
  const _IssueSheet({required this.userId, required this.templates});
  final String userId;
  final List<Json> templates;

  @override
  ConsumerState<_IssueSheet> createState() => _IssueSheetState();
}

class _IssueSheetState extends ConsumerState<_IssueSheet> {
  static const _labels = {
    'reason': 'Reason',
    'conduct': 'Conduct',
    'leaving_date': 'Date of leaving',
    'note': 'Note (optional)',
  };
  String? _key;
  final _typed = {
    for (final k in ['reason', 'conduct', 'note']) k: TextEditingController(),
  };
  String _leavingDate = isoDay(nowPk());
  final _title = TextEditingController();
  final _body = TextEditingController();
  bool _previewed = false;
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    for (final c in [..._typed.values, _title, _body]) {
      c.dispose();
    }
    super.dispose();
  }

  List<String> get _asks {
    final t = widget.templates.where((t) => t['key'] == _key).firstOrNull;
    return [for (final a in t?['asks'] as List? ?? const []) '$a'];
  }

  Future<void> _call(Future<void> Function() go) async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await go();
    } on DioException catch (e) {
      if (mounted) setState(() => _error = friendlyError(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _preview() => _call(() async {
    final inputs = {
      for (final a in _asks)
        if (a == 'leaving_date')
          a: _leavingDate
        else if ((_typed[a]?.text.trim() ?? '').isNotEmpty)
          a: _typed[a]!.text.trim(),
    };
    final r = await ref
        .read(dioProvider)
        .post<Json>(
          '/letters/preview',
          data: {'templateKey': _key, 'userId': widget.userId, 'inputs': inputs},
        );
    _title.text = '${r.data?['title'] ?? ''}';
    _body.text = '${r.data?['body'] ?? ''}';
    if (mounted) setState(() => _previewed = true);
  });

  Future<void> _issue() async {
    if (_title.text.trim().isEmpty || _body.text.trim().isEmpty) {
      setState(() => _error = 'Enter the title and the text of the letter.');
      return;
    }
    await _call(() async {
      final r = await ref
          .read(dioProvider)
          .post<Json>(
            '/letters',
            data: {
              'templateKey': _key,
              'userId': widget.userId,
              'title': _title.text.trim(),
              'body': _body.text.trim(),
            },
          );
      if (mounted) Navigator.pop(context, r.data);
    });
  }

  Widget _ask(String a) => switch (a) {
    'leaving_date' => InputDecorator(
      decoration: InputDecoration(labelText: _labels[a]),
      child: Row(
        children: [
          Expanded(child: Text(fmtDate(_leavingDate))),
          TextButton(
            onPressed: () async {
              final today = DateTime.parse(isoDay(nowPk()));
              final picked = await showDatePicker(
                context: context,
                initialDate: DateTime.parse(_leavingDate),
                firstDate: today.subtract(const Duration(days: 366 * 5)),
                lastDate: today.add(const Duration(days: 366)),
              );
              if (picked != null) setState(() => _leavingDate = isoDay(picked));
            },
            child: const Text('Change'),
          ),
        ],
      ),
    ),
    _ => TextField(
      controller: _typed[a],
      maxLines: a == 'note' ? 3 : 1,
      decoration: InputDecoration(
        labelText: _labels[a],
        hintText: a == 'conduct' ? 'Excellent, Good or Satisfactory' : null,
      ),
    ),
  };

  @override
  Widget build(BuildContext context) => Padding(
    padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(context).bottom),
    child: SingleChildScrollView(
      padding: const EdgeInsets.all(20),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text('Issue a letter', style: Theme.of(context).textTheme.titleMedium),
          const SizedBox(height: 12),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              for (final t in widget.templates)
                ChoiceChip(
                  label: Text('${t['title']}'),
                  selected: _key == t['key'],
                  onSelected: (_) => setState(() {
                    _key = '${t['key']}';
                    _previewed = false;
                  }),
                ),
            ],
          ),
          if (_key != null) ...[
            for (final a in _asks) ...[const SizedBox(height: 12), _ask(a)],
            const SizedBox(height: 16),
            OutlinedButton(onPressed: _busy ? null : _preview, child: const Text('Preview')),
          ],
          if (_previewed) ...[
            const SizedBox(height: 16),
            TextField(
              controller: _title,
              maxLength: 120,
              decoration: const InputDecoration(labelText: 'Title'),
            ),
            TextField(
              controller: _body,
              minLines: 6,
              maxLines: 14,
              decoration: const InputDecoration(
                labelText: 'Letter text',
                helperText: 'You can change the wording before you issue it.',
                alignLabelWithHint: true,
              ),
            ),
            const SizedBox(height: 16),
            FilledButton(onPressed: _busy ? null : _issue, child: Text(_busy ? 'Working…' : 'Issue letter')),
          ],
          if (_error != null) ...[
            const SizedBox(height: 12),
            Text(_error!, style: const TextStyle(color: Edu.danger)),
          ],
        ],
      ),
    ),
  );
}

/// A student's or guardian's letters (`/letters/mine`): a student's own, or one child's at a time.
final myLettersProvider = FutureProvider.autoDispose.family<(List<Json>, List<Json>), String?>((
  ref,
  kid,
) async {
  final kids = await ref.watch(kidsProvider.future);
  final guardian = ref.read(sessionProvider).value?.roles.contains('guardian') ?? false;
  if (guardian && kids.isEmpty) return (kids, const <Json>[]);
  final r = await ref
      .read(dioProvider)
      .get<Object?>('/letters/mine', queryParameters: {'studentId': ?(kid ?? kids.firstOrNull?['userId'])});
  return (kids, rowsOf(r.data));
});

class MyLettersScreen extends ConsumerStatefulWidget {
  const MyLettersScreen({super.key});

  @override
  ConsumerState<MyLettersScreen> createState() => _MyLettersState();
}

class _MyLettersState extends ConsumerState<MyLettersScreen> {
  String? _kid;

  @override
  Widget build(BuildContext context) {
    final guardian = isGuardian(ref);
    return LoadedPage(
      value: ref.watch(myLettersProvider(_kid)),
      reload: () => ref.invalidate(myLettersProvider(_kid)),
      title: 'My Letters',
      sub: 'Letters from the organization. Tap one to open its PDF.',
      content: ((List<Json>, List<Json>) d) {
        final (kids, letters) = d;
        return [
          if (kids.length > 1) kidChips(kids, _kid, (id) => setState(() => _kid = id)),
          if (guardian && kids.isEmpty)
            const Text(noChild, style: TextStyle(color: Edu.muted))
          else if (letters.isEmpty)
            const EmptyView(
              icon: 'print',
              title: 'No letters yet',
              message: 'Letters the organization issues appear here.',
            )
          else
            Card(
              child: DividedColumn(
                children: [
                  for (final l in letters)
                    ListTile(
                      title: Text('${l['title']}', style: const TextStyle(fontWeight: FontWeight.w500)),
                      subtitle: Text('${l['serial']} · ${_issued(l)}'),
                      trailing: const EduIcon('print', size: 18, color: Edu.muted),
                      onTap: () => openLetter(context, ref, l),
                    ),
                ],
              ),
            ),
        ];
      },
    );
  }
}
