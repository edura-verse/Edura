import 'dart:async';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/theme.dart';
import '../../core/api.dart';
import '../../core/widgets.dart';
import 'session.dart';

/// The first sign-in step (spec 2026-12-15 §2.3, changed 2026-12-26), as the website's pop-up
/// (frontend/web/app/(app)/contact-prompt.tsx): the email is confirmed with a code, then the number
/// with a code on WhatsApp. A value the school typed cannot be edited here; the person asks the
/// Super Admin to change it. Without a WhatsApp sender only the email is checked and the number is
/// just saved.
class ContactStep extends ConsumerStatefulWidget {
  const ContactStep({super.key});

  @override
  ConsumerState<ContactStep> createState() => _ContactStepState();
}

enum _Field {
  email('email'),
  phone('number');

  const _Field(this.word);
  final String word;
}

enum _Stage { enter, emailCode, phoneCode, ask }

typedef _Value = ({String? value, bool locked, bool verified});

/// Seconds between two codes (the backend's cooldown).
const _resendWaitS = 30;

const _messages = {
  'AUTH_EMAIL_CODE_INCORRECT': 'That code is wrong or has expired. Check the email or send a new code.',
  'EMAIL_NOT_SENT': 'The email could not be sent. Try again in a few minutes.',
  'EMAIL_NOT_CONFIGURED': 'Email is not set up yet. Ask your organization for help.',
  'AUTH_PHONE_CODE_INCORRECT': 'That code is wrong or has expired. Check WhatsApp or send a new code.',
  'WHATSAPP_NOT_SENT': 'The WhatsApp message could not be sent. Try again in a few minutes.',
  'WHATSAPP_NOT_CONFIGURED': 'WhatsApp codes are not set up. Ask your organization for help.',
  'WHATSAPP_NUMBER_NOT_FOUND': 'That number is not on WhatsApp. Check the number.',
  'AUTH_CONTACT_LOCKED': 'Your school added this. Ask the Super Admin to change it.',
  'VALIDATION_FAILED': _checkDetails,
  'NETWORK': 'Could not reach Edura. Check your connection and try again.',
};

const _checkDetails = 'Check the number and the email address (and that the code has 6 digits).';

String _waitText(int s) => s < 120 ? '$s seconds' : '${(s / 60).ceil()} minutes';

/// +923001234567 reads as +92 300 1234567; anything else is shown as typed.
String _shownNumber(String n) {
  final m = RegExp(r'^\+?92(\d{3})(\d{7})$').firstMatch(n);
  return m == null ? n : '+92 ${m[1]} ${m[2]}';
}

_Value _value(Object? j) {
  final m = j as Map;
  return (value: m['value'] as String?, locked: m['locked'] == true, verified: m['verified'] == true);
}

class _ContactStepState extends ConsumerState<ContactStep> {
  final _email = TextEditingController();
  final _phone = TextEditingController();
  final _code = TextEditingController();
  final _wanted = TextEditingController();

  _Value? _emailState;
  _Value? _phoneState;
  bool _whatsapp = false;
  bool _loadFailed = false;

  /// What the person has asked the Super Admin for and is still waiting on.
  final _asked = <_Field, String>{};

  _Stage _stage = _Stage.enter;
  _Field _asking = _Field.email;
  bool _emailDone = false;

  /// Both values needed a code, so the two are numbered.
  bool _two = false;

