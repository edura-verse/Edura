import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/theme.dart';
import '../../core/api.dart';
import '../../core/format.dart';
import '../../core/widgets.dart';
import '../auth/session.dart';
import '../fees/fees.dart' show Json, pdfOpenerProvider;
import '../results/leaderboard.dart' show rowsOf;

// os-s3: My HR Record in the app, as the website's /hr/my: your employment details and your documents (view only).

const _employment = {
  'active': 'Active',
  'probation': 'On probation',
  'notice': 'Serving notice',
  'exited': 'Left',
};
const _contract = {
  'permanent': 'Permanent',
  'fixed_term': 'Fixed-term',
  'part_time': 'Part-time',
  'visiting': 'Visiting',
};

final myHrProvider = FutureProvider.autoDispose<Json>(
  (ref) async => Map<String, dynamic>.from(
    (await ref.read(dioProvider).get<Object?>('/me/hr')).data as Map,
  ),
);

/// The file is a picture or a PDF; its first bytes say which, so the phone opens it with the right viewer.
String extensionOf(List<int> b) {
  final head = b.take(4).toList();
  bool starts(List<int> m) => head.length >= m.length && [for (var i = 0; i < m.length; i++) head[i] == m[i]].every((x) => x);
  if (starts([0x25, 0x50, 0x44, 0x46])) return 'pdf';
  if (starts([0x89, 0x50, 0x4e, 0x47])) return 'png';
  if (starts([0xff, 0xd8])) return 'jpg';
  return 'bin';
}

Future<void> _open(BuildContext context, WidgetRef ref, Json x) async {
  final messenger = ScaffoldMessenger.of(context);
  void say(String text) => messenger
    ..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(content: Text(text)));
  try {
    final r = await ref
        .read(dioProvider)
        .get<List<int>>(
          '/me/hr/documents/${x['id']}/file',
          options: Options(responseType: ResponseType.bytes),
        );
    final bytes = r.data!;
    final problem = await ref.read(pdfOpenerProvider)(
      bytes,
      'document-${x['id']}.${extensionOf(bytes)}',
    );
    if (problem != null) say(problem);
  } catch (e) {
    say(friendlyError(e));
  }
}

class MyHrScreen extends ConsumerWidget {
  const MyHrScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) => LoadedPage(
    value: ref.watch(myHrProvider),
    reload: () => ref.invalidate(myHrProvider),
    title: 'My HR Record',
    // Whoever manages HR has nobody to ask: they change their own record on the web.
    sub: ref.watch(sessionProvider).value?.can('hr:manage') ?? false
        ? 'Your own employment record. To change it, use the web portal.'
        : 'What the organization holds about your employment. Ask HR to change anything.',
    content: (Json d) {
      final e = (d['employment'] as Map?) ?? const {};
      final docs = rowsOf(d['documents']);
      return [
        SectionCard(
          title: 'Employment',
          child: DividedColumn(
            children: [
              InfoRow(
                title: 'Status',
                trailing: Text(
                  _employment[e['status']] ?? '${e['status'] ?? '—'}',
                ),
              ),
              InfoRow(
                title: 'Designation',
                trailing: Text('${d['designation'] ?? '—'}'),
              ),
              InfoRow(
                title: 'Department',
                trailing: Text('${d['department'] ?? '—'}'),
              ),
              InfoRow(
                title: 'Joined',
                trailing: Text(fmtDate(d['joinedOn'] as String?)),
              ),
              if (e['contractType'] != null)
                InfoRow(
                  title: 'Contract',
                  trailing: Text(
                    _contract[e['contractType']] ?? '${e['contractType']}',
                  ),
                ),
            ],
          ),
        ),
        SectionCard(
          title: 'Documents',
          child: docs.isEmpty
              ? const Text(
                  'No documents on file.',
                  style: TextStyle(color: Edu.muted),
                )
              : DividedColumn(
                  children: [
                    for (final x in docs)
                      InfoRow(
                        title: '${x['title']}',
                        subtitle: fmtDate(
                          isoDay(pkTime(x['uploadedAt']) ?? nowPk()),
                        ),
                        trailing: TextButton(
                          style: TextButton.styleFrom(
                            minimumSize: const Size(0, 36),
                          ),
                          onPressed: () => _open(context, ref, x),
                          child: const Text('View'),
                        ),
                      ),
                  ],
                ),
        ),
      ];
    },
  );
}
