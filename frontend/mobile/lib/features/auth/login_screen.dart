import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/icons.dart';
import '../../app/theme.dart';
import '../../core/widgets.dart';
import 'session.dart';

/// Sign-in, laid out like the website's login form. The button uses the DEMO sign-in in
/// session.dart: no server is contacted.
class LoginScreen extends ConsumerStatefulWidget {
  const LoginScreen({super.key});

  @override
  ConsumerState<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends ConsumerState<LoginScreen> {
  final _form = GlobalKey<FormState>();
  final _login = TextEditingController();
  final _password = TextEditingController();
  bool _remember = false;
  bool _hidePassword = true;
  bool _busy = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    final saved = ref.read(prefsProvider).value?.getString(rememberedEmailKey);
    if (saved != null) {
      _login.text = saved;
      _remember = true;
    }
  }

  @override
  void dispose() {
    _login.dispose();
    _password.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (!_form.currentState!.validate()) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await ref
          .read(sessionProvider.notifier)
          .signIn(login: _login.text.trim(), password: _password.text, remember: _remember);
      // The router sends a signed-in person to the dashboard.
    } on DemoSignInUnavailable catch (e) {
      setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  void _forgotPassword() => showDialog<void>(
    context: context,
    builder: (context) => AlertDialog(
      title: Text('Forgot your password?', style: Theme.of(context).textTheme.titleMedium),
      // Same answer as the user guide: there is no self-service reset in Edura.
      content: const Text(
        'Ask your school administrator to reset it. They will give you a new temporary password.',
      ),
      actions: [FilledButton(onPressed: () => Navigator.pop(context), child: const Text('OK'))],
    ),
  );

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    return Scaffold(
      body: SafeArea(
        child: Column(
          children: [
            const DemoBanner(),
            Expanded(
              child: Center(
                child: SingleChildScrollView(
                  padding: const EdgeInsets.fromLTRB(24, 32, 24, 32),
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(maxWidth: 380),
                    child: Form(
                      key: _form,
                      child: AutofillGroup(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            const Align(alignment: Alignment.centerLeft, child: EduLogo()),
                            const SizedBox(height: 32),
                            Text('Sign in to Edura', style: t.headlineSmall),
                            const SizedBox(height: 6),
                            Text(
                              'Use the email or username and password your school gave you.',
                              style: t.bodyMedium?.copyWith(color: Edu.muted),
                            ),
                            const SizedBox(height: 24),
                            _Label('Email or username'),
                            TextFormField(
                              controller: _login,
                              keyboardType: TextInputType.emailAddress,
                              autofillHints: const [AutofillHints.username, AutofillHints.email],
                              textInputAction: TextInputAction.next,
                              decoration: const InputDecoration(hintText: 'you@school.edu.pk'),
                              validator: (v) =>
                                  (v ?? '').trim().isEmpty ? 'Enter your email or username.' : null,
                            ),
                            const SizedBox(height: 16),
                            _Label('Password'),
                            TextFormField(
                              controller: _password,
                              obscureText: _hidePassword,
                              autofillHints: const [AutofillHints.password],
                              textInputAction: TextInputAction.done,
                              onFieldSubmitted: (_) => _busy ? null : _submit(),
                              decoration: InputDecoration(
                                hintText: 'Your password',
                                suffixIcon: IconButton(
                                  tooltip: _hidePassword ? 'Show password' : 'Hide password',
                                  onPressed: () => setState(() => _hidePassword = !_hidePassword),
                                  icon: EduIcon(_hidePassword ? 'eye' : 'eyeOff', size: 18, color: Edu.muted),
                                ),
                              ),
                              validator: (v) => (v ?? '').isEmpty ? 'Enter your password.' : null,
                            ),
                            const SizedBox(height: 8),
                            Row(
                              children: [
                                Expanded(
                                  child: InkWell(
                                    borderRadius: BorderRadius.circular(Edu.radius),
                                    onTap: () => setState(() => _remember = !_remember),
                                    child: Row(
                                      children: [
                                        Checkbox(
                                          value: _remember,
                                          onChanged: (v) => setState(() => _remember = v ?? false),
                                        ),
                                        const Flexible(child: Text('Remember my email')),
                                      ],
                                    ),
                                  ),
                                ),
                                TextButton(onPressed: _forgotPassword, child: const Text('Forgot password?')),
                              ],
                            ),
                            if (_error != null) ...[
                              const SizedBox(height: 8),
                              Container(
                                padding: const EdgeInsets.all(12),
                                decoration: BoxDecoration(
                                  color: Edu.dangerBg,
                                  border: Border.all(color: Edu.dangerBorder),
                                  borderRadius: BorderRadius.circular(Edu.radius),
                                ),
                                child: Semantics(
                                  liveRegion: true,
                                  child: Text(_error!, style: const TextStyle(color: Edu.danger)),
                                ),
                              ),
                            ],
                            const SizedBox(height: 16),
                            FilledButton(
                              onPressed: _busy ? null : _submit,
                              child: Text(_busy ? 'Signing in…' : 'Sign in'),
                            ),
                          ],
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _Label extends StatelessWidget {
  const _Label(this.text);
  final String text;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(bottom: 6),
    child: Text(text, style: const TextStyle(fontWeight: FontWeight.w500)),
  );
}
