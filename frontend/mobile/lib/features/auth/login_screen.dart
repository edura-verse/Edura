import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/icons.dart';
import '../../app/theme.dart';
import '../../core/api.dart';
import '../../core/widgets.dart';
import 'session.dart';

/// The sign-in doors, as on the website (frontend/web/app/login/roles.ts). A door is not a
/// permission: the backend only admits an account through the door that matches its roles.
class Door {
  const Door(this.slug, this.label, this.icon, this.blurb, this.hint, this.hue);
  final String slug, label, icon, blurb, hint;
  final (Color, Color) hue;
}

const doors = [
  Door(
    'teacher',
    'Teachers',
    'teacher',
    'Classes, attendance, assignments and marks',
    'Use the email and password your organization’s administrator gave you.',
    Edu.blue,
  ),
  Door(
    'student',
    'Students',
    'cap',
    'Your courses, results and fees',
    'Use the organization code, username and password your organization gave you.',
    Edu.green,
  ),
  Door(
    'guardian',
    'Guardians',
    'students',
    "Your child's attendance, results and fees",
    'Use the email, or the organization code and username, and the password your child’s organization gave you.',
    Edu.orange,
  ),
  Door(
    'administrator',
    'Administrators',
    'building',
    'Run your institute or campus day to day',
    'Use the email and password your organization’s Owner gave you.',
    Edu.red,
  ),
  Door(
    'owner',
    'Super Admin or Owner',
    'shield',
    'Own the organization: campuses, administrators and plan',
    'Use the email and password you registered the organization with.',
    Edu.teal,
  ),
];

class LoginScreen extends ConsumerStatefulWidget {
  const LoginScreen({super.key});

  @override
  ConsumerState<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends ConsumerState<LoginScreen> {
  final _form = GlobalKey<FormState>();
  final _login = TextEditingController(); // email, or username for students
  final _school = TextEditingController();
  final _password = TextEditingController();
  final _code = TextEditingController();
  Door? _door;
  bool _remember = false;
  bool _hidePassword = true;
  bool _needsCode = false;
  bool _busy = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    final prefs = ref.read(prefsProvider).value;
    final door = prefs?.getString(rememberedDoorKey);
    final saved = prefs?.getString(rememberedLoginKey);
    if (door != null && saved != null) {
      _door = doors.where((d) => d.slug == door).firstOrNull;
      final (school, login) = saved.contains('/')
          ? (saved.split('/').first, saved.split('/').last)
          : ('', saved);
      _school.text = school;
      _login.text = login;
      _remember = _door != null;
    }
  }

  @override
  void dispose() {
    for (final c in [_login, _school, _password, _code]) {
      c.dispose();
    }
    super.dispose();
  }

  bool get _student => _door?.slug == 'student';
  bool get _guardian => _door?.slug == 'guardian';

  /// Students always, guardians when they type a username rather than an email (spec 2026-12-15 §2.2).
  bool get _byUsername =>
      _student ||
      (_guardian &&
          _login.text.trim().isNotEmpty &&
          !_login.text.contains('@'));

