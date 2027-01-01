import 'dart:math';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/icons.dart';
import '../../app/theme.dart';
import '../../core/api.dart';
import '../../core/format.dart';
import '../../core/hints.dart';
import '../../core/widgets.dart';
import '../auth/session.dart';
import 'fees.dart';

/// os-s2: receipts (payment history) and Pay online, as the website's Fees pages.
const _methodNames = {
  'cash': 'Cash',
  'bank_transfer': 'Bank transfer',
  'mobile_wallet': 'Mobile wallet',
  'cheque': 'Cheque',
  'online': 'Online',
  'other': 'Other',
};

List<Json> _list(Object? v) => [
  if (v is List)
    for (final e in v)
      if (e is Map) Map<String, dynamic>.from(e),
];

/// A random version-4 UUID: the key that makes one tap of Pay online one payment attempt.
String newIdempotencyKey() {
  final r = Random.secure();
  final b = List<int>.generate(16, (_) => r.nextInt(256));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  final h = b.map((x) => x.toRadixString(16).padLeft(2, '0')).join();
  return '${h.substring(0, 8)}-${h.substring(8, 12)}-${h.substring(12, 16)}-${h.substring(16, 20)}-${h.substring(20)}';
}

final receiptsProvider = FutureProvider.autoDispose<List<Json>>((ref) async {
  final s = ref.watch(sessionProvider).value;
  if (s == null) return const [];
  final path = s.can('fees:read') ? '/fees/receipts' : '/me/receipts';
  return _list((await ref.read(dioProvider).get<Object?>(path)).data);
});

/// Is Pay online on for this organization, and is it the test provider?
final payStatusProvider = FutureProvider.autoDispose<Json?>((ref) async {
  final s = ref.watch(sessionProvider).value;
  if (s == null || s.can('fees:read')) return null; // families only
  try {
    return (await ref.read(dioProvider).get<Json>('/me/payments/status')).data;
  } on DioException {
    return null; // offline or not offered: the button simply stays away
  }
});

/// Every payment received, newest first; tap one to download its PDF.
class ReceiptsScreen extends ConsumerWidget {
  const ReceiptsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final staff = ref.watch(sessionProvider).value?.can('fees:read') ?? false;
    return LoadedPage(
      value: ref.watch(receiptsProvider),
      reload: () => ref.invalidate(receiptsProvider),
      title: 'Receipts',
      sub: staff
          ? 'Every payment received, newest first.'
          : 'Your payment history. Download a receipt as a PDF.',
      content: (List<Json> rows) => [
        if (rows.isEmpty)
          const Text('No payments yet.', style: TextStyle(color: Edu.muted))
        else
          Card(
            child: DividedColumn(
              children: [
                for (final r in rows)
                  ListTile(
                    title: Text(
                      'Receipt no. ${r['receiptNo']} · ${pkr(r['totalMinor'])}',
                      style: const TextStyle(fontWeight: FontWeight.w500),
                    ),
                    subtitle: Text(
                      '${r['studentName']} · ${fmtDate(r['receivedOn'] as String?)} · '
                      '${_methodNames[r['method']] ?? r['method']}',
                    ),
                    trailing: Tooltip(
                      message: Hints.feesReceiptDownload,
                      child: IconButton(
                        onPressed: () => openPdf(
                          context,
                          ref,
                          staff ? '/fees/receipts/${r['receiptNo']}/pdf' : '/me/receipts/${r['receiptNo']}/pdf',
                          'receipt-${r['receiptNo']}.pdf',
                        ),
                        icon: const EduIcon('print', size: 20, color: Edu.primary),
                      ),
                    ),
                  ),
              ],
            ),
          ),
      ],
    );
  }
}

/// Starts an online payment for a voucher's balance. One key per button, so tapping twice is one attempt.
class PayOnlineButton extends ConsumerStatefulWidget {
  const PayOnlineButton({super.key, required this.voucher, required this.sandbox});
  final Json voucher;
  final bool sandbox;

