import 'dart:math' as math;
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:image_picker/image_picker.dart';

import '../../app/icons.dart';
import '../../app/theme.dart';
import '../../core/api.dart';
import '../../core/format.dart';
import '../../core/widgets.dart';
import '../fees/fees.dart' show Json, openPdf;
import 'certificates.dart';
import 'leaderboard.dart' show rowsOf;

/// Certificate designs (results:manage), as the website's Results → Certificate designs: the school's
/// own background picture with the student's name and the other fields placed on it, and the default
/// template used for pathway certificates.

typedef DesignsPage = ({List<Json> designs, List<Json> templates, String? defaultTemplate});

final designsPageProvider = FutureProvider.autoDispose<DesignsPage>((ref) async {
  final dio = ref.read(dioProvider);
  final r = await Future.wait([
    dio.get<Object?>('/certificates/designs').then((r) => r.data),
    dio.get<Object?>('/certificates/templates').then((r) => r.data),
    dio.get<Object?>('/certificates/settings').then((r) => r.data),
  ]);
  return (
    designs: rowsOf(r[0]),
    templates: rowsOf(r[1]),
    defaultTemplate: (r[2] as Map?)?['defaultTemplate'] as String?,
  );
});

void _say(BuildContext context, String text) => ScaffoldMessenger.of(context)
  ..hideCurrentSnackBar()
  ..showSnackBar(SnackBar(content: Text(text)));

class DesignsScreen extends ConsumerWidget {
  const DesignsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) => LoadedPage(
    value: ref.watch(designsPageProvider),
    reload: () => ref.invalidate(designsPageProvider),
    title: 'Certificate designs',
    sub: 'Your own background picture with the student’s name, title and date placed on it.',
    content: (DesignsPage p) => [
      FilledButton.icon(
        onPressed: () => context.go('/results/certificate-designs/new'),
        icon: const EduIcon('plus', size: 18, color: Colors.white),
        label: const Text('New design'),
      ),
      SectionCard(
        title: 'Your designs',
        child: p.designs.isEmpty
            ? const Text('No designs yet.', style: TextStyle(color: Edu.muted))
            : DividedColumn(
                children: [
                  for (final d in p.designs)
                    ListTile(
                      contentPadding: EdgeInsets.zero,
                      title: Text('${d['name']}', style: const TextStyle(fontWeight: FontWeight.w500)),
                      subtitle: Text(d['orientation'] == 'portrait' ? 'Portrait' : 'Landscape'),
                      trailing: TextButton(
                        onPressed: () async {
                          if (!await confirm(
                            context,
                            title: 'Archive “${d['name']}”?',
                            message: 'It will no longer be offered when issuing. Certificates already issued with it keep printing.',
                            action: 'Archive',
                          )) {
                            return;
                          }
                          try {
                            await ref.read(dioProvider).delete<void>('/certificates/designs/${d['id']}');
                            ref.invalidate(designsPageProvider);
                            if (context.mounted) _say(context, 'Design archived.');
                          } on DioException catch (e) {
                            if (context.mounted) _say(context, friendlyError(e));
                          }
                        },
                        child: const Text('Archive'),
                      ),
                      onTap: () => context.go('/results/certificate-designs/${d['id']}'),
                    ),
                ],
              ),
      ),
      SectionCard(
        title: 'Default template',
        subtitle: 'Used for pathway certificates.',
        child: templateRow(context, p.templates, p.defaultTemplate, (key) async {
          try {
            await ref.read(dioProvider).put<void>('/certificates/settings', data: {'defaultTemplate': key});
            ref.invalidate(designsPageProvider);
            if (context.mounted) _say(context, 'Default template saved.');
          } on DioException catch (e) {
            if (context.mounted) _say(context, friendlyError(e));
          }
        }),
      ),
    ],
  );
}

const _fieldNames = [
  ('name', 'Student name'),
  ('title', 'Title'),
  ('body', 'Wording'),
  ('date', 'Date'),
  ('serial', 'Serial number'),
  ('signature', 'Signature'),
];

