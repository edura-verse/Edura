import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../app/icons.dart';
import '../../app/theme.dart';
import '../../core/api.dart';
import '../../core/format.dart';
import '../../core/sounds.dart';
import '../../core/widgets.dart';
import '../auth/session.dart';

/// Your own account (`GET /auth/account`): email or username, roles, recent sign-ins.
final accountProvider = FutureProvider<Map<String, dynamic>>((ref) async {
  if (ref.watch(sessionProvider).value == null) return const {};
  return (await ref
              .read(dioProvider)
              .get<Map<String, dynamic>>('/auth/account'))
          .data ??
      const {};
});

class ProfileScreen extends ConsumerStatefulWidget {
  const ProfileScreen({super.key});

  @override
  ConsumerState<ProfileScreen> createState() => _ProfileScreenState();
}

class _ProfileScreenState extends ConsumerState<ProfileScreen> {
  Future<void> _forget() async {
    final prefs = ref.read(prefsProvider).value;
    await prefs?.remove(rememberedLoginKey);
    await prefs?.remove(rememberedDoorKey);
    setState(() {});
  }

  Future<void> _signOut() async {
    final notifier = ref.read(sessionProvider.notifier);
    final ok = await confirm(
      context,
      title: 'Sign out?',
      message: 'You will need your password to sign in again.',
      action: 'Sign out',
    );
    if (ok) await notifier.signOut(); // the router returns to sign-in
  }

  /// "Working in": a school or campus row, tappable when there is a choice (the website's top-bar
  /// pickers). Choosing reloads the app for that place, from Home.
  Widget _place(
    String title,
    String current,
    List<({String? value, String label, bool on})>? options,
    Future<void> Function(String? value) choose,
  ) {
    if (options == null) return InfoRow(title: title, subtitle: current);
    return InkWell(
      onTap: _busy
          ? null
          : () async {
              final picked = await showModalBottomSheet<({String? value})>(
                context: context,
                showDragHandle: true,
                builder: (context) => SafeArea(
                  child: ListView(
                    shrinkWrap: true,
                    children: [
                      Padding(
                        padding: const EdgeInsets.fromLTRB(20, 0, 20, 8),
                        child: Text(
                          'Working in',
                          style: Theme.of(context).textTheme.titleMedium,
                        ),
                      ),
                      for (final o in options)
                        ListTile(
                          title: Text(o.label),
                          trailing: o.on
                              ? const EduIcon('check', color: Edu.primary)
                              : null,
                          onTap: () => Navigator.pop(context, (value: o.value)),
                        ),
                    ],
                  ),
                ),
              );
              if (picked == null || !mounted) return;
              if (options.any((o) => o.on && o.value == picked.value)) return;
              setState(() => _busy = true);
              try {
                await choose(picked.value);
                if (mounted) context.go('/dashboard');
              } catch (e) {
                if (mounted) {
                  ScaffoldMessenger.of(context)
                      .showSnackBar(SnackBar(content: Text(friendlyError(e))));
                }
              } finally {
                if (mounted) setState(() => _busy = false);
              }
            },
      child: InfoRow(
        title: title,
        subtitle: current,
        trailing: _busy
            ? const SizedBox.square(
                dimension: 18,
                child: CircularProgressIndicator(strokeWidth: 2),
              )
            : const Text(
                'Change',
                style: TextStyle(
                  color: Edu.primary,
                  fontWeight: FontWeight.w500,
                ),
              ),
      ),
    );
  }

  bool _busy = false;

