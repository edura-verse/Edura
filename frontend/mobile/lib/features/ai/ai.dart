import 'dart:async';
import 'dart:convert';
import 'dart:math';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../app/theme.dart';
import '../../core/api.dart';
import '../../core/format.dart';
import '../../core/widgets.dart';
import '../fees/fees.dart' show Json;
import '../results/leaderboard.dart' show rowsOf;

// os-s9: the AI teacher suite on the phone: the Lesson Planner and Saved Generations (view, edit
// text, share). Every other AI tool stays on the website. The backend decides who may use it
// (permission ai:use, Enterprise plan feature ai_teacher) and what is private: a generation is
// only ever visible to the teacher who made it.

const aiLabel = 'AI-generated draft, check before use';

/// A random version 4 id, made when a form opens: a double tap or a retry returns the first run.
String newKey() {
  final r = Random.secure();
  final b = List<int>.generate(16, (_) => r.nextInt(256));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  final h = b.map((x) => x.toRadixString(16).padLeft(2, '0')).join();
  return '${h.substring(0, 8)}-${h.substring(8, 12)}-${h.substring(12, 16)}-${h.substring(16, 20)}-${h.substring(20)}';
}

final generationsProvider = FutureProvider.autoDispose<List<Json>>((ref) async {
  final r = await ref
      .read(dioProvider)
      .get<Object?>('/ai-tools/generations', queryParameters: {'pageSize': 50});
  return rowsOf((r.data as Map?)?['rows']);
});

final generationProvider = FutureProvider.autoDispose.family<Json, String>((ref, id) async {
  final r = await ref.read(dioProvider).get<Map<String, dynamic>>('/ai-tools/generations/$id');
  return r.data!;
});

const _statusText = {
  'queued': ('In the queue', Tone.warn),
  'running': ('Being written', Tone.warn),
  'done': ('Ready', Tone.ok),
  'failed': ('Failed', Tone.danger),
};

StatusPill _status(String s) {
  final (text, tone) = _statusText[s] ?? (s, Tone.neutral);
  return StatusPill(text, tone: tone);
}

// ── turning an output into text (to read, and to share) ──────────────────

const _hidden = {'id', 'body', 'type', 'warnings', 'label'};

String _human(String k) => k
    .replaceAllMapped(RegExp('([A-Z])'), (m) => ' ${m[1]}')
    .replaceFirstMapped(RegExp('^.'), (m) => m[0]!.toUpperCase());

String _answer(Json q) {
  final b = q['body'];
  if (b is! Map) return '';
  switch (q['type']) {
    case 'mcq':
      final o = [for (final x in (b['options'] as List? ?? const [])) x as Map];
      return o.where((x) => x['id'] == b['correctId']).map((x) => x['text']).join();
    case 'true_false':
      return b['correct'] == true ? 'True' : 'False';
    case 'short_answer':
      return (b['accepted'] as List? ?? const []).join(' or ');
    case 'long_answer':
      return '${b['rubric'] ?? 'marked by the teacher'}';
    case 'fill_blank':
      return (b['blanks'] as Map? ?? const {}).values
          .map((v) => (v as Map)['accepted'].join(' or '))
          .join(', ');
    case 'matching':
      return (b['pairs'] as List? ?? const []).map((p) => '${(p as Map)['left']} - ${p['right']}').join('; ');
  }
  return '';
}

String _questions(Json o) {
  final s = StringBuffer();
  if ('${o['instructions'] ?? ''}'.isNotEmpty) s.writeln('${o['instructions']}\n');
  var n = 0;
  for (final q in (o['questions'] as List? ?? const []).cast<Map<String, dynamic>>()) {
    n++;
    final b = q['body'] as Map?;
    final text = q['type'] == 'fill_blank'
        ? '${b?['text'] ?? ''}'.replaceAll(RegExp(r'\{\{[A-Za-z0-9_]+\}\}'), '________')
        : '${q['prompt']}';
    s.writeln('$n. $text [${q['marks']} mark${q['marks'] == 1 ? '' : 's'}]');
    if (q['type'] == 'mcq') {
      var i = 0;
      for (final x in (b?['options'] as List? ?? const [])) {
        s.writeln('   (${String.fromCharCode(97 + i++)}) ${(x as Map)['text']}');
      }
    }
    s.writeln('   Answer: ${_answer(q)}\n');
  }
  return s.toString();
}

