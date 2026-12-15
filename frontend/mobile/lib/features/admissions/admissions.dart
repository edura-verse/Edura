import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/theme.dart';
import '../../core/api.dart';
import '../../core/format.dart';
import '../../core/widgets.dart';
import '../fees/fees.dart' show Json;
import '../results/leaderboard.dart' show rowsOf;

// os-s5: Admission CRM on the phone. A guardian sees the status of their child's application; an
// admission officer sees open enquiries and the follow-ups due, with a tap to call or WhatsApp the
// guardian. Everything else (pipeline, assessments, decisions, enrolment) stays on the website.

/// Opens a `tel:` or `https://wa.me/...` link in the phone's dialer or WhatsApp. True when an app
/// took it. Native side: MainActivity ("app.edura/links"). Replaced in tests.
final linkOpenerProvider = Provider<Future<bool> Function(String url)>(
  (ref) => (url) async {
    try {
      return await const MethodChannel('app.edura/links').invokeMethod<bool>('open', url) ?? false;
    } on PlatformException {
      return false;
    }
  },
);

/// Numbers are stored as +92xxxxxxxxxx: both links use digits only, like the website.
String phoneDigits(String? phone) => (phone ?? '').replaceAll(RegExp(r'[^\d]'), '');
String telLink(String phone) => 'tel:+${phoneDigits(phone)}';
String whatsappLink(String phone) => 'https://wa.me/${phoneDigits(phone)}';

/// Call and WhatsApp for one guardian's number.
class ContactButtons extends ConsumerWidget {
  const ContactButtons(this.phone, {this.name, super.key});
  final String? phone;
  final String? name;

  Future<void> _open(BuildContext context, WidgetRef ref, String url) async {
    final messenger = ScaffoldMessenger.of(context);
    final done = await ref.read(linkOpenerProvider)(url);
    if (!done) {
      messenger
        ..hideCurrentSnackBar()
        ..showSnackBar(const SnackBar(content: Text('No app on this phone can open that.')));
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final p = phone;
    if (p == null || phoneDigits(p).isEmpty) {
      return const Text('No phone number', style: TextStyle(color: Edu.muted));
    }
    final who = name == null || name!.isEmpty ? p : name!;
    return Wrap(
      spacing: 8,
      runSpacing: 4,
      crossAxisAlignment: WrapCrossAlignment.center,
      children: [
        Text(p, style: const TextStyle(fontWeight: FontWeight.w500)),
        OutlinedButton.icon(
          style: OutlinedButton.styleFrom(minimumSize: const Size(0, 36)),
          onPressed: () => _open(context, ref, telLink(p)),
          icon: const Icon(Icons.call_outlined, size: 16, semanticLabel: 'Call'),
          label: Text('Call', semanticsLabel: 'Call $who'),
        ),
        OutlinedButton.icon(
          style: OutlinedButton.styleFrom(minimumSize: const Size(0, 36)),
          onPressed: () => _open(context, ref, whatsappLink(p)),
          icon: const Icon(Icons.chat_outlined, size: 16),
          label: Text('WhatsApp', semanticsLabel: 'WhatsApp $who'),
        ),
      ],
    );
  }
}

Tone _stageTone(Object? kind) => switch (kind) {
  'approved' || 'enrolled' => Tone.ok,
  'rejected' => Tone.danger,
  'withdrawn' => Tone.neutral,
  _ => Tone.info,
};

/// The plain-language statuses a guardian reads (AdmissionFamilyService / familyStatus).
Tone statusTone(String status) {
  if (status.startsWith('Approved') || status == 'Enrolled') return Tone.ok;
  if (status.startsWith('Not offered')) return Tone.danger;
  if (status == 'Withdrawn') return Tone.neutral;
  if (status == 'Assessment') return Tone.info;
  return Tone.warn;
}

String _day(Object? stamp) {
  final s = '${stamp ?? ''}';
  return s.length >= 10 ? fmtDate(s.substring(0, 10)) : '—';
}

// ---------------------------------------------------------------------------------- guardian

final myApplicationsProvider = FutureProvider.autoDispose<List<Json>>(
  (ref) async => rowsOf((await ref.read(dioProvider).get<Object?>('/me/admissions')).data),
);

/// Application Status: where each application stands, in words (never staff notes or stages).
class MyApplicationsScreen extends ConsumerWidget {
  const MyApplicationsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) => LoadedPage(
    value: ref.watch(myApplicationsProvider),
    reload: () => ref.invalidate(myApplicationsProvider),
    title: 'Application Status',
    sub: 'Where your child’s admission application stands.',
    content: (List<Json> rows) => [
      if (rows.isEmpty)
        const EmptyView(
          icon: 'cap',
          title: 'No applications yet',
          message: 'An application made with your email address, or for your child, appears here.',
        )
      else
        for (final a in rows)
          Card(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text('${a['childName']}', style: Theme.of(context).textTheme.titleMedium),
                  const SizedBox(height: 2),
                  Text(
                    [
                      if (a['desiredClass'] != null) '${a['desiredClass']}',
                      '${a['campusName']}',
                      '${a['ref']}',
                    ].join(' · '),
                    style: Theme.of(context).textTheme.bodySmall,
                  ),
                  const SizedBox(height: 10),
                  Align(
                    alignment: Alignment.centerLeft,
                    child: StatusPill('${a['status']}', tone: statusTone('${a['status']}')),
                  ),
                  if (a['assessmentOn'] != null) ...[
                    const SizedBox(height: 8),
                    Text('Assessment on ${fmtDate('${a['assessmentOn']}')}'),
                  ],
                  const SizedBox(height: 8),
                  Text('Applied ${_day(a['createdAt'])}', style: Theme.of(context).textTheme.bodySmall),
                ],
              ),
            ),
          ),
    ],
  );
}

