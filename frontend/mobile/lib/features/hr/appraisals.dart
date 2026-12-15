import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../app/theme.dart';
import '../../core/api.dart';
import '../../core/format.dart';
import '../../core/widgets.dart';
import '../fees/fees.dart' show Json;
import '../results/leaderboard.dart' show rowsOf;

// os-s3: My Appraisals in the app, as the website's /appraisals and /appraisals/:id (the self-assessment).

const _status = {
  'self_pending': 'Your self-assessment is due',
  'review_pending': 'With your reviewer',
  'completed': 'Complete',
};

/// 7800 (of 10000) as "3.90 / 5", as the website.
String scoreText(Object? bps) =>
    bps is num ? '${(bps / 2000).toStringAsFixed(2)} / 5' : '—';

final myAppraisalsProvider = FutureProvider.autoDispose<List<Json>>(
  (ref) async =>
      rowsOf((await ref.read(dioProvider).get<Object?>('/me/appraisals')).data),
);

final appraisalProvider = FutureProvider.autoDispose.family<Json, String>(
  (ref, id) async => Map<String, dynamic>.from(
    (await ref.read(dioProvider).get<Object?>('/me/appraisals/$id')).data
        as Map,
  ),
);

/// My Appraisals: every cycle you are part of, with where it stands.
class MyAppraisalsScreen extends ConsumerWidget {
  const MyAppraisalsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) => LoadedPage(
    value: ref.watch(myAppraisalsProvider),
    reload: () => ref.invalidate(myAppraisalsProvider),
    title: 'My Appraisals',
    sub: 'Rate yourself, then your reviewer rates you. You see the result when it is complete.',
    content: (List<Json> rows) => [
      if (rows.isEmpty)
        const EmptyView(
          icon: 'clipboard',
          title: 'No appraisals yet',
          message: 'When HR opens an appraisal cycle for you it appears here.',
        )
      else
        Card(
          child: DividedColumn(
            children: [
              for (final a in rows)
                ListTile(
                  title: Text(
                    '${a['cycleName']}',
                    style: const TextStyle(fontWeight: FontWeight.w500),
                  ),
                  subtitle: Text(
                    '${fmtDate(a['periodStart'] as String?)} to ${fmtDate(a['periodEnd'] as String?)} · ${_status[a['status']] ?? a['status']}'
                    '${a['status'] == 'completed' ? ' · ${scoreText(a['scoreBps'])}' : ''}',
                  ),
                  trailing: const Icon(Icons.chevron_right, color: Edu.muted),
                  onTap: () => context.go('/appraisals/${a['id']}'),
                ),
            ],
          ),
        ),
    ],
  );
}

/// One appraisal. While it is yours to fill in, rate each criterion 1 to 5; Save keeps a draft, Submit sends it to the reviewer.
class AppraisalScreen extends ConsumerStatefulWidget {
  const AppraisalScreen(this.id, {super.key});
  final String id;

  @override
  ConsumerState<AppraisalScreen> createState() => _AppraisalState();
}

class _AppraisalState extends ConsumerState<AppraisalScreen> {
  final _ratings = <String, int>{};
  final _comment = TextEditingController();
  bool _seeded = false, _busy = false;
  String? _error;

  @override
  void dispose() {
    _comment.dispose();
    super.dispose();
  }

  void _seed(Json a) {
    if (_seeded) return;
    _seeded = true;
    for (final c in rowsOf(a['criteria'])) {
      final mine = c['self'];
      if (mine is Map && mine['rating'] is int) {
        _ratings[c['id'] as String] = mine['rating'] as int;
      }
    }
    _comment.text = (a['selfComment'] as String?) ?? '';
  }

