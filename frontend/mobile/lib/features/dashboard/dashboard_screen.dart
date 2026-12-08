import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../app/icons.dart';
import '../../app/theme.dart';
import '../../core/api.dart';
import '../../core/format.dart';
import '../../core/widgets.dart';
import '../auth/session.dart';
import '../notifications/notifications.dart';
import 'dashboard_data.dart';

/// Home. People who may see the school overview (people:read) get the school office dashboard,
/// laid out after the Figma mobile screen; everyone else gets a short home of their own.
class DashboardScreen extends ConsumerWidget {
  const DashboardScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final s = ref.watch(sessionProvider).value;
    if (s == null) return const SizedBox();
    if (!s.can('people:read')) return _PersonalHome(s);
    return switch (ref.watch(dashboardProvider)) {
      AsyncData(value: final d?) => RefreshIndicator(
        onRefresh: () =>
            Future.wait([ref.refresh(dashboardProvider.future), ref.refresh(notificationsProvider.future)]),
        child: _SchoolOffice(s, d),
      ),
      AsyncError(:final error) => ErrorView(
        message: friendlyError(error),
        onRetry: () => ref.invalidate(dashboardProvider),
      ),
      _ => const LoadingView(),
    };
  }
}

class _SchoolOffice extends StatelessWidget {
  const _SchoolOffice(this.s, this.d);
  final Session s;
  final DashboardData d;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final toMark = d.toMark;
    final lastMonth = d.feesByMonth.length >= 2 ? d.feesByMonth[d.feesByMonth.length - 2] : null;
    const gap = SizedBox(height: 16);
    return ListView(
      padding: const EdgeInsets.fromLTRB(20, 16, 20, 96), // room for the Rahbar button
      children: [
        _Crumbs(d.institution, 'School office'),
        const SizedBox(height: 12),
        Text('A calmer school day', style: t.displaySmall),
        const SizedBox(height: 6),
        Text(
          '${longDate(DateTime.now())} · Here’s how your school is doing today.',
          style: t.bodyMedium?.copyWith(color: Edu.muted),
        ),
        if (s.can('people:manage')) ...[
          const SizedBox(height: 16),
          Align(
            alignment: Alignment.centerLeft,
            child: FilledButton.icon(
              onPressed: () => notInAppYet(context, 'Enrolling students'),
              icon: const EduIcon('plus', size: 18, color: Colors.white),
              label: const Text('Enrol new students'),
            ),
          ),
        ],
        if (d.pendingStudents > 0) ...[
          const SizedBox(height: 16),
          _Notice('students', '${plural(d.pendingStudents, 'student')} waiting for payment approval.'),
        ],
        const SizedBox(height: 24),
        _Grid([
          StatCard(
            label: 'Active students',
            value: '${d.activeStudents}',
            note: '${plural(d.classes, 'class', 'classes')} · ${d.staff} staff',
          ),
          StatCard(
            label: 'Today’s attendance',
            value: d.attendancePercent == null ? 'Not taken' : '${d.attendancePercent}%',
            note: '${d.present} of ${d.marked} marked',
          ),
          StatCard(
            label: 'Collected this month',
            value: pkr(d.collectedMinor),
            note: lastMonth == null
                ? 'This month so far'
                : '${pkr(lastMonth.$2)} in ${monthName(lastMonth.$1, long: true)}',
          ),
          StatCard(
            label: 'Outstanding fees',
            value: pkr(d.outstandingMinor),
            note: '${plural(d.vouchers('overdue'), 'voucher')} to follow up',
          ),
        ]),
        gap,
        _QuickActions(s),
        gap,
        SectionCard(
          title: 'Attendance over time',
          subtitle: 'Last 14 school days · Present students',
          child: d.attendanceTrend.length < 2
              ? const EmptyView(
                  icon: 'attendance',
                  title: 'No attendance taken yet',
                  message: 'The chart starts after two school days.',
                )
              : _AttendanceChart(d.attendanceTrend),
        ),
        gap,
        SectionCard(
          title: 'Still to mark today',
          subtitle: !d.hasClasses
              ? null
              : toMark.isEmpty
              ? 'Every class has been marked today'
              : '${plural(toMark.length, 'class', 'classes')} need a little attention',
          child: !d.hasClasses
              ? const EmptyView(
                  icon: 'building',
                  title: 'No classes yet',
                  message: 'Create classes on the Edura website.',
                )
              : DividedColumn(
                  children: [
                    for (final (name, students) in toMark.take(5))
                      // The button sits under the class, as in the Figma screen.
                      Padding(
                        padding: const EdgeInsets.only(bottom: 12),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            InfoRow(title: name, subtitle: plural(students, 'student')),
                            if (s.can('attendance:mark'))
                              OutlinedButton(
                                style: OutlinedButton.styleFrom(minimumSize: const Size(0, 36)),
                                onPressed: () => notInAppYet(context, 'Taking attendance'),
                                child: const Text('Take attendance'),
                              ),
                          ],
                        ),
                      ),
                    if (toMark.length > 5) InfoRow(title: 'and ${toMark.length - 5} more'),
                  ],
                ),
        ),
        gap,
        SectionCard(
          title: 'Fees collected',
          subtitle: 'PKR · Last 6 months',
          child: d.feesByMonth.every((m) => m.$2 == 0)
              ? const EmptyView(
                  icon: 'fees',
                  title: 'No payments yet',
                  message: 'No payments recorded in the last six months.',
                )
              : _FeeBars(d.feesByMonth),
        ),
        gap,
        SectionCard(
          title: 'Vouchers at a glance',
          subtitle: d.today.length >= 7 ? monthName(d.today.substring(0, 7), long: true) : null,
          child: d.totalVouchers == 0
              ? const EmptyView(
                  icon: 'fees',
                  title: 'No vouchers yet',
                  message: 'No fee vouchers issued yet.',
                )
              : DividedColumn(
                  children: [
                    for (final (k, label, tone) in const [
                      ('paid', 'Paid', Tone.ok),
                      ('partial', 'Part paid', Tone.warn),
                      ('unpaid', 'Not yet due', Tone.info),
                      ('overdue', 'Overdue', Tone.danger),
                    ])
                      InfoRow(
                        title: label,
                        trailing: StatusPill('${d.vouchers(k)}', tone: tone),
                      ),
                  ],
                ),
        ),
        gap,
        SectionCard(
          title: 'Recent payments',
          child: d.recentPayments.isEmpty
              ? const EmptyView(icon: 'fees', title: 'No payments yet', message: 'No payments recorded yet.')
              : DividedColumn(
                  children: [
                    for (final (student, detail, minor) in d.recentPayments)
                      InfoRow(
                        title: student,
                        subtitle: detail,
                        trailing: StatusPill(pkr(minor), tone: Tone.ok),
                      ),
                  ],
                ),
        ),
        gap,
        const _NotificationsPreview(),
        if (s.can('audit:read')) ...[
          gap,
          SectionCard(
            title: 'Recent activity',
            subtitle: 'Every change has a record.',
            child: d.activity.isEmpty
                ? const EmptyView(
                    icon: 'clipboard',
                    title: 'Nothing recorded yet',
                    message: 'Changes in your school show here.',
                  )
                : DividedColumn(
                    children: [
                      for (final a in d.activity)
                        InfoRow(
                          title: actionLabel(a['action'] as String? ?? ''),
                          subtitle: '${a['actor'] ?? 'Edura'} · ${ago(a['at'] as String? ?? '')}',
                        ),
                    ],
                  ),
          ),
        ],
        const SizedBox(height: 20),
        Text(
          [d.institution, if (d.sessionName != null) 'Session ${d.sessionName}'].join(' · '),
          style: t.bodySmall,
        ),
      ],
    );
  }
}

