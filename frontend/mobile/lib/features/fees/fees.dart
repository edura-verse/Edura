import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../app/icons.dart';
import '../../app/theme.dart';
import '../../core/api.dart';
import '../../core/format.dart';
import '../../core/widgets.dart';
import '../auth/session.dart';

/// Fee vouchers, read-only, as the website's Fees page (frontend/web/app/(app)/fees): staff with
/// fees:read see every voucher with totals and each voucher's payments; students and guardians see
/// their own. Creating vouchers, collecting payments, adjustments and PDFs stay on the website.

typedef Json = Map<String, dynamic>;

List<Json> _rows(Object? v) => [
  if (v is List)
    for (final e in v)
      if (e is Map) Map<String, dynamic>.from(e),
];

/// FEE_STATUS in frontend/web/app/(app)/fees/shared.ts.
const _status = {
  'paid': ('Paid', Tone.ok),
  'partial': ('Part paid', Tone.warn),
  'unpaid': ('Unpaid', Tone.neutral),
  'overdue': ('Overdue', Tone.danger),
};
StatusPill _pill(Object? status) {
  final (label, tone) = _status[status] ?? ('$status', Tone.neutral);
  return StatusPill(label, tone: tone);
}

String _lateRule(Map l) => l['mode'] == 'once'
    ? '${pkr(l['amountMinor'])} once, if paid after the due date'
    : '${pkr(l['amountMinor'])} per ${l['mode']} late';

/// What a voucher is made of: its own amount, each extra charge, the late fee, other adjustments.
List<(String, num)> voucherLines(Json v) {
  final late = n(v['lateFeeChargedMinor']);
  final other = n(v['adjustmentsMinor']) - late;
  return [
    ('${v['title']}', n(v['baseMinor'])),
    for (final c in _rows(v['charges'])) ('${c['label']}', n(c['amountMinor'])),
    if (late != 0) ('Late fee', late),
    if (other != 0) ('Scholarships, discounts and adjustments', other),
  ];
}

final vouchersProvider = FutureProvider.autoDispose<List<Json>>((ref) async {
  final s = ref.watch(sessionProvider).value;
  if (s == null) return const [];
  final dio = ref.read(dioProvider);
  return _rows((await dio.get<Object?>(s.can('fees:read') ? '/fees/vouchers' : '/me/fees')).data);
});

final voucherProvider = FutureProvider.autoDispose.family<Json, String>(
  (ref, id) async => (await ref.read(dioProvider).get<Json>('/fees/vouchers/$id')).data!,
);

class FeesScreen extends ConsumerStatefulWidget {
  const FeesScreen({super.key});

  @override
  ConsumerState<FeesScreen> createState() => _FeesScreenState();
}

class _FeesScreenState extends ConsumerState<FeesScreen> {
  String _q = '';
  String _filter = 'all';

  @override
  Widget build(BuildContext context) {
    final s = ref.watch(sessionProvider).value;
    if (s == null) return const SizedBox();
    final staff = s.can('fees:read');
    return LoadedPage(
      value: ref.watch(vouchersProvider),
      reload: () => ref.invalidate(vouchersProvider),
      title: 'Fees',
      sub: staff ? 'Vouchers for your students, and the payments you have recorded.' : 'Fee vouchers and what is still due. Pay at the school or the bank and quote the voucher number; the school records the payment here.',
      content: (List<Json> rows) => staff ? _staff(rows) : _family(rows),
    );
  }

  List<Widget> _family(List<Json> rows) {
    if (rows.isEmpty) return const [Text('No fee vouchers yet.', style: TextStyle(color: Edu.muted))];
    final byStudent = <String, List<Json>>{};
    for (final v in rows) {
      (byStudent['${v['studentName'] ?? ''}'] ??= []).add(v);
    }
    return [
      for (final MapEntry(key: student, value: list) in byStudent.entries)
        SectionCard(
          title: student,
          child: DividedColumn(children: [for (final v in list) _FamilyVoucher(v)]),
        ),
    ];
  }

  List<Widget> _staff(List<Json> rows) {
    final billed = rows.fold<num>(0, (t, v) => t + n(v['amountMinor']));
    final paid = rows.fold<num>(0, (t, v) => t + n(v['paidMinor']));
    final overdue = rows.where((v) => v['status'] == 'overdue').length;
    final needle = _q.trim().toLowerCase();
    final shown = [
      for (final v in rows)
        if ((_filter == 'all' || v['status'] == _filter) &&
            '${v['voucherNo']} ${v['studentName']} ${v['title']}'.toLowerCase().contains(needle))
          v,
    ];
    return [
      CardGrid([
        StatCard(label: 'Billed', value: pkr(billed), note: plural(rows.length, 'voucher')),
        StatCard(label: 'Collected', value: pkr(paid), note: 'Payments recorded'),
        StatCard(
          label: 'Outstanding',
          value: pkr(billed - paid),
          note: overdue == 0 ? 'Nothing overdue' : '$overdue overdue',
        ),
      ]),
      TextField(
        decoration: const InputDecoration(
          hintText: 'Search by number, student or voucher',
          prefixIcon: Padding(padding: EdgeInsets.all(12), child: EduIcon('search', size: 18)),
        ),
        onChanged: (v) => setState(() => _q = v),
      ),
      Wrap(
        spacing: 8,
        runSpacing: 8,
        children: [
          for (final (key, label) in const [
            ('all', 'All'),
            ('unpaid', 'Unpaid'),
            ('partial', 'Part paid'),
            ('overdue', 'Overdue'),
            ('paid', 'Paid'),
          ])
            ChoiceChip(
              label: Text(label),
              selected: _filter == key,
              onSelected: (_) => setState(() => _filter = key),
            ),
        ],
      ),
      if (shown.isEmpty)
        Text(
          rows.isEmpty ? 'No fee vouchers yet.' : 'No vouchers match.',
          style: const TextStyle(color: Edu.muted),
        )
      else
        Card(
          child: DividedColumn(
            children: [
              for (final v in shown)
                ListTile(
                  title: Text('${v['studentName']}', style: const TextStyle(fontWeight: FontWeight.w500)),
                  subtitle: Text(
                    'No. ${v['voucherNo']} · ${v['title']} · Due ${fmtDate(v['dueOn'] as String?)}',
                  ),
                  trailing: Column(
                    mainAxisAlignment: MainAxisAlignment.center,
                    crossAxisAlignment: CrossAxisAlignment.end,
                    children: [
                      _pill(v['status']),
                      const SizedBox(height: 4),
                      Text(pkr(v['balanceMinor']), style: Theme.of(context).textTheme.bodySmall),
                    ],
                  ),
                  onTap: () => context.go('/fees/${v['id']}'),
                ),
            ],
          ),
        ),
    ];
  }
}

