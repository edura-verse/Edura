import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../app/icons.dart';
import '../app/theme.dart';
import 'api.dart';

/// "edura" in the website's logo style (.logo: 700, -0.03em, forest green).
class EduLogo extends StatelessWidget {
  const EduLogo({super.key, this.size = 26});
  final double size;

  @override
  Widget build(BuildContext context) => Text(
    'edura',
    semanticsLabel: 'Edura',
    style: TextStyle(
      fontSize: size,
      fontWeight: FontWeight.w700,
      letterSpacing: -0.03 * size,
      color: Edu.primary,
      height: 1.1,
    ),
  );
}

/// The app mark from frontend/web/app/icon.svg: a mortarboard on a green rounded square.
class EduMark extends StatelessWidget {
  const EduMark({super.key, this.size = 56});
  final double size;

  @override
  Widget build(BuildContext context) => Container(
    width: size,
    height: size,
    decoration: BoxDecoration(color: Edu.primary, borderRadius: BorderRadius.circular(size / 4)),
    alignment: Alignment.center,
    child: EduIcon('cap', size: size * 0.6, color: Colors.white),
  );
}

/// A white card with a hairline border, a title and an optional line under it.
class SectionCard extends StatelessWidget {
  const SectionCard({super.key, required this.title, this.subtitle, required this.child});
  final String title;
  final String? subtitle;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(20),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(title, style: t.titleMedium),
            if (subtitle != null) ...[const SizedBox(height: 4), Text(subtitle!, style: t.bodySmall)],
            const SizedBox(height: 16),
            child,
          ],
        ),
      ),
    );
  }
}

/// A key figure (the website's .kpi): small label, big number, a note under it.
class StatCard extends StatelessWidget {
  const StatCard({super.key, required this.label, required this.value, required this.note});
  final String label;
  final String value;
  final String note;

  @override
  Widget build(BuildContext context) => Card(
    child: Padding(
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(label, style: const TextStyle(fontSize: 12.5, color: Edu.muted)),
          const SizedBox(height: 6),
          Text(
            value,
            style: const TextStyle(
              fontSize: 22,
              fontWeight: FontWeight.w600,
              height: 1.25,
              fontFeatures: [FontFeature.tabularFigures()],
            ),
          ),
          const SizedBox(height: 4),
          Text(note, style: const TextStyle(fontSize: 12.5, color: Edu.primary)),
        ],
      ),
    ),
  );
}

enum Tone { ok, warn, info, danger, neutral }

/// A soft tinted status label (the website's .status).
class StatusPill extends StatelessWidget {
  const StatusPill(this.text, {super.key, this.tone = Tone.neutral});
  final String text;
  final Tone tone;

  @override
  Widget build(BuildContext context) {
    final (fg, bg, border) = switch (tone) {
      Tone.ok => (Edu.primary, Edu.primarySoft, Edu.okBorder),
      Tone.warn => (Edu.warn, Edu.warnBg, Edu.warnBorder),
      Tone.info => (Edu.info, Edu.infoBg, const Color(0xFFD5E0EC)),
      Tone.danger => (Edu.danger, Edu.dangerBg, Edu.dangerBorder),
      Tone.neutral => (Edu.muted, Edu.surface2, Edu.border),
    };
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 2),
      decoration: BoxDecoration(
        color: bg,
        border: Border.all(color: border),
        borderRadius: BorderRadius.circular(999),
      ),
      child: Text(
        text,
        style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w500, color: fg),
      ),
    );
  }
}

/// One line in a card list: title, small grey line, something on the right.
class InfoRow extends StatelessWidget {
  const InfoRow({super.key, required this.title, this.subtitle, this.trailing});
  final String title;
  final String? subtitle;
  final Widget? trailing;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 10),
    child: Row(
      children: [
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(title, style: const TextStyle(fontWeight: FontWeight.w500)),
              if (subtitle != null) Text(subtitle!, style: Theme.of(context).textTheme.bodySmall),
            ],
          ),
        ),
        if (trailing != null) ...[const SizedBox(width: 12), trailing!],
      ],
    ),
  );
}

/// Rows with a hairline between them.
class DividedColumn extends StatelessWidget {
  const DividedColumn({super.key, required this.children});
  final List<Widget> children;

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      for (var i = 0; i < children.length; i++) ...[if (i > 0) const Divider(), children[i]],
    ],
  );
}

class LoadingView extends StatelessWidget {
  const LoadingView({super.key, this.label = 'Loading…'});
  final String label;

