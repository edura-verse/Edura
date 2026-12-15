import 'dart:math';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:image_picker/image_picker.dart';

import '../../app/theme.dart';
import '../../core/api.dart';
import '../../core/format.dart';
import '../../core/widgets.dart';
import '../fees/fees.dart' show Json;
import '../results/leaderboard.dart' show rowsOf;

// os-s3: Leave in the app, as the website's My Leave (/leave, /leave/new) and Leave Applications (/hr/leave).

/// A random version-4 id: the backend wants one per application so a retry never books twice.
String newKey() {
  final r = Random.secure();
  final b = List<int>.generate(16, (_) => r.nextInt(256));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  final h = [for (final x in b) x.toRadixString(16).padLeft(2, '0')].join();
  return '${h.substring(0, 8)}-${h.substring(8, 12)}-${h.substring(12, 16)}-${h.substring(16, 20)}-${h.substring(20)}';
}

/// "2 days", "1 day", "half a day".
String daysText(Object? d) {
  final n = (d as num?)?.toDouble() ?? 0;
  if (n == 0.5) return 'half a day';
  final s = n == n.roundToDouble() ? '${n.round()}' : '$n';
  return '$s ${n == 1 ? 'day' : 'days'}';
}

String _range(Json a) {
  final f = fmtDate(a['from'] as String?);
  final t = fmtDate(a['to'] as String?);
  return a['from'] == a['to'] ? f : '$f to $t';
}

Widget leavePill(Object? status) => switch (status) {
  'approved' => const StatusPill('Approved', tone: Tone.ok),
  'pending' => const StatusPill('Pending', tone: Tone.warn),
  'rejected' => const StatusPill('Rejected', tone: Tone.danger),
  _ => const StatusPill('Cancelled'),
};

final myLeaveProvider = FutureProvider.autoDispose<(List<Json>, List<Json>)>((
  ref,
) async {
  final dio = ref.read(dioProvider);
  final balance = await dio.get<Object?>('/me/leave/balance');
  final apps = await dio.get<Object?>('/me/leave/applications');
  return (rowsOf(balance.data), rowsOf(apps.data));
});

/// My Leave: what is left of each type, your applications, and Cancel for the ones that can still be cancelled.
class MyLeaveScreen extends ConsumerWidget {
  const MyLeaveScreen({super.key});

  Future<void> _cancel(BuildContext context, WidgetRef ref, Json a) async {
    final messenger = ScaffoldMessenger.of(context);
    final ok = await confirm(
      context,
      title: 'Cancel this leave?',
      message:
          '${a['typeName']}, ${_range(a)}. The days go back to your balance.',
      action: 'Cancel leave',
    );
    if (!ok) return;
    try {
      await ref
          .read(dioProvider)
          .post<Object?>('/me/leave/applications/${a['id']}/cancel');
      ref.invalidate(myLeaveProvider);
    } on DioException catch (e) {
      messenger.showSnackBar(SnackBar(content: Text(friendlyError(e))));
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final today = isoDay(nowPk());
    return LoadedPage(
      value: ref.watch(myLeaveProvider),
      reload: () => ref.invalidate(myLeaveProvider),
      title: 'My Leave',
      sub: 'Your balance and your applications.',
      content: ((List<Json>, List<Json>) d) {
        final (balances, apps) = d;
        return [
          FilledButton.icon(
            onPressed: () => context.go('/leave/new'),
            icon: const Icon(Icons.add, size: 18),
            label: const Text('Apply for leave'),
          ),
          SectionCard(
            title: 'Balance',
            child: balances.isEmpty
                ? const Text(
                    'No leave types are set up yet.',
                    style: TextStyle(color: Edu.muted),
                  )
                : DividedColumn(
                    children: [
                      for (final b in balances)
                        InfoRow(
                          title:
                              '${b['name']}${b['paid'] == false ? ' (unpaid)' : ''}',
                          subtitle: [
                            if (b['annualDays'] != null)
                              'Entitled ${daysText(b['entitled'])}',
                            if ((b['pending'] as num? ?? 0) > 0)
                              '${daysText(b['pending'])} waiting for approval',
                          ].join(' · '),
                          trailing: Text(
                            b['available'] == null
                                ? 'No limit'
                                : '${daysText(b['available'])} left',
                            style: const TextStyle(fontWeight: FontWeight.w600),
                          ),
                        ),
                    ],
                  ),
          ),
          SectionCard(
            title: 'Applications',
            child: apps.isEmpty
                ? const Text(
                    'You have not applied for leave yet.',
                    style: TextStyle(color: Edu.muted),
                  )
                : DividedColumn(
                    children: [
                      for (final a in apps)
                        InfoRow(
                          title: '${a['typeName']} · ${daysText(a['days'])}',
                          subtitle: [
                            _range(a),
                            if (a['decisionNote'] != null)
                              '${a['decisionNote']}',
                          ].join(' · '),
                          trailing: Column(
                            crossAxisAlignment: CrossAxisAlignment.end,
                            children: [
                              leavePill(a['status']),
                              if (a['status'] == 'pending' ||
                                  (a['status'] == 'approved' &&
                                      '${a['from']}'.compareTo(today) > 0))
                                TextButton(
                                  style: TextButton.styleFrom(
                                    minimumSize: const Size(0, 36),
                                  ),
                                  onPressed: () => _cancel(context, ref, a),
                                  child: const Text('Cancel'),
                                ),
                            ],
                          ),
                        ),
                    ],
                  ),
          ),
        ];
      },
    );
  }
}

final _typesProvider = FutureProvider.autoDispose<List<Json>>(
  (ref) async => rowsOf(
    (await ref.read(dioProvider).get<Object?>('/me/leave/types')).data,
  ),
);

/// Apply for leave. One key is made when the screen opens, so a double tap or a retry books once.
class LeaveApplyScreen extends ConsumerStatefulWidget {
  const LeaveApplyScreen({super.key});

