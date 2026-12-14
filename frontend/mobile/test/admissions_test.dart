import 'package:dio/dio.dart';
import 'package:edura_mobile/features/admissions/admissions.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';

import 'app_test.dart' show start, storedCookie, tab, tapVisible;
import 'fake_api.dart';

// os-s5: Admission CRM on the phone.

const _enquiries = {
  'rows': [
    {
      'id': 'e1',
      'ref': 'ENQ-A1B2C3',
      'childName': 'Zainab <b>Raza</b>',
      'desiredClass': 'Grade 1',
      'guardianName': 'Imran Raza',
      'guardianPhone': '+923001234567',
      'stageName': 'Contacted',
      'stageKind': 'open',
      'nextFollowUpOn': '2026-12-10',
      'overdue': true,
    },
    {
      'id': 'e2',
      'ref': 'ENQ-D4E5F6',
      'childName': 'Hamza Ali',
      'desiredClass': null,
      'guardianName': 'Sana Ali',
      'guardianPhone': null,
      'stageName': 'New',
      'stageKind': 'open',
      'nextFollowUpOn': null,
      'overdue': false,
    },
  ],
  'total': 2,
};

Map<String, Answer Function(RequestOptions)> officerRoutes({bool plan = true}) => {
  'GET /auth/me': (_) => ok({
    ...roleMe(
      'admission_officer',
      userId: 'o1',
      name: 'Maryam Aslam',
      permissions: ['admissions:read', 'admissions:manage'],
    ),
    'plan': {
      'features': [if (plan) 'admissions'],
    },
  }),
  'GET /communications/notifications': (_) => ok(<Object>[]),
};

Map<String, Answer Function(RequestOptions)> guardianAdmissionRoutes() => {
  ...guardianRoutes(),
  'GET /auth/me': (_) => ok({
    ...roleMe('guardian', userId: 'g1', name: 'Imran Khan'),
    'plan': {
      'features': ['admissions'],
    },
  }),
  'GET /me/admissions': (_) => ok([
    {
      'ref': 'ENQ-A1B2C3',
      'childName': 'Zainab Khan',
      'desiredClass': 'Grade 1',
      'campusName': 'Main campus',
      'status': 'Assessment',
      'assessmentOn': '2026-12-20',
      'createdAt': '2026-12-01 10:00:00+05',
    },
    {
      'ref': 'ENQ-D4E5F6',
      'childName': 'Bilal Khan',
      'desiredClass': null,
      'campusName': 'Main campus',
      'status': 'Approved: the institute will contact you about enrolment',
      'assessmentOn': null,
      'createdAt': '2026-11-20 10:00:00+05',
    },
  ]),
};

