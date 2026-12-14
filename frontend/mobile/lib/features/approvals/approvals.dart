import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../app/theme.dart';
import '../../core/api.dart';
import '../../core/format.dart';
import '../../core/widgets.dart';
import '../auth/session.dart';
import '../results/leaderboard.dart' show rowsOf;

/// Approvals (GET /approvals): what is waiting for your decision, what you asked for, and what was
/// decided. The website's Approvals page, on the phone: list, one request with its timeline, then
/// Approve or Reject (a reason is required) and Withdraw. Approval Rules and Background Tasks stay on
/// the website. The backend decides who may do what; the app only shows what it allows.
typedef Json = Map<String, dynamic>;

const approvalViews = [('queue', 'To decide'), ('mine', 'My requests'), ('history', 'History')];

String _permLabel(String p) {
  final parts = p.split(':');
  final area = parts.first.isEmpty ? '' : '${parts.first[0].toUpperCase()}${parts.first.substring(1)}';
  return parts.length > 1 ? '$area – ${parts[1]}' : area;
}

(String, Tone) _status(String s) => switch (s) {
  'approved' => ('Approved', Tone.ok),
  'rejected' => ('Rejected', Tone.danger),
  'cancelled' => ('Withdrawn', Tone.neutral),
  _ => ('Waiting', Tone.warn),
};

String _action(String a) => switch (a) {
  'request' => 'asked for approval',
  'approve' => 'approved',
  'reject' => 'rejected',
  'cancel' => 'withdrew the request',
  'comment' => 'added a note',
  'escalate' => 'reminder sent: waiting too long',
  _ => a,
};

/// Words for the refusals a person can meet here (same as the website's lib/client.ts).
String approvalError(Object e) => switch (errorCode(e)) {
  'APPROVAL_OWN_REQUEST' => 'You cannot decide your own request. Someone else has to.',
  'APPROVAL_NOT_ELIGIBLE' => 'You are not one of the people who can decide this step.',
  'APPROVAL_SAME_APPROVER' =>
    'You already approved an earlier step. A different person has to approve this one.',
  'APPROVAL_NOT_PENDING' => 'This request has already been decided or withdrawn.',
  _ => friendlyError(e),
};

final approvalsProvider = FutureProvider.autoDispose.family<List<Json>, String>((ref, view) async {
  if (ref.watch(sessionProvider).value == null) return const [];
  final r = await ref
      .read(dioProvider)
      .get<Object?>('/approvals', queryParameters: {'view': view, 'pageSize': 50});
  final data = r.data;
  return rowsOf(data is Map ? data['items'] : null);
});

final approvalProvider = FutureProvider.autoDispose.family<Json, String>((ref, id) async {
  final r = await ref.read(dioProvider).get<Object?>('/approvals/$id');
  final d = r.data;
  return d is Map ? Map<String, dynamic>.from(d) : <String, dynamic>{};
});

class ApprovalsScreen extends ConsumerStatefulWidget {
  const ApprovalsScreen({super.key});

  @override
  ConsumerState<ApprovalsScreen> createState() => _ApprovalsScreenState();
}

class _ApprovalsScreenState extends ConsumerState<ApprovalsScreen> {
  String _view = 'queue';

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final data = ref.watch(approvalsProvider(_view));
    return RefreshIndicator(
      onRefresh: () => ref.refresh(approvalsProvider(_view).future),
      child: ListView(
        padding: const EdgeInsets.fromLTRB(20, 16, 20, 96),
        children: [
          Text('Approvals', style: t.headlineSmall),
          const SizedBox(height: 4),
          Text(
            'Requests that need a decision, the ones you asked for, and what was decided before.',
            style: t.bodyMedium?.copyWith(color: Edu.muted),
          ),
          const SizedBox(height: 16),
          SegmentedButton<String>(
            showSelectedIcon: false,
            segments: [for (final (v, label) in approvalViews) ButtonSegment(value: v, label: Text(label))],
            selected: {_view},
            onSelectionChanged: (s) => setState(() => _view = s.first),
          ),
          const SizedBox(height: 16),
          switch (data) {
            AsyncData(:final value) when value.isEmpty => Card(
              child: EmptyView(
                icon: 'check',
                title: switch (_view) {
                  'queue' => 'Nothing is waiting for your decision',
                  'mine' => 'You have not asked for any approval yet',
                  _ => 'Nothing has been decided yet',
                },
                message: 'New requests show here as soon as they come in.',
              ),
            ),
            AsyncData(:final value) => Card(
              clipBehavior: Clip.antiAlias,
              child: Column(
                children: [
                  for (var i = 0; i < value.length; i++) ...[if (i > 0) const Divider(), _Tile(value[i])],
                ],
              ),
            ),
            AsyncError(:final error) => ErrorView(
              message: friendlyError(error),
              onRetry: () => ref.invalidate(approvalsProvider(_view)),
            ),
            _ => const Padding(padding: EdgeInsets.all(32), child: LoadingView()),
          },
        ],
      ),
    );
  }
}

