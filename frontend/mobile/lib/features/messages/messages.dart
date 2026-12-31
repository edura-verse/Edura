import 'dart:async';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../app/icons.dart';
import '../../app/theme.dart';
import '../../core/api.dart';
import '../../core/format.dart';
import '../../core/sounds.dart';
import '../../core/widgets.dart';

/// Direct messages, as the website's Messages (frontend/web/app/(app)/messages): your conversations,
/// one conversation, and a new one with someone you may write to. Text only on the phone: a file
/// someone sent shows by name, and sending files, voice notes and group messages stay on the website.
/// Who may write to whom is decided by the backend.

typedef Json = Map<String, dynamic>;

List<Json> _rows(Object? v) => [
  if (v is List)
    for (final e in v)
      if (e is Map) Map<String, dynamic>.from(e),
];

String _initials(String name) =>
    name.split(' ').where((w) => w.isNotEmpty).take(2).map((w) => w[0]).join().toUpperCase();

final threadsProvider = FutureProvider.autoDispose<List<Json>>(
  (ref) async => _rows((await ref.read(dioProvider).get<Object?>('/messages/threads')).data),
);

/// Opening a conversation marks it read on the server, as on the website.
final threadProvider = FutureProvider.autoDispose.family<Json, String>(
  (ref, id) async => (await ref.read(dioProvider).get<Json>('/messages/threads/$id')).data!,
);

class MessagesScreen extends ConsumerWidget {
  const MessagesScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) => LoadedPage(
    value: ref.watch(threadsProvider),
    reload: () => ref.invalidate(threadsProvider),
    title: 'Messages',
    sub: 'Private conversations with the people you may write to.',
    content: (List<Json> threads) => [
      Align(
        alignment: Alignment.centerLeft,
        child: FilledButton.icon(
          onPressed: () => context.go('/messages/new'),
          icon: const EduIcon('plus', size: 18, color: Colors.white),
          label: const Text('New message'),
        ),
      ),
      if (threads.isEmpty)
        const Text('No conversations yet.', style: TextStyle(color: Edu.muted))
      else
        Card(
          child: DividedColumn(
            children: [
              for (final t in threads)
                ListTile(
                  leading: _Avatar('${(t['with'] as Map?)?['name'] ?? ''}'),
                  title: Text(
                    '${(t['with'] as Map?)?['name'] ?? ''}',
                    style: TextStyle(fontWeight: n(t['unread']) > 0 ? FontWeight.w600 : FontWeight.w500),
                  ),
                  subtitle: Text(
                    t['last'] == null ? 'No messages yet' : '${t['last']}',
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                  ),
                  trailing: Column(
                    mainAxisAlignment: MainAxisAlignment.center,
                    crossAxisAlignment: CrossAxisAlignment.end,
                    children: [
                      if (t['lastAt'] != null)
                        Text(ago('${t['lastAt']}'), style: Theme.of(context).textTheme.bodySmall),
                      if (n(t['unread']) > 0) ...[
                        const SizedBox(height: 4),
                        StatusPill('${n(t['unread'])}', tone: Tone.ok),
                      ],
                    ],
                  ),
                  onTap: () => context.go('/messages/${t['id']}'),
                ),
            ],
          ),
        ),
    ],
  );
}

class _Avatar extends StatelessWidget {
  const _Avatar(this.name);
  final String name;

  @override
  Widget build(BuildContext context) => CircleAvatar(
    radius: 18,
    backgroundColor: Edu.primarySoft,
    foregroundColor: Edu.primary,
    child: Text(_initials(name), style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600)),
  );
}

/// One conversation. While it is open it re-reads every few seconds (the website listens to a live
/// stream instead).
class ThreadScreen extends ConsumerStatefulWidget {
  const ThreadScreen(this.id, {super.key});
  final String id;

  @override
  ConsumerState<ThreadScreen> createState() => _ThreadScreenState();
}