/// A student's or guardian's voucher: everything on one card (there is no detail page for families).
class _FamilyVoucher extends StatelessWidget {
  const _FamilyVoucher(this.v);
  final Json v;

  @override
  Widget build(BuildContext context) {
    final small = Theme.of(context).textTheme.bodySmall;
    final lines = voucherLines(v);
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 10),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Text('${v['title']}', style: const TextStyle(fontWeight: FontWeight.w500)),
              ),
              _pill(v['status']),
            ],
          ),
          Text('No. ${v['voucherNo']} · Due ${fmtDate(v['dueOn'] as String?)}', style: small),
          if (lines.length > 1)
            Text([for (final (label, amount) in lines) '$label ${pkr(amount)}'].join(' · '), style: small),
          if (v['lateFee'] is Map) Text('Late fee: ${_lateRule(v['lateFee'] as Map)}', style: small),
          const SizedBox(height: 4),
          Text(
            'Amount ${pkr(v['amountMinor'])} · Still due ${pkr(v['balanceMinor'])}',
            style: const TextStyle(fontWeight: FontWeight.w500),
          ),
        ],
      ),
    );
  }
}

const _method = {
  'cash': 'Cash',
  'bank_transfer': 'Bank transfer',
  'mobile_wallet': 'Mobile wallet',
  'cheque': 'Cheque',
  'other': 'Other',
};

/// One voucher for staff: what it is for and the payments received.
class VoucherScreen extends ConsumerWidget {
  const VoucherScreen(this.id, {super.key});
  final String id;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final v = ref.watch(voucherProvider(id));
    return LoadedPage(
      value: v,
      reload: () => ref.invalidate(voucherProvider(id)),
      title: '${v.value?['title'] ?? 'Voucher'}',
      sub: null,
      content: (Json v) {
        final st = v['student'] as Map?;
        final cls = [st?['className'], st?['sectionName']].whereType<String>().join(' · ');
        final payments = _rows(v['payments']);
        return [
          Text(
            [
              'Voucher ${v['voucherNo']}',
              '${v['studentName']}',
              if (cls.isNotEmpty) cls,
              if (st?['rollNo'] != null) 'Roll ${st!['rollNo']}',
              'Due ${fmtDate(v['dueOn'] as String?)}',
            ].join(' · '),
            style: const TextStyle(color: Edu.muted),
          ),
          Align(alignment: Alignment.centerLeft, child: _pill(v['status'])),
          CardGrid([
            StatCard(
              label: 'Amount',
              value: pkr(v['amountMinor']),
              note: n(v['adjustmentsMinor']) != 0 ? 'Was ${pkr(v['grossMinor'])}' : 'As issued',
            ),
            StatCard(label: 'Received', value: pkr(v['paidMinor']), note: plural(payments.length, 'payment')),
            StatCard(
              label: 'Still due',
              value: pkr(v['balanceMinor']),
              note: 'Due ${fmtDate(v['dueOn'] as String?)}',
            ),
          ]),
          SectionCard(
            title: 'What this voucher is for',
            subtitle: v['lateFee'] is Map
                ? 'Late fee: ${_lateRule(v['lateFee'] as Map)}, until paid in full.'
                : null,
            child: DividedColumn(
              children: [
                for (final (label, amount) in voucherLines(v))
                  InfoRow(title: label, trailing: Text(pkr(amount))),
                InfoRow(
                  title: 'Total',
                  trailing: Text(pkr(v['amountMinor']), style: const TextStyle(fontWeight: FontWeight.w600)),
                ),
              ],
            ),
          ),
          SectionCard(
            title: 'Payments received',
            child: payments.isEmpty
                ? const Text('No payments recorded yet.', style: TextStyle(color: Edu.muted))
                : DividedColumn(
                    children: [
                      for (final p in payments)
                        InfoRow(
                          title:
                              '${fmtDate(p['receivedOn'] as String?)} · ${_method[p['method']] ?? p['method']}',
                          subtitle: [
                            if (p['reference'] != null) 'Ref ${p['reference']}',
                            'Recorded by ${p['recordedBy']}',
                          ].join(' · '),
                          trailing: StatusPill(pkr(p['amountMinor']), tone: Tone.ok),
                        ),
                    ],
                  ),
          ),
        ];
      },
    );
  }
}