class _Tile extends StatelessWidget {
  const _Tile(this.r);
  final Json r;

  @override
  Widget build(BuildContext context) {
    final (word, tone) = _status('${r['status']}');
    final amount = r['amountMinor'];
    return InkWell(
      onTap: () => context.go('/approvals/${r['id']}'),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 16),
        child: InfoRow(
          title: '${r['summary']}',
          subtitle: [
            '${r['kindTitle']}',
            if (amount != null) pkr(amount),
            'Asked by ${r['requester']}',
            if (r['waitingFor'] != null)
              'Step ${(r['currentStep'] as int) + 1} of ${r['stepCount']}: ${_permLabel('${r['waitingFor']}')}',
          ].join(' · '),
          trailing: StatusPill(word, tone: tone),
        ),
      ),
    );
  }
}

class ApprovalDetailScreen extends ConsumerStatefulWidget {
  const ApprovalDetailScreen(this.id, {super.key});
  final String id;

  @override
  ConsumerState<ApprovalDetailScreen> createState() => _ApprovalDetailScreenState();
}

class _ApprovalDetailScreenState extends ConsumerState<ApprovalDetailScreen> {
  bool _busy = false;
  final _note = TextEditingController();

  @override
  void dispose() {
    _note.dispose();
    super.dispose();
  }

