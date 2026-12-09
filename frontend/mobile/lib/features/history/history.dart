import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/theme.dart';
import '../../core/api.dart';
import '../../core/format.dart';
import '../../core/widgets.dart';
import '../fees/fees.dart' show Json;
import '../results/leaderboard.dart' show rowsOf;

/// A record's history, as the website's History panel: `GET /audit/record/:type/:id` (type `user` or
/// `fee_voucher`) answers one plain sentence per change. Show it only to holders of audit:read; the
/// backend refuses everyone else.
final historyProvider = FutureProvider.autoDispose.family<List<Json>, (String, String)>(
  (ref, a) async => rowsOf((await ref.read(dioProvider).get<Object?>('/audit/record/${a.$1}/${a.$2}')).data),
);

/// "3 Dec 2026 · 10:00" in Pakistan time.
String _when(Object? at) {
  final d = pkTime(at);
  return d == null ? '$at' : '${fmtDate(isoDay(d))} · ${hhmm(d)}';
}

class HistoryList extends ConsumerWidget {
  const HistoryList({super.key, required this.type, required this.id});
  final String type, id;

  @override
  Widget build(BuildContext context, WidgetRef ref) => SectionCard(
    title: 'History',
    subtitle: 'Who changed what, and when.',
    child: switch (ref.watch(historyProvider((type, id)))) {
      AsyncData(:final value) when value.isEmpty => const Text(
        'Nothing has been recorded yet.',
        style: TextStyle(color: Edu.muted),
      ),
      AsyncData(:final value) => DividedColumn(
        children: [for (final h in value) InfoRow(title: '${h['text']}', subtitle: _when(h['at']))],
      ),
      AsyncError(:final error) => Text(friendlyError(error), style: const TextStyle(color: Edu.danger)),
      _ => const LoadingView(),
    },
  );
}