/// Home for teachers, students, guardians and staff without the school overview. Their own
/// dashboards come to the app next; until then, notifications and a way to the rest.
class _PersonalHome extends ConsumerWidget {
  const _PersonalHome(this.s);
  final Session s;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = Theme.of(context).textTheme;
    return RefreshIndicator(
      onRefresh: () => ref.refresh(notificationsProvider.future),
      child: ListView(
        padding: const EdgeInsets.fromLTRB(20, 16, 20, 96),
        children: [
          _Crumbs(s.institution, s.portal),
          const SizedBox(height: 12),
          Text('Welcome, ${s.firstName}', style: t.displaySmall),
          const SizedBox(height: 6),
          Text(longDate(DateTime.now()), style: t.bodyMedium?.copyWith(color: Edu.muted)),
          const SizedBox(height: 24),
          const _NotificationsPreview(),
          const SizedBox(height: 16),
          SectionCard(
            title: 'Your ${s.portal.toLowerCase()} dashboard is coming',
            subtitle: 'Until then, Menu shows everything you can open on the Edura website.',
            child: Align(
              alignment: Alignment.centerLeft,
              child: OutlinedButton.icon(
                onPressed: () => Scaffold.of(context).openEndDrawer(),
                icon: const EduIcon('grid', size: 18, color: Edu.primary),
                label: const Text('Open the menu'),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _NotificationsPreview extends ConsumerWidget {
  const _NotificationsPreview();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final list = ref.watch(notificationsProvider).value ?? const <Notice>[];
    return SectionCard(
      title: 'Notifications',
      subtitle: list.isEmpty ? null : '${unreadCount(list)} unread',
      child: list.isEmpty
          ? const EmptyView(
              icon: 'bell',
              title: 'No notifications yet',
              message: 'Notices from your school will show here.',
            )
          : Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                DividedColumn(
                  children: [
                    for (final x in list.take(3))
                      InfoRow(
                        title: x.title,
                        subtitle: ago(x.at),
                        trailing: x.read ? null : const StatusPill('New', tone: Tone.info),
                      ),
                  ],
                ),
                const SizedBox(height: 8),
                TextButton(onPressed: () => context.go('/notifications'), child: const Text('See all')),
              ],
            ),
    );
  }
}

class _Crumbs extends StatelessWidget {
  const _Crumbs(this.school, this.where);
  final String school, where;

  @override
  Widget build(BuildContext context) => Row(
    children: [
      const EduIcon('book', size: 16, color: Edu.muted),
      const SizedBox(width: 8),
      Flexible(child: Text('$school  /  $where', style: Theme.of(context).textTheme.bodySmall)),
    ],
  );
}

class _Notice extends StatelessWidget {
  const _Notice(this.icon, this.text);
  final String icon, text;

  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.all(12),
    decoration: BoxDecoration(
      color: Edu.warnBg,
      border: Border.all(color: Edu.warnBorder),
      borderRadius: BorderRadius.circular(Edu.radius),
    ),
    child: Row(
      children: [
        EduIcon(icon, size: 18, color: Edu.warn),
        const SizedBox(width: 10),
        Expanded(
          child: Text(text, style: const TextStyle(color: Edu.warn)),
        ),
      ],
    ),
  );
}

/// Shortcuts the person's permissions allow (the screens behind them come in later phases).
class _QuickActions extends StatelessWidget {
  const _QuickActions(this.s);
  final Session s;

  @override
  Widget build(BuildContext context) {
    final actions = [
      if (s.can('attendance:mark')) ('attendance', 'Take attendance'),
      if (s.can('fees:manage')) ('fees', 'Collect fee'),
      if (s.can('comms:send')) ('megaphone', 'Send a notice'),
      ('chat', 'Messages'),
    ];
    return SectionCard(
      title: 'Quick actions',
      child: _Grid(gap: 10, [for (final (icon, label) in actions) _QuickAction(icon, label)]),
    );
  }
}

/// Two equal-height columns, as the Figma mobile screens lay out their cards.
class _Grid extends StatelessWidget {
  const _Grid(this.children, {this.gap = 12});
  final List<Widget> children;
  final double gap;

  @override
  Widget build(BuildContext context) => Column(
    children: [
      for (var i = 0; i < children.length; i += 2) ...[
        if (i > 0) SizedBox(height: gap),
        IntrinsicHeight(
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Expanded(child: children[i]),
              SizedBox(width: gap),
              Expanded(child: i + 1 < children.length ? children[i + 1] : const SizedBox()),
            ],
          ),
        ),
      ],
    ],
  );
}

class _QuickAction extends StatelessWidget {
  const _QuickAction(this.icon, this.label);
  final String icon;
  final String label;