void _walk(Object? v, StringBuffer b, String? name, int depth) {
  final pad = '  ' * depth;
  if (v is Map) {
    for (final e in v.entries) {
      if (_hidden.contains(e.key)) continue;
      _walk(e.value, b, _human('${e.key}'), depth);
    }
  } else if (v is List) {
    if (v.isEmpty) return;
    if (name != null) b.writeln('$pad$name:');
    for (final (i, x) in v.indexed) {
      if (x is Map) {
        b.writeln('$pad${i + 1}.');
        _walk(x, b, null, depth + 1);
      } else {
        b.writeln('$pad- $x');
      }
    }
  } else if (v != null && '$v'.isNotEmpty) {
    b.writeln(name == null ? '$pad$v' : '$pad$name: $v');
  }
}

/// The finished output as plain text: what the Share button copies, and what the screen shows.
String outputText(String kind, Object? output) {
  final o = output is Map<String, dynamic> ? output : <String, dynamic>{};
  if (kind == 'worksheet' || kind == 'exam_questions' || kind == 'quiz') return _questions(o);
  final b = StringBuffer();
  _walk(o, b, null, 0);
  return b.toString().trimRight();
}

// ── Lesson Planner ───────────────────────────────────────────────────────

class LessonPlannerScreen extends ConsumerStatefulWidget {
  const LessonPlannerScreen({super.key});

  @override
  ConsumerState<LessonPlannerScreen> createState() => _LessonPlannerState();
}