  /// The number as the server will store it, once a code has gone to it.
  String _sentPhone = '';
  int _resendIn = 0;
  Timer? _timer;
  String? _error;
  String? _notice;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _timer?.cancel();
    for (final c in [_email, _phone, _code, _wanted]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _load() async {
    setState(() => _loadFailed = false);
    try {
      final r = await ref.read(dioProvider).get<Map<String, dynamic>>('/auth/contact');
      final j = r.data!;
      final email = _value(j['email']);
      final phone = _value(j['phone']);
      final requested = j['requested'] as Map? ?? const {};
      if (!mounted) return;
      setState(() {
        _emailState = email;
        _phoneState = phone;
        _whatsapp = j['whatsappCodes'] == true;
        _email.text = email.value ?? '';
        _phone.text = phone.value == null ? '' : _shownNumber(phone.value!);
        for (final f in _Field.values) {
          final v = requested[f.name] as String?;
          if (v != null) _asked[f] = v;
        }
      });
    } on DioException {
      if (mounted) setState(() => _loadFailed = true);
    }
  }

  bool get _needEmail => !_emailState!.verified && !_emailDone;
  bool get _needPhone => _whatsapp && !_phoneState!.verified;

  _Value _stateOf(_Field f) => f == _Field.email ? _emailState! : _phoneState!;

  // The school's value is what gets the code.
  String get _emailValue =>
      (_emailState!.locked ? _emailState!.value ?? '' : _email.text).trim().toLowerCase();
  String get _phoneValue => (_phoneState!.locked ? _phoneState!.value ?? '' : _phone.text).trim();

  /// A number typed where nothing can check it: saved along with the email.
  Map<String, Object?> get _unchecked => !_whatsapp && !_phoneState!.locked && _phone.text.trim().isNotEmpty
      ? {'phone': _phone.text.trim()}
      : const {};

  /// The server's answer, or null after showing what went wrong.
  Future<Map<String, dynamic>?> _post(String path, [Map<String, Object?>? body]) async {
    setState(() {
      _busy = true;
      _error = null;
      _notice = null;
    });
    try {
      final r = await ref.read(dioProvider).post<Object?>('/auth/$path', data: body);
      final data = r.data;
      return data is Map<String, dynamic> ? data : const {};
    } on DioException catch (e) {
      // The server says how long to wait (30 seconds between codes, longer at a limit).
      final wait = int.tryParse(e.response?.headers.value('retry-after') ?? '') ?? _resendWaitS;
      final code = errorCode(e);
      if (mounted) {
        setState(
          () => _error = code != 'RATE_LIMITED'
              ? _messages[code] ?? 'Something went wrong. Please try again.'
              : path.endsWith('send')
              ? 'Too many codes for now. You can ask for another in ${_waitText(wait)}.'
              : 'Too many tries. Try again in ${_waitText(wait)}.',
        );
      }
      return null;
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  void _countDown() {
    _timer?.cancel();
    _resendIn = _resendWaitS;
    _timer = Timer.periodic(const Duration(seconds: 1), (t) {
      setState(() => _resendIn--);
      if (_resendIn <= 0) t.cancel();
    });
  }

  Future<bool> _sendCode(_Field to, {required bool two, bool again = false}) async {
    final res = await _post(
      'contact-${to.name}/send',
      to == _Field.email ? {'email': _emailValue, ..._unchecked} : {'phone': _phoneValue},
    );
    if (res == null || !mounted) return false;
    setState(() {
      if (again) _notice = 'A new code is on its way. Only the newest code works.';
      if (to == _Field.phone) _sentPhone = res['phone'] as String? ?? _phoneValue;
      _two = two;
      _code.clear();
      _stage = to == _Field.email ? _Stage.emailCode : _Stage.phoneCode;
      _countDown();
    });
    return true;
  }

  /// Everything asked for is done: the session says so and the router opens the app.
  void _leave() => ref.invalidate(sessionProvider);

  /// Another screen of the step, keeping what was typed.
  void _go(_Stage next) => setState(() {
    _stage = next;
    _code.clear();
    _error = null;
    _notice = null;
  });

  void _ask(_Field f) {
    _wanted.text = _asked[f] ?? '';
    _asking = f;
    _go(_Stage.ask);
  }

  Future<void> _submit() async {
    // Pasted as "482 913": only the digits are the code.
    final code = _code.text.replaceAll(RegExp(r'\D'), '');
    switch (_stage) {
      case _Stage.ask:
        final value = _wanted.text.trim();
        if (await _post('contact-change', {'field': _asking.name, 'value': value}) != null && mounted) {
          _asked[_asking] = value;
          _go(_Stage.enter);
        }
      case _Stage.enter:
        final missing =
            (_needEmail && _emailValue.isEmpty) ||
            ((_needPhone || !_whatsapp) && !_phoneState!.locked && _phone.text.trim().isEmpty);
        if (missing) {
          setState(() => _error = _checkDetails);
          return;
        }
        await _sendCode(_needEmail ? _Field.email : _Field.phone, two: _needEmail && _needPhone);
      case _Stage.emailCode:
        final body = {'email': _emailValue, 'code': code, ..._unchecked};
        if (await _post('contact-email/confirm', body) == null || !mounted) return;
        setState(() => _emailDone = true);
        if (!_needPhone) return _leave();
        // Straight on to the number; if that code cannot go, the first screen says why.
        if (!await _sendCode(_Field.phone, two: _two) && mounted) {
          setState(() {
            _stage = _Stage.enter;
            _code.clear();
          });
        }
      case _Stage.phoneCode:
        if (await _post('contact-phone/confirm', {'phone': _sentPhone, 'code': code}) != null) _leave();
    }
  }

  Future<void> _later() async {
    if (await _post('contact-email/later') != null) _leave();
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final signOut = OutlinedButton(
      onPressed: () => ref.read(sessionProvider.notifier).signOut(),
      child: const Text('Sign out'),
    );
    if (_emailState == null) {
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (_loadFailed) ...[
            Text('Could not reach Edura. Check your connection and try again.', style: t.bodyLarge),
            const SizedBox(height: 16),
            FilledButton(onPressed: _load, child: const Text('Try again')),
            const SizedBox(height: 10),
            signOut,
          ] else
            const LoadingView(),
        ],
      );
    }

    final canDefer = ref.watch(sessionProvider).value?.canDeferEmail ?? false;
    final onCode = _stage == _Stage.emailCode || _stage == _Stage.phoneCode;
    final asking = _stage == _Stage.ask;
    final current = _stage == _Stage.phoneCode ? _Field.phone : _Field.email;
    final lockedFields = [
      for (final f in _Field.values)
        if (_stateOf(f).locked && (f == _Field.email ? _needEmail : _needPhone)) f,
    ];
    final what = _needEmail && _needPhone
        ? 'email and number'
        : _needEmail
        ? 'email'
        : 'WhatsApp number';

    final kicker = asking
        ? 'Change request'
        : onCode
        ? (_two ? 'Code ${_stage == _Stage.emailCode ? 1 : 2} of 2' : 'One more step')
        : 'Before you continue';
    final title = switch (_stage) {
      _Stage.ask => 'Ask to change your ${_asking.word}.',
      _Stage.emailCode => 'Check your email.',
      _Stage.phoneCode => 'Check WhatsApp.',
      _Stage.enter when _needEmail && _needPhone => 'Confirm your email and number.',
      _Stage.enter when !_whatsapp => 'Add your email and number.',
      _Stage.enter => 'Confirm your ${_needEmail ? 'email' : 'number'}.',
    };
    final plan = !_whatsapp
        ? 'We send a 6-digit code to your email. Your number is saved for your school.'
        : _needEmail && _needPhone
        ? 'We send one code to your email, then one to your number on WhatsApp.'
        : _needEmail
        ? 'We send a 6-digit code to your email.'
        : 'We send a 6-digit code to your number on WhatsApp.';
    final lead = switch (_stage) {
      _Stage.ask =>
        'The Super Admin of your organization gets this. You confirm the new ${_asking.word} with a code '
            'once they approve it.',
      _Stage.emailCode => 'We sent it to $_emailValue. It works for 10 minutes. No email? Check spam.',
      _Stage.phoneCode =>
        '${_two ? 'Your email is confirmed. We sent a second code' : 'We sent a code'} on WhatsApp to '
            '${_shownNumber(_sentPhone)}. It works for 10 minutes.',
      _Stage.enter when !canDefer => 'Your 7 days are over. Confirm your $what to open your portal again.',
      _Stage.enter when lockedFields.isNotEmpty =>
        'Your school added ${lockedFields.length > 1 ? 'these' : 'your ${lockedFields.first.word}'}. $plan',
      _Stage.enter => plan,
    };

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(kicker.toUpperCase(), style: t.labelSmall?.copyWith(color: Edu.muted, letterSpacing: 1)),
        const SizedBox(height: 6),
        Text(title, style: t.headlineSmall),
        const SizedBox(height: 12),
        Text(lead, style: t.bodyLarge?.copyWith(color: Edu.muted)),
        if (_stage == _Stage.enter)
          for (final a in _asked.entries) ...[
            const SizedBox(height: 12),
            Callout('bell', 'Asked to change your ${a.key.word} to ${a.value}. Waiting for the Super Admin.'),
          ],
        const SizedBox(height: 16),
        if (asking)
          _Entry(
            key: ValueKey('ask-${_asking.name}'),
            label: 'Correct ${_asking.word}',
            controller: _wanted,
            keyboardType: _asking == _Field.email ? TextInputType.emailAddress : TextInputType.phone,
          )
        else if (onCode)
          _Entry(
            key: ValueKey(_stage),
            label: '6-digit code',
            controller: _code,
            keyboardType: TextInputType.number,
            autofillHints: const [AutofillHints.oneTimeCode],
            helper: 'You can paste it with spaces.',
          )
        else ...[
          if (_needEmail)
            _Entry(
              key: const ValueKey('email'),
              label: _emailState!.locked ? 'Email · added by your school' : 'Email',
              controller: _email,
              keyboardType: TextInputType.emailAddress,
              autofillHints: const [AutofillHints.email],
              readOnly: _emailState!.locked,
              helper: _emailState!.locked ? 'Wrong? Ask the Super Admin to change it.' : null,
            ),
          if (_needPhone || !_whatsapp) ...[
            const SizedBox(height: 14),
            _Entry(
              key: const ValueKey('phone'),
              label:
                  '${_whatsapp ? 'WhatsApp number' : 'Phone number'}'
                  '${_phoneState!.locked ? ' · added by your school' : ''}',
              controller: _phone,
              keyboardType: TextInputType.phone,
              autofillHints: const [AutofillHints.telephoneNumber],
              readOnly: _phoneState!.locked,
              helper: _phoneState!.locked
                  ? 'Wrong? Ask the Super Admin to change it.'
                  : 'A Pakistani number can start with 03 or +92.',
            ),
          ],
        ],
        if (_error != null) ...[
          const SizedBox(height: 8),
          Semantics(
            liveRegion: true,
            child: Text(_error!, style: TextStyle(color: Theme.of(context).colorScheme.error)),
          ),
        ],
        if (_notice != null) ...[
          const SizedBox(height: 8),
          Semantics(liveRegion: true, child: Text(_notice!)),
        ],
        const SizedBox(height: 16),
        FilledButton(
          onPressed: _busy ? null : _submit,
          child: Text(
            asking
                ? 'Send request'
                : onCode
                ? 'Confirm and continue'
                : 'Send code',
          ),
        ),
        if (asking)
          TextButton(onPressed: () => _go(_Stage.enter), child: const Text('Back'))
        else if (canDefer)
          TextButton(onPressed: _busy ? null : _later, child: const Text('Do this later')),
        if (onCode) ...[
          TextButton(
            onPressed: _busy || _resendIn > 0 ? null : () => _sendCode(current, two: _two, again: true),
            child: Text(_resendIn > 0 ? 'Send a new code (${_resendIn}s)' : 'Send a new code'),
          ),
          if (_stateOf(current).locked)
            TextButton(onPressed: () => _ask(current), child: Text('Ask to change the ${current.word}'))
          else
            TextButton(onPressed: () => _go(_Stage.enter), child: Text('Change the ${current.word}')),
        ],
        if (_stage == _Stage.enter)
          for (final f in lockedFields)
            TextButton(onPressed: () => _ask(f), child: Text('Ask to change the ${f.word}')),
        const SizedBox(height: 10),
        signOut,
      ],
    );
  }
}

/// A labelled field, the label above it as on the sign-in screen.
class _Entry extends StatelessWidget {
  const _Entry({
    super.key,
    required this.label,
    required this.controller,
    required this.keyboardType,
    this.autofillHints,
    this.helper,
    this.readOnly = false,
  });

  final String label;
  final TextEditingController controller;
  final TextInputType keyboardType;
  final Iterable<String>? autofillHints;
  final String? helper;
  final bool readOnly;

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      Padding(
        padding: const EdgeInsets.only(bottom: 6),
        child: Text(label, style: const TextStyle(fontWeight: FontWeight.w500)),
      ),
      TextFormField(
        controller: controller,
        keyboardType: keyboardType,
        autofillHints: readOnly ? null : autofillHints,
        readOnly: readOnly,
        style: readOnly ? const TextStyle(color: Edu.muted) : null,
        decoration: InputDecoration(helperText: helper, helperMaxLines: 2),
      ),
    ],
  );
}