  @override
  Widget build(BuildContext context) => Material(
    color: Edu.surface2,
    borderRadius: BorderRadius.circular(Edu.radius),
    child: InkWell(
      borderRadius: BorderRadius.circular(Edu.radius),
      onTap: () => notInAppYet(context, label),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 14),
        child: Row(
          children: [
            EduIcon(icon, color: Edu.primary),
            const SizedBox(width: 10),
            Flexible(
              child: Text(label, style: const TextStyle(fontWeight: FontWeight.w500)),
            ),
          ],
        ),
      ),
    ),
  );
}

/// Daily attendance as a line, from 85% (or lower when a day was lower) to 100%.
class _AttendanceChart extends StatelessWidget {
  const _AttendanceChart(this.points);
  final List<(String, num)> points;

  @override
  Widget build(BuildContext context) => Semantics(
    label:
        'Attendance from ${points.first.$2}% on ${points.first.$1} to ${points.last.$2}% on ${points.last.$1}',
    child: SizedBox(
      height: 170,
      child: CustomPaint(size: Size.infinite, painter: _LinePainter(points)),
    ),
  );
}

class _LinePainter extends CustomPainter {
  _LinePainter(this.points)
    : _min = (points.map((p) => p.$2).fold<num>(85, (m, v) => v < m ? v : m) ~/ 5 * 5).toDouble();
  final List<(String, num)> points;
  final double _min;
  static const _max = 100.0, _left = 38.0, _bottom = 22.0;
  static const _label = TextStyle(fontFamily: 'Inter', fontSize: 11, color: Edu.muted);