class _ThreadScreenState extends ConsumerState<ThreadScreen> {
  // ponytail: polling every 5 s while open; use /messages/stream (SSE) if it costs too many requests.
  late final _poll = Timer.periodic(
    const Duration(seconds: 5),
    (_) => ref.invalidate(threadProvider(widget.id)),
  );
  final _text = TextEditingController();
  bool _busy = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _poll; // start polling
  }

  @override
  void dispose() {
    _poll.cancel();
    _text.dispose();
    super.dispose();
  }

  Future<void> _send() async {
    final body = _text.text.trim();
    if (body.isEmpty) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await ref.read(dioProvider).post<void>('/messages/threads/${widget.id}/messages', data: {'body': body});
      _text.clear();
      ref
        ..invalidate(threadProvider(widget.id))
        ..invalidate(threadsProvider);
    } on DioException catch (e) {
      setState(() => _error = friendlyError(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final thread = ref.watch(threadProvider(widget.id));
    // A sound when a re-read brings a newer message from the other person.
    ref.listen(threadProvider(widget.id), (before, now) {
      final was = before?.value == null ? null : _rows(before!.value!['messages']);
      final after = now.value == null ? null : _rows(now.value!['messages']);
      if (was == null || after == null || after.length <= was.length) return;
      if (after.last['mine'] != true) Sounds.play('receive');
    });
    // Keep showing the conversation while a refresh is on its way.
    final t = thread.value;
    if (t == null) {
      return thread.hasError
          ? ErrorView(
              message: friendlyError(thread.error!),
              onRetry: () => ref.invalidate(threadProvider(widget.id)),
            )
          : const LoadingView();
    }
    final messages = _rows(t['messages']).reversed.toList();
    final name = '${(t['with'] as Map?)?['name'] ?? ''}';
    return Column(
      children: [
        Material(
          color: Edu.surface,
          child: ListTile(
            leading: IconButton(
              tooltip: 'All conversations',
              onPressed: () => context.go('/messages'),
              icon: Transform.flip(flipX: true, child: const EduIcon('arrow', size: 20)),
            ),
            title: Text(name, style: const TextStyle(fontWeight: FontWeight.w600)),
          ),
        ),
        const Divider(height: 1),
        Expanded(
          child: messages.isEmpty
              ? const Center(
                  child: Text('No messages yet. Say hello.', style: TextStyle(color: Edu.muted)),
                )
              : ListView.builder(
                  reverse: true, // newest at the bottom, and the list starts there
                  padding: const EdgeInsets.fromLTRB(16, 12, 16, 12),
                  itemCount: messages.length,
                  itemBuilder: (_, i) => _Bubble(messages[i]),
                ),
        ),
        if (_error != null)
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 16),
            child: Text(_error!, style: const TextStyle(color: Edu.danger)),
          ),
        const Divider(height: 1),
        if (t['canSend'] == false)
          const Padding(
            padding: EdgeInsets.all(16),
            child: Text('You can’t reply in this conversation.', style: TextStyle(color: Edu.muted)),
          )
        else
          Padding(
            padding: const EdgeInsets.fromLTRB(12, 8, 8, 8),
            child: Row(
              children: [
                Expanded(
                  child: TextField(
                    controller: _text,
                    minLines: 1,
                    maxLines: 4,
                    maxLength: 4000,
                    textCapitalization: TextCapitalization.sentences,
                    decoration: const InputDecoration(hintText: 'Write a message', counterText: ''),
                  ),
                ),
                const SizedBox(width: 8),
                IconButton.filled(
                  tooltip: 'Send',
                  onPressed: _busy ? null : _send,
                  icon: const EduIcon('arrow', size: 20, color: Colors.white),
                ),
              ],
            ),
          ),
      ],
    );
  }
}

const _ticks = {'sent': 'Sent', 'delivered': 'Delivered', 'read': 'Read'};

class _Bubble extends StatelessWidget {
  const _Bubble(this.m);
  final Json m;

  @override
  Widget build(BuildContext context) {
    final mine = m['mine'] == true;
    final file = m['file'] as Map?;
    final small = Theme.of(context).textTheme.bodySmall;
    return Align(
      alignment: mine ? Alignment.centerRight : Alignment.centerLeft,
      child: Container(
        constraints: BoxConstraints(maxWidth: MediaQuery.sizeOf(context).width * 0.78),
        margin: const EdgeInsets.symmetric(vertical: 4),
        padding: const EdgeInsets.fromLTRB(12, 8, 12, 6),
        decoration: BoxDecoration(
          color: mine ? Edu.primarySoft : Edu.surface,
          border: Border.all(color: mine ? Edu.okBorder : Edu.border),
          borderRadius: BorderRadius.circular(Edu.radiusLg),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            if (file != null)
              Text('Attachment: ${file['name']} (open it on the Edura website)', style: small),
            if ('${m['body'] ?? ''}'.isNotEmpty) Text('${m['body']}'),
            const SizedBox(height: 2),
            Text(
              [ago('${m['at']}'), if (mine && _ticks[m['status']] != null) _ticks[m['status']]].join(' · '),
              style: small,
            ),
          ],
        ),
      ),
    );
  }
}