void main() {
  test('call and WhatsApp links use digits only, like the website', () {
    expect(telLink('+92 300 1234567'), 'tel:+923001234567');
    expect(whatsappLink('+923001234567'), 'https://wa.me/923001234567');
    expect(phoneDigits(null), '');
  });

  test('a guardian reads plain statuses, coloured by outcome', () {
    expect(statusTone('Enrolled').name, 'ok');
    expect(statusTone('Approved: the institute will contact you about enrolment').name, 'ok');
    expect(statusTone('Not offered a place this time').name, 'danger');
    expect(statusTone('Withdrawn').name, 'neutral');
    expect(statusTone('Assessment').name, 'info');
    expect(statusTone('Received: under review').name, 'warn');
  });

  GoRouter router(WidgetTester tester) => GoRouter.of(tester.element(find.byType(NavigationBar)));

  testWidgets('guardian: Application Status lists each application in words, from the menu', (tester) async {
    final api = await start(tester, guardianAdmissionRoutes(), secure: storedCookie);
    await tapVisible(tester, tab('Menu'));
    await tapVisible(tester, find.text('Admissions'));
    expect(find.text('Enquiries'), findsNothing); // staff items are not for a guardian
    await tapVisible(tester, find.text('Application Status'));
    expect(api.calls, contains('GET /me/admissions'));
    expect(find.text('Zainab Khan'), findsOneWidget);
    expect(find.text('Grade 1 · Main campus · ENQ-A1B2C3'), findsOneWidget);
    expect(find.text('Assessment'), findsOneWidget);
    expect(find.text('Assessment on 20 Dec 2026'), findsOneWidget);
    expect(find.text('Applied 1 Dec 2026'), findsOneWidget);
    expect(find.text('Approved: the institute will contact you about enrolment'), findsOneWidget);
  });

  testWidgets('guardian with no applications sees an empty state', (tester) async {
    await start(tester, {
      ...guardianAdmissionRoutes(),
      'GET /me/admissions': (_) => ok(<Object>[]),
    }, secure: storedCookie);
    router(tester).go('/admissions/my');
    await tester.pumpAndSettle();
    expect(find.text('No applications yet'), findsOneWidget);
  });

  testWidgets('officer: enquiries list, search, and Call / WhatsApp open the right links', (tester) async {
    final opened = <String>[];
    final api = await start(
      tester,
      {...officerRoutes(), 'GET /admissions/enquiries': (_) => ok(_enquiries)},
      secure: storedCookie,
      overrides: [
        linkOpenerProvider.overrideWithValue((url) async {
          opened.add(url);
          return true;
        }),
      ],
    );
    await tapVisible(tester, tab('Menu'));
    await tapVisible(tester, find.text('Admissions'));
    expect(find.text('Application Status'), findsNothing); // a guardian's item
    await tapVisible(tester, find.text('Enquiries'));
    expect(api.requests.last.queryParameters, {'view': 'open', 'pageSize': 50});
    expect(find.text('Zainab <b>Raza</b>'), findsOneWidget); // shown as text, never as markup
    expect(find.text('Overdue: 10 Dec 2026'), findsOneWidget);
    expect(find.text('No phone number'), findsOneWidget); // Hamza's guardian left none

    await tapVisible(tester, find.widgetWithText(OutlinedButton, 'Call'));
    await tapVisible(tester, find.widgetWithText(OutlinedButton, 'WhatsApp'));
    expect(opened, ['tel:+923001234567', 'https://wa.me/923001234567']);

    await tester.enterText(find.widgetWithText(TextField, 'Search'), 'Hamza');
    await tester.testTextInput.receiveAction(TextInputAction.search);
    await tester.pumpAndSettle();
    expect(api.requests.last.queryParameters, {'view': 'open', 'pageSize': 50, 'q': 'Hamza'});
  });

  testWidgets('officer: a phone with no app for the link is told so', (tester) async {
    await start(
      tester,
      {...officerRoutes(), 'GET /admissions/enquiries': (_) => ok(_enquiries)},
      secure: storedCookie,
      overrides: [linkOpenerProvider.overrideWithValue((url) async => false)],
    );
    router(tester).go('/admissions/enquiries');
    await tester.pumpAndSettle();
    await tapVisible(tester, find.widgetWithText(OutlinedButton, 'Call'));
    expect(find.text('No app on this phone can open that.'), findsOneWidget);
  });

  testWidgets('officer: follow-ups due, with Mine only', (tester) async {
    final api = await start(tester, {
      ...officerRoutes(),
      'GET /admissions/enquiries': (_) => ok(_enquiries),
    }, secure: storedCookie);
    router(tester).go('/admissions/follow-ups');
    await tester.pumpAndSettle();
    expect(api.requests.last.queryParameters, {
      'view': 'open',
      'followUp': 'due',
      'sort': 'followUp',
      'dir': 'asc',
      'pageSize': 100,
    });
    expect(find.text('Overdue: 10 Dec 2026'), findsOneWidget);
    await tapVisible(tester, find.widgetWithText(FilterChip, 'Mine only'));
    expect(api.requests.last.queryParameters['owner'], 'me');
  });

  testWidgets('officer: nothing due shows an empty state', (tester) async {
    await start(tester, {
      ...officerRoutes(),
      'GET /admissions/enquiries': (_) => ok({'rows': <Object>[], 'total': 0}),
    }, secure: storedCookie);
    router(tester).go('/admissions/follow-ups');
    await tester.pumpAndSettle();
    expect(find.text('Nothing due'), findsOneWidget);
  });

  testWidgets('a plan without Admissions has no Admissions group in the menu', (tester) async {
    await start(tester, officerRoutes(plan: false), secure: storedCookie);
    await tapVisible(tester, tab('Menu'));
    expect(find.text('Admissions'), findsNothing);
  });
}