  @override
  ConsumerState<PayOnlineButton> createState() => _PayOnlineButtonState();
}

class _PayOnlineButtonState extends ConsumerState<PayOnlineButton> {
  final _key = newIdempotencyKey();
  bool _busy = false;
  String? _error;

  Future<void> _start() async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final r = await ref
          .read(dioProvider)
          .post<Json>('/me/fees/${widget.voucher['id']}/pay-online', data: {'idempotencyKey': _key});
      if (!mounted) return;
      await showDialog<void>(context: context, builder: (_) => _CheckoutDialog(intent: r.data!));
      ref.invalidate(vouchersProvider);
      ref.invalidate(receiptsProvider);
    } on DioException catch (e) {
      if (mounted) setState(() => _error = friendlyError(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.start,
    children: [
      Tooltip(
        message: Hints.feesPayOnline,
        child: FilledButton.tonal(
          onPressed: _busy ? null : _start,
          child: Text(_busy ? 'Starting…' : (widget.sandbox ? 'Pay online (test)' : 'Pay online')),
        ),
      ),
      if (_error != null) Text(_error!, style: const TextStyle(color: Edu.danger)),
    ],
  );
}

/// The provider's page. The test provider is completed right here; a real provider's page is opened
/// in the phone's browser from the address shown (no in-app browser is bundled).
class _CheckoutDialog extends ConsumerStatefulWidget {
  const _CheckoutDialog({required this.intent});
  final Json intent;

  @override
  ConsumerState<_CheckoutDialog> createState() => _CheckoutDialogState();
}

class _CheckoutDialogState extends ConsumerState<_CheckoutDialog> {
  late Json _i = widget.intent;
  bool _busy = false;
  String? _error;

  Future<void> _settle(String outcome) async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final r = await ref
          .read(dioProvider)
          .post<Json>('/me/payments/${_i['id']}/sandbox', data: {'outcome': outcome});
      if (mounted) setState(() => _i = r.data!);
    } on DioException catch (e) {
      if (mounted) setState(() => _error = friendlyError(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final status = '${_i['status']}';
    final sandbox = _i['sandbox'] == true;
    return AlertDialog(
      title: Text('Pay ${pkr(_i['amountMinor'])}'),
      content: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          if (sandbox)
            const Text('Test mode: a test payment. No real money moves.', style: TextStyle(color: Edu.danger)),
          Text('Voucher ${_i['voucherNo']}'),
          if (status == 'succeeded')
            Text('Payment received. Receipt no. ${_i['receiptNo'] ?? ''}.')
          else if (status == 'failed')
            Text('The payment did not go through. Nothing was charged.')
          else if (!sandbox && _i['checkoutUrl'] != null)
            SelectableText('Open this address in your browser to pay:\n${_i['checkoutUrl']}'),
          if (_error != null) Text(_error!, style: const TextStyle(color: Edu.danger)),
        ],
      ),
      actions: [
        if (status == 'pending' && sandbox) ...[
          Tooltip(
            message: Hints.feesSandboxDecline,
            child: TextButton(onPressed: _busy ? null : () => _settle('fail'), child: const Text('Decline (test)')),
          ),
          Tooltip(
            message: Hints.feesSandboxPay,
            child: FilledButton(onPressed: _busy ? null : () => _settle('success'), child: const Text('Pay (test)')),
          ),
        ] else if (status == 'pending' && _i['checkoutUrl'] != null)
          Tooltip(
            message: Hints.feesSandboxCopyAddress,
            child: TextButton(
              onPressed: () => Clipboard.setData(ClipboardData(text: '${_i['checkoutUrl']}')),
              child: const Text('Copy address'),
            ),
          ),
        Tooltip(
          message: Hints.commonClose,
          child: TextButton(onPressed: () => Navigator.of(context).pop(), child: const Text('Close')),
        ),
      ],
    );
  }
}
