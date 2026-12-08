import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/icons.dart';
import '../../app/theme.dart';
import '../../core/format.dart';
import '../../core/shell.dart';
import '../../core/widgets.dart';
import '../auth/session.dart';
import 'dashboard_data.dart';

/// The school office dashboard, after the Figma "02 School office dashboard" mobile screen.
class DashboardScreen extends ConsumerWidget {
  const DashboardScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final data = ref.watch(dashboardProvider);
    return AppShell(
      body: switch (data) {
        AsyncData(:final value) => RefreshIndicator(
          onRefresh: () => ref.refresh(dashboardProvider.future),
          child: _Dashboard(value),
        ),
        AsyncError() => ErrorView(
          message: 'The dashboard could not be loaded. Check your connection and try again.',
          onRetry: () => ref.invalidate(dashboardProvider),
        ),
        _ => const LoadingView(),
      },
    );
  }
}

class _Dashboard extends ConsumerWidget {
  const _Dashboard(this.d);
  final DashboardData d;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = Theme.of(context).textTheme;
    final session = ref.watch(sessionProvider);
    const gap = SizedBox(height: 16);
    return ListView(
      padding: const EdgeInsets.fromLTRB(20, 16, 20, 96), // room for the Rahbar button
      children: [
        Row(
          children: [
            const EduIcon('book', size: 16, color: Edu.muted),
            const SizedBox(width: 8),
            Flexible(child: Text('${session?.school ?? ''}  /  School office', style: t.bodySmall)),
          ],
        ),
        const SizedBox(height: 12),
        Text('A calmer school day', style: t.displaySmall),
        const SizedBox(height: 6),
        Text(
          '${longDate(DateTime.now())} · Here’s how your school is doing today.',
          style: t.bodyMedium?.copyWith(color: Edu.muted),
        ),
        const SizedBox(height: 16),
        Align(
          alignment: Alignment.centerLeft,
          child: FilledButton.icon(
            onPressed: () => notInAppYet(context, 'Enrolling students'),
            icon: const EduIcon('plus', size: 18, color: Colors.white),
            label: const Text('Enrol new students'),
          ),
        ),
        const SizedBox(height: 24),
        _Grid([
          StatCard(
            label: 'Active students',
            value: '${d.activeStudents}',
            note: '${d.joinedThisMonth} joined this month',
          ),
          StatCard(
            label: 'Teachers',
            value: '${d.teachers}',
            note: '${d.teachersCheckedIn} checked in today',
          ),
          StatCard(
            label: 'Today’s attendance',
            value: '${d.attendancePercent.toStringAsFixed(1)}%',
            note: '${d.attendancePresent} of ${d.attendanceMarked} marked',
          ),
          StatCard(
            label: 'Classes to mark',
            value: '${d.unmarkedClasses.length} of ${d.classes}',
            note: 'still to take attendance',
          ),
          StatCard(
            label: 'Collected this month',
            value: pkr(d.collectedThisMonth),
            note: '${d.collectedShareOfMonth}% of this month’s fees',
          ),
          StatCard(
            label: 'Outstanding fees',
            value: pkr(d.outstanding),
            note: '${d.overdueVouchers} vouchers to follow up',
          ),
        ]),
        gap,
        SectionCard(
          title: 'Quick actions',
          child: _Grid(gap: 10, [
            _QuickAction('attendance', 'Take attendance'),
            _QuickAction('fees', 'Collect fee'),
            _QuickAction('megaphone', 'Send a notice'),
            _QuickAction('chat', 'Messages'),
          ]),
        ),
        gap,
        SectionCard(
          title: 'Attendance over time',
          subtitle: 'Last ${d.attendanceTrend.length} school days · Present students',
          child: _AttendanceChart(d.attendanceTrend),
        ),
        gap,
        SectionCard(
          title: 'Still to mark today',
          subtitle: d.unmarkedClasses.isEmpty
              ? null
              : '${d.unmarkedClasses.length} classes need a little attention',
          child: d.unmarkedClasses.isEmpty
              ? const EmptyView(
                  icon: 'attendance',
                  title: 'All marked',
                  message: 'Every class has attendance today.',
                )
              : DividedColumn(
                  children: [
                    for (final (name, students, teacher) in d.unmarkedClasses)
                      // Button under the class, as in the Figma screen: beside it the name gets squeezed.
                      Padding(
                        padding: const EdgeInsets.only(bottom: 12),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            InfoRow(title: name, subtitle: '$students students · $teacher'),
                            OutlinedButton(
                              style: OutlinedButton.styleFrom(minimumSize: const Size(0, 36)),
                              onPressed: () => notInAppYet(context, 'Taking attendance'),
                              child: const Text('Take attendance'),
                            ),
                          ],
                        ),
                      ),
                  ],
                ),
        ),
        gap,
        SectionCard(
          title: 'Fees collected',
          subtitle: 'PKR · Last ${d.feesByMonth.length} months',
          child: _FeeBars(d.feesByMonth),
        ),
        gap,
        SectionCard(
          title: 'Recent payments',
          child: DividedColumn(
            children: [
              for (final (who, time, rupees) in d.recentPayments)
                InfoRow(
                  title: who,
                  subtitle: time,
                  trailing: StatusPill(pkr(rupees), tone: Tone.ok),
                ),
            ],
          ),
        ),
        gap,
        SectionCard(
          title: 'Notifications',
          subtitle: '${d.notifications.where((n) => n.$3).length} unread',
          child: DividedColumn(
            children: [
              for (final (title, time, unread) in d.notifications)
                InfoRow(
                  title: title,
                  subtitle: time,
                  trailing: unread ? const StatusPill('New', tone: Tone.info) : null,
                ),
            ],
          ),
        ),
        gap,
        SectionCard(
          title: 'Recent activity',
          subtitle: 'Every change has a record.',
          child: DividedColumn(
            children: [
              for (final (what, who, time) in d.activity) InfoRow(title: what, subtitle: '$who · $time'),
            ],
          ),
        ),
        const SizedBox(height: 20),
        Text('${session?.school ?? ''} · Session 2026–27', style: t.bodySmall),
      ],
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