  void _text(Canvas canvas, String s, Offset at, {bool centre = false}) {
    final tp = TextPainter(
      text: TextSpan(text: s, style: _label),
      textDirection: TextDirection.ltr,
    )..layout();
    tp.paint(canvas, at - Offset(centre ? tp.width / 2 : 0, tp.height / 2));
  }

  @override
  void paint(Canvas canvas, Size size) {
    final h = size.height - _bottom;
    final w = size.width - _left;
    final span = _max - _min == 0 ? 1.0 : _max - _min;
    double y(num v) => h - (v.clamp(_min, _max) - _min) / span * h;
    double x(int i) => _left + i * w / (points.length - 1);

    final grid = Paint()
      ..color = Edu.border
      ..strokeWidth = 1;
    final step = span > 30 ? 25.0 : 5.0;
    for (var v = _min; v <= _max; v += step) {
      canvas.drawLine(Offset(_left, y(v)), Offset(size.width, y(v)), grid);
      _text(canvas, '${v.toInt()}%', Offset(0, y(v)));
    }
    for (var i = 0; i < points.length; i += 4) {
      _text(
        canvas,
        points[i].$1,
        Offset(x(i).clamp(_left + 16, size.width - 16), size.height - 8),
        centre: true,
      );
    }
    final line = Path()..moveTo(x(0), y(points[0].$2));
    for (var i = 1; i < points.length; i++) {
      line.lineTo(x(i), y(points[i].$2));
    }
    canvas.drawPath(
      line,
      Paint()
        ..color = Edu.primary
        ..style = PaintingStyle.stroke
        ..strokeWidth = 2
        ..strokeJoin = StrokeJoin.round
        ..strokeCap = StrokeCap.round,
    );
  }

  @override
  bool shouldRepaint(_LinePainter old) => old.points != points;
}

/// Monthly collections as bars; the latest month in full green, as in the Figma screen.
class _FeeBars extends StatelessWidget {
  const _FeeBars(this.months);
  final List<(String, num)> months;

  @override
  Widget build(BuildContext context) {
    final top = months.fold<num>(1, (m, e) => e.$2 > m ? e.$2 : m);
    return SizedBox(
      height: 170,
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.end,
        children: [
          for (var i = 0; i < months.length; i++)
            Expanded(
              child: Semantics(
                label: '${monthName(months[i].$1, long: true)}: ${pkr(months[i].$2)}',
                child: Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 6),
                  child: Column(
                    mainAxisAlignment: MainAxisAlignment.end,
                    children: [
                      Flexible(
                        child: FractionallySizedBox(
                          heightFactor: (months[i].$2 / top).clamp(0.02, 1.0).toDouble(),
                          child: Container(
                            decoration: BoxDecoration(
                              color: i == months.length - 1 ? Edu.primary : const Color(0xFFC4D6CA),
                              borderRadius: const BorderRadius.vertical(top: Radius.circular(3)),
                            ),
                          ),
                        ),
                      ),
                      const SizedBox(height: 8),
                      Text(monthName(months[i].$1), style: const TextStyle(fontSize: 11, color: Edu.muted)),
                    ],
                  ),
                ),
              ),
            ),
        ],
      ),
    );
  }
}