  Future<void> _post(String path, Map<String, Object?> body) async {
    final messenger = ScaffoldMessenger.of(context);
    setState(() => _busy = true);
    try {
      await ref.read(dioProvider).post<Object?>('/approvals/${widget.id}/$path', data: body);
      _note.clear();
      ref.invalidate(approvalProvider(widget.id));
      for (final (v, _) in approvalViews) {
        ref.invalidate(approvalsProvider(v));
      }
    } on DioException catch (e) {
      messenger.showSnackBar(SnackBar(content: Text(approvalError(e))));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  /// A rejection must say why: the requester reads it.
  Future<void> _reject() async {
    final reason = TextEditingController();
    final why = await showModalBottomSheet<String>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      builder: (ctx) => Padding(
        padding: EdgeInsets.fromLTRB(20, 20, 20, 20 + MediaQuery.of(ctx).viewInsets.bottom),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text('Why are you rejecting this?', style: Theme.of(ctx).textTheme.titleMedium),
            const SizedBox(height: 4),
            const Text('The person who asked will see your reason.', style: TextStyle(color: Edu.muted)),
            const SizedBox(height: 12),
            TextField(
              controller: reason,
              autofocus: true,
              minLines: 3,
              maxLines: 5,
              maxLength: 500,
              decoration: const InputDecoration(labelText: 'Reason'),
            ),
            const SizedBox(height: 8),
            ValueListenableBuilder<TextEditingValue>(
              valueListenable: reason,
              builder: (_, v, _) => FilledButton(
                onPressed: v.text.trim().length < 3 ? null : () => Navigator.pop(ctx, v.text.trim()),
                child: const Text('Reject request'),
              ),
            ),
          ],
        ),
      ),
    );
    // Not disposed here: the sheet is still animating out and its TextField reads the controller.
    // It holds no listeners of its own, so it is simply collected.
    if (why != null && mounted) await _post('reject', {'reason': why});
  }

  Future<void> _withdraw() async {
    final ok = await confirm(
      context,
      title: 'Withdraw this request?',
      message: 'Nobody will be asked to decide it any more.',
      action: 'Withdraw',
    );
    if (ok && mounted) await _post('cancel', {});
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final data = ref.watch(approvalProvider(widget.id));
    return switch (data) {
      AsyncData(:final value) => _body(context, t, value),
      AsyncError(:final error) => ErrorView(
        message: approvalError(error),
        onRetry: () => ref.invalidate(approvalProvider(widget.id)),
      ),
      _ => const LoadingView(),
    };
  }

  Widget _body(BuildContext context, TextTheme t, Json d) {
    final (word, tone) = _status('${d['status']}');
    final steps = rowsOf(d['steps']);
    final timeline = rowsOf(d['timeline']);
    final details = rowsOf(d['details']);
    final canDecide = d['canDecide'] == true;
    final canCancel = d['canCancel'] == true;
    return RefreshIndicator(
      onRefresh: () => ref.refresh(approvalProvider(widget.id).future),
      child: ListView(
        padding: const EdgeInsets.fromLTRB(20, 16, 20, 96),
        children: [
          TextButton.icon(
            onPressed: () => context.go('/approvals'),
            icon: const Icon(Icons.arrow_back, size: 18),
            label: const Text('Approvals'),
          ),
          Text('${d['summary']}', style: t.headlineSmall),
          const SizedBox(height: 4),
          Text(
            '${d['kindTitle']} · asked by ${d['requester']} · ${ago('${d['createdAt']}')}',
            style: t.bodyMedium?.copyWith(color: Edu.muted),
          ),
          const SizedBox(height: 12),
          Row(
            children: [
              StatusPill(word, tone: tone),
              if (d['amountMinor'] != null) ...[
                const SizedBox(width: 12),
                Text(pkr(d['amountMinor']), style: t.titleMedium),
              ],
            ],
          ),
          if (details.isNotEmpty) ...[
            const SizedBox(height: 16),
            SectionCard(
              title: 'Details',
              child: DividedColumn(
                children: [
                  for (final x in details) InfoRow(title: '${x['label']}', subtitle: '${x['value']}'),
                ],
              ),
            ),
          ],
          const SizedBox(height: 16),
          SectionCard(
            title: 'Who has to approve',
            child: DividedColumn(
              children: [
                for (final s in steps)
                  InfoRow(
                    title: _permLabel('${s['permission']}'),
                    subtitle: [
                      if (s['approvedBy'] != null) 'Approved by ${s['approvedBy']}',
                      if (s['minAmountMinor'] != null) 'Needed from ${pkr(s['minAmountMinor'])}',
                    ].join(' · '),
                    trailing: switch ('${s['state']}') {
                      'approved' => const StatusPill('Approved', tone: Tone.ok),
                      'current' => const StatusPill('Waiting', tone: Tone.warn),
                      'rejected' => const StatusPill('Rejected', tone: Tone.danger),
                      _ => const StatusPill('Not yet'),
                    },
                  ),
              ],
            ),
          ),
          if (canDecide || canCancel) ...[
            const SizedBox(height: 16),
            SectionCard(
              title: 'Your decision',
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  if (canDecide) ...[
                    TextField(
                      controller: _note,
                      maxLength: 500,
                      decoration: const InputDecoration(labelText: 'Note (optional)'),
                    ),
                    const SizedBox(height: 8),
                    Row(
                      children: [
                        Expanded(
                          child: FilledButton(
                            onPressed: _busy
                                ? null
                                : () => _post('approve', {
                                    if (_note.text.trim().isNotEmpty) 'note': _note.text.trim(),
                                  }),
                            child: const Text('Approve'),
                          ),
                        ),
                        const SizedBox(width: 12),
                        Expanded(
                          child: OutlinedButton(
                            onPressed: _busy ? null : _reject,
                            child: const Text('Reject'),
                          ),
                        ),
                      ],
                    ),
                  ],
                  if (canCancel)
                    TextButton(onPressed: _busy ? null : _withdraw, child: const Text('Withdraw request')),
                ],
              ),
            ),
          ] else if (d['cannotDecide'] == 'APPROVAL_OWN_REQUEST') ...[
            const SizedBox(height: 16),
            const Text(
              'You asked for this, so someone else has to decide it.',
              style: TextStyle(color: Edu.muted),
            ),
          ],
          const SizedBox(height: 16),
          SectionCard(
            title: 'Timeline',
            child: DividedColumn(
              children: [
                for (final x in timeline)
                  InfoRow(
                    title:
                        '${x['actor'] ?? 'Edura'}${x['onBehalfOf'] != null ? ' (for ${x['onBehalfOf']})' : ''} ${_action('${x['action']}')}',
                    subtitle: [ago('${x['at']}'), if (x['note'] != null) '“${x['note']}”'].join(' · '),
                  ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
