import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../app/icons.dart';
import '../../app/theme.dart';
import '../../core/api.dart';
import '../../core/format.dart';
import '../../core/widgets.dart';
import '../auth/session.dart';
import '../fees/fees.dart' show Json, openPdf;
import 'leaderboard.dart';

/// Certificates (spec 2026-12-08), as the website's Results → Certificates: issuers (results:enter
/// for their classes' students, results:manage for the campus) list, issue, download and revoke;
/// students and guardians see their own (or a linked child's) and open the PDF.

const certKinds = {
  'merit': 'Merit',
  'attendance': 'Attendance',
  'sports': 'Sports',
  'completion': 'Completion',
  'position': 'Position',
  'participation': 'Participation',
  'custom': 'Other',
};

Future<void> openCertificate(BuildContext context, WidgetRef ref, Json c) =>
    openPdf(context, ref, '/certificates/${c['id']}/pdf', 'certificate-${c['serial']}.pdf');

/// A template's thumbnail, served by the website as `/certificate-templates/<key>.png`.
class TemplateThumb extends StatelessWidget {
  const TemplateThumb(this.templateKey, {super.key});
  final String templateKey;

  @override
  Widget build(BuildContext context) => Image.network(
    '$siteUrl/certificate-templates/$templateKey.png',
    fit: BoxFit.contain,
    errorBuilder: (_, _, _) => Container(
      color: Edu.surface2,
      alignment: Alignment.center,
      child: const EduIcon('medal', size: 24, color: Edu.muted),
    ),
  );
}

/// A sheet with every template as a thumbnail; answers the key picked.
Future<String?> pickTemplate(BuildContext context, List<Json> templates, String? selected) =>
    showModalBottomSheet<String>(
      context: context,
      isScrollControlled: true,
      builder: (context) => SizedBox(
        height: MediaQuery.sizeOf(context).height * 0.85,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 20, 20, 8),
              child: Text('Choose a template', style: Theme.of(context).textTheme.titleMedium),
            ),
            Expanded(
              child: GridView.builder(
                padding: const EdgeInsets.fromLTRB(16, 0, 16, 24),
                gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
                  crossAxisCount: 2,
                  mainAxisSpacing: 12,
                  crossAxisSpacing: 12,
                  childAspectRatio: 0.95,
                ),
                itemCount: templates.length,
                itemBuilder: (context, i) {
                  final t = templates[i];
                  final on = t['key'] == selected;
                  return InkWell(
                    onTap: () => Navigator.pop(context, '${t['key']}'),
                    borderRadius: BorderRadius.circular(Edu.radius),
                    child: Container(
                      padding: const EdgeInsets.all(6),
                      decoration: BoxDecoration(
                        border: Border.all(color: on ? Edu.primary : Edu.border, width: on ? 2 : 1),
                        borderRadius: BorderRadius.circular(Edu.radius),
                      ),
                      child: Column(
                        children: [
                          Expanded(child: TemplateThumb('${t['key']}')),
                          const SizedBox(height: 4),
                          Text(
                            '${t['name']}',
                            maxLines: 2,
                            textAlign: TextAlign.center,
                            style: Theme.of(context).textTheme.bodySmall,
                          ),
                        ],
                      ),
                    ),
                  );
                },
              ),
            ),
          ],
        ),
      ),
    );

/// The chosen template: its thumbnail, its name and Change.
Widget templateRow(BuildContext context, List<Json> templates, String? key, void Function(String) onPick) {
  final t = templates.where((t) => t['key'] == key).firstOrNull;
  return Row(
    children: [
      SizedBox(width: 96, height: 68, child: key == null ? null : TemplateThumb(key)),
      const SizedBox(width: 12),
      Expanded(child: Text(t == null ? 'No template chosen' : '${t['name']}')),
      TextButton(
        onPressed: () async {
          final picked = await pickTemplate(context, templates, key);
          if (picked != null) onPick(picked);
        },
        child: const Text('Change'),
      ),
    ],
  );
}

