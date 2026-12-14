import 'dart:io';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:open_filex/open_filex.dart';
import 'package:path_provider/path_provider.dart';

import '../../app/icons.dart';
import '../../app/theme.dart';
import '../../core/api.dart';
import '../../core/format.dart';
import '../../core/hints.dart';
import '../../core/widgets.dart';
import '../auth/session.dart';
import '../history/history.dart';
import 'receipts.dart'; // os-s2

/// Fee vouchers, read-only, as the website's Fees page (frontend/web/app/(app)/fees): staff with
/// fees:read see every voucher with totals and each voucher's payments; students and guardians see
/// their own; anyone can open a voucher's PDF; fees:manage collects payments at the counter (Collect
/// fee). Creating and deleting vouchers and adjustments stay on the website.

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

/// Saves a PDF in the app's own cache and opens it in the phone's PDF viewer. Answers what went
/// wrong, or null. Replaced in tests.
final pdfOpenerProvider = Provider<Future<String?> Function(List<int> bytes, String name)>(
  (ref) => (bytes, name) async {
    final file = File('${(await getTemporaryDirectory()).path}/$name');
    await file.writeAsBytes(bytes, flush: true);
    final r = await OpenFilex.open(file.path, type: name.endsWith('.pdf') ? 'application/pdf' : null); // os-s3: HR documents can be pictures
    return switch (r.type) {
      ResultType.done => null,
      ResultType.noAppToOpen => 'No app on this phone can open PDFs. Install a PDF viewer and try again.',
      _ => 'The PDF could not be opened.',
    };
  },
);

/// Downloads a voucher PDF (the same file the website downloads) and opens it.
Future<void> openVoucherPdf(BuildContext context, WidgetRef ref, String path, Object? voucherNo) =>
    openPdf(context, ref, path, 'voucher-$voucherNo.pdf');

/// Downloads a PDF from the API (a POST when [data] is given) and opens it on the phone.
Future<void> openPdf(BuildContext context, WidgetRef ref, String path, String name, {Object? data}) async {
  final messenger = ScaffoldMessenger.of(context);
  void say(String text) => messenger
    ..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(content: Text(text)));
  say('Getting the PDF…');
  try {
    final dio = ref.read(dioProvider);
    final bytes = Options(responseType: ResponseType.bytes);
    final r = await (data == null
        ? dio.get<List<int>>(path, options: bytes)
        : dio.post<List<int>>(path, data: data, options: bytes));
    final problem = await ref.read(pdfOpenerProvider)(r.data!, name);
    problem == null ? messenger.hideCurrentSnackBar() : say(problem);
  } catch (e) {
    say(friendlyError(e));
  }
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
      sub: staff ? 'Vouchers for your students, and the payments you have recorded.' : 'Fee vouchers and what is still due. Pay online if your organization offers it, or at the office or the bank and quote the voucher number; the organization records the payment here.',
      content: (List<Json> rows) => staff ? _staff(rows) : _family(rows),
    );
  }

  List<Widget> _family(List<Json> rows) {
    final receiptsLink = Tooltip(
      message: Hints.feesReceiptsOpen,
      child: TextButton(
        onPressed: () => context.go('/fees/receipts'),
        child: const Text('Receipts and payment history'),
      ),
    ); // os-s2
    if (rows.isEmpty) return [const Text('No fee vouchers yet.', style: TextStyle(color: Edu.muted)), receiptsLink];
    final byStudent = <String, List<Json>>{};
    for (final v in rows) {
      (byStudent['${v['studentName'] ?? ''}'] ??= []).add(v);
    }
    return [
      receiptsLink,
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
      Tooltip(
        message: Hints.feesReceiptsOpen,
        child: TextButton(onPressed: () => context.go('/fees/receipts'), child: const Text('Receipts')),
      ), // os-s2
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
class _FamilyVoucher extends ConsumerWidget {
  const _FamilyVoucher(this.v);
  final Json v;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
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
          Tooltip(
            message: Hints.feesDownload,
            child: TextButton.icon(
              style: TextButton.styleFrom(padding: EdgeInsets.zero, minimumSize: const Size(0, 36)),
              onPressed: () => openVoucherPdf(context, ref, '/me/fees/${v['id']}/pdf', v['voucherNo']),
              icon: const EduIcon('print', size: 16, color: Edu.primary),
              label: const Text('Download PDF'),
            ),
          ),
          if (ref.watch(payStatusProvider).value case final pay? when pay['available'] == true && n(v['balanceMinor']) > 0 && v['isSplit'] != true)
            PayOnlineButton(voucher: v, sandbox: pay['sandbox'] == true), // os-s2
        ],
      ),
    );
  }
}