// ------------------------------------------------------------------------------------ officer

/// Rows of one page of `/admissions/enquiries` ({rows, total, ...}).
Future<List<Json>> _enquiryRows(Ref ref, Map<String, Object> query) async {
  final r = await ref.read(dioProvider).get<Object?>('/admissions/enquiries', queryParameters: query);
  final d = r.data;
  return rowsOf(d is Map ? d['rows'] : null);
}

/// Open enquiries, newest first; [q] searches child, guardian, phone or reference.
final enquiriesProvider = FutureProvider.autoDispose.family<List<Json>, String>(
  (ref, q) => _enquiryRows(ref, {'view': 'open', 'pageSize': 50, if (q.isNotEmpty) 'q': q}),
);

/// Open enquiries whose follow-up is today or overdue; [mine] limits them to the signed-in officer.
final followUpsDueProvider = FutureProvider.autoDispose.family<List<Json>, bool>(
  (ref, mine) => _enquiryRows(ref, {
    'view': 'open',
    'followUp': 'due',
    'sort': 'followUp',
    'dir': 'asc',
    'pageSize': 100,
    if (mine) 'owner': 'me',
  }),
);

class _EnquiryCard extends StatelessWidget {
  const _EnquiryCard(this.e);
  final Json e;

  @override
  Widget build(BuildContext context) {
    final overdue = e['overdue'] == true;
    final due = e['nextFollowUpOn'];
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Expanded(child: Text('${e['childName']}', style: Theme.of(context).textTheme.titleMedium)),
                const SizedBox(width: 8),
                StatusPill('${e['stageName']}', tone: _stageTone(e['stageKind'])),
              ],
            ),
            const SizedBox(height: 2),
            Text(
              [
                '${e['ref']}',
                if (e['desiredClass'] != null) '${e['desiredClass']}',
                '${e['guardianName']}',
              ].join(' · '),
              style: Theme.of(context).textTheme.bodySmall,
            ),
            if (due != null) ...[
              const SizedBox(height: 6),
              Text(
                '${overdue ? 'Overdue: ' : 'Follow up '}${fmtDate('$due')}',
                style: TextStyle(color: overdue ? Edu.danger : Edu.text, fontWeight: FontWeight.w500),
              ),
            ],
            const SizedBox(height: 10),
            ContactButtons(e['guardianPhone'] as String?, name: e['guardianName'] as String?),
          ],
        ),
      ),
    );
  }
}