class _LessonPlannerState extends ConsumerState<LessonPlannerScreen> {
  final _key = newKey();
  final _grade = TextEditingController();
  final _subject = TextEditingController();
  final _topic = TextEditingController();
  final _objectives = TextEditingController();
  final _minutes = TextEditingController(text: '40');
  final _notes = TextEditingController();
  String _language = 'en';
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    for (final c in [_grade, _subject, _topic, _objectives, _minutes, _notes]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _generate() async {
    final minutes = int.tryParse(_minutes.text.trim());
    if ([_grade, _subject, _topic].any((c) => c.text.trim().isEmpty) || minutes == null) {
      setState(() => _error = 'Fill in the grade, subject, topic and lesson length.');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final r = await ref
          .read(dioProvider)
          .post<Map<String, dynamic>>(
            '/ai-tools/generations',
            data: {
              'kind': 'lesson_plan',
              'idempotencyKey': _key,
              'inputs': {
                'gradeLevel': _grade.text.trim(),
                'subject': _subject.text.trim(),
                'topic': _topic.text.trim(),
                'language': _language,
                'objectives': [
                  for (final l in _objectives.text.split('\n'))
                    if (l.trim().isNotEmpty) l.trim(),
                ],
                'durationMinutes': minutes,
                'notes': _notes.text.trim(),
              },
            },
          );
      if (!mounted) return;
      ref.invalidate(generationsProvider);
      context.go('/ai/generations/${r.data!['id']}');
    } on DioException catch (e) {
      if (mounted) setState(() => _error = friendlyError(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    Widget gap() => const SizedBox(height: 12);
    return ListView(
      padding: const EdgeInsets.fromLTRB(20, 16, 20, 96),
      children: [
        Text('Lesson Planner', style: t.headlineSmall),
        const SizedBox(height: 4),
        Text(
          'Tell the AI the grade, subject and topic. You get a plan you can edit and share.',
          style: t.bodyMedium?.copyWith(color: Edu.muted),
        ),
        const SizedBox(height: 16),
        const Callout('info', '$aiLabel. Nothing reaches students unless you choose to use it.'),
        const SizedBox(height: 16),
        TextField(
          controller: _grade,
          decoration: const InputDecoration(labelText: 'Grade or class'),
        ),
        gap(),
        TextField(
          controller: _subject,
          decoration: const InputDecoration(labelText: 'Subject'),
        ),
        gap(),
        TextField(
          controller: _topic,
          decoration: const InputDecoration(labelText: 'Topic'),
        ),
        gap(),
        DropdownButtonFormField<String>(
          initialValue: _language,
          decoration: const InputDecoration(labelText: 'Language'),
          items: const [
            DropdownMenuItem(value: 'en', child: Text('English')),
            DropdownMenuItem(value: 'ur', child: Text('Urdu')),
          ],
          onChanged: (v) => setState(() => _language = v ?? 'en'),
        ),
        gap(),
        TextField(
          controller: _objectives,
          minLines: 2,
          maxLines: 5,
          decoration: const InputDecoration(labelText: 'Learning objectives (one per line, optional)'),
        ),
        gap(),
        TextField(
          controller: _minutes,
          keyboardType: TextInputType.number,
          inputFormatters: [FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(3)],
          decoration: const InputDecoration(labelText: 'Lesson length (minutes)'),
        ),
        gap(),
        TextField(
          controller: _notes,
          minLines: 2,
          maxLines: 4,
          maxLength: 1000,
          decoration: const InputDecoration(
            labelText: 'Notes for the AI (optional)',
            helperText: 'Do not type student names or contact details. Phone numbers, CNICs, emails and names of people in your organization are removed before anything is sent.',
            helperMaxLines: 4,
          ),
        ),
        if (_error != null) ...[
          const SizedBox(height: 8),
          Text(_error!, style: const TextStyle(color: Edu.danger)),
        ],
        const SizedBox(height: 12),
        FilledButton(
          onPressed: _busy ? null : _generate,
          child: Text(_busy ? 'Writing the plan…' : 'Write the lesson plan'),
        ),
        if (_busy) ...[
          const SizedBox(height: 8),
          const Text('This can take up to a minute.', style: TextStyle(color: Edu.muted)),
        ],
      ],
    );
  }
}

// ── Saved Generations ────────────────────────────────────────────────────

class GenerationsScreen extends ConsumerWidget {
  const GenerationsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) => LoadedPage(
    value: ref.watch(generationsProvider),
    reload: () => ref.invalidate(generationsProvider),
    title: 'Saved Generations',
    sub: 'Your own AI drafts. Only you can see them.',
    content: (List<Json> rows) => [
      Align(
        alignment: Alignment.centerLeft,
        child: OutlinedButton(
          onPressed: () => context.go('/ai/lesson-planner'),
          child: const Text('New lesson plan'),
        ),
      ),
      if (rows.isEmpty)
        const Text('Nothing saved yet.', style: TextStyle(color: Edu.muted))
      else
        SectionCard(
          title: 'Drafts',
          child: DividedColumn(
            children: [
              for (final g in rows)
                InkWell(
                  onTap: () => context.go('/ai/generations/${g['id']}'),
                  child: InfoRow(
                    title: '${g['title']}',
                    subtitle: '${g['kindLabel']} · ${ago('${g['createdAt']}')}',
                    trailing: _status('${g['status']}'),
                  ),
                ),
            ],
          ),
        ),
    ],
  );
}

// ── one generation: wait, read, edit text, share ─────────────────────────

class GenerationScreen extends ConsumerStatefulWidget {
  const GenerationScreen(this.id, {super.key});
  final String id;

  @override
  ConsumerState<GenerationScreen> createState() => _GenerationState();
}

class _GenerationState extends ConsumerState<GenerationScreen> {
  Timer? _poll;
  bool _editing = false;
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    _poll?.cancel();
    super.dispose();
  }

  /// While a long run is queued or running, ask again every few seconds.
  void _watch(String status) {
    final waiting = status == 'queued' || status == 'running';
    if (waiting && _poll == null) {
      _poll = Timer.periodic(
        const Duration(seconds: 3),
        (_) => ref.invalidate(generationProvider(widget.id)),
      );
    } else if (!waiting) {
      _poll?.cancel();
      _poll = null;
    }
  }

  Future<void> _call(Future<void> Function() f) async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await f();
    } on DioException catch (e) {
      if (mounted) setState(() => _error = friendlyError(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _retry() => _call(() async {
    await ref
        .read(dioProvider)
        .post<void>('/ai-tools/generations/${widget.id}/retry', data: <String, Object?>{});
    ref.invalidate(generationProvider(widget.id));
  });

  Future<void> _delete() async {
    if (!await confirm(
      context,
      title: 'Delete this draft?',
      message: 'It is removed from your Saved Generations.',
      action: 'Delete',
    )) {
      return;
    }
    await _call(() async {
      await ref.read(dioProvider).delete<void>('/ai-tools/generations/${widget.id}');
      ref.invalidate(generationsProvider);
      if (mounted) context.go('/ai/generations');
    });
  }

  Future<void> _share(Json g) async {
    await Clipboard.setData(
      ClipboardData(text: '${g['title']}\n$aiLabel\n\n${outputText('${g['kind']}', g['output'])}'),
    );
    if (!mounted) return;
    ScaffoldMessenger.of(context)
      ..hideCurrentSnackBar()
      ..showSnackBar(const SnackBar(content: Text('Copied. Paste it into a message, an email or any app.')));
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    return switch (ref.watch(generationProvider(widget.id))) {
      AsyncData(:final value) => () {
        final g = value;
        final status = '${g['status']}';
        WidgetsBinding.instance.addPostFrameCallback((_) => _watch(status));
        return RefreshIndicator(
          onRefresh: () async => ref.invalidate(generationProvider(widget.id)),
          child: ListView(
            padding: const EdgeInsets.fromLTRB(20, 16, 20, 96),
            children: [
              Text('${g['title']}', style: t.headlineSmall),
              const SizedBox(height: 4),
              Row(
                children: [
                  _status(status),
                  const SizedBox(width: 8),
                  Text('${g['kindLabel']}', style: t.bodySmall),
                ],
              ),
              const SizedBox(height: 16),
              if (status == 'queued' || status == 'running')
                const SectionCard(
                  title: 'Writing your draft',
                  child: Text(
                    'This page updates by itself. You can leave and come back from Saved Generations.',
                  ),
                )
              else if (status == 'failed') ...[
                SectionCard(
                  title: 'It did not work',
                  subtitle: 'Nothing from this run was saved or shown.',
                  child: Text(aiMessages['${g['errorCode']}'] ?? 'Something went wrong. Please try again.'),
                ),
                const SizedBox(height: 12),
                FilledButton(onPressed: _busy ? null : _retry, child: const Text('Try again')),
              ] else if (_editing)
                _Editor(
                  key: ObjectKey(g['updatedAt']),
                  generation: g,
                  onDone: () {
                    setState(() => _editing = false);
                    ref.invalidate(generationProvider(widget.id));
                  },
                )
              else ...[
                const Callout('info', '$aiLabel.'),
                const SizedBox(height: 16),
                SectionCard(title: 'Draft', child: SelectableText(outputText('${g['kind']}', g['output']))),
                const SizedBox(height: 12),
                Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  children: [
                    FilledButton(
                      onPressed: () => setState(() => _editing = true),
                      child: const Text('Edit text'),
                    ),
                    OutlinedButton(onPressed: () => _share(g), child: const Text('Share')),
                    TextButton(onPressed: _busy ? null : _delete, child: const Text('Delete')),
                  ],
                ),
              ],
              if (_error != null) ...[
                const SizedBox(height: 8),
                Text(_error!, style: const TextStyle(color: Edu.danger)),
              ],
            ],
          ),
        );
      }(),
      AsyncError(:final error) => ErrorView(
        message: friendlyError(error),
        onRetry: () => ref.invalidate(generationProvider(widget.id)),
      ),
      _ => const LoadingView(),
    };
  }
}

/// Edits every text of the output in place (names, steps, notes), then saves it. The server checks
/// the result against the kind's rules again, so a broken edit is refused with a reason.
class _Editor extends ConsumerStatefulWidget {
  const _Editor({super.key, required this.generation, required this.onDone});
  final Json generation;
  final VoidCallback onDone;

  @override
  ConsumerState<_Editor> createState() => _EditorState();
}

class _EditorState extends ConsumerState<_Editor> {
  late final Object? _output = jsonDecode(jsonEncode(widget.generation['output']));
  late final _title = TextEditingController(text: '${widget.generation['title']}');
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    _title.dispose();
    super.dispose();
  }

  Object? _tidy(Object? v) {
    if (v is String) return v.trim();
    if (v is List) {
      final out = v.map(_tidy).toList();
      return out.every((x) => x is String) ? out.where((x) => (x as String).isNotEmpty).toList() : out;
    }
    if (v is Map) return {for (final e in v.entries) e.key: _tidy(e.value)};
    return v;
  }

  Future<void> _save() async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await ref
          .read(dioProvider)
          .patch<void>(
            '/ai-tools/generations/${widget.generation['id']}',
            data: {'title': _title.text.trim(), 'output': _tidy(_output)},
          );
      ref.invalidate(generationsProvider);
      widget.onDone();
    } on DioException catch (e) {
      if (mounted) setState(() => _error = friendlyError(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  List<Widget> _fields(Object? v, void Function(Object?) set, String name) {
    if (v is String) {
      return [
        Padding(
          padding: const EdgeInsets.only(bottom: 12),
          child: TextFormField(
            initialValue: v,
            minLines: 1,
            maxLines: v.length > 80 || v.contains('\n') ? 6 : 2,
            decoration: InputDecoration(labelText: name),
            onChanged: set,
          ),
        ),
      ];
    }
    if (v is num) {
      return [
        Padding(
          padding: const EdgeInsets.only(bottom: 12),
          child: TextFormField(
            initialValue: '$v',
            keyboardType: const TextInputType.numberWithOptions(decimal: true),
            decoration: InputDecoration(labelText: name),
            onChanged: (s) {
              final n = num.tryParse(s);
              if (n != null) set(n);
            },
          ),
        ),
      ];
    }
    if (v is List) {
      if (v.every((x) => x is String)) {
        return [
          Padding(
            padding: const EdgeInsets.only(bottom: 12),
            child: TextFormField(
              initialValue: v.join('\n'),
              minLines: 2,
              maxLines: 8,
              decoration: InputDecoration(labelText: '$name (one on each line)'),
              onChanged: (s) => set(s.split('\n')),
            ),
          ),
        ];
      }
      return [
        for (final (i, x) in v.indexed) ...[
          Text('$name ${i + 1}', style: const TextStyle(fontWeight: FontWeight.w600)),
          const SizedBox(height: 8),
          ..._fields(x, (n) => v[i] = n, name),
        ],
      ];
    }
    if (v is Map) {
      return [
        for (final e in v.entries)
          if (!_hidden.contains(e.key)) ..._fields(e.value, (n) => v[e.key] = n, _human('${e.key}')),
      ];
    }
    return const [];
  }

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      SectionCard(
        title: 'Edit the text',
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            TextField(
              controller: _title,
              decoration: const InputDecoration(labelText: 'Name in Saved Generations'),
            ),
            const SizedBox(height: 12),
            ..._fields(_output, (_) {}, ''),
          ],
        ),
      ),
      if (_error != null) ...[
        const SizedBox(height: 8),
        Text(_error!, style: const TextStyle(color: Edu.danger)),
      ],
      const SizedBox(height: 12),
      Row(
        children: [
          Expanded(
            child: FilledButton(
              onPressed: _busy ? null : _save,
              child: Text(_busy ? 'Saving…' : 'Save changes'),
            ),
          ),
          const SizedBox(width: 8),
          OutlinedButton(onPressed: _busy ? null : widget.onDone, child: const Text('Cancel')),
        ],
      ),
    ],
  );
}