/// What each field shows while placing it (the preview PDF uses the same sample words).
const _sample = {
  'name': 'Student Name',
  'title': 'Certificate of Merit',
  'body': 'For outstanding performance this term.',
  'date': '8 December 2026',
  'serial': 'Serial SAMPLE',
  'signature': 'Signature',
};

Map<String, Json?> _defaultFields() => {
  'name': {'x': 50, 'y': 45, 'size': 36, 'color': '#1f3a68'},
  'title': {'x': 50, 'y': 28, 'size': 28, 'color': '#1f3a68'},
  'body': {'x': 50, 'y': 60, 'size': 14, 'color': '#333333'},
  'date': {'x': 25, 'y': 85, 'size': 12, 'color': '#333333'},
  'serial': {'x': 50, 'y': 94, 'size': 9, 'color': '#666666'},
  'signature': {'x': 75, 'y': 85, 'size': 12, 'color': '#333333'},
};

const _swatches = ['#1f3a68', '#000000', '#333333', '#285c49', '#8a1c1c', '#b8860b', '#5b2c6f', '#ffffff'];

Color _colour(Object? hex) =>
    Color(int.tryParse('ff${'$hex'.replaceFirst('#', '')}', radix: 16) ?? 0xff000000);

/// A new design (no [id]) or one to change.
class DesignEditorScreen extends ConsumerWidget {
  const DesignEditorScreen({super.key, this.id});
  final String? id;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final AsyncValue<Json?> design = id == null
        ? const AsyncData(null)
        : ref.watch(designsPageProvider).whenData((p) => p.designs.where((d) => d['id'] == id).firstOrNull);
    return LoadedPage(
      value: design,
      reload: () => ref.invalidate(designsPageProvider),
      title: id == null ? 'New design' : 'Edit design',
      sub: 'Pick the background picture, then drag each field where it belongs.',
      content: (Json? d) => [
        if (id != null && d == null)
          const Text(
            'That design was not found. It may have been archived.',
            style: TextStyle(color: Edu.muted),
          )
        else
          _DesignForm(design: d),
      ],
    );
  }
}

class _DesignForm extends ConsumerStatefulWidget {
  const _DesignForm({this.design});
  final Json? design;

  @override
  ConsumerState<_DesignForm> createState() => _DesignFormState();
}

class _DesignFormState extends ConsumerState<_DesignForm> {
  late final _name = TextEditingController(text: widget.design?['name'] as String? ?? '');
  late String _orientation = widget.design?['orientation'] as String? ?? 'landscape';
  late String? _fileId = widget.design?['fileId'] as String?;
  Uint8List? _image;
  late final Map<String, Json?> _fields = widget.design == null
      ? _defaultFields()
      : {
          for (final (k, _) in _fieldNames)
            k: (widget.design!['fields'] as Map?)?[k] is Map
                ? Map<String, dynamic>.from((widget.design!['fields'] as Map)[k] as Map)
                : null,
        };
  String _selected = 'name';
  String? _error;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    // The saved background, to place the fields on. Without it the page shows blank.
    if (_fileId != null) {
      ref
          .read(dioProvider)
          .get<List<int>>('/files/$_fileId', options: Options(responseType: ResponseType.bytes))
          .then((r) {
            if (mounted && r.data != null) setState(() => _image = Uint8List.fromList(r.data!));
          }, onError: (_) {});
    }
  }

  @override
  void dispose() {
    _name.dispose();
    super.dispose();
  }

  Json get _body => {
    'fileId': _fileId,
    'orientation': _orientation,
    'fields': {for (final (k, _) in _fieldNames) k: _fields[k]},
  };

  Future<void> _pick() async {
    final x = await ImagePicker().pickImage(source: ImageSource.gallery, maxWidth: 3508, maxHeight: 3508);
    if (x == null) return;
    final bytes = await x.readAsBytes();
    if (bytes.length > 5 * 1024 * 1024) {
      setState(() => _error = 'That picture is larger than 5 MB. Pick a smaller one.');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final r = await ref
          .read(dioProvider)
          .post<Json>(
            '/files',
            queryParameters: {'name': x.name},
            data: bytes,
            options: Options(contentType: 'application/octet-stream'),
          );
      if (mounted) {
        setState(() {
          _fileId = r.data!['id'] as String;
          _image = bytes;
        });
      }
    } on DioException catch (e) {
      if (mounted) setState(() => _error = friendlyError(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _preview() async {
    if (_fileId == null) {
      setState(() => _error = 'Pick a background picture first.');
      return;
    }
    setState(() => _error = null);
    await openPdf(
      context,
      ref,
      '/certificates/designs/preview',
      'certificate-design-preview.pdf',
      data: _body,
    );
  }

  Future<void> _save() async {
    final name = _name.text.trim();
    final problem = name.isEmpty
        ? 'Give the design a name.'
        : _fileId == null
        ? 'Pick a background picture first.'
        : null;
    if (problem != null) {
      setState(() => _error = problem);
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final dio = ref.read(dioProvider);
      final data = {'name': name, ..._body};
      final id = widget.design?['id'];
      await (id == null
          ? dio.post<void>('/certificates/designs', data: data)
          : dio.patch<void>('/certificates/designs/$id', data: data));
      if (!mounted) return;
      _say(context, 'Design saved.');
      ref.invalidate(designsPageProvider);
      context.go('/results/certificate-designs');
    } on DioException catch (e) {
      if (mounted) setState(() => _error = friendlyError(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final f = _fields[_selected];
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        TextField(
          controller: _name,
          maxLength: 120,
          decoration: const InputDecoration(labelText: 'Name', hintText: 'e.g. Annual prize day'),
        ),
        const SizedBox(height: 8),
        SegmentedButton<String>(
          segments: const [
            ButtonSegment(value: 'landscape', label: Text('Landscape')),
            ButtonSegment(value: 'portrait', label: Text('Portrait')),
          ],
          selected: {_orientation},
          showSelectedIcon: false,
          onSelectionChanged: (v) => setState(() => _orientation = v.first),
        ),
        const SizedBox(height: 12),
        _page(),
        const SizedBox(height: 8),
        OutlinedButton(
          onPressed: _busy ? null : _pick,
          child: Text(_fileId == null ? 'Pick background picture' : 'Change background picture'),
        ),
        const SizedBox(height: 16),
        Text('Fields', style: Theme.of(context).textTheme.titleSmall),
        const SizedBox(height: 8),
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: [
            for (final (k, label) in _fieldNames)
              ChoiceChip(
                label: Text(label),
                selected: _selected == k,
                onSelected: (_) => setState(() => _selected = k),
              ),
          ],
        ),
        SwitchListTile(
          contentPadding: EdgeInsets.zero,
          title: const Text('Show on the certificate'),
          subtitle: _selected == 'name' ? const Text('The student’s name is always shown.') : null,
          value: f != null,
          onChanged: _selected == 'name'
              ? null
              : (on) => setState(() => _fields[_selected] = on ? _defaultFields()[_selected] : null),
        ),
        if (f != null) ...[
          Text('Size ${n(f['size'])} pt', style: const TextStyle(color: Edu.muted)),
          Slider(
            value: n(f['size']).toDouble().clamp(6, 96),
            min: 6,
            max: 96,
            divisions: 90,
            label: '${n(f['size'])} pt',
            onChanged: (v) => setState(() => f['size'] = v.round()),
          ),
          Wrap(
            spacing: 10,
            runSpacing: 10,
            children: [
              for (final hex in {..._swatches, '${f['color']}'.toLowerCase()})
                Semantics(
                  label: 'Colour $hex',
                  selected: '${f['color']}'.toLowerCase() == hex,
                  button: true,
                  child: InkWell(
                    customBorder: const CircleBorder(),
                    onTap: () => setState(() => f['color'] = hex),
                    child: Container(
                      width: 32,
                      height: 32,
                      decoration: BoxDecoration(
                        color: _colour(hex),
                        shape: BoxShape.circle,
                        border: Border.all(
                          color: '${f['color']}'.toLowerCase() == hex ? Edu.primary : Edu.border,
                          width: '${f['color']}'.toLowerCase() == hex ? 3 : 1,
                        ),
                      ),
                    ),
                  ),
                ),
            ],
          ),
        ],
        const SizedBox(height: 16),
        if (_error != null) ...[
          Text(_error!, style: const TextStyle(color: Edu.danger)),
          const SizedBox(height: 8),
        ],
        OutlinedButton(onPressed: _busy ? null : _preview, child: const Text('Preview PDF')),
        const SizedBox(height: 8),
        FilledButton(onPressed: _busy ? null : _save, child: Text(_busy ? 'Saving…' : 'Save design')),
      ],
    );
  }

  /// The page at A4 proportions with each field at its place (x, y = its centre, % of the page).
  Widget _page() {
    final landscape = _orientation == 'landscape';
    return AspectRatio(
      aspectRatio: landscape ? 297 / 210 : 210 / 297,
      child: LayoutBuilder(
        builder: (context, box) {
          final w = box.maxWidth, h = box.maxHeight;
          final scale = w / (landscape ? 842 : 595); // A4 in points
          return DecoratedBox(
            decoration: BoxDecoration(
              border: Border.all(color: Edu.border),
              color: Edu.surface2,
            ),
            child: Stack(
              clipBehavior: Clip.hardEdge,
              children: [
                Positioned.fill(
                  child: _image == null
                      ? Center(
                          child: Text(
                            _fileId == null ? 'Pick a background picture' : 'Background picture',
                            style: const TextStyle(color: Edu.muted),
                          ),
                        )
                      : Image.memory(_image!, fit: BoxFit.fill),
                ),
                for (final (k, _) in _fieldNames)
                  if (_fields[k] case final f?)
                    Positioned(
                      left: n(f['x']) / 100 * w,
                      top: n(f['y']) / 100 * h,
                      child: FractionalTranslation(
                        translation: const Offset(-0.5, -0.5),
                        // Claims the touch at once, so dragging a field never scrolls the page.
                        child: RawGestureDetector(
                          gestures: {
                            EagerGestureRecognizer:
                                GestureRecognizerFactoryWithHandlers<EagerGestureRecognizer>(
                                  EagerGestureRecognizer.new,
                                  (_) {},
                                ),
                          },
                          child: Listener(
                            onPointerDown: (_) => setState(() => _selected = k),
                            onPointerMove: (e) => setState(() {
                              f['x'] = _pct(n(f['x']) + e.delta.dx / w * 100);
                              f['y'] = _pct(n(f['y']) + e.delta.dy / h * 100);
                            }),
                            child: Container(
                              width: k == 'body' ? w * 0.7 : null,
                              padding: const EdgeInsets.all(2),
                              decoration: BoxDecoration(
                                border: Border.all(
                                  color: _selected == k ? Edu.primary : const Color(0x66285C49),
                                ),
                              ),
                              child: Text(
                                _sample[k]!,
                                textAlign: TextAlign.center,
                                maxLines: k == 'body' ? 3 : 1,
                                style: TextStyle(
                                  fontSize: math.max(4, n(f['size']) * scale),
                                  color: _colour(f['color']),
                                  fontWeight: k == 'name' || k == 'title' ? FontWeight.w700 : FontWeight.w400,
                                  fontStyle: k == 'name' ? FontStyle.italic : FontStyle.normal,
                                  fontFamily: k == 'name' || k == 'title' ? 'serif' : null,
                                  height: 1.1,
                                ),
                              ),
                            ),
                          ),
                        ),
                      ),
                    ),
              ],
            ),
          );
        },
      ),
    );
  }
}

/// A position, 0–100 to one decimal.
double _pct(num v) => (v.clamp(0, 100) * 10).round() / 10;