List<Widget> _enquiryList(AsyncValue<List<Json>> v, VoidCallback retry, Widget empty) => switch (v) {
  AsyncData(:final value) when value.isEmpty => [empty],
  AsyncData(:final value) => [for (final e in value) _EnquiryCard(e)],
  AsyncError(:final error) => [ErrorView(message: friendlyError(error), onRetry: retry)],
  _ => const [Padding(padding: EdgeInsets.all(24), child: LoadingView())],
};

class EnquiriesScreen extends ConsumerStatefulWidget {
  const EnquiriesScreen({super.key});

  @override
  ConsumerState<EnquiriesScreen> createState() => _EnquiriesState();
}

class _EnquiriesState extends ConsumerState<EnquiriesScreen> {
  final _search = TextEditingController();
  String _q = '';

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final v = ref.watch(enquiriesProvider(_q));
    return RefreshIndicator(
      onRefresh: () async => ref.invalidate(enquiriesProvider(_q)),
      child: ListView(
        padding: const EdgeInsets.fromLTRB(20, 16, 20, 96),
        children: [
          Text('Enquiries', style: t.headlineSmall),
          const SizedBox(height: 4),
          Text(
            'Open enquiries. Tap Call or WhatsApp to reach the guardian.',
            style: t.bodyMedium?.copyWith(color: Edu.muted),
          ),
          const SizedBox(height: 16),
          TextField(
            controller: _search,
            textInputAction: TextInputAction.search,
            decoration: const InputDecoration(
              labelText: 'Search',
              hintText: 'Child, guardian, phone or reference',
              prefixIcon: Icon(Icons.search),
            ),
            onSubmitted: (s) => setState(() => _q = s.trim()),
          ),
          const SizedBox(height: 16),
          for (final w in _enquiryList(
            v,
            () => ref.invalidate(enquiriesProvider(_q)),
            const EmptyView(
              icon: 'cap',
              title: 'No enquiries found',
              message: 'Open enquiries you can see appear here.',
            ),
          ))
            Padding(padding: const EdgeInsets.only(bottom: 12), child: w),
        ],
      ),
    );
  }
}

class FollowUpsScreen extends ConsumerStatefulWidget {
  const FollowUpsScreen({super.key});

  @override
  ConsumerState<FollowUpsScreen> createState() => _FollowUpsState();
}

class _FollowUpsState extends ConsumerState<FollowUpsScreen> {
  bool _mine = false;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final v = ref.watch(followUpsDueProvider(_mine));
    return RefreshIndicator(
      onRefresh: () async => ref.invalidate(followUpsDueProvider(_mine)),
      child: ListView(
        padding: const EdgeInsets.fromLTRB(20, 16, 20, 96),
        children: [
          Text('Follow-ups', style: t.headlineSmall),
          const SizedBox(height: 4),
          Text(
            'Enquiries to follow up today, and any that are overdue.',
            style: t.bodyMedium?.copyWith(color: Edu.muted),
          ),
          const SizedBox(height: 12),
          Wrap(
            spacing: 8,
            children: [
              FilterChip(
                label: const Text('Mine only'),
                selected: _mine,
                onSelected: (s) => setState(() => _mine = s),
              ),
            ],
          ),
          const SizedBox(height: 16),
          for (final w in _enquiryList(
            v,
            () => ref.invalidate(followUpsDueProvider(_mine)),
            const EmptyView(
              icon: 'check',
              title: 'Nothing due',
              message: 'No follow-ups are due today and none are overdue.',
            ),
          ))
            Padding(padding: const EdgeInsets.only(bottom: 12), child: w),
        ],
      ),
    );
  }
}
