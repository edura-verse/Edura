import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/theme.dart';
import '../../core/api.dart';
import '../../core/widgets.dart';
import '../auth/session.dart';

/// One outside channel and what the person chose (`GET /communications/preferences`).
class ChannelPref {
  const ChannelPref({
    required this.channel,
    required this.optedOut,
    required this.available,
    required this.contactOnFile,
  });
  factory ChannelPref.fromJson(Map<String, dynamic> j) => ChannelPref(
    channel: j['channel'] as String,
    optedOut: j['optedOut'] == true,
    available: j['available'] == true,
    contactOnFile: j['contactOnFile'] == true,
  );
  final String channel;
  final bool optedOut, available, contactOnFile;
  String get label => switch (channel) {
    'email' => 'Email',
    'sms' => 'SMS',
    'whatsapp' => 'WhatsApp',
    _ => channel,
  };
}

final preferencesProvider = FutureProvider<List<ChannelPref>>((ref) async {
  if (ref.watch(sessionProvider).value == null) return const [];
  final r = await ref
      .read(dioProvider)
      .get<Map<String, dynamic>>('/communications/preferences');
  return [
    for (final j in (r.data?['channels'] as List<dynamic>? ?? const []))
      ChannelPref.fromJson(j as Map<String, dynamic>),
  ];
});

/// Which outside channels (email, SMS, WhatsApp) may reach this person. In-app notices always arrive.
class NotificationPreferencesScreen extends ConsumerWidget {
  const NotificationPreferencesScreen({super.key});

  Future<void> _set(
    WidgetRef ref,
    BuildContext context,
    ChannelPref p,
    bool on,
  ) async {
    try {
      await ref
          .read(dioProvider)
          .put<void>(
            '/communications/preferences/${p.channel}',
            data: {'optedOut': !on},
          );
      ref.invalidate(preferencesProvider);
    } catch (e) {
      if (context.mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(friendlyError(e))));
      }
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = Theme.of(context).textTheme;
    final data = ref.watch(preferencesProvider);
    return RefreshIndicator(
      onRefresh: () => ref.refresh(preferencesProvider.future),
      child: switch (data) {
        AsyncData(:final value) => ListView(
          padding: const EdgeInsets.fromLTRB(20, 20, 20, 96),
          children: [
            Text('Notification preferences', style: t.headlineSmall),
            const SizedBox(height: 4),
            Text(
              'Choose how you want to hear from your institute. In-app notifications always arrive. Urgent emergency notices can still reach you on every channel.',
              style: t.bodyMedium?.copyWith(color: Edu.muted),
            ),
            const SizedBox(height: 16),
            Card(
              child: Column(
                children: [
                  for (final p in value)
                    SwitchListTile(
                      key: ValueKey('pref-${p.channel}'),
                      title: Text(
                        p.label,
                        style: const TextStyle(fontWeight: FontWeight.w500),
                      ),
                      subtitle: Text(
                        !p.available
                            ? 'Your institute has not switched this on yet.'
                            : !p.contactOnFile
                            ? 'No ${p.channel == 'email' ? 'email address' : 'phone number'} on file, so nothing can be sent.'
                            : 'Messages may reach you here.',
                        style: t.bodySmall,
                      ),
                      value: !p.optedOut,
                      onChanged: (on) => _set(ref, context, p, on),
                    ),
                ],
              ),
            ),
          ],
        ),
        AsyncError(:final error) => ListView(
          children: [
            ErrorView(
              message: friendlyError(error),
              onRetry: () => ref.invalidate(preferencesProvider),
            ),
          ],
        ),
        _ => const LoadingView(),
      },
    );
  }
}
