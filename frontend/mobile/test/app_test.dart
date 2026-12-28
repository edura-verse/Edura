import 'dart:convert';
import 'dart:io';

import 'package:dio/dio.dart';
import 'package:edura_mobile/app/theme.dart';
import 'package:edura_mobile/core/api.dart';
import 'package:edura_mobile/core/format.dart';
import 'package:edura_mobile/core/nav.dart';
import 'package:edura_mobile/core/read_aloud.dart';
import 'package:edura_mobile/features/dashboard/dashboard_data.dart';
import 'package:edura_mobile/features/fees/fees.dart';
import 'package:edura_mobile/features/results/leaderboard.dart';
import 'package:edura_mobile/main.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_riverpod/misc.dart' show Override;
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
  List<Override> overrides = const [],
}) async {
  SharedPreferences.setMockInitialValues({});
  FlutterSecureStorage.setMockInitialValues(Map.of(secure));
  // A small Android phone: 360 x 780 dp. Layout overflows fail the test.
  tester.view.physicalSize = const Size(1080, 2340);
  tester.view.devicePixelRatio = 3;
  addTearDown(tester.view.reset);
  final api = FakeApi(routes);
  final container = ProviderContainer(overrides: overrides);
  addTearDown(container.dispose);
  container.read(dioProvider).httpClientAdapter = api;
  await tester.pumpWidget(UncontrolledProviderScope(container: container, child: const EduraApp()));
  await tester.pumpAndSettle();
  return api;
}

Future<String?> stored() => const FlutterSecureStorage().read(key: 'session.cookie');

/// Stands in for the phone's voice: records what it was asked to read.
class FakeSpeaker implements TtsSpeaker {
  final spoken = <String>[];
  final events = <String>[]; // 'speak' and 'stop', in order
  int stops = 0;
  final _dones = <String, VoidCallback>{};
  VoidCallback? _done;

  @override
  Future<void> speak(String text, VoidCallback onDone) async {
    spoken.add(text);
    events.add('speak');
    _done = _dones[text] = onDone;
  }

  @override
  Future<void> stop() async {
    stops++;
    events.add('stop');
  }

  /// The voice reached the end of the text.
  void finish() => _done?.call();