  Future<void> _submit() async {
    if (!_form.currentState!.validate()) return;
    final door = _door!;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await ref
          .read(sessionProvider.notifier)
          .signIn(
            door: door.slug,
            password: _password.text,
            email: _byUsername ? null : _login.text.trim(),
            school: _byUsername ? _school.text.trim().toLowerCase() : null,
            username: _byUsername ? _login.text.trim() : null,
            code: _needsCode ? _code.text.trim() : null,
          );
      final prefs = ref.read(prefsProvider).value;
      if (_remember) {
        await prefs?.setString(rememberedDoorKey, door.slug);
        await prefs?.setString(
          rememberedLoginKey,
          _byUsername
              ? '${_school.text.trim()}/${_login.text.trim()}'
              : _login.text.trim(),
        );
      } else {
        await prefs?.remove(rememberedDoorKey);
        await prefs?.remove(rememberedLoginKey);
      }
      // The router takes a signed-in person on from here.
    } on DioException catch (e) {
      if (!mounted) return;
      setState(() {
        if (errorCode(e) == 'AUTH_MFA_CODE_REQUIRED') _needsCode = true;
        _error = friendlyError(e);
      });
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  void _forgotPassword() => showDialog<void>(
    context: context,
    builder: (context) => AlertDialog(
      title: Text(
        'Forgot your password?',
        style: Theme.of(context).textTheme.titleMedium,
      ),
      // The user guide's answer: there is no self-service reset in Edura.
      content: const Text(
        'Ask your organization’s administrator to reset it. They will give you a new temporary password.',
      ),
      actions: [
        FilledButton(
          onPressed: () => Navigator.pop(context),
          child: const Text('OK'),
        ),
      ],
    ),
  );

  /// Registering an organization (plan, details, login) happens on the website (2026-12-09).
  void _register() => showDialog<void>(
    context: context,
    builder: (context) => AlertDialog(
      title: Text(
        'Register your organization',
        style: Theme.of(context).textTheme.titleMedium,
      ),
      content: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Text(
            'Registration is on the Edura website: choose a plan, add your organization\'s details '
            'and create your Owner login. Then sign in here with that email and password.',
          ),
          const SizedBox(height: 12),
          SelectableText(
            '$siteUrl/signup',
            style: const TextStyle(fontWeight: FontWeight.w600),
          ),
        ],
      ),
      actions: [
        FilledButton(
          onPressed: () => Navigator.pop(context),
          child: const Text('OK'),
        ),
      ],
    ),
  );

  @override
  Widget build(BuildContext context) => Scaffold(
    body: SafeArea(
      child: Center(
        child: SingleChildScrollView(
          padding: const EdgeInsets.fromLTRB(24, 32, 24, 32),
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 420),
            child: AnimatedSwitcher(
              duration: const Duration(milliseconds: 220),
              child: _door == null
                  ? _chooser(context)
                  : _formFor(context, _door!),
            ),
          ),
        ),
      ),
    ),
  );

  Widget _chooser(BuildContext context) {
    final t = Theme.of(context).textTheme;
    return Column(
      key: const ValueKey('doors'),
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const Align(alignment: Alignment.centerLeft, child: EduLogo()),
        const SizedBox(height: 32),
        Text('Sign in to Edura', style: t.headlineSmall),
        const SizedBox(height: 6),
        Text(
          'Who are you signing in as?',
          style: t.bodyMedium?.copyWith(color: Edu.muted),
        ),
        const SizedBox(height: 20),
        for (final d in doors) ...[
          Card(
            clipBehavior: Clip.antiAlias,
            child: InkWell(
              onTap: () => setState(() {
                _door = d;
                _error = null;
                _needsCode = false;
              }),
              child: Padding(
                padding: const EdgeInsets.all(14),
                child: Row(
                  children: [
                    Container(
                      width: 40,
                      height: 40,
                      decoration: BoxDecoration(
                        color: d.hue.$2,
                        borderRadius: BorderRadius.circular(10),
                      ),
                      alignment: Alignment.center,
                      child: EduIcon(d.icon, color: d.hue.$1),
                    ),
                    const SizedBox(width: 14),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            d.label,
                            style: const TextStyle(fontWeight: FontWeight.w600),
                          ),
                          Text(d.blurb, style: t.bodySmall),
                        ],
                      ),
                    ),
                    const EduIcon('arrow', size: 18, color: Edu.muted),
                  ],
                ),
              ),
            ),
          ),
          const SizedBox(height: 10),
        ],
      ],
    );
  }

  Widget _formFor(BuildContext context, Door door) {
    final t = Theme.of(context).textTheme;
    return Form(
      key: _form,
      child: AutofillGroup(
        child: Column(
          key: ValueKey(door.slug),
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Align(
              alignment: Alignment.centerLeft,
              child: TextButton.icon(
                style: TextButton.styleFrom(
                  padding: EdgeInsets.zero,
                  foregroundColor: Edu.muted,
                ),
                onPressed: _busy ? null : () => setState(() => _door = null),
                icon: Transform.flip(
                  flipX: true,
                  child: const EduIcon('arrow', size: 16, color: Edu.muted),
                ),
                label: const Text('Choose another door'),
              ),
            ),
            const SizedBox(height: 16),
            Row(
              children: [
                Container(
                  width: 40,
                  height: 40,
                  decoration: BoxDecoration(
                    color: door.hue.$2,
                    borderRadius: BorderRadius.circular(10),
                  ),
                  alignment: Alignment.center,
                  child: EduIcon(door.icon, color: door.hue.$1),
                ),
                const SizedBox(width: 12),
                Expanded(child: Text(door.label, style: t.titleLarge)),
              ],
            ),
            const SizedBox(height: 8),
            Text(door.hint, style: t.bodyMedium?.copyWith(color: Edu.muted)),
            const SizedBox(height: 24),
            if (_student) ...[
              const _Label('Organization code'),
              TextFormField(
                controller: _school,
                autofillHints: const [AutofillHints.organizationName],
                textInputAction: TextInputAction.next,
                decoration: const InputDecoration(hintText: 'alpha-academy'),
                validator: (v) => (v ?? '').trim().isEmpty
                    ? 'Enter your organization code.'
                    : null,
              ),
              const SizedBox(height: 16),
            ],
            _Label(
              _student
                  ? 'Username'
                  : (_guardian ? 'Email or username' : 'Email'),
            ),
            TextFormField(
              controller: _login,
              keyboardType: _student || _guardian
                  ? TextInputType.text
                  : TextInputType.emailAddress,
              autofillHints: const [AutofillHints.username],
              textInputAction: TextInputAction.next,
              onChanged: _guardian ? (_) => setState(() {}) : null,
              decoration: InputDecoration(
                hintText: _student ? null : 'you@institute.edu.pk',
              ),
              validator: (v) {
                final s = (v ?? '').trim();
                if (s.isEmpty)
                  return _student
                      ? 'Enter your username.'
                      : 'Enter your email.';
                final email = RegExp(
                  r'^[^@\s]+@[^@\s]+\.[^@\s]+$',
                ); // the backend refuses "a@b"
                if (!_byUsername && !email.hasMatch(s))
                  return 'Enter an email address.';
                return null;
              },
            ),
            const SizedBox(height: 16),
            if (_guardian && _byUsername) ...[
              const _Label('Organization code'),
              TextFormField(
                controller: _school,
                autofillHints: const [AutofillHints.organizationName],
                textInputAction: TextInputAction.next,
                decoration: const InputDecoration(hintText: 'alpha-academy'),
                validator: (v) => (v ?? '').trim().isEmpty
                    ? 'Enter your organization code.'
                    : null,
              ),
              const SizedBox(height: 16),
            ],
            const _Label('Password'),
            TextFormField(
              controller: _password,
              obscureText: _hidePassword,
              autofillHints: const [AutofillHints.password],
              textInputAction: _needsCode
                  ? TextInputAction.next
                  : TextInputAction.done,
              onFieldSubmitted: (_) => _busy || _needsCode ? null : _submit(),
              decoration: InputDecoration(
                hintText: 'Your password',
                suffixIcon: IconButton(
                  tooltip: _hidePassword ? 'Show password' : 'Hide password',
                  onPressed: () =>
                      setState(() => _hidePassword = !_hidePassword),
                  icon: EduIcon(
                    _hidePassword ? 'eye' : 'eyeOff',
                    size: 18,
                    color: Edu.muted,
                  ),
                ),
              ),
              validator: (v) =>
                  (v ?? '').isEmpty ? 'Enter your password.' : null,
            ),
            if (_needsCode) ...[
              const SizedBox(height: 16),
              const _Label('One-time code'),
              TextFormField(
                controller: _code,
                autofocus: true,
                keyboardType: TextInputType.number,
                autofillHints: const [AutofillHints.oneTimeCode],
                maxLength: 6,
                decoration: const InputDecoration(
                  counterText: '',
                  hintText: '6 digits',
                ),
                onFieldSubmitted: (_) => _busy ? null : _submit(),
                validator: (v) => RegExp(r'^\d{6}$').hasMatch((v ?? '').trim())
                    ? null
                    : 'Enter the 6-digit code.',
              ),
            ],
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
                          onChanged: (v) =>
                              setState(() => _remember = v ?? false),
                        ),
                        Flexible(
                          child: Text(
                            _student ? 'Remember me' : 'Remember my email',
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
                TextButton(
                  onPressed: _forgotPassword,
                  child: const Text('Forgot password?'),
                ),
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
                  child: Text(
                    _error!,
                    style: const TextStyle(color: Edu.danger),
                  ),
                ),
              ),
            ],
            const SizedBox(height: 16),
            FilledButton(
              onPressed: _busy ? null : _submit,
              child: Text(_busy ? 'Signing in…' : 'Sign in'),
            ),
            const SizedBox(height: 8),
            TextButton(
              onPressed: _register,
              child: const Text('New organization? Register'),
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
