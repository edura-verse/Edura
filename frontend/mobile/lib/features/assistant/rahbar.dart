import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../app/icons.dart';
import '../../app/theme.dart';
import '../../core/api.dart';
import '../../core/nav.dart';
import '../../core/read_aloud.dart';
import '../../core/widgets.dart';
import '../auth/session.dart';

/// Rahbar, Edura's assistant, as the website's chat (frontend/web/app/(app)/assistant.tsx): ask how
/// to do something or about your data; `POST /assistant/ask` answers per role from the session.

typedef RahbarReply = ({
  String kind,
  String lang,
  String title,
  List<String> lines,
  Map? link,
  List<String> suggestions,
  Map? card,
});

/// One line of the chat: my question, Rahbar's reply, or why no reply came.
typedef RahbarMsg = ({String from, String? text, RahbarReply? reply});

const _start = (
  kind: 'unsure',
  lang: 'en',
  title: 'Hi, I am Rahbar. Ask me how to do something in Edura, or about your data.',
  lines: ['English, Roman Urdu and اردو all work.'],
  link: null,
  suggestions: ['What can you do?', 'How do I change my password?'],
  card: null,
);

/// The conversation, kept while the app runs and cleared when someone else signs in.
class RahbarChat extends Notifier<List<RahbarMsg>> {
  /// Waiting for a reply: my question is the last line.
  bool get busy => state.isNotEmpty && state.last.from == 'me';

  @override
  List<RahbarMsg> build() {
    ref.watch(sessionProvider.select((s) => s.value?.userId));
    return [(from: 'bot', text: null, reply: _start)];
  }

  Future<void> ask(String question) async {
    final text = question.trim();
    if (text.isEmpty || busy) return;
    // Only my own earlier questions go back (Rahbar's answers carry real names).
    final earlier = [
      for (final m in state)
        if (m.from == 'me') m.text!,
    ];
    state = [...state, (from: 'me', text: text, reply: null)];
    try {
      final r = await ref
          .read(dioProvider)
          .post<Map<String, dynamic>>(
            '/assistant/ask',
            data: {
              'text': text,
              'earlier': earlier.skip(earlier.length > 4 ? earlier.length - 4 : 0).toList(),
            },
          );
      final j = r.data!;
      state = [
        ...state,
        (
          from: 'bot',
          text: null,
          reply: (
            kind: '${j['kind']}',
            lang: '${j['lang'] ?? 'en'}',
            title: '${j['title'] ?? ''}',
            lines: [for (final l in j['lines'] as List? ?? const []) '$l'],
            link: j['link'] as Map?,
            suggestions: [for (final s in j['suggestions'] as List? ?? const []) '$s'],
            card: j['card'] as Map?,
          ),
        ),
      ];
    } catch (e) {
      state = [...state, (from: 'error', text: friendlyError(e), reply: null)];
    }
  }

  /// Confirm on a card: the action runs through its own route as me. True when it was done.
  Future<bool> confirm(String action, Map<String, String> values) async {
    try {
      final r = await ref
          .read(dioProvider)
          .post<Map<String, dynamic>>('/assistant/act', data: {'action': action, 'values': values});
      final j = r.data!;
      final link = j['link'] as String?;
      state = [
        ...state,
        (
          from: 'bot',
          text: null,
          reply: (
            kind: 'answer',
            lang: 'en',
            title: '${j['title'] ?? 'Done.'}',
            lines: [for (final l in j['lines'] as List? ?? const []) '$l'],
            link: link == null ? null : {'href': link, 'label': 'Open in Edura'},
            suggestions: const <String>[],
            card: null,
          ),
        ),
      ];
      return true;
    } catch (e) {
      state = [...state, (from: 'error', text: friendlyError(e), reply: null)];
      return false;
    }
  }
}

final rahbarProvider = NotifierProvider<RahbarChat, List<RahbarMsg>>(RahbarChat.new);

/// Opens Rahbar over the current screen.
Future<void> showRahbar(BuildContext context) => showModalBottomSheet<void>(
  context: context,
  isScrollControlled: true,
  useSafeArea: true,
  backgroundColor: Edu.surface,
  shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(16))),
  builder: (_) => const _RahbarSheet(),
);

class _RahbarSheet extends ConsumerStatefulWidget {
  const _RahbarSheet();

  @override
  ConsumerState<_RahbarSheet> createState() => _RahbarSheetState();
}

class _RahbarSheetState extends ConsumerState<_RahbarSheet> {
  final _text = TextEditingController();

  @override
  void dispose() {
    _text.dispose();
    super.dispose();
  }

  void _ask(String q) {
    _text.clear();
    ref.read(rahbarProvider.notifier).ask(q);
  }

