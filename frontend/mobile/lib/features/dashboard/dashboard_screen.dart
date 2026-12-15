import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../app/icons.dart';
import '../../app/theme.dart';
import '../../core/api.dart';
import '../../core/format.dart';
import '../../core/hints.dart';
import '../../core/widgets.dart';
import '../auth/session.dart';
import '../notifications/notifications.dart';
import 'dashboard_data.dart';
import 'role_homes.dart';

/// Home. People who may see the school overview (people:read) get the school office dashboard,
/// laid out after the Figma mobile screen; teachers, guardians and students get their own, in the
/// website's order (frontend/web/app/(app)/dashboard/page.tsx); anyone else a short home.
class DashboardScreen extends ConsumerWidget {
  const DashboardScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final s = ref.watch(sessionProvider).value;
    if (s == null) return const SizedBox();
    if (!s.can('people:read')) {
      if (s.roles.contains('teacher')) return TeacherHomeScreen(s);
      if (s.roles.contains('guardian')) return GuardianHomeScreen(s);
      if (s.roles.contains('student')) return StudentHomeScreen(s);
      return _PersonalHome(s);
    }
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
        Crumbs(d.institution, 'Office'),
        const SizedBox(height: 12),
        Text('A calmer day', style: t.displaySmall),
        const SizedBox(height: 6),
        Text(
          '${longDate(nowPk())} · Here’s how your organization is doing today.',
          style: t.bodyMedium?.copyWith(color: Edu.muted),
        ),
        if (s.can('people:manage')) ...[
          const SizedBox(height: 16),
          Align(
            alignment: Alignment.centerLeft,
            child: Tooltip(
              message: Hints.studentsEnrol,
              child: FilledButton.icon(
                onPressed: () => notInAppYet(context, 'Enrolling students'),
                icon: const EduIcon('plus', size: 18, color: Colors.white),
                label: const Text('Enrol new students'),
              ),
            ),
          ),
        ],
        if (d.pendingStudents > 0) ...[
          const SizedBox(height: 16),
          Callout('students', '${plural(d.pendingStudents, 'student')} waiting for payment approval.'),
        ],
        const SizedBox(height: 24),
        CardGrid([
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
          subtitle: 'Last 14 class days · Present students',
          child: d.attendanceTrend.length < 2
              ? const EmptyView(
                  icon: 'attendance',
                  title: 'No attendance taken yet',
                  message: 'The chart starts after two class days.',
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
                    for (final (id, name, students) in toMark.take(5))
                      // The button sits under the class, as in the Figma screen.
                      Padding(
                        padding: const EdgeInsets.only(bottom: 12),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            InfoRow(title: name, subtitle: plural(students, 'student')),
                            if (s.can('attendance:mark'))
                              Tooltip(
                                message: Hints.attendanceClassTake,
                                child: OutlinedButton(
                                  style: OutlinedButton.styleFrom(minimumSize: const Size(0, 36)),
                                  onPressed: () => context.go('/attendance/$id'),
                                  child: const Text('Take attendance'),
                                ),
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
                    message: 'Changes in your organization show here.',
                  )
                : DividedColumn(
                    children: [
                      for (final a in d.activity)
                        InfoRow(
                          // `text` is the readable sentence (it names who did it); older servers
                          // send only the action.
                          title: a['text'] as String? ?? actionLabel(a['action'] as String? ?? ''),
                          subtitle: a['text'] != null
                              ? ago(a['at'] as String? ?? '')
                              : '${a['actor'] ?? 'Edura'} · ${ago(a['at'] as String? ?? '')}',
                        ),
                    ],
                  ),
          ),
        ],
        const SizedBox(height: 20),
        Text([d.institution, ?d.period].join(' · '), style: t.bodySmall),
      ],
    );
  }
}

/// Home for staff without the school overview or a role dashboard (the website shows them their
/// menu as tiles): notifications and a way to the menu.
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
          Crumbs(s.institution, s.portal),
          const SizedBox(height: 12),
          Text('Welcome, ${s.firstName}', style: t.displaySmall),
          const SizedBox(height: 6),
          Text(longDate(nowPk()), style: t.bodyMedium?.copyWith(color: Edu.muted)),
          const SizedBox(height: 24),
          const _NotificationsPreview(),
          const SizedBox(height: 16),
          SectionCard(
            title: 'Everything you can open',
            subtitle: 'The menu lists every screen your role can use.',
            child: Align(
              alignment: Alignment.centerLeft,
              child: Tooltip(
                message: Hints.dashboardOpenMenu,
                child: OutlinedButton.icon(
                  onPressed: () => Scaffold.of(context).openEndDrawer(),
                  icon: const EduIcon('grid', size: 18, color: Edu.primary),
                  label: const Text('Open the menu'),
                ),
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
              message: 'Notices from your organization will show here.',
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
                Tooltip(
                  message: Hints.dashboardNotifications,
                  child: TextButton(
                    onPressed: () => context.go('/notifications'),
                    child: const Text('See all'),
                  ),
                ),
              ],
            ),
    );
  }
}

/// Shortcuts the person's permissions allow (the screens behind them come in later phases).
class _QuickActions extends StatelessWidget {
  const _QuickActions(this.s);
  final Session s;

  @override
  Widget build(BuildContext context) {
    final actions = [
      if (s.can('attendance:mark')) ('attendance', 'Take attendance', '/attendance'),
      if (s.can('fees:manage')) ('fees', 'Collect fee', '/collect-fee'),
      if (s.can('comms:send')) ('megaphone', 'Send a notice', null),
      ('chat', 'Messages', '/messages'),
    ];
    return SectionCard(
      title: 'Quick actions',
      child: CardGrid(gap: 10, [
        for (final (icon, label, route) in actions) _QuickAction(icon, label, route),
      ]),
    );
  }
}

class _QuickAction extends StatelessWidget {
  const _QuickAction(this.icon, this.label, this.route);
  final String icon;
  final String label;
  final String? route; // null: not in the app yet

  @override
  Widget build(BuildContext context) => Material(
    color: Edu.surface2,
    borderRadius: BorderRadius.circular(Edu.radius),
    child: InkWell(
      borderRadius: BorderRadius.circular(Edu.radius),
      onTap: () => route == null ? notInAppYet(context, label) : context.go(route!),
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
