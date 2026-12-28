import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/theme.dart';
import '../../core/widgets.dart';
import 'contact_step.dart';
import 'session.dart';

/// The backend refuses school data until a temporary password is changed or, for roles that need
/// it, two-step verification is on. Both are done on the website for now.
class ActionScreen extends ConsumerWidget {
  const ActionScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final s = ref.watch(sessionProvider).value;
    final t = Theme.of(context).textTheme;
    final password = s?.mustChangePassword ?? false;
    final email = !password && (s?.mustVerifyEmail ?? false);
    return Scaffold(
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(24),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 420),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  const Align(alignment: Alignment.centerLeft, child: EduLogo()),
                  const SizedBox(height: 32),
                  if (email)
                    const ContactStep()
                  else ...[
                    Text('One more step on the website', style: t.headlineSmall),
                    const SizedBox(height: 12),
                    Text(
                      password
                          ? 'Your organization gave you a temporary password. Change it on the Edura website '
                                '(My Account → Change Password), then come back and tap Check again.'
                          : 'Your role needs two-step verification. Turn it on on the Edura website '
                                '(My Account → Security), then sign in here again with your code.',
                      style: t.bodyLarge?.copyWith(color: Edu.muted),
                    ),
                    const SizedBox(height: 24),
                    if (password) ...[
                      FilledButton(
                        onPressed: () => ref.invalidate(sessionProvider),
                        child: const Text('Check again'),
                      ),
                      const SizedBox(height: 10),
                    ],
                    OutlinedButton(
                      onPressed: () => ref.read(sessionProvider.notifier).signOut(),
                      child: Text(password ? 'Sign out' : 'Sign in again'),
                    ),
                  ],
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