/// Line of daily attendance between 85% and 100%, like the website's chart.
class _AttendanceChart extends StatelessWidget {
  const _AttendanceChart(this.points);
  final List<(String, double)> points;

  @override
  Widget build(BuildContext context) {
    if (points.length < 2) {
      return const EmptyView(
        icon: 'attendance',
        title: 'Not enough days yet',
        message: 'The chart starts after two school days.',
      );
    }
    return Semantics(
      label:
          'Attendance from ${points.first.$2}% on ${points.first.$1} to ${points.last.$2}% on ${points.last.$1}',
      child: SizedBox(
        height: 170,
        child: CustomPaint(size: Size.infinite, painter: _LinePainter(points)),
      ),
    );
  }
}

class _LinePainter extends CustomPainter {
  _LinePainter(this.points);
  final List<(String, double)> points;

  static const _min = 85.0, _max = 100.0, _left = 38.0, _bottom = 22.0;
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
    double y(double v) => h - (v.clamp(_min, _max) - _min) / (_max - _min) * h;
    double x(int i) => _left + i * w / (points.length - 1);

    final grid = Paint()
      ..color = Edu.border
      ..strokeWidth = 1;
    for (final v in [85.0, 90.0, 95.0, 100.0]) {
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
  final List<(String, int)> months;

  @override
  Widget build(BuildContext context) {
    final top = months.fold<int>(1, (m, e) => e.$2 > m ? e.$2 : m);
    return SizedBox(
      height: 170,
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.end,
        children: [
          for (var i = 0; i < months.length; i++)
            Expanded(
              child: Semantics(
                label: '${months[i].$1}: ${pkr(months[i].$2)}',
                child: Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 6),
                  child: Column(
                    mainAxisAlignment: MainAxisAlignment.end,
                    children: [
                      Flexible(
                        child: FractionallySizedBox(
                          heightFactor: months[i].$2 / top,
                          child: Container(
                            decoration: BoxDecoration(
                              color: i == months.length - 1 ? Edu.primary : const Color(0xFFC4D6CA),
                              borderRadius: const BorderRadius.vertical(top: Radius.circular(3)),
                            ),
                          ),
                        ),
                      ),
                      const SizedBox(height: 8),
                      Text(months[i].$1, style: const TextStyle(fontSize: 11, color: Edu.muted)),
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