/// Pick someone you may write to, then send the first message.
class NewMessageScreen extends ConsumerStatefulWidget {
  const NewMessageScreen({super.key});

  @override
  ConsumerState<NewMessageScreen> createState() => _NewMessageState();
}

class _NewMessageState extends ConsumerState<NewMessageScreen> {
  final _text = TextEditingController();
  Timer? _debounce;
  String _q = '';
  Json? _to;
  bool _busy = false;
  String? _error;
  List<Json>? _people;

  @override
  void initState() {
    super.initState();
    _search();
  }

  @override
  void dispose() {
    _debounce?.cancel();
    _text.dispose();
    super.dispose();
  }

  Future<void> _search() async {
    try {
      final r = await ref
          .read(dioProvider)
          .get<Object?>('/messages/recipients', queryParameters: {if (_q.isNotEmpty) 'q': _q});
      if (mounted) {
        setState(() {
          _people = _rows(r.data);
          _error = null;
        });
      }
    } on DioException catch (e) {
      if (mounted) setState(() => _error = friendlyError(e));
    }
  }

  Future<void> _start() async {
    final body = _text.text.trim();
    if (body.isEmpty) {
      setState(() => _error = 'Write a message first.');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final r = await ref
          .read(dioProvider)
          .post<Json>('/messages/threads', data: {'toUserId': _to!['id'], 'body': body});
      ref.invalidate(threadsProvider);
      if (mounted) context.go('/messages/${r.data!['id']}');
    } on DioException catch (e) {
      if (mounted) setState(() => _error = friendlyError(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final to = _to;
    return ListView(
      padding: const EdgeInsets.fromLTRB(20, 16, 20, 96),
      children: [
        Text('New message', style: t.headlineSmall),
        const SizedBox(height: 16),
        if (to == null) ...[
          TextField(
            decoration: const InputDecoration(
              hintText: 'Search people',
              prefixIcon: Padding(padding: EdgeInsets.all(12), child: EduIcon('search', size: 18)),
              counterText: '',
            ),
            maxLength: 60, // the backend's limit for a search
            onChanged: (v) {
              _q = v.trim();
              _debounce?.cancel();
              _debounce = Timer(const Duration(milliseconds: 300), _search);
            },
          ),
          const SizedBox(height: 16),
          if (_error != null) Text(_error!, style: const TextStyle(color: Edu.danger)),
          if (_people == null && _error == null)
            const LoadingView()
          else if (_people != null && _people!.isEmpty)
            Text(
              _q.isEmpty ? 'There is no one you can write to yet.' : 'No one matches “$_q”.',
              style: const TextStyle(color: Edu.muted),
            )
          else if (_people != null)
            Card(
              child: DividedColumn(
                children: [
                  for (final p in _people!)
                    ListTile(
                      leading: _Avatar('${p['name']}'),
                      title: Text('${p['name']}'),
                      subtitle: Text(_kind('${p['kind'] ?? ''}')),
                      onTap: () => setState(() {
                        _to = p;
                        _error = null;
                      }),
                    ),
                ],
              ),
            ),
        ] else ...[
          ListTile(
            contentPadding: EdgeInsets.zero,
            leading: _Avatar('${to['name']}'),
            title: Text('To ${to['name']}', style: const TextStyle(fontWeight: FontWeight.w600)),
            subtitle: Text(_kind('${to['kind'] ?? ''}')),
            trailing: TextButton(onPressed: () => setState(() => _to = null), child: const Text('Change')),
          ),
          const SizedBox(height: 8),
          TextField(
            controller: _text,
            minLines: 3,
            maxLines: 8,
            maxLength: 4000,
            autofocus: true,
            textCapitalization: TextCapitalization.sentences,
            decoration: const InputDecoration(hintText: 'Write a message'),
          ),
          if (_error != null) Text(_error!, style: const TextStyle(color: Edu.danger)),
          const SizedBox(height: 8),
          FilledButton(onPressed: _busy ? null : _start, child: Text(_busy ? 'Sending…' : 'Send')),
        ],
      ],
    );
  }
}

String _kind(String k) => k.isEmpty ? '' : k[0].toUpperCase() + k.substring(1).replaceAll('_', ' ');