  @override
  Widget build(BuildContext context) {
    final chat = ref.watch(rahbarProvider);
    final busy = ref.read(rahbarProvider.notifier).busy;
    final items = chat.reversed.toList();
    return Padding(
      padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(context).bottom),
      child: SizedBox(
        height: MediaQuery.sizeOf(context).height * 0.85,
        child: Column(
          children: [
            ListTile(
              leading: const CircleAvatar(
                backgroundColor: Edu.primary,
                child: EduIcon('help', size: 20, color: Colors.white),
              ),
              title: const Text('Rahbar', style: TextStyle(fontWeight: FontWeight.w600)),
              subtitle: const Text('Your Edura guide'),
              trailing: IconButton(
                tooltip: 'Close',
                onPressed: () => Navigator.pop(context),
                icon: const EduIcon('close', size: 20),
              ),
            ),
            const Divider(height: 1),
            Expanded(
              child: ListView.builder(
                reverse: true,
                padding: const EdgeInsets.all(16),
                itemCount: items.length + (busy ? 1 : 0),
                itemBuilder: (_, i) {
                  if (busy && i == 0) {
                    return const Align(
                      alignment: Alignment.centerLeft,
                      child: Padding(
                        padding: EdgeInsets.symmetric(vertical: 8),
                        child: Text('Rahbar is thinking…', style: TextStyle(color: Edu.muted)),
                      ),
                    );
                  }
                  final m = items[busy ? i - 1 : i];
                  return switch (m.from) {
                    'me' => _Line(m.text!, mine: true),
                    'error' => _Line(m.text!, error: true),
                    _ => _Reply(m.reply!, onAsk: _ask),
                  };
                },
              ),
            ),
            const Divider(height: 1),
            Padding(
              padding: const EdgeInsets.fromLTRB(12, 8, 8, 8),
              child: Row(
                children: [
                  Expanded(
                    child: TextField(
                      controller: _text,
                      maxLength: 500,
                      textInputAction: TextInputAction.send,
                      onSubmitted: _ask,
                      decoration: const InputDecoration(hintText: 'Ask a question…', counterText: ''),
                    ),
                  ),
                  const SizedBox(width: 8),
                  FilledButton(onPressed: busy ? null : () => _ask(_text.text), child: const Text('Ask')),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _Line extends StatelessWidget {
  const _Line(this.text, {this.mine = false, this.error = false});
  final String text;
  final bool mine, error;

  @override
  Widget build(BuildContext context) => Align(
    alignment: mine ? Alignment.centerRight : Alignment.centerLeft,
    child: Container(
      margin: const EdgeInsets.symmetric(vertical: 4),
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
      constraints: BoxConstraints(maxWidth: MediaQuery.sizeOf(context).width * 0.8),
      decoration: BoxDecoration(
        color: error ? Edu.dangerBg : (mine ? Edu.primarySoft : Edu.surface2),
        borderRadius: BorderRadius.circular(Edu.radiusLg),
      ),
      child: Text(text, style: TextStyle(color: error ? Edu.danger : Edu.text)),
    ),
  );
}

class _Reply extends StatelessWidget {
  const _Reply(this.r, {required this.onAsk});
  final RahbarReply r;
  final ValueChanged<String> onAsk;

  @override
  Widget build(BuildContext context) {
    final link = r.link;
    final href = '${link?['href'] ?? ''}';
    final label = '${link?['label'] ?? ''}';
    return Directionality(
      textDirection: r.lang == 'ur' ? TextDirection.rtl : TextDirection.ltr,
      child: Align(
        alignment: AlignmentDirectional.centerStart,
        child: Container(
          margin: const EdgeInsets.symmetric(vertical: 4),
          padding: const EdgeInsets.all(12),
          constraints: BoxConstraints(maxWidth: MediaQuery.sizeOf(context).width * 0.85),
          decoration: BoxDecoration(
            color: r.kind == 'denied' ? Edu.warnBg : Edu.surface2,
            borderRadius: BorderRadius.circular(Edu.radiusLg),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Expanded(
                    child: Text(r.title, style: const TextStyle(fontWeight: FontWeight.w600)),
                  ),
                  ReadAloudButton([r.title, ...r.lines].join('\n')),
                ],
              ),
              for (final l in r.lines) Padding(padding: const EdgeInsets.only(top: 4), child: Text('•  $l')),
              if (r.card != null) _ActionCard(r.card!),
              if (link != null) ...[
                const SizedBox(height: 8),
                OutlinedButton(
                  style: OutlinedButton.styleFrom(minimumSize: const Size(0, 36)),
                  onPressed: () {
                    final route = appRoute(href);
                    if (route == null) {
                      notInAppYet(context, label.isEmpty ? 'That screen' : label);
                      return;
                    }
                    Navigator.pop(context);
                    GoRouter.of(context).go(route);
                  },
                  child: Text(label),
                ),
              ],
              if (r.suggestions.isNotEmpty) ...[
                const SizedBox(height: 8),
                Wrap(
                  spacing: 6,
                  runSpacing: 6,
                  children: [
                    for (final s in r.suggestions) ActionChip(label: Text(s), onPressed: () => onAsk(s)),
                  ],
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}

/// Rahbar's proposed change: nothing happens until I check the values and press Confirm.
class _ActionCard extends ConsumerStatefulWidget {
  const _ActionCard(this.card);
  final Map card;

  @override
  ConsumerState<_ActionCard> createState() => _ActionCardState();
}

class _ActionCardState extends ConsumerState<_ActionCard> {
  late final List<Map> _fields = [for (final f in widget.card['fields'] as List? ?? const []) f as Map];
  late final Map<String, String> _values = {for (final f in _fields) '${f['key']}': '${f['value'] ?? ''}'};
  String _state = 'open';
  bool _busy = false;

  static const _keyboard = {
    'email': TextInputType.emailAddress,
    'tel': TextInputType.phone,
    'number': TextInputType.number,
    'money': TextInputType.numberWithOptions(decimal: true),
    'date': TextInputType.datetime,
    'textarea': TextInputType.multiline,
  };

  /// Required fields left blank after Confirm was pressed (owner 2026-12-15: ask everything at once).
  Set<String> _missing = {};

  bool _blank(Map f) => f['required'] == true && (_values['${f['key']}'] ?? '').trim().isEmpty;

  Future<void> _confirm() async {
    final empty = {
      for (final f in _fields)
        if (_blank(f)) '${f['key']}',
    };
    if (empty.isNotEmpty) {
      setState(() => _missing = empty);
      return;
    }
    setState(() => _busy = true);
    final ok = await ref.read(rahbarProvider.notifier).confirm('${widget.card['name']}', _values);
    if (!mounted) return;
    setState(() {
      _busy = false;
      _state = ok ? 'done' : 'open';
    });
  }

  void _set(String key, String v) => setState(() {
    _values[key] = v;
    _missing.remove(key);
  });

  /// Up to 6 choices are option buttons (a multiple-choice question); longer lists can be searched.
  Widget _field(Map f) {
    final key = '${f['key']}';
    final label = '${f['label']}${f['required'] == true ? ' *' : ''}';
    final error = _missing.contains(key) ? 'Fill this in' : null;
    final options = f['options'] is List ? [for (final o in f['options'] as List) o as Map] : null;
    if (options != null && options.length <= 6) {
      return Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(label, style: TextStyle(color: error == null ? Edu.muted : Edu.danger)),
          const SizedBox(height: 4),
          Wrap(
            spacing: 6,
            runSpacing: 6,
            children: [
              for (final o in options)
                ChoiceChip(
                  label: Text('${o['label']}'),
                  selected: _values[key] == '${o['value']}',
                  onSelected: (on) => _set(key, on ? '${o['value']}' : ''),
                ),
            ],
          ),
        ],
      );
    }
    if (options != null) {
      return LayoutBuilder(
        builder: (_, box) => DropdownMenu<String>(
          width: box.maxWidth,
          label: Text(label),
          errorText: error,
          initialSelection: (_values[key] ?? '').isEmpty ? null : _values[key],
          enableFilter: options.length > 10,
          requestFocusOnTap: options.length > 10,
          menuHeight: 300,
          dropdownMenuEntries: [
            for (final o in options) DropdownMenuEntry(value: '${o['value']}', label: '${o['label']}'),
          ],
          onSelected: (v) => _set(key, v ?? ''),
        ),
      );
    }
    return TextFormField(
      initialValue: _values[key],
      keyboardType: _keyboard[f['type']],
      maxLines: f['type'] == 'textarea' ? 3 : 1,
      decoration: InputDecoration(
        labelText: label,
        errorText: error,
        hintText: f['type'] == 'date' ? 'YYYY-MM-DD' : null,
      ),
      onChanged: (v) => _set(key, v),
    );
  }

  @override
  Widget build(BuildContext context) {
    if (_state != 'open') {
      return Padding(
        padding: const EdgeInsets.only(top: 8),
        child: Text(
          _state == 'done' ? 'Done.' : 'Cancelled. Nothing was changed.',
          style: const TextStyle(color: Edu.muted),
        ),
      );
    }
    final blanks = _fields.where(_blank).length;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: const EdgeInsets.only(top: 8),
          child: Text(
            blanks == 0
                ? 'Check the details, then press Confirm.'
                : 'Fill in the ${blanks == 1 ? 'blank' : '$blanks blanks'} marked *, check the rest, then press Confirm.',
            style: const TextStyle(color: Edu.muted),
          ),
        ),
        for (final f in _fields) Padding(padding: const EdgeInsets.only(top: 10), child: _field(f)),
        const SizedBox(height: 12),
        Row(
          children: [
            FilledButton(onPressed: _busy ? null : _confirm, child: const Text('Confirm')),
            const SizedBox(width: 8),
            TextButton(
              onPressed: _busy ? null : () => setState(() => _state = 'cancelled'),
              child: const Text('Cancel'),
            ),
          ],
        ),
      ],
    );
  }
}
