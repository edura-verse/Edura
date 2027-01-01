import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../core/shell.dart';
import '../features/approvals/approvals.dart'; // os-s1
import '../features/admissions/admissions.dart'; // os-s5
import '../features/ai/ai.dart';
import '../features/attendance/attendance.dart';
import '../features/messages/messages.dart';
import '../features/auth/action_screen.dart';
import '../features/auth/login_screen.dart';
import '../features/auth/session.dart';
import '../features/auth/splash_screen.dart';
import '../features/dashboard/dashboard_screen.dart';
import '../features/fees/fees.dart';
import '../features/fees/receipts.dart'; // os-s2
import '../features/hr/appraisals.dart'; // os-s3
import '../features/hr/leave.dart';
import '../features/hr/my_hr.dart';
import '../features/inventory/inventory.dart'; // os-s8
import '../features/letters/letters.dart';
import '../features/notifications/notifications.dart';
import '../features/payroll/payslips.dart'; // os-s4
import '../features/notifications/preferences.dart'; // os-s6
import '../features/profile/profile_screen.dart';
import '../features/results/certificates.dart';
import '../features/results/designs.dart';
import '../features/results/leaderboard.dart';
import '../features/students/student_profile.dart';
import '../features/timetable/timetable.dart'; // os-s7

/// Splash until settings load and the saved session is checked, sign-in until someone is signed
/// in, a stop on the website first if the backend needs a password change or two-step
/// verification, then the app. This only picks the screen: the backend decides what anyone may
/// see or do.
final routerProvider = Provider<GoRouter>((ref) {
  final refresh = ValueNotifier(0);
  ref.listen(prefsProvider, (_, _) => refresh.value++);
  ref.listen(sessionProvider, (_, _) => refresh.value++);

  final router = GoRouter(
    initialLocation: '/splash',
    refreshListenable: refresh,
    redirect: (context, state) {
      final at = state.matchedLocation;
      final session = ref.read(sessionProvider);
      if (ref.read(prefsProvider).isLoading || !session.hasValue) {
        return at == '/splash' ? null : '/splash';
      }
      final s = session.value;
      if (s == null) return at == '/login' ? null : '/login';
      if (s.mustChangePassword || s.needsMfa || s.mustVerifyEmail) {
        return at == '/action' ? null : '/action';
      }
      return const {'/splash', '/login', '/action'}.contains(at)
          ? '/dashboard'
          : null;
    },
    routes: [
      GoRoute(path: '/splash', builder: (_, _) => const SplashScreen()),
      GoRoute(path: '/login', builder: (_, _) => const LoginScreen()),
      GoRoute(path: '/action', builder: (_, _) => const ActionScreen()),
      ShellRoute(
        builder: (_, state, child) =>
            AppShell(location: state.matchedLocation, child: child),
        routes: [
          GoRoute(
            path: '/dashboard',
            pageBuilder: (_, _) =>
                const NoTransitionPage(child: DashboardScreen()),
          ),
          GoRoute(
            path: '/notifications',
            pageBuilder: (_, _) =>
                const NoTransitionPage(child: NotificationsScreen()),
            routes: [
              GoRoute(
                path: 'preferences', // os-s6
                pageBuilder: (_, _) => const NoTransitionPage(
                  child: NotificationPreferencesScreen(),
                ),
              ),
            ],
          ),
          GoRoute(
            path: '/attendance',
            pageBuilder: (_, _) =>
                const NoTransitionPage(child: AttendanceScreen()),
            routes: [
              GoRoute(
                path: ':classId',
                pageBuilder: (_, state) => NoTransitionPage(
                  key: state.pageKey,
                  child: RegisterScreen(
                    classId: state.pathParameters['classId']!,
                    date: state.uri.queryParameters['date'],
                  ),
                ),
              ),
            ],
          ),
          GoRoute(
            path: '/fees',
            pageBuilder: (_, _) => const NoTransitionPage(child: FeesScreen()),
            routes: [
              // os-s2: a fixed path before ':id'
              GoRoute(
                path: 'receipts',
                pageBuilder: (_, _) =>
                    const NoTransitionPage(child: ReceiptsScreen()),
              ),
              GoRoute(
                path: ':id',
                pageBuilder: (_, state) => NoTransitionPage(
                  key: state.pageKey,
                  child: VoucherScreen(state.pathParameters['id']!),
                ),
              ),
            ],
          ),
          GoRoute(
            path: '/students/:userId',
            pageBuilder: (_, state) => NoTransitionPage(
              key: state.pageKey,
              child: StudentProfileScreen(state.pathParameters['userId']!),
            ),
          ),
          // os-s5: Admission CRM
          GoRoute(
            path: '/admissions/my',
            pageBuilder: (_, _) =>
                const NoTransitionPage(child: MyApplicationsScreen()),
          ),
          GoRoute(
            path: '/admissions/enquiries',
            pageBuilder: (_, _) =>
                const NoTransitionPage(child: EnquiriesScreen()),
          ),
          GoRoute(
            path: '/admissions/follow-ups',
            pageBuilder: (_, _) =>
                const NoTransitionPage(child: FollowUpsScreen()),
          ),
          GoRoute(
            // os-s1: Approvals queue, one request, approve / reject
            path: '/approvals',
            pageBuilder: (_, _) =>
                const NoTransitionPage(child: ApprovalsScreen()),
            routes: [
              GoRoute(
                path: ':id',
                pageBuilder: (_, state) => NoTransitionPage(
                  key: state.pageKey,
                  child: ApprovalDetailScreen(state.pathParameters['id']!),
                ),
              ),
            ],
          ),
          // os-s8: inventory and assets
          GoRoute(
            path: '/inventory/scan',
            pageBuilder: (_, state) => NoTransitionPage(
              key: state.pageKey,
              child: ScanAssetScreen(code: state.uri.queryParameters['code']),
            ),
          ),
          GoRoute(
            path: '/inventory/my-assets',
            pageBuilder: (_, _) =>
                const NoTransitionPage(child: MyAssetsScreen()),
          ),
          GoRoute(
            path: '/inventory/count',
            pageBuilder: (_, _) =>
                const NoTransitionPage(child: StockCountScreen()),
          ),
          GoRoute(
            path: '/letters',
            pageBuilder: (_, _) =>
                const NoTransitionPage(child: MyLettersScreen()),
          ),
          // os-s4: a staff member's own payslips.
          GoRoute(
            path: '/payroll/my',
            pageBuilder: (_, _) =>
                const NoTransitionPage(child: MyPayslipsScreen()),
            routes: [
              GoRoute(
                path: ':id',
                pageBuilder: (_, state) => NoTransitionPage(
                  key: state.pageKey,
                  child: PayslipScreen(state.pathParameters['id']!),
                ),
              ),
            ],
          ),
          GoRoute(
            path: '/timetable', // os-s7
            pageBuilder: (_, _) =>
                const NoTransitionPage(child: TimetableScreen()),
          ),
          GoRoute(
            path: '/collect-fee',
            pageBuilder: (_, _) =>
                const NoTransitionPage(child: CollectFeeScreen()),
          ),
          GoRoute(
            path: '/messages',
            pageBuilder: (_, _) =>
                const NoTransitionPage(child: MessagesScreen()),
            routes: [
              // Before :id, so "new" is never read as a conversation id.
              GoRoute(
                path: 'new',
                pageBuilder: (_, _) =>
                    const NoTransitionPage(child: NewMessageScreen()),
              ),
              GoRoute(
                path: ':id',
                pageBuilder: (_, state) => NoTransitionPage(
                  key: state.pageKey,
                  child: ThreadScreen(state.pathParameters['id']!),
                ),
              ),
            ],
          ),
          GoRoute(
            path: '/results/leaderboard',
            pageBuilder: (_, _) =>
                const NoTransitionPage(child: LeaderboardScreen()),
            routes: [
              GoRoute(
                path: 'weights',
                pageBuilder: (_, _) =>
                    const NoTransitionPage(child: WeightsScreen()),
              ),
            ],
          ),
          GoRoute(
            path: '/results/certificates',
            pageBuilder: (_, _) =>
                const NoTransitionPage(child: CertificatesScreen()),
            routes: [
              GoRoute(
                path: 'new',
                pageBuilder: (_, state) => NoTransitionPage(
                  key: state.pageKey,
                  child: IssueScreen(
                    classId: state.uri.queryParameters['classId'],
                    top3: [
                      ...?state.uri.queryParameters['top3']
                          ?.split(',')
                          .where((id) => id.isNotEmpty),
                    ],
                  ),
                ),
              ),
            ],
          ),
          GoRoute(
            path: '/results/my-certificates',
            pageBuilder: (_, _) =>
                const NoTransitionPage(child: MyCertificatesScreen()),
          ),
          GoRoute(
            path: '/results/my-class',
            pageBuilder: (_, _) =>
                const NoTransitionPage(child: MyClassScreen()),
          ),
          GoRoute(
            path: '/results/certificate-designs',
            pageBuilder: (_, _) =>
                const NoTransitionPage(child: DesignsScreen()),
            routes: [
              // Before :id, so "new" is never read as a design id.
              GoRoute(
                path: 'new',
                pageBuilder: (_, state) => NoTransitionPage(
                  key: state.pageKey,
                  child: const DesignEditorScreen(),
                ),
              ),
              GoRoute(
                path: ':id',
                pageBuilder: (_, state) => NoTransitionPage(
                  key: state.pageKey,
                  child: DesignEditorScreen(id: state.pathParameters['id']),
                ),
              ),
            ],
          ),
          // os-s3: HR
          GoRoute(
            path: '/leave',
            pageBuilder: (_, _) =>
                const NoTransitionPage(child: MyLeaveScreen()),
            routes: [
              GoRoute(
                path: 'new',
                pageBuilder: (_, _) =>
                    const NoTransitionPage(child: LeaveApplyScreen()),
              ),
            ],
          ),
          GoRoute(
            path: '/hr/leave',
            pageBuilder: (_, _) =>
                const NoTransitionPage(child: LeaveApprovalsScreen()),
          ),
          GoRoute(
            path: '/hr/my',
            pageBuilder: (_, _) => const NoTransitionPage(child: MyHrScreen()),
          ),
          GoRoute(
            path: '/appraisals',
            pageBuilder: (_, _) =>
                const NoTransitionPage(child: MyAppraisalsScreen()),
            routes: [
              GoRoute(
                path: ':id',
                pageBuilder: (_, state) => NoTransitionPage(
                  key: state.pageKey,
                  child: AppraisalScreen(state.pathParameters['id']!),
                ),
              ),
            ],
          ),
          GoRoute(
            path: '/ai/lesson-planner',
            pageBuilder: (_, _) =>
                const NoTransitionPage(child: LessonPlannerScreen()),
          ),
          GoRoute(
            path: '/ai/generations',
            pageBuilder: (_, _) =>
                const NoTransitionPage(child: GenerationsScreen()),
            routes: [
              GoRoute(
                path: ':id',
                pageBuilder: (_, state) => NoTransitionPage(
                  key: state.pageKey,
                  child: GenerationScreen(state.pathParameters['id']!),
                ),
              ),
            ],
          ),
          GoRoute(
            path: '/profile',
            pageBuilder: (_, _) =>
                const NoTransitionPage(child: ProfileScreen()),
          ),
        ],
      ),
    ],
  );
  ref.onDispose(() {
    router.dispose();
    refresh.dispose();
  });
  return router;
});
