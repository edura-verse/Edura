import 'package:flutter_riverpod/flutter_riverpod.dart';

/// What the school office dashboard shows. In the data phase this is filled from the backend's
/// `GET /v1/dashboard` (needs people:read); the screen does not change.
class DashboardData {
  const DashboardData({
    required this.activeStudents,
    required this.joinedThisMonth,
    required this.teachers,
    required this.teachersCheckedIn,
    required this.attendancePresent,
    required this.attendanceMarked,
    required this.classes,
    required this.collectedThisMonth,
    required this.collectedShareOfMonth,
    required this.outstanding,
    required this.overdueVouchers,
    required this.attendanceTrend,
    required this.feesByMonth,
    required this.unmarkedClasses,
    required this.recentPayments,
    required this.notifications,
    required this.activity,
  });

  final int activeStudents;
  final int joinedThisMonth;
  final int teachers;
  final int teachersCheckedIn;
  final int attendancePresent;
  final int attendanceMarked;
  final int classes;
  final int collectedThisMonth; // rupees
  final int collectedShareOfMonth; // percent of this month's vouchers
  final int outstanding; // rupees
  final int overdueVouchers;
  final List<(String day, double percent)> attendanceTrend; // oldest first
  final List<(String month, int rupees)> feesByMonth; // oldest first
  final List<(String className, int students, String teacher)> unmarkedClasses;
  final List<(String who, String time, int rupees)> recentPayments;
  final List<(String title, String time, bool unread)> notifications;
  final List<(String what, String who, String time)> activity;

  double get attendancePercent => attendanceMarked == 0 ? 0 : attendancePresent * 100 / attendanceMarked;
}

/// DEMO DATA: made up for the layout, never real school records.
const demoDashboard = DashboardData(
  activeStudents: 428,
  joinedThisMonth: 12,
  teachers: 24,
  teachersCheckedIn: 22,
  attendancePresent: 392,
  attendanceMarked: 416,
  classes: 14,
  collectedThisMonth: 842500,
  collectedShareOfMonth: 71,
  outstanding: 126000,
  overdueVouchers: 28,
  attendanceTrend: [
    ('13 Nov', 89.5),
    ('14 Nov', 91.8),
    ('17 Nov', 90.6),
    ('18 Nov', 93.4),
    ('19 Nov', 92.9),
    ('20 Nov', 94.1),
    ('21 Nov', 91.2),
    ('24 Nov', 92.7),
    ('25 Nov', 95.6),
    ('26 Nov', 94.2),
    ('27 Nov', 95.1),
    ('28 Nov', 93.6),
    ('1 Dec', 95.8),
    ('2 Dec', 94.2),
  ],
  feesByMonth: [
    ('Jul', 612000),
    ('Aug', 701000),
    ('Sep', 655000),
    ('Oct', 768000),
    ('Nov', 803000),
    ('Dec', 842500),
  ],
  unmarkedClasses: [
    ('Class 7-B', 32, 'Ayesha Malik'),
    ('Class 5-A', 28, 'Hassan Raza'),
    ('Class 9-A', 30, 'Sara Ahmed'),
  ],
  recentPayments: [
    ('Ayesha Khan · Class 7-B', '2 Dec · Bank transfer', 4500),
    ('Muhammad Ali · Class 6-A', '2 Dec · Cash', 4500),
    ('Fatima Ahmed · Class 8-A', '1 Dec · Bank transfer', 5000),
  ],
  notifications: [
    ('December vouchers are ready to send', '24 minutes ago', true),
    ('Class 7-B results were reviewed', '48 minutes ago', true),
    ('Parent-teacher meeting on Saturday', 'Yesterday', false),
  ],
  activity: [
    ('December vouchers generated', 'Hassan Raza', '24 minutes ago'),
    ('Class 7-B results reviewed', 'Sara Ahmed', '48 minutes ago'),
    ('Three new students enrolled', 'Ayesha Malik', 'Today, 8:15 am'),
  ],
);

final dashboardProvider = FutureProvider<DashboardData>((ref) async => demoDashboard);