const _methods = {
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
    final history = ref.watch(sessionProvider).value?.can('audit:read') ?? false;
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
          Wrap(
            alignment: WrapAlignment.spaceBetween,
            crossAxisAlignment: WrapCrossAlignment.center,
            spacing: 12,
            runSpacing: 8,
            children: [
              _pill(v['status']),
              Tooltip(
                message: Hints.feesDownload,
                child: OutlinedButton.icon(
                  style: OutlinedButton.styleFrom(minimumSize: const Size(0, 36)),
                  onPressed: () =>
                      openVoucherPdf(context, ref, '/fees/vouchers/${v['id']}/pdf', v['voucherNo']),
                  icon: const EduIcon('print', size: 16, color: Edu.primary),
                  label: const Text('Download PDF'),
                ),
              ),
            ],
          ),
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
                              '${fmtDate(p['receivedOn'] as String?)} · ${_methods[p['method']] ?? p['method']}',
                          subtitle: [
                            if (p['reference'] != null) 'Ref ${p['reference']}',
                            'Recorded by ${p['recordedBy']}',
                          ].join(' · '),
                          trailing: StatusPill(pkr(p['amountMinor']), tone: Tone.ok),
                        ),
                    ],
                  ),
          ),
          if (history) HistoryList(type: 'fee_voucher', id: id),
        ];
      },
    );
  }
}

/// The counter, as the website's Collect fee (frontend/web/app/(app)/finance/collect): type the number
/// on the family's voucher, check it, record what they paid. A record cannot be edited later, so the
/// app asks once more before saving.
class CollectFeeScreen extends ConsumerStatefulWidget {
  const CollectFeeScreen({super.key});

  @override
  ConsumerState<CollectFeeScreen> createState() => _CollectFeeState();
}

class _CollectFeeState extends ConsumerState<CollectFeeScreen> {
  final _no = TextEditingController();
  final _amount = TextEditingController();
  final _reference = TextEditingController();
  String _method = 'cash';
  String _date = isoDay(nowPk());
  Json? _v;
  String? _error; // finding the voucher
  String? _payError; // recording the payment
  bool _busy = false;

  @override
  void dispose() {
    _no.dispose();
    _amount.dispose();
    _reference.dispose();
    super.dispose();
  }