final myCertificatesProvider = FutureProvider.autoDispose.family<(List<Json>, List<Json>), String?>((
  ref,
  kid,
) async {
  final kids = await ref.watch(kidsProvider.future);
  final guardian = ref.read(sessionProvider).value?.roles.contains('guardian') ?? false;
  if (guardian && kids.isEmpty) return (kids, const <Json>[]);
  final r = await ref
      .read(dioProvider)
      .get<Object?>(
        '/certificates/mine',
        queryParameters: {'studentId': ?(kid ?? kids.firstOrNull?['userId'])},
      );
  return (kids, rowsOf(r.data));
});

final certificatesProvider = FutureProvider.autoDispose.family<List<Json>, String?>(
  (ref, classId) async => rowsOf(
    (await ref.read(dioProvider).get<Object?>('/certificates', queryParameters: {'classId': ?classId})).data,
  ),
);

/// My Certificates (students and guardians), as the website's /results/my-certificates.
class MyCertificatesScreen extends ConsumerStatefulWidget {
  const MyCertificatesScreen({super.key});

  @override
  ConsumerState<MyCertificatesScreen> createState() => _MineState();
}

class _MineState extends ConsumerState<MyCertificatesScreen> {
  String? _kid;

  @override
  Widget build(BuildContext context) {
    final guardian = isGuardian(ref);
    return LoadedPage(
      value: ref.watch(myCertificatesProvider(_kid)),
      reload: () => ref.invalidate(myCertificatesProvider(_kid)),
      title: 'My Certificates',
      sub: 'Certificates from the organization. Tap one to open its PDF.',
      content: ((List<Json>, List<Json>) d) {
        final (kids, certs) = d;
        return [
          if (kids.length > 1) kidChips(kids, _kid, (id) => setState(() => _kid = id)),
          if (guardian && kids.isEmpty)
            const Text(noChild, style: TextStyle(color: Edu.muted))
          else if (certs.isEmpty)
            const EmptyView(
              icon: 'medal',
              title: 'No certificates yet',
              message: 'Certificates the organization issues appear here.',
            )
          else
            Card(
              child: DividedColumn(
                children: [
                  for (final c in certs)
                    ListTile(
                      leading: const EduIcon('medal', color: Edu.primary),
                      title: Text('${c['title']}', style: const TextStyle(fontWeight: FontWeight.w500)),
                      subtitle: Text(
                        '${certKinds[c['kind']] ?? c['kind']} · ${fmtDate(c['issuedOn'] as String?)}',
                      ),
                      trailing: const EduIcon('print', size: 18, color: Edu.muted),
                      onTap: () => openCertificate(context, ref, c),
                    ),
                ],
              ),
            ),
        ];
      },
    );
  }
}

/// Certificates (issuers): what they have issued (revoked ones flagged), by class.
class CertificatesScreen extends ConsumerStatefulWidget {
  const CertificatesScreen({super.key});

  @override
  ConsumerState<CertificatesScreen> createState() => _IssuedState();
}

class _IssuedState extends ConsumerState<CertificatesScreen> {
  String? _classId;

  Future<void> _revoke(Json c) async {
    if (!await confirm(
      context,
      title: 'Revoke this certificate?',
      message:
          '${c['student']}’s “${c['title']}” will no longer show to the student or their family. Staff can still download it.',
      action: 'Revoke',
    )) {
      return;
    }
    if (!mounted) return;
    final messenger = ScaffoldMessenger.of(context);
    try {
      await ref.read(dioProvider).post<void>('/certificates/${c['id']}/revoke');
      ref.invalidate(certificatesProvider);
      messenger.showSnackBar(const SnackBar(content: Text('Certificate revoked.')));
    } on DioException catch (e) {
      messenger.showSnackBar(SnackBar(content: Text(friendlyError(e))));
    }
  }