  @override
  Widget build(BuildContext context) => Center(
    child: Semantics(
      label: label,
      child: const SizedBox.square(dimension: 28, child: CircularProgressIndicator(strokeWidth: 2.5)),
    ),
  );
}

class EmptyView extends StatelessWidget {
  const EmptyView({super.key, required this.icon, required this.title, required this.message});
  final String icon;
  final String title;
  final String message;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 24, horizontal: 16),
    child: Column(
      children: [
        EduIcon(icon, size: 28, color: Edu.muted),
        const SizedBox(height: 10),
        Text(title, style: Theme.of(context).textTheme.titleSmall, textAlign: TextAlign.center),
        const SizedBox(height: 4),
        Text(message, style: Theme.of(context).textTheme.bodySmall, textAlign: TextAlign.center),
      ],
    ),
  );
}

class ErrorView extends StatelessWidget {
  const ErrorView({super.key, required this.message, required this.onRetry});
  final String message;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) => Center(
    child: Padding(
      padding: const EdgeInsets.all(24),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Container(
            width: double.infinity,
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(
              color: Edu.dangerBg,
              border: Border.all(color: Edu.dangerBorder),
              borderRadius: BorderRadius.circular(Edu.radius),
            ),
            child: Text(message, style: const TextStyle(color: Edu.danger)),
          ),
          const SizedBox(height: 16),
          OutlinedButton(onPressed: onRetry, child: const Text('Try again')),
        ],
      ),
    ),
  );
}

/// Asks before something that cannot be taken back. True when the person confirms.
Future<bool> confirm(
  BuildContext context, {
  required String title,
  required String message,
  required String action,
}) async {
  final ok = await showDialog<bool>(
    context: context,
    builder: (context) => AlertDialog(
      title: Text(title, style: Theme.of(context).textTheme.titleMedium),
      content: Text(message),
      actions: [
        TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('Cancel')),
        FilledButton(onPressed: () => Navigator.pop(context, true), child: Text(action)),
      ],
    ),
  );
  return ok ?? false;
}

/// Asks for the password again before a risky action (the backend answered AUTH_STEP_UP_REQUIRED).
/// [submit] returns null once the password (and code, if one was typed) is accepted, else what to
/// tell the person: the dialog then stays open. True when it was accepted, false when cancelled.
Future<bool> askPassword(
  BuildContext context,
  Future<String?> Function(String password, String? code) submit,
) async => await showDialog<bool>(context: context, builder: (_) => _PasswordDialog(submit)) ?? false;

class _PasswordDialog extends StatefulWidget {
  const _PasswordDialog(this.submit);
  final Future<String?> Function(String password, String? code) submit;

  @override
  State<_PasswordDialog> createState() => _PasswordDialogState();
}

class _PasswordDialogState extends State<_PasswordDialog> {
  final _password = TextEditingController();
  final _code = TextEditingController();
  String? _error;
  bool _busy = false;

  @override
  void dispose() {
    _password.dispose();
    _code.dispose();
    super.dispose();
  }

  Future<void> _confirm() async {
    final code = _code.text.trim();
    if (_password.text.isEmpty) return setState(() => _error = 'Enter your password.');
    if (code.isNotEmpty && !RegExp(r'^\d{6}$').hasMatch(code)) {
      return setState(() => _error = 'Enter the 6-digit code.');
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    final problem = await widget.submit(_password.text, code.isEmpty ? null : code);
    if (!mounted) return;
    if (problem == null) return Navigator.pop(context, true);
    setState(() {
      _busy = false;
      _error = problem;
    });
  }

  @override
  Widget build(BuildContext context) => AlertDialog(
    title: Text('Confirm your password', style: Theme.of(context).textTheme.titleMedium),
    content: SingleChildScrollView(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Text('For your safety, confirm your password to do this.'),
          const SizedBox(height: 16),
          TextField(
            controller: _password,
            autofocus: true,
            obscureText: true,
            autofillHints: const [AutofillHints.password],
            textInputAction: TextInputAction.next,
            decoration: const InputDecoration(labelText: 'Password'),
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _code,
            keyboardType: TextInputType.number,
            autofillHints: const [AutofillHints.oneTimeCode],
            maxLength: 6,
            onSubmitted: (_) => _busy ? null : _confirm(),
            decoration: const InputDecoration(
              labelText: 'Authenticator code (optional)',
              helperText: 'Only needed if you use an authenticator app.',
              counterText: '',
            ),
          ),
          if (_error != null) ...[
            const SizedBox(height: 12),
            Semantics(
              liveRegion: true,
              child: Text(_error!, style: const TextStyle(color: Edu.danger)),
            ),
          ],
        ],
      ),
    ),
    actions: [
      TextButton(onPressed: _busy ? null : () => Navigator.pop(context, false), child: const Text('Cancel')),
      FilledButton(onPressed: _busy ? null : _confirm, child: const Text('Confirm')),
    ],
  );
}

