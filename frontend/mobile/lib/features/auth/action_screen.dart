import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/theme.dart';
import '../../core/api.dart';
import '../../core/widgets.dart';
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
                  const Align(
                    alignment: Alignment.centerLeft,
                    child: EduLogo(),
                  ),
                  const SizedBox(height: 32),
                  if (email)
                    const _EmailStep()
                  else ...[
                    Text(
                      'One more step on the website',
                      style: t.headlineSmall,
                    ),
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
                      onPressed: () =>
                          ref.read(sessionProvider.notifier).signOut(),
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

/// The email step (spec 2026-12-15 §2.3): an address, a 6-digit code, then the app opens.
class _EmailStep extends ConsumerStatefulWidget {
  const _EmailStep();
  @override
  ConsumerState<_EmailStep> createState() => _EmailStepState();
}

class _EmailStepState extends ConsumerState<_EmailStep> {
  final _field = TextEditingController();
  String? _sentTo;
  String? _error;
  bool _busy = false;

  static const _messages = {
    'AUTH_EMAIL_CODE_INCORRECT': 'That code is wrong or has expired. Check the email or send a new code.',
    'RATE_LIMITED': 'Too many codes for now. Please wait and try again later.',
    'EMAIL_NOT_SENT':
        'The email could not be sent. Try again in a few minutes.',
    'EMAIL_NOT_CONFIGURED':
        'Email is not set up yet. Ask your organization for help.',
    'VALIDATION_FAILED':
        'Check the email address (and that the code has 6 digits).',
  };

  Future<void> _post(
    String path,
    Map<String, Object?>? body,
    void Function() then,
  ) async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await ref
          .read(dioProvider)
          .post<void>('/auth/contact-email/$path', data: body);
      then();
    } on DioException catch (e) {
      // The server says how long to wait (30 seconds between codes, longer at a limit).
      final wait = int.tryParse(e.response?.headers.value('retry-after') ?? '');
      if (mounted)
        setState(
          () => _error = errorCode(e) == 'RATE_LIMITED' && wait != null
              ? 'Too many codes for now. You can ask for another in '
                    '${wait < 120 ? '$wait seconds' : '${(wait / 60).ceil()} minutes'}.'
              : _messages[errorCode(e)] ??
                    'Something went wrong. Please try again.',
        );
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  void dispose() {
    _field.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final sent = _sentTo != null;
    final canDefer =
        ref.watch(sessionProvider).value?.canDeferEmail ?? false;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text('Confirm your email', style: t.headlineSmall),
        const SizedBox(height: 12),
        Text(
          sent
              ? 'We sent a code to $_sentTo. It works for 10 minutes. No email? Check spam, or send a new code.'
              : 'Add an email address you can open. We send a 6-digit code to it. A family can use one address for a parent and every child.',
          style: t.bodyLarge?.copyWith(color: Edu.muted),
        ),
        const SizedBox(height: 16),
        TextFormField(
          key: ValueKey(sent),
          controller: _field,
          keyboardType: sent
              ? TextInputType.number
              : TextInputType.emailAddress,
          decoration: InputDecoration(
            labelText: sent ? '6-digit code' : 'Email',
          ),
        ),
        if (_error != null) ...[
          const SizedBox(height: 8),
          Text(
            _error!,
            style: TextStyle(color: Theme.of(context).colorScheme.error),
          ),
        ],
        const SizedBox(height: 16),
        FilledButton(
          onPressed: _busy
              ? null
              : () => sent
                    ? _post('confirm', {
                        'email': _sentTo,
                        // Pasted as "482 913": only the digits are the code.
                        'code': _field.text.replaceAll(RegExp(r'\D'), ''),
                      }, () => ref.invalidate(sessionProvider))
                    : _post(
                        'send',
                        {'email': _field.text.trim().toLowerCase()},
                        () {
                          setState(
                            () => _sentTo = _field.text.trim().toLowerCase(),
                          );
                          _field.clear();
                        },
                      ),
          child: Text(sent ? 'Confirm' : 'Send code'),
        ),
        if (sent)
          TextButton(
            onPressed: _busy
                ? null
                : () => _post('send', {'email': _sentTo}, () {}),
            child: const Text('Send a new code'),
          ),
        if (canDefer)
          TextButton(
            onPressed: _busy
                ? null
                : () => _post(
                    'later',
                    null,
                    () => ref.invalidate(sessionProvider),
                  ),
            child: const Text('Do this later'),
          ),
        const SizedBox(height: 10),
        OutlinedButton(
          onPressed: () => ref.read(sessionProvider.notifier).signOut(),
          child: const Text('Sign out'),
        ),
      ],
    );
  }
}