  @override
  Widget build(BuildContext context) {
    final classes = ref.watch(boardClassesProvider).value ?? const [];
    return LoadedPage(
      value: ref.watch(certificatesProvider(_classId)),
      reload: () => ref.invalidate(certificatesProvider(_classId)),
      title: 'Certificates',
      sub: 'Certificates issued to your students, newest first. Tap one to open its PDF.',
      content: (List<Json> certs) => [
        FilledButton.icon(
          onPressed: () => context.go('/results/certificates/new'),
          icon: const EduIcon('plus', size: 18, color: Colors.white),
          label: const Text('Issue certificates'),
        ),
        if (classes.isNotEmpty)
          DropdownButtonFormField<String?>(
            initialValue: _classId,
            isExpanded: true,
            decoration: const InputDecoration(labelText: 'Class'),
            items: [
              const DropdownMenuItem(child: Text('All classes')),
              for (final c in classes) DropdownMenuItem(value: '${c['id']}', child: Text('${c['name']}')),
            ],
            onChanged: (v) => setState(() => _classId = v),
          ),
        if (certs.isEmpty)
          const Text('No certificates issued yet.', style: TextStyle(color: Edu.muted))
        else
          Card(
            child: DividedColumn(
              children: [
                for (final c in certs)
                  ListTile(
                    title: Text('${c['student']}', style: const TextStyle(fontWeight: FontWeight.w500)),
                    subtitle: Text(
                      [
                        '${c['title']}',
                        '${certKinds[c['kind']] ?? c['kind']}',
                        fmtDate(c['issuedOn'] as String?),
                        if (c['className'] != null) '${c['className']}',
                      ].join(' · '),
                    ),
                    trailing: c['revoked'] == true
                        ? const StatusPill('Revoked', tone: Tone.danger)
                        : TextButton(onPressed: () => _revoke(c), child: const Text('Revoke')),
                    onTap: () => openCertificate(context, ref, c),
                  ),
              ],
            ),
          ),
      ],
    );
  }
}

typedef IssueSetup = ({
  List<Json> templates,
  List<Json> designs,
  String? defaultTemplate,
  List<Json> classes,
});

final issueSetupProvider = FutureProvider.autoDispose<IssueSetup>((ref) async {
  final dio = ref.read(dioProvider);
  final r = await Future.wait([
    dio.get<Object?>('/certificates/templates').then((r) => r.data),
    softGet(dio, '/certificates/designs'),
    softGet(dio, '/certificates/settings'),
    ref.watch(boardClassesProvider.future),
  ]);
  return (
    templates: rowsOf(r[0]),
    designs: rowsOf(r[1]),
    defaultTemplate: (r[2] as Map?)?['defaultTemplate'] as String?,
    classes: r[3] as List<Json>,
  );
});

/// The class's enrolled students (`GET /academics/classes/:id`), in roll order.
final rosterProvider = FutureProvider.autoDispose.family<List<Json>, String>((ref, classId) async {
  final r = await ref.read(dioProvider).get<Json>('/academics/classes/$classId');
  return [
    for (final st in rowsOf(r.data?['students']))
      if (st['status'] == 'enrolled' && st['archived'] != true) st,
  ];
});

/// Issue certificates, as the website's /results/certificates/new. From the leaderboard it opens
/// with `?classId=&top3=a,b,c`: those students ticked as 1st, 2nd and 3rd Position.
class IssueScreen extends ConsumerWidget {
  const IssueScreen({super.key, this.classId, this.top3 = const []});
  final String? classId;
  final List<String> top3;

  @override
  Widget build(BuildContext context, WidgetRef ref) => LoadedPage(
    value: ref.watch(issueSetupProvider),
    reload: () => ref.invalidate(issueSetupProvider),
    title: 'Issue certificates',
    sub: 'One certificate for each student you tick. Each one gets its own serial number.',
    content: (IssueSetup setup) => [
      if (setup.classes.isEmpty)
        const Text('You have no class to issue certificates in.', style: TextStyle(color: Edu.muted))
      else
        _IssueForm(setup: setup, classId: classId, top3: top3),
    ],
  );
}