  @override
  ConsumerState<LeaveApplyScreen> createState() => _ApplyState();
}

class _ApplyState extends ConsumerState<LeaveApplyScreen> {
  final _key = newKey();
  final _reason = TextEditingController();
  String? _typeId;
  late String _from = isoDay(nowPk());
  late String _to = _from;
  bool _half = false, _busy = false;
  XFile? _doc;
  String? _error;

  @override
  void dispose() {
    _reason.dispose();
    super.dispose();
  }

  Future<void> _pick(bool from) async {
    final d = await showDatePicker(
      context: context,
      initialDate: DateTime.parse(from ? _from : _to),
      firstDate: DateTime.parse(_from).subtract(const Duration(days: 60)),
      lastDate: DateTime(2100),
    );
    if (d == null) return;
    setState(() {
      if (from) {
        _from = isoDay(d);
        if (_to.compareTo(_from) < 0) _to = _from;
      } else {
        _to = isoDay(d).compareTo(_from) < 0 ? _from : isoDay(d);
      }
    });
  }

  Future<void> _submit(String typeId) async {
    setState(() {
      _busy = true;
      _error = null;
    });
    final dio = ref.read(dioProvider);
    try {
      String? fileId;
      if (_doc != null) {
        final up = await dio.post<Object?>(
          '/me/leave/documents',
          queryParameters: {'name': _doc!.name},
          data: await _doc!.readAsBytes(),
          options: Options(contentType: 'application/octet-stream'),
        );
        fileId = (up.data as Map)['id'] as String?;
      }
      final reason = _reason.text.trim();
      await dio.post<Object?>(
        '/me/leave/applications',
        data: {
          'leaveTypeId': typeId,
          'from': _from,
          'to': _to,
          'halfDay': _half && _from == _to,
          if (reason.isNotEmpty) 'reason': reason,
          'documentFileId': ?fileId,
          'idempotencyKey': _key,
        },
      );
      ref.invalidate(myLeaveProvider);
      if (mounted) context.go('/leave');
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
    return switch (ref.watch(_typesProvider)) {
      AsyncData(:final value) when value.isEmpty => const Center(
        child: Padding(
          padding: EdgeInsets.all(24),
          child: Text(
            'No leave types are set up yet. Ask HR or an administrator to add them.',
          ),
        ),
      ),
      AsyncData(:final value) => Builder(
        builder: (context) {
          final type = value.firstWhere(
            (x) => x['id'] == _typeId,
            orElse: () => value.first,
          );
          final single = _from == _to;
          final docAfter = type['documentAfterDays'] as num?;
          return ListView(
            padding: const EdgeInsets.fromLTRB(20, 16, 20, 96),
            children: [
              Text('Apply for leave', style: t.headlineSmall),
              const SizedBox(height: 16),
              DropdownButtonFormField<String>(
                key: const Key('leave-type'),
                initialValue: type['id'] as String,
                decoration: const InputDecoration(labelText: 'Leave type'),
                items: [
                  for (final x in value)
                    DropdownMenuItem(
                      value: x['id'] as String,
                      child: Text(
                        '${x['name']}${x['paid'] == false ? ' (unpaid)' : ''}',
                      ),
                    ),
                ],
                onChanged: (v) => setState(() => _typeId = v),
              ),
              const SizedBox(height: 12),
              Row(
                children: [
                  Expanded(
                    child: OutlinedButton(
                      onPressed: () => _pick(true),
                      child: Text('From ${fmtDate(_from)}'),
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: OutlinedButton(
                      onPressed: () => _pick(false),
                      child: Text('To ${fmtDate(_to)}'),
                    ),
                  ),
                ],
              ),
              if (type['halfDayAllowed'] == true && single)
                CheckboxListTile(
                  contentPadding: EdgeInsets.zero,
                  value: _half,
                  onChanged: (v) => setState(() => _half = v ?? false),
                  title: const Text('Half day only'),
                ),
              const SizedBox(height: 12),
              TextField(
                controller: _reason,
                maxLength: 500,
                maxLines: 3,
                decoration: const InputDecoration(
                  labelText: 'Reason (optional)',
                ),
              ),
              if (docAfter != null) ...[
                Text(
                  'A supporting document is needed when the leave is longer than ${daysText(docAfter)}, for example a medical certificate.',
                  style: t.bodySmall,
                ),
                const SizedBox(height: 8),
                Align(
                  alignment: Alignment.centerLeft,
                  child: OutlinedButton.icon(
                    onPressed: () async {
                      final x = await ImagePicker().pickImage(
                        source: ImageSource.gallery,
                        maxWidth: 2400,
                      );
                      if (x != null) setState(() => _doc = x);
                    },
                    icon: const Icon(Icons.attach_file, size: 18),
                    label: Text(_doc == null ? 'Attach a photo' : _doc!.name),
                  ),
                ),
              ],
              if (_error != null) ...[
                const SizedBox(height: 12),
                Text(_error!, style: const TextStyle(color: Edu.danger)),
              ],
              const SizedBox(height: 16),
              FilledButton(
                onPressed: _busy ? null : () => _submit(type['id'] as String),
                child: Text(_busy ? 'Sending…' : 'Apply for leave'),
              ),
            ],
          );
        },
      ),
      AsyncError(:final error) => ErrorView(
        message: friendlyError(error),
        onRetry: () => ref.invalidate(_typesProvider),
      ),
      _ => const LoadingView(),
    };
  }
}

final leaveQueueProvider = FutureProvider.autoDispose<List<Json>>((ref) async {
  final r = await ref
      .read(dioProvider)
      .get<Object?>(
        '/leave/applications',
        queryParameters: {'status': 'pending', 'pageSize': 50},
      );
  return rowsOf((r.data as Map)['items']);
});

/// Leave Applications (approvers): the waiting requests, with Approve and Reject.
class LeaveApprovalsScreen extends ConsumerWidget {
  const LeaveApprovalsScreen({super.key});

  Future<void> _decide(
    BuildContext context,
    WidgetRef ref,
    Json a,
    String decision,
  ) async {
    final messenger = ScaffoldMessenger.of(context);
    final ok = await confirm(
      context,
      title: decision == 'approve'
          ? 'Approve this leave?'
          : 'Reject this leave?',
      message:
          '${a['name']}: ${a['typeName']}, ${_range(a)} (${daysText(a['days'])}).',
      action: decision == 'approve' ? 'Approve' : 'Reject',
    );
    if (!ok) return;
    try {
      await ref
          .read(dioProvider)
          .post<Object?>(
            '/leave/applications/${a['id']}/decide',
            data: {'decision': decision},
          );
      ref.invalidate(leaveQueueProvider);
    } on DioException catch (e) {
      messenger.showSnackBar(SnackBar(content: Text(friendlyError(e))));
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) => LoadedPage(
    value: ref.watch(leaveQueueProvider),
    reload: () => ref.invalidate(leaveQueueProvider),
    title: 'Leave Applications',
    sub: 'Requests waiting for your decision.',
    content: (List<Json> apps) => [
      if (apps.isEmpty)
        const EmptyView(
          icon: 'check',
          title: 'Nothing waiting',
          message: 'New leave requests appear here.',
        )
      else
        Card(
          child: DividedColumn(
            children: [
              for (final a in apps)
                Padding(
                  padding: const EdgeInsets.all(12),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      InfoRow(
                        title: '${a['name']}',
                        subtitle: [
                          '${a['typeName']}',
                          _range(a),
                          daysText(a['days']),
                          if (a['reason'] != null) '${a['reason']}',
                        ].join(' · '),
                      ),
                      Row(
                        children: [
                          FilledButton(
                            onPressed: () =>
                                _decide(context, ref, a, 'approve'),
                            child: const Text('Approve'),
                          ),
                          const SizedBox(width: 8),
                          OutlinedButton(
                            onPressed: () => _decide(context, ref, a, 'reject'),
                            child: const Text('Reject'),
                          ),
                        ],
                      ),
                    ],
                  ),
                ),
            ],
          ),
        ),
    ],
  );
}
