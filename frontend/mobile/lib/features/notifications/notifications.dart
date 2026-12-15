import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../app/theme.dart';
import '../../core/api.dart';
import '../../core/nav.dart';
import '../../core/format.dart';
import '../../core/widgets.dart';
import '../auth/session.dart';

/// One of your notifications (`GET /communications/notifications`; the backend scopes it to the
/// signed-in person, the app never sends whose).
class Notice {
  const Notice({
    required this.id,
    required this.title,
    required this.body,
    required this.read,
    required this.at,
    this.link,
    this.emergency = false,
  });
  factory Notice.fromJson(Map<String, dynamic> j) => Notice(
    id: j['id'] as String,
    title: j['title'] as String? ?? '',
    body: j['body'] as String? ?? '',
    read: j['read'] == true,
    at: j['at'] as String? ?? '',
    link: j['link'] as String?,
    emergency: j['emergency'] == true,
  );
  final String id, title, body, at;
  final String?
  link; // a website path; opened in the app when the app has that screen
  final bool read;

  /// An emergency notice: it also reached people who switched other channels off.
  final bool emergency;
}

final notificationsProvider = FutureProvider<List<Notice>>((ref) async {
  if (ref.watch(sessionProvider).value == null) return const [];
  final r = await ref
      .read(dioProvider)
      .get<List<dynamic>>('/communications/notifications');
  return [
    for (final j in r.data ?? const [])
      Notice.fromJson(j as Map<String, dynamic>),
  ];
});

int unreadCount(List<Notice> list) => list.where((x) => !x.read).length;

class NotificationsScreen extends ConsumerWidget {
  const NotificationsScreen({super.key});

  Future<void> _markRead(
    WidgetRef ref,
    BuildContext context, [
    String? id,
  ]) async {
    try {
      await ref
          .read(dioProvider)
          .post<void>(
            '/communications/notifications/${id == null ? '' : '$id/'}read',
          );
      ref.invalidate(notificationsProvider);
    } catch (e) {
      if (context.mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(friendlyError(e))));
      }
    }
  }

  /// Marks it read and opens its screen when the app has one; nothing to do: not tappable.
  VoidCallback? _tap(WidgetRef ref, BuildContext context, Notice x) {
    final route = x.link == null ? null : appRoute(x.link!);
    if (x.read && route == null) return null;
    return () {
      if (!x.read) _markRead(ref, context, x.id);
      if (route != null) context.go(route);
    };
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = Theme.of(context).textTheme;
    final data = ref.watch(notificationsProvider);
    return RefreshIndicator(
      onRefresh: () => ref.refresh(notificationsProvider.future),
      child: switch (data) {
        AsyncData(:final value) => ListView(
          padding: const EdgeInsets.fromLTRB(20, 20, 20, 96),
          children: [
            Row(
              children: [
                Expanded(child: Text('Notifications', style: t.headlineSmall)),
                if (unreadCount(value) > 0)
                  TextButton(
                    onPressed: () => _markRead(ref, context),
                    child: const Text('Mark all read'),
                  ),
              ],
            ),
            Text(
              value.isEmpty ? 'Nothing yet' : '${unreadCount(value)} unread',
              style: t.bodyMedium?.copyWith(color: Edu.muted),
            ),
            Align(
              alignment: Alignment.centerLeft,
              child: TextButton(
                onPressed: () => context.go('/notifications/preferences'),
                child: const Text('Notification preferences'),
              ),
            ),
            const SizedBox(height: 16),
            if (value.isEmpty)
              const Card(
                child: EmptyView(
                  icon: 'bell',
                  title: 'No notifications yet',
                  message: 'Notices from your organization will show here.',
                ),
              )
            else
              Card(
                clipBehavior: Clip.antiAlias,
                child: Column(
                  children: [
                    for (var i = 0; i < value.length; i++) ...[
                      if (i > 0) const Divider(),
                      _NoticeTile(
                        value[i],
                        onTap: _tap(ref, context, value[i]),
                      ),
                    ],
                  ],
                ),
              ),
          ],
        ),
        AsyncError(:final error) => ListView(
          children: [
            ErrorView(
              message: friendlyError(error),
              onRetry: () => ref.invalidate(notificationsProvider),
            ),
          ],
        ),
        _ => const LoadingView(),
      },
    );
  }
}

class _NoticeTile extends StatelessWidget {
  const _NoticeTile(this.n, {this.onTap});
  final Notice n;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) => InkWell(
    onTap: onTap,
    child: Container(
      color: n.read ? null : Edu.primarySoft.withValues(alpha: 0.5),
      padding: const EdgeInsets.fromLTRB(16, 14, 16, 14),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Padding(
            padding: const EdgeInsets.only(top: 7, right: 12),
            child: CircleAvatar(
              radius: 4,
              backgroundColor: n.read ? Colors.transparent : Edu.primary,
            ),
          ),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                if (n.emergency)
                  const Padding(
                    padding: EdgeInsets.only(bottom: 4),
                    child: StatusPill('Emergency'),
                  ),
                Text(
                  n.title,
                  style: TextStyle(
                    fontWeight: n.read ? FontWeight.w500 : FontWeight.w600,
                  ),
                ),
                if (n.body.isNotEmpty) ...[
                  const SizedBox(height: 2),
                  Text(n.body, maxLines: 3, overflow: TextOverflow.ellipsis),
                ],
                const SizedBox(height: 4),
                Text(ago(n.at), style: Theme.of(context).textTheme.bodySmall),
              ],
            ),
          ),
        ],
      ),
    ),
  );
}