class _IssueForm extends ConsumerStatefulWidget {
  const _IssueForm({required this.setup, this.classId, this.top3 = const []});
  final IssueSetup setup;
  final String? classId;
  final List<String> top3;

  @override
  ConsumerState<_IssueForm> createState() => _IssueFormState();
}

class _IssueFormState extends ConsumerState<_IssueForm> {
  late String _kind = widget.top3.isEmpty ? 'merit' : 'position';
  bool _useDesign = false;
  late String? _template = widget.setup.templates.any((t) => t['key'] == widget.setup.defaultTemplate)
      ? widget.setup.defaultTemplate
      : widget.setup.templates.firstOrNull?['key'] as String?;
  late String? _designId = widget.setup.designs.firstOrNull?['id'] as String?;
  late String _classId = widget.setup.classes.any((c) => c['id'] == widget.classId)
      ? widget.classId!
      : '${widget.setup.classes.first['id']}';
  late final _titles = <String, String>{
    for (final (i, id) in widget.top3.take(3).indexed) id: '${const ['1st', '2nd', '3rd'][i]} Position',
  };
  late final _ticked = <String>{..._titles.keys};
  final _title = TextEditingController();
  final _body = TextEditingController();
  String _date = isoDay(nowPk());
  String? _error;
  bool _busy = false;

  @override
  void dispose() {
    _title.dispose();
    _body.dispose();
    super.dispose();
  }

  Future<void> _issue() async {
    final common = _title.text.trim();
    String? problem;
    if (_ticked.isEmpty) {
      problem = 'Tick at least one student.';
    } else if (_ticked.any((id) => !_titles.containsKey(id)) && common.length < 2) {
      problem = 'Enter a title of at least 2 characters.';
    } else if (_useDesign ? _designId == null : _template == null) {
      problem = 'Choose a template or one of your designs.';
    }
    if (problem != null) {
      setState(() => _error = problem);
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
            '/certificates',
            data: {
              'kind': _kind,
              if (_useDesign) 'designId': _designId else 'templateKey': _template,
              if (_body.text.trim().isNotEmpty) 'body': _body.text.trim(),
              'issuedOn': _date,
              'classId': _classId,
              'items': [
                for (final id in _ticked) {'studentUserId': id, 'title': _titles[id] ?? common},
              ],
            },
          );
      if (!mounted) return;
      final count = (r.data?['ids'] as List?)?.length ?? _ticked.length;
      ScaffoldMessenger.of(context)
        ..hideCurrentSnackBar()
        ..showSnackBar(SnackBar(content: Text('${plural(count, 'certificate')} issued.')));
      ref.invalidate(certificatesProvider);
      context.go('/results/certificates');
    } on DioException catch (e) {
      if (mounted) setState(() => _error = friendlyError(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final setup = widget.setup;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        DropdownButtonFormField<String>(
          initialValue: _kind,
          decoration: const InputDecoration(labelText: 'Kind'),
          items: [
            for (final MapEntry(:key, :value) in certKinds.entries)
              DropdownMenuItem(value: key, child: Text(value)),
          ],
          onChanged: (v) => setState(() => _kind = v ?? 'merit'),
        ),
        const SizedBox(height: 16),
        SegmentedButton<bool>(
          segments: [
            const ButtonSegment(value: false, label: Text('Template')),
            ButtonSegment(value: true, label: const Text('Organization design'), enabled: setup.designs.isNotEmpty),
          ],
          selected: {_useDesign},
          showSelectedIcon: false,
          onSelectionChanged: (v) => setState(() => _useDesign = v.first),
        ),
        const SizedBox(height: 12),
        if (_useDesign)
          DropdownButtonFormField<String>(
            initialValue: _designId,
            isExpanded: true,
            decoration: const InputDecoration(labelText: 'Design'),
            items: [
              for (final d in setup.designs)
                DropdownMenuItem(value: '${d['id']}', child: Text('${d['name']}')),
            ],
            onChanged: (v) => setState(() => _designId = v),
          )
        else
          templateRow(context, setup.templates, _template, (k) => setState(() => _template = k)),
        const SizedBox(height: 16),
        DropdownButtonFormField<String>(
          initialValue: _classId,
          isExpanded: true,
          decoration: const InputDecoration(labelText: 'Class'),
          items: [
            for (final c in setup.classes) DropdownMenuItem(value: '${c['id']}', child: Text('${c['name']}')),
          ],
          onChanged: (v) => setState(() {
            _classId = v ?? _classId;
            _ticked.clear();
            _titles.clear();
          }),
        ),
        const SizedBox(height: 8),
        _students(),
        const SizedBox(height: 16),
        TextField(
          controller: _title,
          maxLength: 120,
          decoration: InputDecoration(
            labelText: 'Title',
            hintText: 'e.g. Certificate of Merit',
            helperText: _titles.isEmpty ? null : 'For ticked students without their own title.',
          ),
        ),
        const SizedBox(height: 8),
        TextField(
          controller: _body,
          maxLength: 400,
          maxLines: 3,
          decoration: const InputDecoration(
            labelText: 'Wording (optional)',
            hintText: 'e.g. For outstanding performance this term.',
          ),
        ),
        const SizedBox(height: 8),
        InputDecorator(
          decoration: const InputDecoration(labelText: 'Date on the certificate'),
          child: Row(
            children: [
              Expanded(child: Text(fmtDate(_date))),
              TextButton(
                onPressed: () async {
                  final today = DateTime.parse(isoDay(nowPk()));
                  final picked = await showDatePicker(
                    context: context,
                    initialDate: DateTime.parse(_date),
                    firstDate: today.subtract(const Duration(days: 366 * 5)),
                    lastDate: today.add(const Duration(days: 366)),
                  );
                  if (picked != null) setState(() => _date = isoDay(picked));
                },
                child: const Text('Change'),
              ),
            ],
          ),
        ),
        const SizedBox(height: 16),
        if (_error != null) ...[
          Text(_error!, style: const TextStyle(color: Edu.danger)),
          const SizedBox(height: 8),
        ],
        FilledButton(
          onPressed: _busy ? null : _issue,
          child: Text(
            _busy
                ? 'Issuing…'
                : _ticked.isEmpty
                ? 'Issue certificates'
                : 'Issue ${plural(_ticked.length, 'certificate')}',
          ),
        ),
      ],
    );
  }

