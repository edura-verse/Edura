import 'dart:io';

import 'package:dio/dio.dart';
import 'package:edura_mobile/core/api.dart';
import 'package:edura_mobile/core/format.dart';
import 'package:edura_mobile/main.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'fake_api.dart';

const storedCookie = {'session.cookie': 'edura_session=tok123'};

/// Scrolls [f] into view first: on a small phone the screens scroll.
Future<void> tapVisible(WidgetTester tester, Finder f) async {
  await tester.ensureVisible(f);
  await tester.pumpAndSettle();
  await tester.tap(f);
  await tester.pumpAndSettle();
}

Finder tab(String label) => find.descendant(of: find.byType(NavigationBar), matching: find.text(label));

Future<FakeApi> start(
  WidgetTester tester,
  Map<String, Answer Function(RequestOptions)> routes, {
  Map<String, String> secure = const {},
}) async {
  SharedPreferences.setMockInitialValues({});
  FlutterSecureStorage.setMockInitialValues(Map.of(secure));
  // A small Android phone: 360 x 780 dp. Layout overflows fail the test.
  tester.view.physicalSize = const Size(1080, 2340);
  tester.view.devicePixelRatio = 3;
  addTearDown(tester.view.reset);
  final api = FakeApi(routes);
  final container = ProviderContainer();
  addTearDown(container.dispose);
  container.read(dioProvider).httpClientAdapter = api;
  await tester.pumpWidget(UncontrolledProviderScope(container: container, child: const EduraApp()));
  await tester.pumpAndSettle();
  return api;
}

Future<String?> stored() => const FlutterSecureStorage().read(key: 'session.cookie');

