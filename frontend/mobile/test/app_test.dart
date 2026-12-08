import 'package:dio/dio.dart';
import 'package:edura_mobile/core/api.dart';
import 'package:edura_mobile/core/format.dart';
import 'package:edura_mobile/main.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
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
    final api = await start(tester, {
      'GET /auth/me': (_) => ok(studentMe),
      'GET /communications/notifications': (_) => ok(<Object>[]),
    }, secure: storedCookie);

    expect(api.requests.first.headers['cookie'], 'edura_session=tok123');
    expect(find.text('Welcome, Ayesha'), findsOneWidget);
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
    api.routes['GET /auth/me'] = (_) => ok(studentMe);
    api.routes['GET /communications/notifications'] = (_) => ok(<Object>[]);
    await tapVisible(tester, find.text('Try again'));
    expect(find.text('Welcome, Ayesha'), findsOneWidget);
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