  Widget _students() => switch (ref.watch(rosterProvider(_classId))) {
    AsyncData(value: final roster) when roster.isEmpty => const Text(
      'No students are enrolled in this class.',
      style: TextStyle(color: Edu.muted),
    ),
    AsyncData(value: final roster) => Card(
      child: Column(
        children: [
          CheckboxListTile(
            title: const Text('Select all', style: TextStyle(fontWeight: FontWeight.w500)),
            tristate: true,
            value: roster.every((st) => _ticked.contains(st['userId']))
                ? true
                : (_ticked.isEmpty ? false : null),
            onChanged: (_) => setState(() {
              final all = roster.every((st) => _ticked.contains(st['userId']));
              all ? _ticked.clear() : _ticked.addAll([for (final st in roster) '${st['userId']}']);
            }),
          ),
          const Divider(),
          for (final st in roster)
            CheckboxListTile(
              title: Text('${st['name']}'),
              subtitle: Text(
                [
                  if (_titles[st['userId']] != null) _titles[st['userId']]!,
                  st['rollNo'] == null ? 'No roll number' : 'Roll ${st['rollNo']}',
                ].join(' · '),
              ),
              value: _ticked.contains(st['userId']),
              onChanged: (v) => setState(() {
                v == true ? _ticked.add('${st['userId']}') : _ticked.remove(st['userId']);
              }),
            ),
        ],
      ),
    ),
    AsyncError(:final error) => Text(friendlyError(error), style: const TextStyle(color: Edu.danger)),
    _ => const LoadingView(),
  };
}