  /// A (late) end-of-speech report for one particular text.
  void finishOf(String text) => _dones[text]?.call();
}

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
    expect(isoDay(pkTime('2026-12-05T19:30:00Z')!), '2026-12-06'); // 00:30 there, the next day
    expect(hhmm(pkTime('2026-12-05 10:30:00+05')!), '10:30');
    expect(pkTime('soon'), isNull);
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
        {
          'id': 'a2',
          'at': '2026-12-08 07:00:00+05',
          'actor': 'Sara Ahmed',
          'action': 'fees.late_fee_applied',
          'text': 'Sara Ahmed applied a late fee of PKR 200 to 3 vouchers',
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
    expect(find.text('Enter your email or username.'), findsOneWidget);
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

    expect(find.text('A calmer day'), findsOneWidget);
    expect(find.text('3 students waiting for payment approval.'), findsOneWidget);
    expect(find.text('PKR 842,500'), findsOneWidget);
    expect(find.text('PKR 803,000 in November'), findsOneWidget);
    expect(find.text('94%'), findsOneWidget);
    expect(find.text('28 vouchers to follow up'), findsOneWidget);
    await tester.scrollUntilVisible(find.text('Class 7-B'), 300);
    expect(find.text('Class 5-A'), findsNothing); // already marked today
    await tester.scrollUntilVisible(find.text('Voucher created'), 300);
    expect(find.text('Sara Ahmed · ${ago('2026-12-08 08:00:00+05')}'), findsOneWidget);
    // A server that sends the readable sentence: it is the title, the time alone below it.
    expect(find.text('Sara Ahmed applied a late fee of PKR 200 to 3 vouchers'), findsOneWidget);
    expect(find.text(ago('2026-12-08 07:00:00+05')), findsOneWidget);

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

  /// `GET /auth/contact` for someone signing in for the first time.
  Map<String, Object?> contact({
    String? email,
    String? phone,
    bool locked = false,
    bool emailVerified = false,
    bool whatsapp = true,
  }) => {
    'email': {'value': email, 'locked': locked, 'verified': emailVerified},
    'phone': {'value': phone, 'locked': locked && phone != null, 'verified': false},
    'whatsappCodes': whatsapp,
    'requested': {'email': null, 'phone': null},
  };

  /// What was last sent to [path].
  Object? sentTo(FakeApi api, String path) => api.requests.lastWhere((r) => r.path == path).data;

  testWidgets('first sign-in confirms the email, then the number on WhatsApp, then opens', (tester) async {
    var done = false;
    final api = await start(tester, {
      ...studentRoutes(),
      'GET /auth/me': (_) => ok({...studentMe, 'mustVerifyEmail': !done, 'canDeferEmail': !done}),
      'GET /auth/contact': (_) => ok(contact()),
      'POST /auth/contact-email/send': (_) => ok({'expiresInS': 600}),
      'POST /auth/contact-email/confirm': (_) => const Answer(204),
      'POST /auth/contact-phone/send': (_) => ok({'expiresInS': 600, 'phone': '923001234567'}),
      'POST /auth/contact-phone/confirm': (_) {
        done = true;
        return const Answer(204);
      },
    }, secure: storedCookie);

    expect(find.text('Confirm your email and number.'), findsOneWidget);
    await tester.enterText(find.byType(TextFormField).at(0), 'Family@Example.com');
    await tester.enterText(find.byType(TextFormField).at(1), '0300 1234567');
    await tapVisible(tester, find.text('Send code'));
    expect(find.text('CODE 1 OF 2'), findsOneWidget);
    expect(find.textContaining('family@example.com'), findsOneWidget);
    expect(sentTo(api, '/auth/contact-email/send'), {'email': 'family@example.com'});

    await tester.enterText(find.byType(TextFormField), '482 913');
    await tapVisible(tester, find.text('Confirm and continue'));
    expect(sentTo(api, '/auth/contact-email/confirm'), {'email': 'family@example.com', 'code': '482913'});
    // Still shut: the number is next.
    expect(find.text('CODE 2 OF 2'), findsOneWidget);
    expect(find.textContaining('+92 300 1234567'), findsOneWidget);

    await tester.enterText(find.byType(TextFormField), '123456');
    await tapVisible(tester, find.text('Confirm and continue'));
    expect(sentTo(api, '/auth/contact-phone/confirm'), {'phone': '923001234567', 'code': '123456'});
    expect(find.text('A good day to learn, Ayesha'), findsOneWidget);
  });

  testWidgets('without a WhatsApp sender only the email is checked and the number is saved', (tester) async {
    var done = false;
    final api = await start(tester, {
      ...studentRoutes(),
      'GET /auth/me': (_) => ok({...studentMe, 'mustVerifyEmail': !done}),
      'GET /auth/contact': (_) => ok(contact(whatsapp: false)),
      'POST /auth/contact-email/send': (_) => ok({'expiresInS': 600}),
      'POST /auth/contact-email/confirm': (_) {
        done = true;
        return const Answer(204);
      },
    }, secure: storedCookie);

    await tester.enterText(find.byType(TextFormField).at(0), 'family@example.com');
    await tester.enterText(find.byType(TextFormField).at(1), '0300 1234567');
    await tapVisible(tester, find.text('Send code'));
    await tester.enterText(find.byType(TextFormField), '123456');
    await tapVisible(tester, find.text('Confirm and continue'));
    expect(sentTo(api, '/auth/contact-email/confirm'), {
      'email': 'family@example.com',
      'code': '123456',
      'phone': '0300 1234567',
    });
    expect(find.text('A good day to learn, Ayesha'), findsOneWidget);
  });

  testWidgets('what the school typed cannot be edited; the person asks for a change', (tester) async {
    final api = await start(tester, {
      ...studentRoutes(),
      'GET /auth/me': (_) => ok({...studentMe, 'mustVerifyEmail': true, 'canDeferEmail': true}),
      'GET /auth/contact': (_) =>
          ok(contact(email: 'wrong@school.edu.pk', phone: '+923001234567', locked: true)),
      'POST /auth/contact-change': (_) => const Answer(204),
    }, secure: storedCookie);

    expect(find.text('Email · added by your school'), findsOneWidget);
    expect(find.text('+92 300 1234567'), findsOneWidget);
    expect(tester.widget<EditableText>(find.byType(EditableText).first).readOnly, isTrue);

    await tapVisible(tester, find.text('Ask to change the email'));
    await tester.enterText(find.byType(TextFormField), 'right@gmail.com');
    await tapVisible(tester, find.text('Send request'));
    expect(sentTo(api, '/auth/contact-change'), {'field': 'email', 'value': 'right@gmail.com'});
    expect(find.textContaining('Asked to change your email to right@gmail.com'), findsOneWidget);
  });

  testWidgets('a code asked for too soon says how long to wait', (tester) async {
    var sends = 0;
    await start(tester, {
      ...studentRoutes(),
      'GET /auth/me': (_) => ok({...studentMe, 'mustVerifyEmail': true}),
      'GET /auth/contact': (_) => ok(contact(whatsapp: false, phone: '+923001234567')),
      'POST /auth/contact-email/send': (_) => ++sends == 1
          ? ok({'expiresInS': 600})
          : const Answer(429, {'code': 'RATE_LIMITED'}, null, 24),
    }, secure: storedCookie);

    await tester.enterText(find.byType(TextFormField).at(0), 'family@example.com');
    await tapVisible(tester, find.text('Send code'));
    await tester.pump(const Duration(seconds: 30)); // the button counts down first
    await tapVisible(tester, find.text('Send a new code'));
    expect(find.textContaining('in 24 seconds'), findsOneWidget);
  });

  testWidgets('the first sign-in step can be put off, and the app opens', (tester) async {
    var later = false;
    final api = await start(tester, {
      ...studentRoutes(),
      'GET /auth/me': (_) => ok({
        ...studentMe,
        'mustVerifyEmail': !later,
        'canDeferEmail': !later,
      }),
      'GET /auth/contact': (_) => ok(contact()),
      'POST /auth/contact-email/later': (_) {
        later = true;
        return ok({'dueAt': '2027-01-01T00:00:00Z'});
      },
    }, secure: storedCookie);

    await tapVisible(tester, find.text('Do this later'));
    expect(api.calls, contains('POST /auth/contact-email/later'));
    expect(find.text('A good day to learn, Ayesha'), findsOneWidget);
  });

  testWidgets('staff with a username sign in with the organization code', (tester) async {
    final api = await start(tester, {
      'POST /auth/login': (_) => problem(401, 'AUTH_INVALID_CREDENTIALS'),
    });
    await tapVisible(tester, find.text('Teachers'));
    expect(find.text('Organization code'), findsNothing);
    await tester.enterText(find.byType(TextFormField).at(0), 'sana.malik');
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextFormField).at(1), 'Greenfield');
    await tester.enterText(find.byType(TextFormField).at(2), 'secret-password');
    await tapVisible(tester, find.text('Sign in'));
    expect(sentTo(api, '/auth/login'), {
      'school': 'greenfield',
      'username': 'sana.malik',
      'password': 'secret-password',
      'door': 'teacher',
    });
  });

  testWidgets('guardian sign-in: a username asks for the organization code too', (tester) async {
    await start(tester, {});
    await tapVisible(tester, find.text('Guardians'));
    expect(find.text('Email or username'), findsOneWidget);
    expect(find.text('Organization code'), findsNothing);
    await tester.enterText(find.byType(TextFormField).first, 'ayesha.parent');
    await tester.pumpAndSettle();
    expect(find.text('Organization code'), findsOneWidget);
  });

  testWidgets('the menu shows the school logo and colour; a bad colour falls back to Edura green', (
    tester,
  ) async {
    Future<void> openMenu(Map<String, Object?> brand) async {
      await start(tester, {
        ...studentRoutes(),
        'GET /auth/me': (_) => ok({...studentMe, 'institutionSlug': 'demo', ...brand}),
      }, secure: storedCookie);
      await tapVisible(tester, tab('Menu'));
    }

    Color band() => (tester.widget<Container>(find.byKey(const Key('brand-band'))).color)!;

    await openMenu({'brandColor': '#AA3366', 'hasLogo': true});
    expect(band(), const Color(0xFFAA3366));
    expect(find.byKey(const Key('school-logo')), findsOneWidget);
    // A wide banner logo is boxed, so the school name beside it keeps its room.
    final logo = tester.widget<Image>(find.byKey(const Key('school-logo')));
    expect((logo.width, logo.fit), (44.0, BoxFit.contain));

    await openMenu({'brandColor': 'red', 'hasLogo': false});
    expect(band(), Edu.primary);
    expect(find.byKey(const Key('school-logo')), findsNothing);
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
    await tester.scrollUntilVisible(find.textContaining('3 class days in a row'), 300);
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
    expect(find.text('Ayesha’s day'), findsOneWidget);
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
    await tester.scrollUntilVisible(find.text('Bilal’s day'), -300);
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
      'GET /audit/record/fee_voucher/v1': (_) => ok(<Object>[]),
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
    await tester.pumpAndSettle(); // History, which the scroll has just reached, finishes loading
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

  group('student profile, letters, history and read aloud', () {
    GoRouter router(WidgetTester tester) => GoRouter.of(tester.element(find.byType(NavigationBar)));

    Map<String, Answer Function(RequestOptions)> staffRoutes({List<String> more = const []}) => {
      'GET /auth/me': (_) => ok(adminMe(morePermissions: more)),
      'GET /dashboard': (_) => ok(dashboard),
      'GET /audit': (_) => ok(<Object>[]),
      'GET /communications/notifications': (_) => ok(<Object>[]),
      'GET /people/students': (_) => ok([studentRow]),
      'GET /custom-fields': (_) => ok(customFields),
      'GET /audit/record/user/s1': (_) => ok([
        {
          'id': 'h1',
          'at': '2026-12-03 10:00:00+05',
          'actor': 'Sara Ahmed',
          'action': 'people.student.updated',
          'area': 'People',
          'text': 'Sara Ahmed changed the roll number of Ayesha Khan from 11 to 12',
          'entityType': 'user',
          'entityId': 's1',
          'meta': <String, Object?>{},
          'campus': 'Main campus',
        },
      ]),
    };

    testWidgets('a student’s profile: details and custom fields, opened from Collect fee', (tester) async {
      final api = await start(tester, {
        ...staffRoutes(),
        'GET /fees/vouchers/by-number/1041': (_) => ok({
          ...vouchers.first,
          'studentUserId': 's1',
          'student': {'className': 'Grade 7', 'sectionName': 'B', 'rollNo': '12'},
          'payments': <Object>[],
        }),
      }, secure: storedCookie);
      router(tester).go('/collect-fee');
      await tester.pumpAndSettle();
      await tester.enterText(find.byType(TextField).first, '1041');
      await tapVisible(tester, find.text('Find'));
      await tapVisible(tester, find.text('Open student'));

      expect(api.requests.firstWhere((r) => r.path == '/custom-fields').queryParameters, {
        'audience': 'student',
      });
      expect(find.text('Ayesha Khan'), findsOneWidget);
      expect(find.text('@ayesha.khan · Grade 7 · B, roll 12'), findsOneWidget);
      expect(find.text('Admission no: ADM-1042'), findsOneWidget);
      expect(find.text('Date of birth: 9 Mar 2014'), findsOneWidget);
      expect(find.text('Guardian: Imran Khan · 0300 1234567'), findsOneWidget);
      expect(find.text('Blood group: A+'), findsOneWidget);
      expect(find.text('Twin: Yes'), findsOneWidget);
      expect(find.textContaining('Old note'), findsNothing); // archived: hidden
      expect(find.text('Letters'), findsNothing); // no letters:issue
      // audit:read: the record's history, as sentences with the Pakistan time.
      await tester.scrollUntilVisible(find.text('History'), 300);
      expect(find.text('Sara Ahmed changed the roll number of Ayesha Khan from 11 to 12'), findsOneWidget);
      expect(find.text('3 Dec 2026 · 10:00'), findsOneWidget);
      expect(api.calls, contains('GET /audit/record/user/s1'));
    });

    testWidgets('a teacher opens a student’s profile from the register', (tester) async {
      await start(tester, {
        ...teacherRoutes(),
        'GET /auth/me': (_) => ok(
          roleMe(
            'teacher',
            userId: 't1',
            permissions: ['academics:read', 'attendance:read', 'attendance:mark', 'people:read'],
          ),
        ),
        'GET /people/students': (_) => ok([studentRow]),
        'GET /custom-fields': (_) => ok(customFields),
        'GET /courses': (_) => ok(<Object>[]),
      }, secure: storedCookie);
      router(tester).go('/attendance/k1');
      await tester.pumpAndSettle();
      await tapVisible(tester, find.text('Ayesha Khan'));
      expect(find.text('Admission no: ADM-1042'), findsOneWidget);
      expect(find.text('History'), findsNothing); // no audit:read
    });

    testWidgets('letters on a profile: list, download, then preview and issue one', (tester) async {
      final opened = <String>[];
      final api = await start(
        tester,
        {
          ...staffRoutes(more: ['letters:issue']),
          'GET /letters': (_) => ok(issuedLetters),
          'GET /letters/templates': (_) => ok(letterTemplates),
          'GET /letters/l1/pdf': (_) => ok('%PDF-1.7'),
          'GET /letters/l2/pdf': (_) => ok('%PDF-1.7'),
          'POST /letters/preview': (_) => ok({
            'title': 'School Leaving Certificate',
            'body': 'This is to certify that Ayesha Khan left on 8 Dec 2026. Reason: Moving city.',
          }),
          'POST /letters': (_) => const Answer(201, {'id': 'l2', 'serial': 'LTR-2026-0002'}),
        },
        secure: storedCookie,
        overrides: [
          pdfOpenerProvider.overrideWithValue((bytes, name) async {
            opened.add(name);
            return null;
          }),
        ],
      );
      router(tester).go('/students/s1');
      await tester.pumpAndSettle();
      await tester.scrollUntilVisible(find.text('Letters'), 300);
      expect(api.requests.firstWhere((r) => r.path == '/letters').queryParameters, {'userId': 's1'});
      expect(find.text('LTR-2026-0001 · 5 Dec 2026 · Issued by Sara Ahmed'), findsOneWidget);

      await tapVisible(tester, find.text('Download'));
      expect(api.calls.last, 'GET /letters/l1/pdf');
      expect(opened, ['letter-LTR-2026-0001.pdf']);

      await tapVisible(tester, find.text('Issue a letter'));
      expect(find.widgetWithText(ChoiceChip, 'Character Certificate'), findsOneWidget);
      expect(find.text('Experience Certificate'), findsNothing); // a staff letter
      await tapVisible(tester, find.widgetWithText(ChoiceChip, 'School Leaving Certificate'));
      await tester.enterText(find.widgetWithText(TextField, 'Reason'), 'Moving city');
      await tapVisible(tester, find.widgetWithText(OutlinedButton, 'Preview'));
      expect(api.requests.lastWhere((r) => r.path == '/letters/preview').data, {
        'templateKey': 'leaving',
        'userId': 's1',
        'inputs': {'reason': 'Moving city', 'leaving_date': isoDay(nowPk())},
      });
      expect(
        find.text('This is to certify that Ayesha Khan left on 8 Dec 2026. Reason: Moving city.'),
        findsOneWidget,
      );

      final lists = api.calls.where((c) => c == 'GET /letters').length;
      await tapVisible(tester, find.widgetWithText(FilledButton, 'Issue letter'));
      expect(api.requests.lastWhere((r) => r.method == 'POST' && r.path == '/letters').data, {
        'templateKey': 'leaving',
        'userId': 's1',
        'title': 'School Leaving Certificate',
        'body': 'This is to certify that Ayesha Khan left on 8 Dec 2026. Reason: Moving city.',
      });
      expect(opened.last, 'letter-LTR-2026-0002.pdf'); // opens, as on the website
      expect(api.calls.where((c) => c == 'GET /letters').length, greaterThan(lists)); // list reloaded
      expect(find.text('Issue letter'), findsNothing); // the sheet is closed
    });

    testWidgets('a voucher’s History shows only with audit:read', (tester) async {
      Map<String, Answer Function(RequestOptions)> routes(Map<String, Object?> me) => {
        'GET /auth/me': (_) => ok(me),
        'GET /dashboard': (_) => ok(dashboard),
        'GET /audit': (_) => ok(<Object>[]),
        'GET /communications/notifications': (_) => ok(<Object>[]),
        'GET /fees/vouchers/v1': (_) => ok({
          ...vouchers.first,
          'voucherNo': 100015,
          'student': {'className': 'Grade 7', 'sectionName': 'B', 'rollNo': '12'},
          'payments': <Object>[],
        }),
        'GET /audit/record/fee_voucher/v1': (_) => ok([
          {
            'id': 'h2',
            'at': '2026-12-03 10:00:00+05',
            'actor': 'Ayesha Khan',
            'action': 'finance.payment.recorded',
            'area': 'Fees',
            'text': 'Ayesha Khan recorded a payment of PKR 2,500 on voucher 100015',
            'entityType': 'fee_voucher',
            'entityId': 'v1',
            'meta': <String, Object?>{},
            'campus': 'Main campus',
          },
        ]),
      };
      final api = await start(tester, routes(adminMe()), secure: storedCookie);
      router(tester).go('/fees/v1');
      await tester.pumpAndSettle();
      await tester.scrollUntilVisible(find.text('History'), 300);
      expect(find.text('Ayesha Khan recorded a payment of PKR 2,500 on voucher 100015'), findsOneWidget);
      expect(api.calls, contains('GET /audit/record/fee_voucher/v1'));
    });

    testWidgets('a voucher without audit:read has no History and asks for none', (tester) async {
      final me = {
        ...adminMe(),
        'permissions': ['fees:read', 'fees:manage'],
      };
      final api = await start(tester, {
        'GET /auth/me': (_) => ok(me),
        'GET /dashboard': (_) => ok(dashboard),
        'GET /communications/notifications': (_) => ok(<Object>[]),
        'GET /fees/vouchers/v1': (_) => ok({
          ...vouchers.first,
          'student': {'className': 'Grade 7', 'sectionName': 'B', 'rollNo': '12'},
          'payments': <Object>[],
        }),
      }, secure: storedCookie);
      router(tester).go('/fees/v1');
      await tester.pumpAndSettle();
      await tester.scrollUntilVisible(find.text('Payments received'), 300);
      expect(find.text('History'), findsNothing);
      expect(api.calls.where((c) => c.contains('/audit/record')), isEmpty);
    });

    testWidgets('guardian: My Letters in the menu lists each child’s letters and opens the PDF', (
      tester,
    ) async {
      final opened = <String>[];
      final api = await start(
        tester,
        {
          ...guardianRoutes(),
          'GET /letters/mine': (o) => ok(o.queryParameters['studentId'] == 's1' ? issuedLetters : <Object>[]),
          'GET /letters/l1/pdf': (_) => ok('%PDF-1.7'),
        },
        secure: storedCookie,
        overrides: [
          pdfOpenerProvider.overrideWithValue((bytes, name) async {
            opened.add(name);
            return null;
          }),
        ],
      );
      await tapVisible(tester, tab('Menu'));
      await tapVisible(tester, find.text('Results'));
      await tapVisible(tester, find.text('My Letters'));
      expect(api.requests.last.queryParameters, {'studentId': 's1'}); // the first child
      expect(find.text('School Leaving Certificate'), findsOneWidget);
      expect(find.text('LTR-2026-0001 · 5 Dec 2026'), findsOneWidget);

      await tapVisible(tester, find.widgetWithText(ChoiceChip, 'Bilal Khan'));
      expect(api.requests.last.queryParameters, {'studentId': 's2'});
      expect(find.text('No letters yet'), findsOneWidget);

      await tapVisible(tester, find.widgetWithText(ChoiceChip, 'Ayesha Khan'));
      await tapVisible(tester, find.text('School Leaving Certificate'));
      expect(api.calls.last, 'GET /letters/l1/pdf');
      expect(opened.single, 'letter-LTR-2026-0001.pdf');
    });

    testWidgets('student: My Letters asks for her own, with no studentId', (tester) async {
      final api = await start(tester, {
        ...studentRoutes(),
        'GET /letters/mine': (_) => ok(issuedLetters),
      }, secure: storedCookie);
      router(tester).go('/letters');
      await tester.pumpAndSettle();
      expect(api.requests.last.queryParameters, isEmpty);
      expect(find.text('School Leaving Certificate'), findsOneWidget);
    });

    // os-s7: the published timetable (generating one is a website job).
    testWidgets('student: Timetable lists the week by day with clock times', (tester) async {
      final api = await start(tester, studentRoutes(), secure: storedCookie);
      router(tester).go('/timetable');
      await tester.pumpAndSettle();
      expect(api.calls, contains('GET /me/timetable'));
      expect(find.text('Mathematics'), findsWidgets);
      expect(find.text('08:00–08:45 · Grade 7 · Sana Malik · Room 4'), findsOneWidget);
      expect(find.text('Today'), findsOneWidget);
    });

    testWidgets('teacher: Timetable lists her own published lessons', (tester) async {
      final api = await start(tester, teacherRoutes(), secure: storedCookie);
      router(tester).go('/timetable');
      await tester.pumpAndSettle();
      expect(api.requests.where((r) => r.path == '/timetable/view').last.queryParameters, {
        'teacherUserId': 't1',
      });
      expect(find.text('Science'), findsOneWidget);
      expect(find.text('Mathematics'), findsOneWidget);
    });

    testWidgets('guardian: one chip per child, and an empty week says so', (tester) async {
      await start(tester, {
        ...guardianRoutes(),
        'GET /me/timetable': (_) => ok([
          {
            'studentUserId': 's1',
            'studentName': 'Ayesha Khan',
            'entries': [
              {'classId': 'k1', 'className': 'Grade 7', 'day': 1, 'periodId': 'p1', 'subject': 'English'},
            ],
          },
          {'studentUserId': 's2', 'studentName': 'Bilal Khan', 'entries': <Object>[]},
        ]),
      }, secure: storedCookie);
      router(tester).go('/timetable');
      await tester.pumpAndSettle();
      expect(find.text('English'), findsOneWidget);
      expect(find.text('Monday'), findsOneWidget);
      await tapVisible(tester, find.widgetWithText(ChoiceChip, 'Bilal Khan'));
      expect(find.text('No timetable yet'), findsOneWidget);
    });

    testWidgets('Rahbar: an answer can be read aloud, and stopped', (tester) async {
      final speaker = FakeSpeaker();
      await start(
        tester,
        {
          ...guardianRoutes(),
          'POST /assistant/ask': (_) => ok({
            'kind': 'answer',
            'lang': 'en',
            'title': 'Fees still due: PKR 3,200',
            'lines': ['December fee, due 10 Dec 2026'],
            'link': null,
            'suggestions': <String>[],
          }),
        },
        secure: storedCookie,
        overrides: [ttsSpeakerProvider.overrideWithValue(speaker)],
      );
      await tapVisible(tester, find.text('Rahbar'));
      await tapVisible(tester, find.text('What can you do?'));
      // The newest answer is first in the list.
      await tapVisible(tester, find.byTooltip('Read aloud').first);
      expect(speaker.spoken, ['Fees still due: PKR 3,200\nDecember fee, due 10 Dec 2026']);
      expect(find.byTooltip('Stop reading'), findsOneWidget);

      await tapVisible(tester, find.byTooltip('Stop reading'));
      expect(speaker.stops, 1);
      expect(find.byTooltip('Stop reading'), findsNothing);

      await tapVisible(tester, find.byTooltip('Read aloud').first);
      speaker.finish(); // the voice reaches the end by itself
      await tester.pumpAndSettle();
      expect(find.byTooltip('Stop reading'), findsNothing);
    });

    testWidgets('Rahbar: reading a second answer stops the first and resets its button', (tester) async {
      final speaker = FakeSpeaker();
      var asked = 0;
      await start(
        tester,
        {
          ...guardianRoutes(),
          'POST /assistant/ask': (_) => ok({
            'kind': 'answer',
            'lang': 'en',
            'title': ++asked == 1 ? 'Answer one' : 'Answer two',
            'lines': <String>[],
            'link': null,
            'suggestions': <String>[],
          }),
        },
        secure: storedCookie,
        overrides: [ttsSpeakerProvider.overrideWithValue(speaker)],
      );
      await tapVisible(tester, find.text('Rahbar'));
      await tapVisible(tester, find.text('What can you do?'));
      await tester.enterText(find.byType(TextField), 'and again?');
      await tapVisible(tester, find.text('Ask'));
      Finder inAnswer(String title, String tooltip) =>
          find.descendant(of: find.widgetWithText(Row, title), matching: find.byTooltip(tooltip));

      await tapVisible(tester, inAnswer('Answer two', 'Read aloud'));
      expect(inAnswer('Answer two', 'Stop reading'), findsOneWidget);

      // The second answer takes the voice: the first button resets, the voice is stopped first.
      await tapVisible(tester, inAnswer('Answer one', 'Read aloud'));
      expect(speaker.events, ['speak', 'stop', 'speak']);
      expect(speaker.spoken, ['Answer two', 'Answer one']);
      expect(inAnswer('Answer one', 'Stop reading'), findsOneWidget);
      expect(inAnswer('Answer two', 'Read aloud'), findsOneWidget);
      expect(find.byTooltip('Stop reading'), findsOneWidget);

      // The reset button's late "done" (its text was cut off) must not reset the one now reading.
      speaker.finishOf('Answer two');
      await tester.pumpAndSettle();
      expect(inAnswer('Answer one', 'Stop reading'), findsOneWidget);

      await tapVisible(tester, inAnswer('Answer one', 'Stop reading'));
      expect(speaker.events, ['speak', 'stop', 'speak', 'stop']);
      expect(find.byTooltip('Stop reading'), findsNothing);
    });

    testWidgets('Rahbar: closing the sheet stops the reading', (tester) async {
      final speaker = FakeSpeaker();
      await start(
        tester,
        {
          ...guardianRoutes(),
          'POST /assistant/ask': (_) => ok({
            'kind': 'answer',
            'lang': 'en',
            'title': 'Fees still due: PKR 3,200',
            'lines': <String>[],
            'link': null,
            'suggestions': <String>[],
          }),
        },
        secure: storedCookie,
        overrides: [ttsSpeakerProvider.overrideWithValue(speaker)],
      );
      await tapVisible(tester, find.text('Rahbar'));
      await tapVisible(tester, find.text('What can you do?'));
      await tapVisible(tester, find.byTooltip('Read aloud').first);
      expect(speaker.spoken, ['Fees still due: PKR 3,200']);
      expect(speaker.stops, 0);

      await tapVisible(tester, find.byTooltip('Close'));
      expect(find.text('Fees still due: PKR 3,200'), findsNothing); // the sheet is gone
      expect(speaker.stops, 1);
    });

    testWidgets('a student’s profile without people:read is a plain refusal and fetches nothing', (
      tester,
    ) async {
      final api = await start(tester, {
        ...teacherRoutes(),
        'GET /people/students': (_) => ok([studentRow]),
        'GET /custom-fields': (_) => ok(customFields),
      }, secure: storedCookie);
      router(tester).go('/students/s1');
      await tester.pumpAndSettle();
      expect(find.text('You do not have access to this page.'), findsOneWidget);
      expect(find.text('Ayesha Khan'), findsNothing);
      expect(api.calls.where((c) => c.contains('/people/students') || c.contains('/custom-fields')), isEmpty);
    });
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

  test('website links open the app’s own screen when it has one', () {
    expect(appRoute('/academics/attendance'), '/attendance');
    expect(appRoute('/finance/collect?no=12'), '/collect-fee');
    expect(appRoute('/communications/inbox'), '/notifications');
    expect(appRoute('/fees'), '/fees');
    expect(
      appRoute('/fees/0b7d3c1e-1111-4222-8333-444455556666'),
      '/fees/0b7d3c1e-1111-4222-8333-444455556666',
    );
    expect(appRoute('/fees/new'), isNull); // creating vouchers is website-only
    expect(
      appRoute('/students/0b7d3c1e-1111-4222-8333-444455556666'),
      '/students/0b7d3c1e-1111-4222-8333-444455556666',
    );
    expect(appRoute('/students/new'), isNull);
    expect(appRoute('/messages/review'), isNull);
    expect(appRoute('/results/gradebook'), isNull);
    expect(appRoute('/results/certificates'), '/results/certificates');
    expect(appRoute('/results/leaderboard'), '/results/leaderboard');
    expect(appRoute('/results/my-class'), '/results/my-class');
    expect(appRoute('/results/my-certificates'), '/results/my-certificates');
    expect(
      appRoute('/results/certificates/new?classId=k1&top3=s1,s2'),
      '/results/certificates/new?classId=k1&top3=s1,s2',
    );
    expect(
      appRoute('/results/certificate-designs/0b7d3c1e-1111-4222-8333-444455556666'),
      '/results/certificate-designs/0b7d3c1e-1111-4222-8333-444455556666',
    );
  });

  testWidgets('office: collect a fee at the counter by voucher number', (tester) async {
    final voucher = {
      ...vouchers.first,
      'student': {'className': 'Grade 7', 'sectionName': 'B', 'rollNo': '12'},
      'payments': <Object>[],
    };
    final api = await start(tester, {
      'GET /auth/me': (_) => ok(adminMe()),
      'GET /dashboard': (_) => ok(dashboard),
      'GET /audit': (_) => ok(<Object>[]),
      'GET /communications/notifications': (_) => ok(<Object>[]),
      'GET /fees/vouchers/by-number/999': (_) => problem(404, 'RESOURCE_NOT_FOUND'),
      'GET /fees/vouchers/by-number/1041': (_) => ok(voucher),
      'POST /fees/vouchers/v1/payments': (_) => problem(422, 'FEE_OVERPAYMENT'),
    }, secure: storedCookie);
    await tester.scrollUntilVisible(find.text('Collect fee'), 300);
    await tapVisible(tester, find.text('Collect fee'));
    expect(
      find.text('Type the number printed on the family’s voucher, then record what they paid.'),
      findsOneWidget,
    );

    await tester.enterText(find.byType(TextField).first, '999');
    await tapVisible(tester, find.text('Find'));
    expect(find.text('No voucher with number 999. Check the number on the family’s copy.'), findsOneWidget);

    await tester.enterText(find.byType(TextField).first, '1041');
    await tapVisible(tester, find.text('Find'));
    expect(find.text('Voucher 1041 · December fee'), findsOneWidget);
    expect(find.text('Ayesha Khan · Grade 7 · B · Roll 12 · Due 10 Dec 2026'), findsOneWidget);
    final amount = find.widgetWithText(TextField, 'Amount received (PKR)');
    await tester.scrollUntilVisible(amount, 300, scrollable: find.byType(Scrollable).first);
    expect(tester.widget<TextField>(amount).controller!.text, '3200'); // what is still due

    // More than is due: stopped on the phone, nothing sent.
    await tester.enterText(amount, '5000');
    await tapVisible(tester, find.widgetWithText(FilledButton, 'Record payment'));
    expect(find.text('That is more than the PKR 3,200 still due.'), findsOneWidget);
    expect(api.calls.where((c) => c.startsWith('POST')), isEmpty);

    await tester.enterText(amount, '2000');
    await tester.enterText(find.widgetWithText(TextField, 'Reference (optional)'), 'R-55');
    await tapVisible(tester, find.widgetWithText(FilledButton, 'Record payment'));
    expect(find.text('Record PKR 2,000?'), findsOneWidget);
    await tapVisible(
      tester,
      find.descendant(of: find.byType(AlertDialog), matching: find.text('Record payment')),
    );
    final post = api.requests.lastWhere((r) => r.method == 'POST');
    expect(post.data, {
      'amountPkr': 2000,
      'receivedOn': isoDay(nowPk()),
      'method': 'cash',
      'reference': 'R-55',
    });
    expect(find.text('That is more than the PKR 3,200 still due.'), findsOneWidget); // the server said so

    api.routes['POST /fees/vouchers/v1/payments'] = (_) => const Answer(201, {'id': 'p9'});
    api.routes['GET /fees/vouchers/by-number/1041'] = (_) => ok({
      ...voucher,
      'paidMinor': 520000,
      'balanceMinor': 0,
      'status': 'paid',
      'payments': [
        {'id': 'p9', 'amountMinor': 320000, 'receivedOn': '2026-12-08', 'method': 'cash'},
      ],
    });
    await tester.enterText(amount, '3200');
    await tapVisible(tester, find.widgetWithText(FilledButton, 'Record payment'));
    await tapVisible(
      tester,
      find.descendant(of: find.byType(AlertDialog), matching: find.text('Record payment')),
    );
    expect(find.text('PKR 3,200 recorded.'), findsOneWidget);
    await tester.scrollUntilVisible(
      find.text('This voucher is paid in full.'),
      300,
      scrollable: find.byType(Scrollable).first,
    );
    expect(find.text('Payments on this voucher'), findsOneWidget);
  });

  testWidgets('voucher PDFs: staff and families get the server’s file opened on the phone', (tester) async {
    final opened = <(String, int)>[];
    final api = await start(
      tester,
      {
        ...guardianRoutes(),
        'GET /me/fees': (_) => ok(vouchers),
        'GET /me/fees/v1/pdf': (_) => ok('%PDF-1.7'),
      },
      secure: storedCookie,
      overrides: [
        pdfOpenerProvider.overrideWithValue((bytes, name) async {
          opened.add((name, bytes.length));
          return null;
        }),
      ],
    );
    GoRouter.of(tester.element(find.byType(NavigationBar))).go('/fees');
    await tester.pumpAndSettle();
    await tapVisible(tester, find.text('Download PDF').first);
    expect(api.calls.last, 'GET /me/fees/v1/pdf');
    expect(opened.single.$1, 'voucher-1041.pdf');
    expect(opened.single.$2, greaterThan(0));
  });

  testWidgets('messages: conversations, one conversation, a reply, and a new conversation', (tester) async {
    final api = await start(tester, {
      ...guardianRoutes(),
      'GET /messages/threads': (_) => ok([
        {
          'id': 't1',
          'with': {'id': 'u9', 'name': 'Sana Malik'},
          'last': 'See you at the meeting',
          'lastAt': '2026-12-08 09:00:00+05',
          'unread': 2,
        },
      ]),
      'GET /messages/threads/t1': (_) => ok({
        'with': {'id': 'u9', 'name': 'Sana Malik'},
        'canSend': true,
        'messages': [
          {
            'id': 'm1',
            'mine': true,
            'body': 'Is the meeting on Friday?',
            'at': '2026-12-08 08:50:00+05',
            'file': null,
            'status': 'read',
          },
          {
            'id': 'm2',
            'mine': false,
            'body': 'See you at the meeting',
            'at': '2026-12-08 09:00:00+05',
            'file': {'id': 'f1', 'kind': 'doc', 'name': 'agenda.pdf', 'size': 2000, 'duration': null},
          },
        ],
      }),
      'POST /messages/threads/t1/messages': (_) => const Answer(204),
      'GET /messages/recipients': (o) => ok([
        if (!'${o.queryParameters['q'] ?? ''}'.contains('z'))
          {'id': 'u9', 'name': 'Sana Malik', 'kind': 'teacher'},
        {'id': 'u8', 'name': 'Zainab Ali', 'kind': 'class_teacher'},
      ]),
      'POST /messages/threads': (_) => const Answer(201, {'id': 't1'}),
    }, secure: storedCookie);
    await tapVisible(tester, find.text('Message a teacher'));
    expect(find.text('New message'), findsWidgets);
    await tester.enterText(find.byType(TextField), 'z');
    await tester.pump(const Duration(milliseconds: 400));
    await tester.pumpAndSettle();
    expect(api.requests.last.queryParameters, {'q': 'z'});
    expect(find.text('Sana Malik'), findsNothing);
    await tapVisible(tester, find.text('Zainab Ali'));
    expect(find.text('To Zainab Ali'), findsOneWidget);
    expect(find.text('Class teacher'), findsOneWidget);
    await tapVisible(tester, find.text('Send'));
    expect(find.text('Write a message first.'), findsOneWidget);
    await tester.enterText(find.byType(TextField), 'Hello, a question about homework');
    await tapVisible(tester, find.text('Send'));
    expect(api.requests.lastWhere((r) => r.method == 'POST').data, {
      'toUserId': 'u8',
      'body': 'Hello, a question about homework',
    });

    // Lands in the conversation: bubbles, ticks on mine, a file by name; no Rahbar over the box.
    expect(find.text('Is the meeting on Friday?'), findsOneWidget);
    expect(find.textContaining('· Read'), findsOneWidget);
    expect(find.text('Attachment: agenda.pdf (open it on the Edura website)'), findsOneWidget);
    expect(find.text('Rahbar'), findsNothing);
    await tester.enterText(find.byType(TextField), 'Thank you');
    await tapVisible(tester, find.byTooltip('Send'));
    expect(api.requests.lastWhere((r) => r.method == 'POST').data, {'body': 'Thank you'});

    await tapVisible(tester, find.byTooltip('All conversations'));
    expect(find.text('See you at the meeting'), findsOneWidget);
    expect(find.text('2'), findsOneWidget); // unread
  });

  testWidgets('Rahbar: asks, shows the answer, and its link opens the app’s screen', (tester) async {
    final api = await start(tester, {
      ...guardianRoutes(),
      'GET /me/fees': (_) => ok(vouchers),
      'POST /assistant/ask': (o) => ok({
        'kind': 'answer',
        'lang': 'en',
        'title': 'Fees still due: PKR 3,200',
        'lines': ['December fee, due 10 Dec 2026'],
        'link': {'href': '/fees', 'label': 'Open fees'},
        'suggestions': ['Attendance this month'],
      }),
    }, secure: storedCookie);
    await tapVisible(tester, find.text('Rahbar'));
    expect(
      find.text('Hi, I am Rahbar. Ask me how to do something in Edura, or about your data.'),
      findsOneWidget,
    );
    await tapVisible(tester, find.text('What can you do?'));
    expect(api.requests.last.data, {'text': 'What can you do?'});
    expect(find.text('Fees still due: PKR 3,200'), findsOneWidget);
    expect(find.text('•  December fee, due 10 Dec 2026'), findsOneWidget);
    expect(find.widgetWithText(ActionChip, 'Attendance this month'), findsOneWidget);

    api.routes.remove('POST /assistant/ask'); // offline
    await tester.enterText(find.byType(TextField), 'and attendance?');
    await tapVisible(tester, find.text('Ask'));
    expect(find.text('Could not reach Edura. Check your connection and try again.'), findsOneWidget);

    await tapVisible(tester, find.text('Open fees'));
    expect(
      find.text(
        'Fee vouchers and what is still due. Pay online if your organization offers it, or at the office or the bank and quote the voucher number; the organization records the payment here.',
      ),
      findsOneWidget,
    );
  });

  testWidgets('a notification with a link opens its screen and is marked read', (tester) async {
    final api = await start(tester, {
      ...guardianRoutes(),
      'GET /communications/notifications': (_) => ok([
        {...notifications.first, 'link': '/fees'},
      ]),
      'POST /communications/notifications/n1/read': (_) => const Answer(204),
      'GET /me/fees': (_) => ok(vouchers),
    }, secure: storedCookie);
    await tapVisible(tester, tab('Notifications'));
    await tapVisible(tester, find.text('December vouchers are ready'));
    expect(api.calls, contains('POST /communications/notifications/n1/read'));
    expect(find.text('December fee'), findsOneWidget);
  });

  testWidgets('wrong door and forgot password are explained', (tester) async {
    await start(tester, {'POST /auth/login': (_) => problem(403, 'AUTH_WRONG_SIGN_IN_DOOR')});
    await tapVisible(tester, find.text('Teachers'));
    await tester.enterText(find.byType(TextFormField).at(0), 'office@greenfield.edu.pk');
    await tester.enterText(find.byType(TextFormField).at(1), 'x');
    await tapVisible(tester, find.text('Sign in'));
    expect(find.textContaining('signs in through a different door'), findsOneWidget);
    await tapVisible(tester, find.text('Forgot password?'));
    expect(find.textContaining('Ask your organization’s administrator'), findsOneWidget);
  });

  test('problem bodies of downloads, and the dashboard’s school year, read like the website', () {
    final o = RequestOptions(path: '/me/fees/v1/pdf');
    DioException err(Object? data) => DioException.badResponse(
      statusCode: 404,
      requestOptions: o,
      response: Response(requestOptions: o, statusCode: 404, data: data),
    );
    // A PDF request reads bytes, so its error arrives as bytes too.
    expect(errorCode(err(utf8.encode('{"code":"RESOURCE_NOT_FOUND"}'))), 'RESOURCE_NOT_FOUND');
    expect(errorCode(err(<int>[37, 80, 68, 70])), 'HTTP_404');
    expect(friendlyError(err({'code': 'CAMPUS_NOT_SELECTED'})), contains('Working in'));
    // A code the app has no words for falls back on Google's standard code.
    final unknown = err({'code': 'SOME_NEW_CODE', 'canonicalCode': 'FAILED_PRECONDITION'});
    expect(canonicalCode(unknown), 'FAILED_PRECONDITION');
    expect(friendlyError(unknown), contains('current state'));
    expect(friendlyError(err({'code': 'SOME_NEW_CODE'})), 'Something went wrong. Please try again.');
    String? period(Map<String, dynamic> j) => DashboardData(j, const []).period;
    expect(period({'session': '2026-27', 'term': 'Term 1'}), 'Session 2026-27 · Term 1');
    expect(period({'session': 'Session 2026-27', 'term': 'session 2026-27'}), 'Session 2026-27');
    expect(period({'session': null}), isNull);
  });

  testWidgets('owner across campuses: Account → Working in switches campus and reloads Home', (tester) async {
    String? campusId;
    final api = await start(tester, {
      'GET /auth/me': (_) => ok({
        ...adminMe(),
        'roles': ['owner'],
        'campus': campusId == null ? null : {'id': campusId, 'name': 'City campus'},
        'orgLevel': campusId == null,
        'canOrgLevel': true,
        'campuses': [
          {'id': 'c1', 'name': 'Main campus'},
          {'id': 'c2', 'name': 'City campus'},
        ],
        'institutes': [
          {'id': 'i1', 'slug': 'greenfield', 'name': 'Greenfield School'},
        ],
      }),
      'GET /dashboard': (_) => ok(dashboard),
      'GET /audit': (_) => ok(<Object>[]),
      'GET /communications/notifications': (_) => ok(<Object>[]),
      'GET /auth/account': (_) => ok({'email': 'owner@greenfield.edu.pk', 'roles': <Object>[]}),
      'POST /auth/scope': (o) {
        campusId = (o.data as Map)['campusId'] as String?;
        return ok(null, cookie: 'edura_session=tok456; Max-Age=86400; Path=/; HttpOnly');
      },
    }, secure: storedCookie);

    await tapVisible(tester, tab('Account'));
    expect(find.text('All campuses'), findsOneWidget);
    expect(find.text('Greenfield School'), findsOneWidget); // one school: nothing to choose
    await tapVisible(tester, find.text('All campuses'));
    expect(find.text('Working in'), findsOneWidget);
    await tapVisible(tester, find.text('City campus'));
    expect(api.requests.lastWhere((r) => r.method == 'POST').data, {'campusId': 'c2'});
    expect(await stored(), 'edura_session=tok456'); // the rotated session
    expect(api.requests.last.path, isNot('/auth/scope'));
    expect(find.text('A calmer day'), findsOneWidget); // back on Home
    await tapVisible(tester, tab('Account'));
    expect(find.text('City campus'), findsOneWidget);
  });

  testWidgets('student: My Certificates in the menu lists hers and opens the PDF', (tester) async {
    final opened = <String>[];
    final api = await start(
      tester,
      {
        ...studentRoutes(),
        'GET /certificates/mine': (_) => ok([
          {
            'id': 'cert1',
            'kind': 'merit',
            'title': 'Certificate of Merit',
            'issuedOn': '2026-12-05',
            'serial': 'CRT-2026-AB12CD34',
          },
        ]),
        'GET /certificates/cert1/pdf': (_) => ok('%PDF-1.7'),
      },
      secure: storedCookie,
      overrides: [
        pdfOpenerProvider.overrideWithValue((bytes, name) async {
          opened.add(name);
          return null;
        }),
      ],
    );
    await tapVisible(tester, tab('Menu'));
    await tapVisible(tester, find.text('Results'));
    expect(find.text('My Class Rank'), findsOneWidget);
    expect(find.text('Class Leaderboard'), findsNothing);
    expect(find.text('Certificate Designs'), findsNothing);
    await tapVisible(tester, find.text('My Certificates'));
    expect(find.text('My Certificates'), findsOneWidget); // the title; the menu has closed
    expect(find.text('Merit · 5 Dec 2026'), findsOneWidget);
    expect(api.requests.last.queryParameters, isEmpty); // her own: no studentId
    await tapVisible(tester, find.text('Certificate of Merit'));
    expect(api.calls.last, 'GET /certificates/cert1/pdf');
    expect(opened.single, 'certificate-CRT-2026-AB12CD34.pdf');
  });

  testWidgets('student: her class leaderboard, her place, and another term', (tester) async {
    Map<String, Object?> board(String? termId) => {
      'class': {'id': 'k1', 'name': 'Grade 7 · B'},
      'period': {'termId': termId, 'name': termId == null ? '2026–27 (whole year)' : 'Winter term'},
      'terms': [
        {'id': 'tm1', 'name': 'Winter term'},
      ],
      'top': [
        {'rank': 1, 'name': 'Bilal Ahmed', 'score': 91.5, 'you': false},
        {'rank': 2, 'name': 'Ayesha Khan', 'score': 80, 'you': true},
      ],
      'you': {'rank': 2, 'score': 80, 'of': 28},
    };
    final api = await start(tester, {
      ...studentRoutes(),
      'GET /results/leaderboard/mine': (o) => ok(board(o.queryParameters['termId'] == 'year' ? null : 'tm1')),
    }, secure: storedCookie);
    GoRouter.of(tester.element(find.byType(NavigationBar))).go('/results/my-class');
    await tester.pumpAndSettle();
    expect(find.text('You are #2 of 28'), findsOneWidget);
    expect(find.text('Bilal Ahmed'), findsOneWidget);
    expect(find.text('You'), findsOneWidget); // her row is marked
    await tapVisible(tester, find.text('Whole year'));
    expect(api.requests.last.queryParameters['termId'], 'year');
    expect(find.textContaining('whole year'), findsOneWidget);
  });

  testWidgets('teacher: class leaderboard, a row’s parts, then certificates for the top 3', (tester) async {
    Map<String, Object?> parts(num exams, num att) => {
      'exams': exams,
      'tests': null,
      'quizzes': null,
      'attendance': att,
      'homework': null,
      'behaviour': null,
    };
    final api = await start(tester, {
      ...teacherRoutes(),
      'GET /auth/me': (_) => ok(
        roleMe('teacher', userId: 't1', permissions: ['academics:read', 'results:read', 'results:enter']),
      ),
      'GET /results/leaderboard/classes': (_) => ok([
        {'id': 'k1', 'name': 'Grade 7 · B'},
      ]),
      'GET /results/leaderboard': (_) => ok({
        'class': {'id': 'k1', 'name': 'Grade 7 · B'},
        'period': {'termId': 'tm1', 'name': 'Winter term', 'from': '2026-09-01', 'to': '2026-12-20'},
        'terms': [
          {'id': 'tm1', 'name': 'Winter term'},
        ],
        'weights': {
          'exams': 30,
          'tests': 20,
          'quizzes': 15,
          'attendance': 15,
          'homework': 10,
          'behaviour': 10,
        },
        'parts': ['exams', 'attendance'],
        'rows': [
          {'rank': 1, 'userId': 's1', 'name': 'Ayesha Khan', 'score': 91.5, 'parts': parts(90, 95)},
          {'rank': 2, 'userId': 's2', 'name': 'Bilal Ahmed', 'score': 80, 'parts': parts(80, 80)},
          {'rank': 3, 'userId': 's3', 'name': 'Zara Ali', 'score': 75, 'parts': parts(70, 85)},
          {'rank': 4, 'userId': 's4', 'name': 'Omar Farooq', 'score': 60, 'parts': parts(60, 60)},
        ],
      }),
      'GET /certificates/templates': (_) => ok([
        {
          'key': 'classic-navy',
          'name': 'Classic · Navy',
          'layout': 'classic',
          'palette': 'navy',
          'orientation': 'landscape',
        },
      ]),
      'GET /certificates/designs': (_) => ok(<Object>[]),
      'GET /certificates/settings': (_) => ok({'defaultTemplate': 'classic-navy'}),
      'GET /academics/classes/k1': (_) => ok({
        'id': 'k1',
        'students': [
          for (final (id, name) in [
            ('s1', 'Ayesha Khan'),
            ('s2', 'Bilal Ahmed'),
            ('s3', 'Zara Ali'),
            ('s4', 'Omar Farooq'),
          ])
            {'userId': id, 'name': name, 'rollNo': null, 'status': 'enrolled', 'archived': false},
        ],
      }),
      'POST /certificates': (_) => const Answer(201, {
        'ids': ['c1', 'c2', 'c3'],
      }),
      'GET /certificates': (_) => ok(<Object>[]),
    }, secure: storedCookie);
    GoRouter.of(tester.element(find.byType(NavigationBar))).go('/results/leaderboard');
    await tester.pumpAndSettle();
    expect(find.text('Omar Farooq'), findsOneWidget);
    expect(find.text('91.5'), findsOneWidget);

    // A row's breakdown: only the parts in use.
    await tapVisible(tester, find.text('Bilal Ahmed'));
    expect(find.text('Weight 30'), findsOneWidget);
    expect(find.text('Attendance'), findsOneWidget);
    expect(find.text('Tests'), findsNothing);
    Navigator.of(tester.element(find.text('Weight 30'))).pop(); // closes the sheet
    await tester.pumpAndSettle();

    await tapVisible(tester, find.text('Issue certificates to top 3'));
    expect(find.text('Issue certificates'), findsOneWidget);
    expect(find.text('Position'), findsOneWidget);
    expect(find.text('1st Position · No roll number'), findsOneWidget);
    expect(find.text('3rd Position · No roll number'), findsOneWidget);
    await tapVisible(tester, find.text('Issue 3 certificates'));
    final sent = api.requests.lastWhere((r) => r.method == 'POST' && r.path == '/certificates');
    expect(sent.data, {
      'kind': 'position',
      'templateKey': 'classic-navy',
      'issuedOn': isoDay(nowPk()),
      'classId': 'k1',
      'items': [
        {'studentUserId': 's1', 'title': '1st Position'},
        {'studentUserId': 's2', 'title': '2nd Position'},
        {'studentUserId': 's3', 'title': '3rd Position'},
      ],
    });
    expect(find.text('3 certificates issued.'), findsOneWidget);
    expect(find.text('No certificates issued yet.'), findsOneWidget); // back on the list
  });

  testWidgets('manager: leaderboard weights refuse all zero, then save', (tester) async {
    final api = await start(tester, {
      ...teacherRoutes(),
      'GET /auth/me': (_) =>
          ok(roleMe('teacher', userId: 't1', permissions: ['results:read', 'results:manage'])),
      'GET /results/leaderboard/weights': (_) => ok({for (final (key, _) in leaderboardParts) key: 10}),
      'PUT /results/leaderboard/weights': (_) => const Answer(204),
      'GET /results/leaderboard/classes': (_) => ok(<Object>[]),
    }, secure: storedCookie);
    GoRouter.of(tester.element(find.byType(NavigationBar))).go('/results/leaderboard/weights');
    await tester.pumpAndSettle();
    final fields = find.byType(TextField);
    expect(fields, findsNWidgets(6));
    for (var i = 0; i < 6; i++) {
      await tester.ensureVisible(fields.at(i));
      await tester.enterText(fields.at(i), '0');
    }
    await tapVisible(tester, find.text('Save weights'));
    expect(find.text('Give at least one part a weight.'), findsOneWidget);
    expect(api.calls, isNot(contains('PUT /results/leaderboard/weights')));

    await tester.ensureVisible(fields.first);
    await tester.enterText(fields.first, '40');
    await tapVisible(tester, find.text('Save weights'));
    final sent = api.requests.lastWhere((r) => r.method == 'PUT');
    expect(sent.data, {
      'exams': 40,
      'tests': 0,
      'quizzes': 0,
      'attendance': 0,
      'homework': 0,
      'behaviour': 0,
    });
    expect(find.text('Weights saved.'), findsOneWidget);
  });

  // os-s4: a staff member's own payslips.
  testWidgets('staff: My Payslips in the menu lists hers, opens one and its PDF', (tester) async {
    final opened = <String>[];
    final api = await start(
      tester,
      {
        'GET /auth/me': (_) => ok(adminMe()),
        'GET /dashboard': (_) => ok(dashboard),
        'GET /audit': (_) => ok(<Object>[]),
        'GET /communications/notifications': (_) => ok(<Object>[]),
        'GET /me/payslips': (_) => ok([
          {
            'id': 'p1',
            'period': '2026-11',
            'periodLabel': 'November 2026',
            'kind': 'regular',
            'campusName': 'Main campus',
            'grossMinor': 9000000,
            'deductionsMinor': 1000000,
            'netMinor': 8000000,
            'paidOn': '2026-12-01',
          },
        ]),
        'GET /me/payslips/p1': (_) => ok({
          'id': 'p1',
          'period': '2026-11',
          'periodLabel': 'November 2026',
          'campusName': 'Main campus',
          'grossMinor': 9000000,
          'deductionsMinor': 1000000,
          'netMinor': 8000000,
          'paid': {'on': '2026-12-01', 'method': 'bank_transfer', 'reference': null},
          'lines': [
            {
              'id': 'l1',
              'kind': 'earning',
              'label': 'Basic pay',
              'amountMinor': 9000000,
              'explanation': 'Monthly basic',
            },
            {
              'id': 'l2',
              'kind': 'deduction',
              'label': 'Provident fund',
              'amountMinor': 1000000,
              'explanation': '10% of basic',
            },
          ],
        }),
        'GET /me/payslips/p1/pdf': (_) => ok('%PDF-1.7'),
      },
      secure: storedCookie,
      overrides: [
        pdfOpenerProvider.overrideWithValue((bytes, name) async {
          opened.add(name);
          return null;
        }),
      ],
    );
    await tapVisible(tester, tab('Menu'));
    await tapVisible(tester, find.text('My Account'));
    await tapVisible(tester, find.text('My Payslips'));
    expect(find.text('November 2026'), findsOneWidget);
    expect(find.text('Main campus · Paid 2026-12-01'), findsOneWidget);
    expect(find.text('PKR 80,000'), findsOneWidget);
    await tapVisible(tester, find.text('November 2026'));
    expect(api.calls.last, 'GET /me/payslips/p1');
    final page = find.byType(Scrollable).first;
    await tester.scrollUntilVisible(find.text('Provident fund'), 200, scrollable: page);
    expect(find.text('Provident fund'), findsOneWidget);
    expect(find.text('10% of basic'), findsOneWidget);
    await tester.scrollUntilVisible(find.text('Open the PDF'), -200, scrollable: page);
    await tapVisible(tester, find.text('Open the PDF'));
    expect(api.calls.last, 'GET /me/payslips/p1/pdf');
    expect(opened.single, 'payslip-2026-11.pdf');
  });

  testWidgets('guardian: no My Payslips in the menu', (tester) async {
    await start(tester, guardianRoutes(), secure: storedCookie);
    await tapVisible(tester, tab('Menu'));
    await tapVisible(tester, find.text('My Account'));
    expect(find.text('My Payslips'), findsNothing);
  });

  group('AI teacher suite (os-s9)', () {
    final plan = {
      'id': 'g1',
      'kind': 'lesson_plan',
      'kindLabel': 'Lesson plan',
      'title': 'Lesson plan: Water cycle',
      'status': 'done',
      'errorCode': null,
      'createdAt': '2026-12-14T08:00:00Z',
      'updatedAt': '2026-12-14T08:01:00Z',
      'output': {
        'title': 'Water cycle',
        'durationMinutes': 40,
        'objectives': ['Name the stages'],
        'sections': [
          {
            'id': 's1',
            'heading': 'Starter',
            'minutes': 5,
            'steps': ['Ask a question'],
          },
        ],
      },
    };
    Map<String, Answer Function(RequestOptions)> routes() => {
      ...teacherRoutes(),
      'GET /auth/me': (_) => ok({
        ...roleMe('teacher', userId: 't1', permissions: ['ai:use']),
        'plan': {
          'features': ['ai_teacher'],
        },
      }),
      'GET /ai-tools/generations': (_) => ok({
        'rows': [plan],
        'total': 1,
      }),
      'GET /ai-tools/generations/g1': (_) => ok(plan),
    };

    testWidgets('the menu has the AI Teacher group; Lesson Planner sends only curriculum inputs', (
      tester,
    ) async {
      final api = await start(tester, {
        ...routes(),
        'POST /ai-tools/generations': (_) => const Answer(202, {'id': 'g1', 'status': 'queued'}),
      }, secure: storedCookie);
      await tapVisible(tester, tab('Menu'));
      expect(find.text('AI Teacher'), findsOneWidget);
      await tapVisible(tester, find.text('AI Teacher'));
      expect(find.text('Saved Generations'), findsOneWidget);
      await tapVisible(tester, find.text('Lesson Planner'));
      final fields = find.byType(TextField);
      await tester.enterText(fields.at(0), 'Grade 7');
      await tester.enterText(fields.at(1), 'Science');
      await tester.enterText(fields.at(2), 'Water cycle');
      await tester.enterText(fields.at(3), 'Name the stages');
      await tester.scrollUntilVisible(
        find.text('Write the lesson plan'),
        200,
        scrollable: find.byType(Scrollable).first,
      );
      await tapVisible(tester, find.text('Write the lesson plan'));
      final sent =
          api.requests.firstWhere((r) => r.method == 'POST' && r.path == '/ai-tools/generations').data as Map;
      expect(sent['kind'], 'lesson_plan');
      expect(sent['idempotencyKey'], matches(RegExp(r'^[0-9a-f-]{36}$')));
      expect(sent['inputs'], {
        'gradeLevel': 'Grade 7',
        'subject': 'Science',
        'topic': 'Water cycle',
        'language': 'en',
        'objectives': ['Name the stages'],
        'durationMinutes': 40,
        'notes': '',
      });
      // It opens the generation, labelled as an AI draft.
      expect(find.text('Lesson plan: Water cycle'), findsOneWidget);
      expect(find.textContaining('AI-generated draft, check before use'), findsWidgets);
    });

    testWidgets('a refusal is explained and nothing opens', (tester) async {
      await start(tester, {
        ...routes(),
        'POST /ai-tools/generations': (_) => problem(503, 'AI_UNAVAILABLE'),
      }, secure: storedCookie);
      GoRouter.of(tester.element(find.byType(NavigationBar))).go('/ai/lesson-planner');
      await tester.pumpAndSettle();
      final fields = find.byType(TextField);
      await tester.enterText(fields.at(0), 'Grade 7');
      await tester.enterText(fields.at(1), 'Science');
      await tester.enterText(fields.at(2), 'Water cycle');
      await tester.scrollUntilVisible(
        find.text('Write the lesson plan'),
        200,
        scrollable: find.byType(Scrollable).first,
      );
      await tapVisible(tester, find.text('Write the lesson plan'));
      expect(find.textContaining('Nothing was saved or counted'), findsOneWidget);
      expect(find.text('Write the lesson plan'), findsOneWidget); // still on the form
    });

    testWidgets('Saved Generations: open one, share it, edit its text', (tester) async {
      final copied = <String>[];
      tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(SystemChannels.platform, (call) async {
        if (call.method == 'Clipboard.setData') copied.add('${(call.arguments as Map)['text']}');
        return null;
      });
      addTearDown(
        () => tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(SystemChannels.platform, null),
      );
      final api = await start(tester, {
        ...routes(),
        'PATCH /ai-tools/generations/g1': (_) => ok({...plan}),
      }, secure: storedCookie);
      GoRouter.of(tester.element(find.byType(NavigationBar))).go('/ai/generations');
      await tester.pumpAndSettle();
      expect(find.text('Lesson plan: Water cycle'), findsOneWidget);
      await tapVisible(tester, find.text('Lesson plan: Water cycle'));
      expect(find.textContaining('Starter', findRichText: true), findsOneWidget); // SelectableText
      await tapVisible(tester, find.text('Share'));
      expect(copied.single, contains('AI-generated draft, check before use'));
      expect(copied.single, contains('Ask a question'));
      await tester.pump(const Duration(seconds: 6)); // the "copied" message covers the buttons for a moment
      await tester.pumpAndSettle();
      await tapVisible(tester, find.text('Edit text'));
      // The fields: name, then the plan's own texts. Change the heading.
      final heading = find.widgetWithText(TextFormField, 'Heading');
      await tester.enterText(heading, 'Warm-up');
      await tapVisible(tester, find.text('Save changes'));
      final sent = api.requests.lastWhere((r) => r.method == 'PATCH').data as Map;
      expect(((sent['output'] as Map)['sections'] as List).first['heading'], 'Warm-up');
      expect(((sent['output'] as Map)['sections'] as List).first['id'], 's1'); // ids stay
    });
  });
}