  Future<void> _save(Json a, {required bool submit}) async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await ref
          .read(dioProvider)
          .put<Object?>(
            '/me/appraisals/${a['id']}/self',
            data: {
              'ratings': [
                for (final e in _ratings.entries)
                  {'criterionId': e.key, 'rating': e.value},
              ],
              if (_comment.text.trim().isNotEmpty)
                'comment': _comment.text.trim(),
              'submit': submit,
            },
          );
      ref.invalidate(myAppraisalsProvider);
      ref.invalidate(appraisalProvider(widget.id));
      if (mounted) {
        setState(() => _busy = false);
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(submit ? 'Sent to your reviewer.' : 'Draft saved.'),
          ),
        );
      }
    } on DioException catch (e) {
      setState(() {
        _busy = false;
        _error = friendlyError(e);
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    return switch (ref.watch(appraisalProvider(widget.id))) {
      AsyncData(:final value) => Builder(
        builder: (context) {
          final a = value;
          _seed(a);
          final cycle = a['cycle'] as Map;
          final editable =
              a['status'] == 'self_pending' &&
              cycle['status'] == 'open' &&
              a['locked'] != true;
          final done = a['status'] == 'completed';
          return ListView(
            padding: const EdgeInsets.fromLTRB(20, 16, 20, 96),
            children: [
              TextButton.icon(
                onPressed: () => context.go('/appraisals'),
                icon: const Icon(Icons.arrow_back, size: 18),
                label: const Text('My Appraisals'),
              ),
              Text('${cycle['name']}', style: t.headlineSmall),
              Text(
                '${_status[a['status']] ?? a['status']}${done ? ' · ${scoreText(a['scoreBps'])}' : ''}',
                style: t.bodyMedium?.copyWith(color: Edu.muted),
              ),
              const SizedBox(height: 16),
              for (final c in rowsOf(a['criteria'])) ...[
                SectionCard(
                  title:
                      '${c['name']} (${((c['weightBps'] as num) / 100).toStringAsFixed(0)}%)',
                  subtitle: c['description'] as String?,
                  child: editable
                      ? Wrap(
                          spacing: 8,
                          children: [
                            for (
                              var n = 1;
                              n <= (a['maxRating'] as int? ?? 5);
                              n++
                            )
                              ChoiceChip(
                                label: Text('$n'),
                                selected: _ratings[c['id']] == n,
                                onSelected: (_) => setState(
                                  () => _ratings[c['id'] as String] = n,
                                ),
                              ),
                          ],
                        )
                      : Text(
                          [
                            'You: ${(c['self'] as Map?)?['rating'] ?? '—'}',
                            if (done)
                              'Reviewer: ${(c['reviewer'] as Map?)?['rating'] ?? '—'}',
                          ].join('   '),
                        ),
                ),
                const SizedBox(height: 12),
              ],
              if (editable)
                TextField(
                  controller: _comment,
                  maxLength: 2000,
                  maxLines: 4,
                  decoration: const InputDecoration(
                    labelText: 'Your comment (optional)',
                  ),
                )
              else if (done && a['reviewerComment'] != null)
                SectionCard(
                  title: 'Reviewer’s comment',
                  child: Text('${a['reviewerComment']}'),
                ),
              if (_error != null) ...[
                const SizedBox(height: 8),
                Text(_error!, style: const TextStyle(color: Edu.danger)),
              ],
              if (editable) ...[
                const SizedBox(height: 12),
                Row(
                  children: [
                    Expanded(
                      child: OutlinedButton(
                        onPressed: _busy ? null : () => _save(a, submit: false),
                        child: const Text('Save draft'),
                      ),
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: FilledButton(
                        onPressed: _busy
                            ? null
                            : () async {
                                final ok = await confirm(
                                  context,
                                  title: 'Send to your reviewer?',
                                  message: 'You cannot change your ratings after this.',
                                  action: 'Submit',
                                );
                                if (ok) await _save(a, submit: true);
                              },
                        child: const Text('Submit'),
                      ),
                    ),
                  ],
                ),
              ],
            ],
          );
        },
      ),
      AsyncError(:final error) => ErrorView(
        message: friendlyError(error),
        onRetry: () => ref.invalidate(appraisalProvider(widget.id)),
      ),
      _ => const LoadingView(),
    };
  }
}
