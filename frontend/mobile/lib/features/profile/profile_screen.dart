import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/icons.dart';
import '../../app/theme.dart';
import '../../core/shell.dart';
import '../../core/widgets.dart';
import '../auth/session.dart';

class ProfileScreen extends ConsumerStatefulWidget {
  const ProfileScreen({super.key});

  @override
  ConsumerState<ProfileScreen> createState() => _ProfileScreenState();
}

class _ProfileScreenState extends ConsumerState<ProfileScreen> {
  Future<void> _setRemember(bool on, Session s) async {
    final prefs = ref.read(prefsProvider).value;
    if (prefs == null) return;
    on ? await prefs.setString(rememberedEmailKey, s.email) : await prefs.remove(rememberedEmailKey);
    setState(() {});
  }

  Future<void> _signOut() async {
    final ok = await confirm(
      context,
      title: 'Sign out?',
      message: 'You will need your email and password to sign in again.',
      action: 'Sign out',
    );
    if (ok) ref.read(sessionProvider.notifier).signOut(); // the router returns to sign-in
  }

  @override
  Widget build(BuildContext context) {
    final s = ref.watch(sessionProvider);
    if (s == null) return const SizedBox(); // signing out: the router is already moving away
    final t = Theme.of(context).textTheme;
    final remembered = ref.watch(prefsProvider).value?.getString(rememberedEmailKey) != null;
    const gap = SizedBox(height: 16);

    return AppShell(
      body: ListView(
        padding: const EdgeInsets.fromLTRB(20, 24, 20, 96),
        children: [
          Row(
            children: [
              CircleAvatar(
                radius: 32,
                backgroundColor: Edu.primarySoft,
                foregroundColor: Edu.primary,
                child: Text(s.initials, style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w600)),
              ),
              const SizedBox(width: 16),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(s.name, style: t.titleLarge),
                    const SizedBox(height: 6),
                    StatusPill(s.role, tone: Tone.ok),
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: 24),
          SectionCard(
            title: 'Your details',
            child: DividedColumn(
              children: [
                InfoRow(title: 'Email', subtitle: s.email),
                InfoRow(title: 'School', subtitle: s.school),
                InfoRow(title: 'Campus', subtitle: s.campus),
              ],
            ),
          ),
          gap,
          SectionCard(
            title: 'Settings',
            child: DividedColumn(
              children: [
                SwitchListTile(
                  contentPadding: EdgeInsets.zero,
                  title: const Text('Remember my email', style: TextStyle(fontWeight: FontWeight.w500)),
                  subtitle: Text(
                    'Fills in your email on the sign-in screen. Your password is never saved.',
                    style: t.bodySmall,
                  ),
                  value: remembered,
                  onChanged: (on) => _setRemember(on, s),
                ),
                InfoRow(
                  title: 'Theme',
                  subtitle: 'Light. Edura does not have a dark mode yet.',
                  trailing: const StatusPill('Light'),
                ),
                InfoRow(
                  title: 'Change password',
                  subtitle: 'On the Edura website for now: My Account → Password.',
                  trailing: const EduIcon('lock', color: Edu.muted),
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
          Text('Edura for Android · 0.1.0 · demo build', style: t.bodySmall, textAlign: TextAlign.center),
        ],
      ),
    );
  }
}