void main() {
  test('money, dates and activity read like the website', () {
    expect(pkr(84250000), 'PKR 842,500');
    expect(pkr('450000'), 'PKR 4,500'); // Postgres bigint arrives as a string
    expect(pkr(1250), 'PKR 12.5');
    expect(pkr(1205), 'PKR 12.05');
    expect(pkr(0), 'PKR 0');
    expect(pkr(-125000000), '-PKR 1,250,000');
    expect(longDate(DateTime(2026, 12, 2)), 'Wednesday, 2 Dec 2026');
    expect(fmtDate('2026-12-02'), '2 Dec 2026');
    expect(fmtDate(null), '—');
    expect(dayMonth('2026-11-13'), '13 Nov');
    expect(monthName('2026-07'), 'Jul');
    expect(monthName('2026-11', long: true), 'November');
    final now = DateTime.utc(2026, 12, 8, 4, 40);
    expect(ago('2026-12-08 09:15:00.123+05', now: now), '25 minutes ago'); // Postgres timestamptz::text
    expect(ago('2026-12-07 06:00:00+05', now: now), 'Yesterday');
    expect(ago('2026-12-01 06:00:00+05', now: now), '1 Dec 2026');
    expect(actionLabel('finance.voucher.create'), 'Voucher created');
    expect(actionLabel('auth.session_started'), 'Auth session started'); // same as the website
    expect(plural(1, 'class', 'classes'), '1 class');
    expect(plural(3, 'student'), '3 students');
    expect(isoDay(DateTime(2026, 3, 7)), '2026-03-07');
    expect(hhmm(DateTime(2026, 3, 7, 8, 5)), '08:05');
    expect([greeting(9), greeting(12), greeting(17)], ['Good morning', 'Good afternoon', 'Good evening']);
    expect(groupDigits(1250), '1,250');
    // Pakistan is UTC+5 all year: 21:30 UTC is already the next school day there.
    final pk = DateTime.now().toUtc().add(const Duration(hours: 5));
    expect(isoDay(nowPk()), isoDay(pk));
  });

  test('the session cookie is kept encrypted, rotated and dropped on sign-out', () async {
    FlutterSecureStorage.setMockInitialValues({});
    final c = SessionCookie(const FlutterSecureStorage());
    expect(await c.read(), isNull);
    await c.take([sessionCookie]);
    expect(await c.read(), 'edura_session=tok123');
    expect(
      await SessionCookie(const FlutterSecureStorage()).read(),
      'edura_session=tok123',
    ); // survives restart
    await c.take(['edura_session=tok456; Max-Age=86400; Path=/; HttpOnly']);
    expect(await c.read(), 'edura_session=tok456');
    await c.take([clearedCookie]);
    expect(await c.read(), isNull);
    expect(await stored(), isNull);
  });

  testWidgets('administrator: sign in, live dashboard, bottom bar, notifications, account, sign out', (
    tester,
  ) async {
    final api = await start(tester, {
      'POST /auth/login': (_) => ok({'user': {}}, cookie: sessionCookie),
      'GET /auth/me': (_) => ok(adminMe()),
      'GET /dashboard': (_) => ok(dashboard),
      'GET /audit': (_) => ok([
        {
          'id': 'a1',
          'at': '2026-12-08 08:00:00+05',
          'actor': 'Sara Ahmed',
          'action': 'finance.voucher.create',
        },
      ]),
      'GET /communications/notifications': (_) => ok(notifications),
      'POST /communications/notifications/read': (_) => const Answer(204),
      'GET /auth/account': (_) => ok({
        'email': 'office@greenfield.edu.pk',
        'roles': [
          {'key': 'principal', 'name': 'Principal', 'campus': null},
        ],
        'memberSince': '2025-08-01 10:00:00+05',
        'signIns': ['2026-12-08 08:00:00+05'],
      }),
      'POST /auth/logout': (_) => const Answer(204, null, clearedCookie),
    });

    expect(find.text('Who are you signing in as?'), findsOneWidget);
    expect(api.requests, isEmpty); // no saved session: nothing to ask the server
    await tapVisible(tester, find.text('Administrators'));
    await tapVisible(tester, find.text('Sign in'));
    expect(find.text('Enter your email.'), findsOneWidget);
    expect(find.text('Enter your password.'), findsOneWidget);

    await tester.enterText(find.byType(TextFormField).at(0), 'office@greenfield.edu.pk');
    await tester.enterText(find.byType(TextFormField).at(1), 'secret-password');
    await tapVisible(tester, find.text('Sign in'));

    final login = api.requests.firstWhere((r) => r.path == '/auth/login');
    expect(login.data, {
      'email': 'office@greenfield.edu.pk',
      'password': 'secret-password',
      'door': 'administrator',
    });
    expect(login.headers['cookie'], isNull);
    final me = api.requests.firstWhere((r) => r.path == '/auth/me');
    expect(me.headers['cookie'], 'edura_session=tok123');
    expect(await stored(), 'edura_session=tok123');

    expect(find.text('A calmer school day'), findsOneWidget);
    expect(find.text('3 students waiting for payment approval.'), findsOneWidget);
    expect(find.text('PKR 842,500'), findsOneWidget);
    expect(find.text('PKR 803,000 in November'), findsOneWidget);
    expect(find.text('94%'), findsOneWidget);
    expect(find.text('28 vouchers to follow up'), findsOneWidget);
    await tester.scrollUntilVisible(find.text('Class 7-B'), 300);
    expect(find.text('Class 5-A'), findsNothing); // already marked today
    await tester.scrollUntilVisible(find.text('Voucher created'), 300);
    expect(find.text('Sara Ahmed · ${ago('2026-12-08 08:00:00+05')}'), findsOneWidget);

    // Bottom bar: unread badge, then Notifications.
    expect(find.descendant(of: find.byType(NavigationBar), matching: find.text('1')), findsOneWidget);
    await tapVisible(tester, tab('Notifications'));
    expect(find.text('December vouchers are ready'), findsOneWidget);
    await tapVisible(tester, find.text('Mark all read'));
    expect(api.calls, contains('POST /communications/notifications/read'));

    await tapVisible(tester, tab('Account'));
    expect(find.text('office@greenfield.edu.pk'), findsOneWidget);
    expect(find.text('Principal'), findsOneWidget);

    await tester.scrollUntilVisible(find.text('Sign out'), 300);
    await tapVisible(tester, find.text('Sign out'));
    await tapVisible(tester, find.widgetWithText(FilledButton, 'Sign out'));
    expect(api.calls.last, 'POST /auth/logout');
    expect(api.requests.last.headers['cookie'], 'edura_session=tok123');
    expect(await stored(), isNull);
    expect(find.text('Who are you signing in as?'), findsOneWidget);
  });

  testWidgets('owner: asks for the one-time code, then stops at the website step for 2FA', (tester) async {
    final api = await start(tester, {
      'POST /auth/login': (o) => (o.data as Map).containsKey('code')
          ? ok({'user': {}}, cookie: sessionCookie)
          : problem(401, 'AUTH_MFA_CODE_REQUIRED'),
      'GET /auth/me': (_) => ok(adminMe(mfaRequired: true)),
      'GET /communications/notifications': (_) => ok(<Object>[]),
    });
    await tapVisible(tester, find.text('Super Admin or Owner'));
    await tester.enterText(find.byType(TextFormField).at(0), 'owner@greenfield.edu.pk');
    await tester.enterText(find.byType(TextFormField).at(1), 'secret-password');
    await tapVisible(tester, find.text('Sign in'));

    // A 401 on sign-in is not an ended session: we stay on the form and ask for the code.
    expect(find.text('Enter the 6-digit code from your authenticator app.'), findsOneWidget);
    await tester.enterText(find.byType(TextFormField).at(2), '123456');
    await tapVisible(tester, find.text('Sign in'));
    expect(
      (api.requests.last.path, (api.requests.where((r) => r.path == '/auth/login').last.data as Map)['code']),
      ('/auth/me', '123456'),
    );
    expect(find.text('One more step on the website'), findsOneWidget);
    expect(find.textContaining('two-step verification'), findsOneWidget);
  });

  testWidgets('a saved session opens straight to a student home with the student menu', (tester) async {
    final api = await start(tester, studentRoutes(), secure: storedCookie);

    expect(api.requests.first.headers['cookie'], 'edura_session=tok123');
    expect(find.text('A good day to learn, Ayesha'), findsOneWidget);
    expect(api.calls, isNot(contains('GET /dashboard'))); // no people:read, so not even asked

    await tapVisible(tester, tab('Menu'));
    expect(find.text('Student portal'), findsOneWidget);
    expect(find.text('People'), findsNothing);
    expect(find.text('Finance'), findsOneWidget); // "Fees" is shown to families
    await tapVisible(tester, find.text('Results'));
    expect(find.text('My Results'), findsOneWidget);
    expect(find.text('Gradebook'), findsNothing);
  });

  testWidgets('a session the server has ended sends the person back to sign-in', (tester) async {
    await start(tester, {
      'GET /auth/me': (_) => ok(adminMe()),
      'GET /dashboard': (_) => problem(401, 'AUTH_UNAUTHENTICATED'),
      'GET /communications/notifications': (_) => ok(<Object>[]),
    }, secure: storedCookie);
    expect(find.text('Who are you signing in as?'), findsOneWidget);
    expect(await stored(), isNull);
  });

  testWidgets('offline at launch: says so, and Try again recovers', (tester) async {
    final api = await start(tester, {}, secure: storedCookie);
    expect(find.text('Could not reach Edura. Check your connection and try again.'), findsOneWidget);
    api.routes.addAll(studentRoutes());
    await tapVisible(tester, find.text('Try again'));
    expect(find.text('A good day to learn, Ayesha'), findsOneWidget);
  });

  testWidgets('teacher: today’s lessons in time order, registers to mark, work to review', (tester) async {
    final api = await start(tester, teacherRoutes(), secure: storedCookie);
    expect(find.textContaining(', Sana'), findsOneWidget);
    expect(api.requests.firstWhere((r) => r.path == '/timetable/view').queryParameters, {
      'teacherUserId': 't1',
    });
    expect(
      api.requests
          .where((r) => r.path == '/class-attendance/sheet')
          .map((r) => r.queryParameters['date'])
          .toSet(),
      {isoDay(nowPk())},
    );

    expect(find.text('Next lesson at 23:59'), findsOneWidget);
    expect(find.text('1 class'), findsOneWidget); // Grade 5 is fully marked
    expect(find.text('Grade 7 · B'), findsNWidgets(2)); // the register to mark, and the lesson (no room)
    expect(find.text('3'), findsOneWidget); // 5 submitted, 2 marked
    expect(find.text('1 homework task'), findsOneWidget);

    await tester.scrollUntilVisible(find.text('Science'), 300);
    final maths = tester.getTopLeft(find.text('Mathematics')).dy;
    expect(maths, lessThan(tester.getTopLeft(find.text('Science')).dy)); // 00:00 before 23:59
    expect(find.text('English'), findsNothing); // another day
    expect(find.text('Grade 5 · A · Lab'), findsOneWidget);

    await tester.scrollUntilVisible(find.text('Take attendance'), 300);
    expect(find.text('Grade 7 · B attendance'), findsOneWidget);
    expect(find.text('2 students · today’s register'), findsOneWidget);
    expect(find.text('3 submissions to review · Grade 7'), findsOneWidget);
    expect(find.text('2 unread'), findsOneWidget);
  });

  testWidgets('teacher: takes a class register, saves it, and finalises it after confirming', (tester) async {
    final api = await start(tester, teacherRoutes(), secure: storedCookie);
    await tester.scrollUntilVisible(find.text('Take attendance'), 300);
    await tapVisible(tester, find.text('Take attendance'));

    // Her classes only: class teacher of Grade 7, a course in Grade 5; not Grade 9.
    expect(find.text('Take daily attendance for the classes you teach.'), findsOneWidget);
    expect(find.text('Grade 7 · B'), findsOneWidget);
    expect(find.text('Grade 5 · A'), findsOneWidget);
    expect(find.text('Grade 9 · C'), findsNothing);
    await tapVisible(tester, find.text('Grade 7 · B'));

    final today = isoDay(nowPk());
    expect(api.requests.last.queryParameters, {'classId': 'k1', 'date': today});
    expect(find.text('Ayesha Khan'), findsOneWidget);
    expect(find.text('Roll 1'), findsOneWidget);
    expect(find.text('No roll number'), findsOneWidget);
    expect(find.text('1 of 2 marked'), findsOneWidget);

    // One student marked by hand, then saved.
    await tapVisible(tester, find.text('Absent').first);
    expect(find.text('2 of 2 marked'), findsOneWidget);
    await tapVisible(tester, find.text('Save'));
    final put = api.requests.lastWhere((r) => r.method == 'PUT');
    expect(put.path, '/class-attendance');
    expect(put.data, {
      'classId': 'k1',
      'date': today,
      'finalize': false,
      'marks': [
        {'studentUserId': 's1', 'status': 'absent'},
        {'studentUserId': 's2', 'status': 'late'},
      ],
    });
    expect(find.text('Saved.'), findsOneWidget);
    expect(api.calls.where((c) => c == 'GET /class-attendance/sheet').length, greaterThan(2)); // reloaded

    // Mark all present, then finalise: asks first, and Cancel sends nothing.
    await tapVisible(tester, find.text('Mark all present'));
    await tapVisible(tester, find.text('Save and finalise'));
    expect(find.text('Save and finalise?'), findsOneWidget);
    await tapVisible(tester, find.text('Cancel'));
    expect(api.requests.where((r) => r.method == 'PUT').length, 1);
    await tapVisible(tester, find.text('Save and finalise'));
    await tapVisible(tester, find.text('Finalise'));
    final fin = api.requests.lastWhere((r) => r.method == 'PUT').data as Map;
    expect(fin['finalize'], true);
    expect((fin['marks'] as List).map((m) => (m as Map)['status']).toSet(), {'present'});
    expect(find.text('Saved and finalised.'), findsOneWidget);
  });

  testWidgets('teacher: the server’s refusal is shown in words, and a finalised day is locked', (
    tester,
  ) async {
    final routes = teacherRoutes()..['PUT /class-attendance'] = (_) => problem(409, 'ATTENDANCE_FINALIZED');
    final api = await start(tester, routes, secure: storedCookie);
    final router = GoRouter.of(tester.element(find.byType(NavigationBar)));
    router.go('/attendance/k1');
    await tester.pumpAndSettle();
    await tapVisible(tester, find.text('Save'));
    expect(find.text('This day is finalised. Ask an administrator to correct it.'), findsOneWidget);

    api.routes['GET /class-attendance/sheet'] = (_) => ok({
      'finalized': true,
      'students': [
        {'studentUserId': 's1', 'name': 'Ayesha Khan', 'rollNo': '1', 'status': 'present'},
      ],
    });
    router.go('/attendance/k1?date=2026-12-01');
    await tester.pumpAndSettle();
    expect(api.requests.last.queryParameters['date'], '2026-12-01');
    expect(find.text('Tuesday, 1 Dec 2026'), findsOneWidget);
    expect(find.text('Finalised'), findsOneWidget);
    expect(find.text('Save'), findsNothing);
    expect(find.text('Mark all present'), findsNothing);
  });

  testWidgets('guardian: Attendance in the menu shows each child’s totals', (tester) async {
    await start(tester, guardianRoutes(), secure: storedCookie);
    await tapVisible(tester, tab('Menu'));
    await tapVisible(tester, find.text('Academics'));
    await tapVisible(tester, find.descendant(of: find.byType(Drawer), matching: find.text('Attendance')));
    expect(find.text('Daily class attendance.'), findsOneWidget);
    expect(find.text('Present 40 · Late 2 · Absent 1 · Leave 0'), findsOneWidget);
    expect(find.text('60%'), findsOneWidget);
  });

  testWidgets('student: learning points, next step and things to finish', (tester) async {
    await start(tester, studentRoutes(), secure: storedCookie);
    expect(find.text('A good day to learn, Ayesha'), findsOneWidget);
    expect(find.text('1,250'), findsOneWidget);
    expect(find.text('40 earned this week'), findsOneWidget);
    expect(find.text('3 days'), findsOneWidget);
    expect(find.text('Latest: First steps'), findsOneWidget);
    await tester.scrollUntilVisible(find.text('Adding fractions'), 300);
    expect(find.textContaining('Lesson 4 of 10'), findsOneWidget);
    await tester.scrollUntilVisible(find.text('Times tables'), 300);
    expect(find.text('Sana Malik · Room 4'), findsOneWidget);
    expect(find.text('Overdue'), findsOneWidget);
    expect(find.text('Quiz · Mathematics · Due 12 Dec 2026'), findsOneWidget);
    expect(find.text('Old quiz'), findsNothing); // already attempted
    expect(find.text('Plant cells'), findsNothing); // already marked
    await tester.scrollUntilVisible(find.textContaining('3 school days in a row'), 300);
  });

  testWidgets('student without the learning engine: lessons and work instead of points', (tester) async {
    await start(tester, studentRoutes(learning: false), secure: storedCookie);
    expect(find.text('Lessons today'), findsOneWidget);
    expect(find.text('Starting with Mathematics'), findsOneWidget);
    expect(find.text('Things to finish'), findsOneWidget);
    expect(find.text('Your next small step'), findsNothing);
    expect(find.text('Learning points'), findsNothing);
  });

  testWidgets('guardian: one child at a time, with attendance, results, fees and school news', (
    tester,
  ) async {
    await start(tester, guardianRoutes(), secure: storedCookie);
    expect(find.text('Ayesha’s school day'), findsOneWidget);
    expect(find.text('95%'), findsOneWidget);
    expect(find.text('81%'), findsOneWidget);
    expect(find.text('Mid-term · Grade A'), findsOneWidget);
    expect(find.text('PKR 5,000'), findsOneWidget); // 4,500 + 500, both owed
    expect(find.text('Due 10 Dec 2026'), findsOneWidget); // the earliest
    await tester.scrollUntilVisible(find.text('Not submitted'), 300);
    await tester.scrollUntilVisible(find.text('45 of 50'), 300);
    expect(find.text('90%'), findsOneWidget);
    expect(find.text('Absent'), findsOneWidget);
    await tester.scrollUntilVisible(find.text('Winter break'), 300);
    expect(find.text('Holiday'), findsOneWidget);

    await tester.scrollUntilVisible(find.text('Bilal Khan'), -300);
    await tapVisible(tester, find.text('Bilal Khan'));
    await tester.scrollUntilVisible(find.text('Bilal’s school day'), -300);
    expect(find.text('60%'), findsOneWidget);
    expect(find.text('None yet'), findsOneWidget);
    expect(find.text('Nothing outstanding'), findsOneWidget); // his voucher is paid
    expect(find.text('Latest results'), findsNothing);
  });

  testWidgets('office: fee totals, filter and search, then one voucher with its payments', (tester) async {
    final api = await start(tester, {
      'GET /auth/me': (_) => ok(adminMe()),
      'GET /dashboard': (_) => ok(dashboard),
      'GET /audit': (_) => ok(<Object>[]),
      'GET /communications/notifications': (_) => ok(<Object>[]),
      'GET /fees/vouchers': (_) => ok(vouchers),
      'GET /fees/vouchers/v1': (_) => ok({
        ...vouchers.first,
        'student': {'className': 'Grade 7', 'sectionName': 'B', 'rollNo': '12'},
        'payments': [
          {
            'id': 'p1',
            'amountMinor': 200000,
            'receivedOn': '2026-12-03',
            'method': 'bank_transfer',
            'reference': 'HBL-77',
            'recordedBy': 'Sara Ahmed',
          },
        ],
      }),
    }, secure: storedCookie);
    await tapVisible(tester, tab('Menu'));
    await tapVisible(tester, find.text('Finance'));
    await tapVisible(tester, find.descendant(of: find.byType(Drawer), matching: find.text('Fees')));

    expect(find.text('PKR 9,700'), findsOneWidget); // billed 5,200 + 4,500
    expect(find.text('PKR 2,000'), findsOneWidget);
    expect(find.text('PKR 7,700'), findsOneWidget);
    expect(find.text('1 overdue'), findsOneWidget);
    // The search box has its own scrollable: scroll the page (the outer one).
    await tester.scrollUntilVisible(find.text('Bilal Ahmed'), 300, scrollable: find.byType(Scrollable).first);
    expect(find.text('Ayesha Khan'), findsOneWidget);

    await tapVisible(tester, find.widgetWithText(ChoiceChip, 'Overdue'));
    expect(find.text('Ayesha Khan'), findsNothing);
    expect(find.text('Bilal Ahmed'), findsOneWidget);
    await tapVisible(tester, find.widgetWithText(ChoiceChip, 'All'));
    await tester.enterText(find.byType(TextField), '1041');
    await tester.pumpAndSettle();
    expect(find.text('Bilal Ahmed'), findsNothing);
    await tapVisible(tester, find.text('Ayesha Khan'));

    expect(api.calls.last, 'GET /fees/vouchers/v1');
    expect(find.text('Voucher 1041 · Ayesha Khan · Grade 7 · B · Roll 12 · Due 10 Dec 2026'), findsOneWidget);
    expect(find.text('Was PKR 5,500'), findsOneWidget);
    expect(find.text('PKR 3,200'), findsOneWidget);
    await tester.scrollUntilVisible(find.text('Total'), 300);
    expect(find.text('Transport'), findsOneWidget);
    expect(find.text('Scholarships, discounts and adjustments'), findsOneWidget);
    expect(find.text('-PKR 300'), findsOneWidget);
    expect(find.text('Late fee: PKR 50 per day late, until paid in full.'), findsOneWidget);
    await tester.scrollUntilVisible(find.text('3 Dec 2026 · Bank transfer'), 300);
    expect(find.text('Ref HBL-77 · Recorded by Sara Ahmed'), findsOneWidget);
  });

  testWidgets('guardian: Fees lists each child’s vouchers with what is still due', (tester) async {
    final api = await start(tester, {
      ...guardianRoutes(),
      'GET /me/fees': (_) => ok(vouchers),
    }, secure: storedCookie);
    final router = GoRouter.of(tester.element(find.byType(NavigationBar)));
    router.go('/fees');
    await tester.pumpAndSettle();
    expect(api.calls, isNot(contains('GET /fees/vouchers'))); // no fees:read: only their own
    expect(find.text('December fee'), findsOneWidget);
    expect(find.text('Part paid'), findsOneWidget);
    expect(find.text('Amount PKR 5,200 · Still due PKR 3,200'), findsOneWidget);
    expect(
      find.text(
        'December fee PKR 4,500 · Transport PKR 1,000 · Scholarships, discounts and adjustments -PKR 300',
      ),
      findsOneWidget,
    );
    await tester.scrollUntilVisible(find.text('Bilal Ahmed'), 300);
    expect(find.text('Overdue'), findsOneWidget);
  });

  test('every icon the code names is in the icon set', () {
    final used = <String>{};
    for (final f in Directory('lib').listSync(recursive: true).whereType<File>()) {
      for (final m in RegExp(r"EduIcon\(\s*'([a-z]+)'").allMatches(f.readAsStringSync())) {
        used.add(m.group(1)!);
      }
    }
    final icons = File('lib/app/icons.dart').readAsStringSync();
    expect(used.where((name) => !icons.contains("  '$name': ")), isEmpty);
    expect(used, contains('search'));
  });

  testWidgets('wrong door and forgot password are explained', (tester) async {
    await start(tester, {'POST /auth/login': (_) => problem(403, 'AUTH_WRONG_SIGN_IN_DOOR')});
    await tapVisible(tester, find.text('Teachers'));
    await tester.enterText(find.byType(TextFormField).at(0), 'office@greenfield.edu.pk');
    await tester.enterText(find.byType(TextFormField).at(1), 'x');
    await tapVisible(tester, find.text('Sign in'));
    expect(find.textContaining('signs in through a different door'), findsOneWidget);
    await tapVisible(tester, find.text('Forgot password?'));
    expect(find.textContaining('Ask your school administrator'), findsOneWidget);
  });
}