/// "School  /  Teacher" above a screen title, as the website's breadcrumbs.
class Crumbs extends StatelessWidget {
  const Crumbs(this.school, this.where, {super.key});
  final String school, where;

  @override
  Widget build(BuildContext context) => Row(
    children: [
      const EduIcon('book', size: 16, color: Edu.muted),
      const SizedBox(width: 8),
      Flexible(child: Text('$school  /  $where', style: Theme.of(context).textTheme.bodySmall)),
    ],
  );
}

/// A tinted line that needs attention (the website's .notice).
class Callout extends StatelessWidget {
  const Callout(this.icon, this.text, {super.key});
  final String icon, text;

  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.all(12),
    decoration: BoxDecoration(
      color: Edu.warnBg,
      border: Border.all(color: Edu.warnBorder),
      borderRadius: BorderRadius.circular(Edu.radius),
    ),
    child: Row(
      children: [
        EduIcon(icon, size: 18, color: Edu.warn),
        const SizedBox(width: 10),
        Expanded(
          child: Text(text, style: const TextStyle(color: Edu.warn)),
        ),
      ],
    ),
  );
}

/// Two equal-height columns, as the Figma mobile screens lay out their cards. An odd last card
/// takes the full width.
class CardGrid extends StatelessWidget {
  const CardGrid(this.children, {super.key, this.gap = 12});
  final List<Widget> children;
  final double gap;

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      for (var i = 0; i < children.length; i += 2) ...[
        if (i > 0) SizedBox(height: gap),
        if (i + 1 == children.length)
          children[i]
        else
          IntrinsicHeight(
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Expanded(child: children[i]),
                SizedBox(width: gap),
                Expanded(child: children[i + 1]),
              ],
            ),
          ),
      ],
    ],
  );
}

/// For buttons whose screen is not in the app yet.
void notInAppYet(BuildContext context, String what) {
  ScaffoldMessenger.of(context)
    ..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(content: Text('$what is not in the app yet. Use the Edura website for now.')));
}

/// Title, loading / error / content, pull to refresh. [reload] re-asks the server.
class LoadedPage<T> extends StatelessWidget {
  const LoadedPage({
    super.key,
    required this.value,
    required this.reload,
    required this.title,
    required this.sub,
    required this.content,
  });
  final AsyncValue<T> value;
  final VoidCallback reload;
  final String title;
  final String? sub;
  final List<Widget> Function(T) content;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    return switch (value) {
      AsyncData(:final value) => RefreshIndicator(
        onRefresh: () async => reload(),
        child: ListView(
          padding: const EdgeInsets.fromLTRB(20, 16, 20, 96),
          children: [
            Text(title, style: t.headlineSmall),
            if (sub != null) ...[
              const SizedBox(height: 4),
              Text(sub!, style: t.bodyMedium?.copyWith(color: Edu.muted)),
            ],
            const SizedBox(height: 16),
            for (final (i, w) in content(value).indexed) ...[if (i > 0) const SizedBox(height: 16), w],
          ],
        ),
      ),
      AsyncError(:final error) => ErrorView(message: friendlyError(error), onRetry: reload),
      _ => const LoadingView(),
    };
  }
}

/// The small ⓘ beside a button whose result is not obvious (hints marked "with ⓘ" in hints.dart).
/// Tapping it shows the hint in a sheet; screen readers read it as the button's tooltip.
class InfoHint extends StatelessWidget {
  const InfoHint(this.text, {super.key});
  final String text;

  @override
  Widget build(BuildContext context) => IconButton(
    tooltip: text,
    visualDensity: VisualDensity.compact,
    icon: const Icon(Icons.info_outline, size: 20, color: Edu.muted),
    onPressed: () => showModalBottomSheet<void>(
      context: context,
      showDragHandle: true,
      builder: (context) => SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(24, 0, 24, 24),
          child: Text(text, style: Theme.of(context).textTheme.bodyLarge),
        ),
      ),
    ),
  );
}