  @override
  Widget build(BuildContext context) {
    final s = ref.watch(sessionProvider).value;
    if (s == null) {
      return const SizedBox(); // signing out: the router is already moving away
    }
    final t = Theme.of(context).textTheme;
    final account = ref.watch(accountProvider);
    final a = account.value ?? const {};
    final roles = [
      for (final r in a['roles'] as List? ?? const [])
        [(r as Map)['name'], if (r['campus'] != null) r['campus']].join(' · '),
    ];
    final signIns = List<String>.from(a['signIns'] as List? ?? const []);
    final remembered =
        ref.watch(prefsProvider).value?.getString(rememberedLoginKey) != null;
    const gap = SizedBox(height: 16);

    return RefreshIndicator(
      onRefresh: () => ref.refresh(accountProvider.future),
      child: ListView(
        padding: const EdgeInsets.fromLTRB(20, 24, 20, 96),
        children: [
          Row(
            children: [
              CircleAvatar(
                radius: 32,
                backgroundColor: Edu.primarySoft,
                foregroundColor: Edu.primary,
                child: Text(
                  s.initials,
                  style: const TextStyle(
                    fontSize: 22,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ),
              const SizedBox(width: 16),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(s.name, style: t.titleLarge),
                    const SizedBox(height: 6),
                    Wrap(
                      spacing: 6,
                      runSpacing: 6,
                      children: [
                        for (final r in roles.isEmpty ? [s.portal] : roles)
                          StatusPill(r, tone: Tone.ok),
                      ],
                    ),
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: 24),
          if (account.hasError)
            ErrorView(
              message: friendlyError(account.error!),
              onRetry: () => ref.invalidate(accountProvider),
            )
          else
            SectionCard(
              title: 'Your details',
              child: DividedColumn(
                children: [
                  if (a['email'] != null)
                    InfoRow(title: 'Email', subtitle: a['email'] as String),
                  if (a['username'] != null)
                    InfoRow(
                      title: 'Username',
                      subtitle: a['username'] as String,
                    ),
                  _place(
                    'Institute',
                    s.institution.isEmpty
                        ? 'Choose an institute'
                        : s.institution,
                    !s.canSwitchSchool
                        ? null
                        : [
                            for (final i in s.institutes)
                              (
                                value: i.id,
                                label: i.name,
                                on: i.id == s.institutionId,
                              ),
                          ],
                    (id) => ref
                        .read(sessionProvider.notifier)
                        .switchTo(institutionId: id),
                  ),
                  if (s.campus.isNotEmpty || s.canSwitchCampus)
                    _place(
                      'Campus',
                      s.campus.isEmpty ? 'Choose a campus' : s.campus,
                      !s.canSwitchCampus
                          ? null
                          : [
                              if (s.canOrgLevel)
                                (
                                  value: null,
                                  label: 'All campuses',
                                  on: s.orgLevel,
                                ),
                              for (final c in s.campuses)
                                (
                                  value: c.id,
                                  label: c.name,
                                  on: c.id == s.campusId,
                                ),
                            ],
                      (id) => ref
                          .read(sessionProvider.notifier)
                          .switchTo(campusId: id),
                    ),
                  if (a['memberSince'] != null)
                    InfoRow(
                      title: 'Member since',
                      subtitle: fmtDate(
                        (a['memberSince'] as String).substring(0, 10),
                      ),
                    ),
                ],
              ),
            ),
          if (signIns.isNotEmpty) ...[
            gap,
            SectionCard(
              title: 'Recent sign-ins',
              subtitle:
                  'If one is not you, change your password on the website.',
              child: DividedColumn(
                children: [for (final at in signIns) InfoRow(title: ago(at))],
              ),
            ),
          ],
          gap,
          SectionCard(
            title: 'Settings',
            child: DividedColumn(
              children: [
                SwitchListTile(
                  contentPadding: EdgeInsets.zero,
                  title: const Text(
                    'Remember my sign-in details',
                    style: TextStyle(fontWeight: FontWeight.w500),
                  ),
                  subtitle: Text(
                    remembered
                        ? 'Your door and email or username are filled in for you. Your password is never saved.'
                        : 'Tick “Remember” when you sign in to save them.',
                    style: t.bodySmall,
                  ),
                  value: remembered,
                  onChanged: remembered ? (_) => _forget() : null,
                ),
                SwitchListTile(
                  contentPadding: EdgeInsets.zero,
                  title: const Text(
                    'Sounds',
                    style: TextStyle(fontWeight: FontWeight.w500),
                  ),
                  subtitle: Text(
                    'Soft sounds for taps, messages, notifications and results, on this phone.',
                    style: t.bodySmall,
                  ),
                  value: Sounds.on,
                  onChanged: (v) async {
                    await Sounds.setOn(v);
                    setState(() {});
                  },
                ),
                ListTile(
                  key: const ValueKey('notification-prefs'), // os-s6
                  contentPadding: EdgeInsets.zero,
                  title: const Text(
                    'Notification preferences',
                    style: TextStyle(fontWeight: FontWeight.w500),
                  ),
                  subtitle: Text(
                    'Choose email, SMS and WhatsApp.',
                    style: t.bodySmall,
                  ),
                  trailing: const Icon(Icons.chevron_right),
                  onTap: () => context.go('/notifications/preferences'),
                ),
                const InfoRow(
                  title: 'Theme',
                  subtitle: 'Light. Edura does not have a dark mode yet.',
                  trailing: StatusPill('Light'),
                ),
                const InfoRow(
                  title: 'Change password',
                  subtitle: 'On the Edura website for now: My Account → Change Password.',
                  trailing: EduIcon('lock', color: Edu.muted),
                ),
              ],
            ),
          ),
          gap,
          OutlinedButton.icon(
            style: OutlinedButton.styleFrom(
              foregroundColor: Edu.danger,
              side: const BorderSide(color: Edu.dangerBorder),
            ),
            onPressed: _signOut,
            icon: const EduIcon('logout', size: 18, color: Edu.danger),
            label: const Text('Sign out'),
          ),
          const SizedBox(height: 20),
          Text(
            'Edura for Android · $appVersion',
            style: t.bodySmall,
            textAlign: TextAlign.center,
          ),
        ],
      ),
    );
  }
}
