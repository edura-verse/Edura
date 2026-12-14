import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../app/icons.dart';
import '../../app/theme.dart';
import '../../core/api.dart';
import '../../core/format.dart';
import '../../core/widgets.dart';
import '../fees/fees.dart' show Json, openPdf;
import '../results/leaderboard.dart' show rowsOf;

// os-s4: a staff member's own payslips, as the website's My Payslips (frontend/web/app/(app)/payroll/my).
// The API only ever returns the signed-in person's own approved payslips. Running payroll and the
// approval of a run stay on the website (the approval itself is in the Approvals queue).

final payslipsProvider = FutureProvider.autoDispose<List<Json>>(
  (ref) async => rowsOf((await ref.read(dioProvider).get<Object?>('/me/payslips')).data),
);

final payslipProvider = FutureProvider.autoDispose.family<Json, String>(
  (ref, id) async => (await ref.read(dioProvider).get<Json>('/me/payslips/$id')).data!,
);

Future<void> openPayslip(BuildContext context, WidgetRef ref, String id, String period) =>
    openPdf(context, ref, '/me/payslips/$id/pdf', 'payslip-$period.pdf');

class MyPayslipsScreen extends ConsumerWidget {
  const MyPayslipsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) => LoadedPage(
    value: ref.watch(payslipsProvider),
    reload: () => ref.invalidate(payslipsProvider),
    title: 'My Payslips',
    sub: 'Your payslips appear here once the month’s payroll is approved.',
    content: (List<Json> slips) => [
      if (slips.isEmpty)
        const EmptyView(
          icon: 'fees',
          title: 'No payslips yet',
          message: 'Your payslip appears here once the month’s payroll is approved.',
        )
      else
        Card(
          child: DividedColumn(
            children: [
              for (final s in slips)
                ListTile(
                  title: Text(
                    '${s['periodLabel']}${s['kind'] == 'adjustment' ? ' (correction)' : ''}',
                    style: const TextStyle(fontWeight: FontWeight.w500),
                  ),
                  subtitle: Text(
                    '${s['campusName']} · ${s['paidOn'] == null ? 'Not paid yet' : 'Paid ${s['paidOn']}'}',
                  ),
                  trailing: Text(pkr(s['netMinor']), style: const TextStyle(fontWeight: FontWeight.w600)),
                  onTap: () => context.push('/payroll/my/${s['id']}'),
                ),
            ],
          ),
        ),
    ],
  );
}

class PayslipScreen extends ConsumerWidget {
  const PayslipScreen(this.id, {super.key});
  final String id;

  @override
  Widget build(BuildContext context, WidgetRef ref) => LoadedPage(
    value: ref.watch(payslipProvider(id)),
    reload: () => ref.invalidate(payslipProvider(id)),
    title: 'Payslip',
    sub: null,
    content: (Json s) {
      final lines = rowsOf(s['lines']);
      Widget part(String title, String kind, String none) {
        final rows = [
          for (final l in lines)
            if (l['kind'] == kind) l,
        ];
        return SectionCard(
          title: title,
          child: rows.isEmpty
              ? Text(none, style: const TextStyle(color: Edu.muted))
              : DividedColumn(
                  children: [
                    for (final l in rows)
                      InfoRow(
                        title: '${l['label']}',
                        subtitle: '${l['explanation']}',
                        trailing: Text(pkr(l['amountMinor'])),
                      ),
                  ],
                ),
        );
      }

      return [
        Text('${s['periodLabel']} · ${s['campusName']}', style: const TextStyle(color: Edu.muted)),
        FilledButton.icon(
          onPressed: () => openPayslip(context, ref, id, '${s['period']}'),
          icon: const EduIcon('print', size: 18, color: Colors.white),
          label: const Text('Open the PDF'),
        ),
        Row(
          children: [
            Expanded(
              child: StatCard(label: 'Gross pay', value: pkr(s['grossMinor']), note: 'Before deductions'),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: StatCard(label: 'Deductions', value: pkr(s['deductionsMinor']), note: 'Taken from pay'),
            ),
          ],
        ),
        StatCard(label: 'Net pay', value: pkr(s['netMinor']), note: 'What you receive'),
        part('Earnings', 'earning', 'No earnings.'),
        part('Deductions', 'deduction', 'No deductions this month.'),
        Text(
          s['paid'] is Map ? 'Paid on ${(s['paid'] as Map)['on']}.' : 'Not paid yet.',
          style: const TextStyle(color: Edu.muted),
        ),
      ];
    },
  );
}