  Future<void> _find() async {
    final no = _no.text.trim();
    if (!RegExp(r'^\d{1,10}$').hasMatch(no)) {
      setState(() => _error = 'Type the voucher number: digits only.');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
      _payError = null;
    });
    final v = await softGet(ref.read(dioProvider), '/fees/vouchers/by-number/$no').catchError((Object e) {
      setState(() => _error = friendlyError(e));
      return null;
    });
    if (!mounted) return;
    setState(() {
      _busy = false;
      _v = v is Map ? Map<String, dynamic>.from(v) : null;
      if (_v == null) {
        _error ??= 'No voucher with number $no. Check the number on the family’s copy.';
      } else {
        final due = n(_v!['balanceMinor']);
        _amount.text = (due / 100).floor().toString();
        _date = isoDay(nowPk());
      }
    });
  }

  Future<void> _pay() async {
    final v = _v!;
    final due = n(v['balanceMinor']);
    final rupees = int.tryParse(_amount.text.trim());
    if (rupees == null || rupees < 1) {
      setState(() => _payError = 'Enter the amount received, in whole rupees.');
      return;
    }
    if (rupees * 100 > due) {
      setState(() => _payError = 'That is more than the ${pkr(due)} still due.');
      return;
    }
    if (!await confirm(
      context,
      title: 'Record ${pkr(rupees * 100)}?',
      message:
          'From ${v['studentName']} for voucher ${v['voucherNo']}, ${_method == 'cash' ? 'in cash' : 'by ${_methods[_method]!.toLowerCase()}'}, received ${fmtDate(_date)}. Payment records cannot be edited later.',
      action: 'Record payment',
    )) {
      return;
    }
    setState(() {
      _busy = true;
      _payError = null;
    });
    try {
      await ref
          .read(dioProvider)
          .post<void>(
            '/fees/vouchers/${v['id']}/payments',
            data: {
              'amountPkr': rupees,
              'receivedOn': _date,
              'method': _method,
              if (_reference.text.trim().isNotEmpty) 'reference': _reference.text.trim(),
            },
          );
      if (!mounted) return;
      ScaffoldMessenger.of(context)
        ..hideCurrentSnackBar()
        ..showSnackBar(SnackBar(content: Text('${pkr(rupees * 100)} recorded.')));
      _reference.clear();
      ref.invalidate(vouchersProvider);
      await _find(); // the voucher as it stands now
    } on DioException catch (e) {
      if (mounted) {
        setState(
          () => _payError = errorCode(e) == 'FEE_OVERPAYMENT'
              ? 'That is more than the ${pkr(due)} still due.'
              : friendlyError(e),
        );
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final v = _v;
    return ListView(
      padding: const EdgeInsets.fromLTRB(20, 16, 20, 96),
      children: [
        Text('Collect fee', style: t.headlineSmall),
        const SizedBox(height: 4),
        Text(
          'Type the number printed on the family’s voucher, then record what they paid.',
          style: t.bodyMedium?.copyWith(color: Edu.muted),
        ),
        const SizedBox(height: 16),
        Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Expanded(
              child: TextField(
                controller: _no,
                keyboardType: TextInputType.number,
                inputFormatters: [
                  FilteringTextInputFormatter.digitsOnly,
                  LengthLimitingTextInputFormatter(10),
                ],
                textInputAction: TextInputAction.search,
                onSubmitted: (_) => _find(),
                decoration: const InputDecoration(labelText: 'Voucher number', hintText: 'e.g. 100245'),
              ),
            ),
            const SizedBox(width: 10),
            Tooltip(
              message: Hints.feesCollectFind,
              child: FilledButton(onPressed: _busy ? null : _find, child: const Text('Find')),
            ),
          ],
        ),
        if (_error != null) ...[
          const SizedBox(height: 12),
          Text(_error!, style: const TextStyle(color: Edu.danger)),
        ],
        if (v != null) ...[
          const SizedBox(height: 16),
          SectionCard(
            title: 'Voucher ${v['voucherNo']} · ${v['title']}',
            subtitle: _who(v),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Align(alignment: Alignment.centerLeft, child: _pill(v['status'])),
                DividedColumn(
                  children: [
                    for (final (label, amount) in voucherLines(v))
                      InfoRow(title: label, trailing: Text(pkr(amount))),
                    InfoRow(title: 'Received so far', trailing: Text(pkr(v['paidMinor']))),
                    InfoRow(
                      title: 'Still due',
                      trailing: Text(
                        pkr(v['balanceMinor']),
                        style: const TextStyle(fontWeight: FontWeight.w600),
                      ),
                    ),
                  ],
                ),
                Align(
                  alignment: Alignment.centerLeft,
                  child: Wrap(
                    children: [
                      Tooltip(
                        message: Hints.feesCollectOpen,
                        child: TextButton(
                          onPressed: () => context.go('/fees/${v['id']}'),
                          child: const Text('Open voucher'),
                        ),
                      ),
                      if (v['studentUserId'] != null &&
                          (ref.watch(sessionProvider).value?.can('people:read') ?? false))
                        Tooltip(
                          message: Hints.studentsOpen,
                          child: TextButton(
                            onPressed: () => context.push('/students/${v['studentUserId']}'),
                            child: const Text('Open student'),
                          ),
                        ),
                    ],
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 16),
          if (n(v['balanceMinor']) > 0)
            SectionCard(
              title: 'Record a payment',
              subtitle: 'Record money you have received from the family. Records cannot be edited later, so check the amount.',
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  TextField(
                    controller: _amount,
                    keyboardType: TextInputType.number,
                    inputFormatters: [FilteringTextInputFormatter.digitsOnly],
                    decoration: const InputDecoration(labelText: 'Amount received (PKR)'),
                  ),
                  const SizedBox(height: 12),
                  InputDecorator(
                    decoration: const InputDecoration(labelText: 'Date received'),
                    child: Row(
                      children: [
                        Expanded(child: Text(fmtDate(_date))),
                        Tooltip(
                          message: Hints.commonChangeDate,
                          child: TextButton(
                            onPressed: () async {
                              final today = DateTime.parse(isoDay(nowPk()));
                              final picked = await showDatePicker(
                                context: context,
                                initialDate: DateTime.parse(_date),
                                firstDate: today.subtract(const Duration(days: 366)),
                                lastDate: today,
                              );
                              if (picked != null) setState(() => _date = isoDay(picked));
                            },
                            child: const Text('Change'),
                          ),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 12),
                  DropdownButtonFormField<String>(
                    initialValue: _method,
                    decoration: const InputDecoration(labelText: 'Method'),
                    items: [
                      for (final MapEntry(:key, :value) in _methods.entries)
                        DropdownMenuItem(value: key, child: Text(value)),
                    ],
                    onChanged: (m) => setState(() => _method = m ?? 'cash'),
                  ),
                  const SizedBox(height: 12),
                  TextField(
                    controller: _reference,
                    maxLength: 80,
                    decoration: const InputDecoration(
                      labelText: 'Reference (optional)',
                      helperText: 'Receipt or transaction number',
                    ),
                  ),
                  if (_payError != null) ...[
                    Text(_payError!, style: const TextStyle(color: Edu.danger)),
                    const SizedBox(height: 8),
                  ],
                  const SizedBox(height: 8),
                  Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Flexible(
                        child: Tooltip(
                          message: Hints.feesPaymentRecord,
                          child: FilledButton(
                            onPressed: _busy ? null : _pay,
                            child: Text(_busy ? 'Saving…' : 'Record payment'),
                          ),
                        ),
                      ),
                      InfoHint(Hints.feesPaymentRecord),
                    ],
                  ),
                ],
              ),
            )
          else
            const Callout('check', 'This voucher is paid in full.'),
          if (_rows(v['payments']).isNotEmpty) ...[
            const SizedBox(height: 16),
            SectionCard(
              title: 'Payments on this voucher',
              child: DividedColumn(
                children: [
                  for (final p in _rows(v['payments']))
                    InfoRow(
                      title: fmtDate(p['receivedOn'] as String?),
                      subtitle: _methods[p['method']] ?? '${p['method'] ?? ''}',
                      trailing: StatusPill(pkr(p['amountMinor']), tone: Tone.ok),
                    ),
                ],
              ),
            ),
          ],
        ],
      ],
    );
  }
}

String _who(Json v) {
  final st = v['student'] as Map?;
  final cls = [st?['className'], st?['sectionName']].whereType<String>().join(' · ');
  return [
    '${v['studentName']}',
    if (cls.isNotEmpty) cls,
    if (st?['rollNo'] != null) 'Roll ${st!['rollNo']}',
    'Due ${fmtDate(v['dueOn'] as String?)}',
  ].join(' · ');
}
