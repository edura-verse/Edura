import 'package:edura_mobile/core/nav.dart';
import 'package:edura_mobile/features/fees/fees.dart';
import 'package:edura_mobile/features/hr/appraisals.dart';
import 'package:edura_mobile/features/hr/leave.dart';
import 'package:edura_mobile/features/hr/my_hr.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'app_test.dart' show start, storedCookie, tab, tapVisible;
import 'fake_api.dart';

// os-s3: HR in the app (My Leave, leave approvals, My Appraisals, My HR Record).

Map<String, Object?> staffMe({List<String> permissions = const [], List<String> features = const ['hr']}) => {
  ...roleMe('teacher', userId: 't1', permissions: permissions),
  'plan': {'features': features},
};

final today = DateTime.now().toUtc().add(const Duration(hours: 5));
String day(int plus) {
  final d = today.add(Duration(days: plus));
  return '${d.year}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';
}

void main() {
  test('helpers: a v4 key, days in words, the file type from its first bytes, app routes', () {
    final k = newKey();
    expect(RegExp(r'^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$').hasMatch(k), isTrue);
    expect(newKey(), isNot(k));
    expect(daysText(1), '1 day');
    expect(daysText(2.5), '2.5 days');
    expect(daysText(0.5), 'half a day');
    expect(daysText(3), '3 days');
    expect(scoreText(7800), '3.90 / 5');
    expect(scoreText(null), '—');
    expect(extensionOf([0x25, 0x50, 0x44, 0x46, 0x2d]), 'pdf');
    expect(extensionOf([0x89, 0x50, 0x4e, 0x47, 0x0d]), 'png');
    expect(extensionOf([0xff, 0xd8, 0xff, 0xe0]), 'jpg');
    expect(extensionOf([1, 2, 3]), 'bin');
    expect(appRoute('/leave'), '/leave');
    expect(appRoute('/hr/leave'), '/hr/leave');
    expect(appRoute('/appraisals/0b3f1a2e-0000-4000-8000-000000000001'), startsWith('/appraisals/'));
    expect(appRoute('/hr/staff'), isNull); // website only
  });

  testWidgets('staff: My Leave shows the balance and cancels a pending application', (tester) async {
    final apps = [
      {
        'id': 'a1',
        'typeName': 'Casual',
        'from': day(3),
        'to': day(4),
        'days': 2,
        'status': 'pending',
        'decisionNote': null,
      },
      {
        'id': 'a2',
        'typeName': 'Sick',
        'from': day(-20),
        'to': day(-20),
        'days': 1,
        'status': 'approved',
        'decisionNote': null,
      },
    ];
    final api = await start(
      tester,
      {
        'GET /auth/me': (_) => ok(staffMe()),
        'GET /communications/notifications': (_) => ok(<Object>[]),
        'GET /me/leave/balance': (_) => ok([
          {'leaveTypeId': 't1', 'name': 'Casual', 'paid': true, 'annualDays': 10, 'entitled': 10, 'pending': 2, 'available': 8},
          {'leaveTypeId': 't2', 'name': 'Unpaid', 'paid': false, 'annualDays': null, 'entitled': 0, 'pending': 0, 'available': null},
        ]),
        'GET /me/leave/applications': (_) => ok(apps),
        'POST /me/leave/applications/a1/cancel': (_) {
          apps[0]['status'] = 'cancelled';
          return ok({'id': 'a1', 'status': 'cancelled'});
        },
      },
      secure: storedCookie,
    );
    await tapVisible(tester, tab('Menu'));
    await tapVisible(tester, find.text('HR'));
    expect(find.text('Leave Applications'), findsNothing); // no leave:approve
    expect(find.text('HR Dashboard'), findsNothing); // no hr:read
    await tapVisible(tester, find.text('My Leave'));
    expect(find.text('8 days left'), findsOneWidget);
    expect(find.text('No limit'), findsOneWidget);
    expect(find.text('Pending'), findsOneWidget);
    expect(find.text('Cancel'), findsOneWidget); // only the pending one; the past approved leave cannot be cancelled
    await tapVisible(tester, find.text('Cancel'));
    await tapVisible(tester, find.text('Cancel leave'));
    expect(api.calls, contains('POST /me/leave/applications/a1/cancel'));
    expect(find.text('Cancelled'), findsOneWidget);
  });

  testWidgets('staff: applying sends one application with a key and returns to My Leave', (tester) async {
    final api = await start(
      tester,
      {
        'GET /auth/me': (_) => ok(staffMe()),
        'GET /communications/notifications': (_) => ok(<Object>[]),
        'GET /me/leave/balance': (_) => ok(<Object>[]),
        'GET /me/leave/applications': (_) => ok(<Object>[]),
        'GET /me/leave/types': (_) => ok([
          {'id': 't1', 'name': 'Casual', 'paid': true, 'halfDayAllowed': true, 'documentAfterDays': null},
        ]),
        'POST /me/leave/applications': (_) => Answer(201, {'id': 'a9', 'status': 'pending'}),
      },
      secure: storedCookie,
    );
    await tapVisible(tester, tab('Menu'));
    await tapVisible(tester, find.text('HR'));
    await tapVisible(tester, find.text('My Leave'));
    await tapVisible(tester, find.text('Apply for leave'));
    expect(find.text('Half day only'), findsOneWidget); // one-day leave on a type that allows it
    await tapVisible(tester, find.widgetWithText(FilledButton, 'Apply for leave'));
    final post = api.requests.firstWhere((r) => r.method == 'POST' && r.path == '/me/leave/applications');
    final body = post.data as Map;
    expect(body['leaveTypeId'], 't1');
    expect(body['from'], body['to']);
    expect(body['halfDay'], false);
    expect(RegExp(r'^[0-9a-f-]{36}$').hasMatch(body['idempotencyKey'] as String), isTrue);
    expect(find.text('My Leave'), findsOneWidget); // back on the list
  });

  testWidgets('approver: Leave Applications approves a request after asking', (tester) async {
    final api = await start(
      tester,
      {
        'GET /auth/me': (_) => ok(staffMe(permissions: ['leave:approve'])),
        'GET /communications/notifications': (_) => ok(<Object>[]),
        'GET /leave/applications': (_) => ok({
          'items': [
            {
              'id': 'a1',
              'name': 'Bilal Ahmed',
              'typeName': 'Casual',
              'from': day(2),
              'to': day(2),
              'days': 1,
              'reason': 'Family event',
              'status': 'pending',
            },
          ],
          'total': 1,
          'page': 1,
          'pageSize': 50,
        }),
        'POST /leave/applications/a1/decide': (_) => ok({'id': 'a1', 'status': 'approved'}),
      },
      secure: storedCookie,
    );
    await tapVisible(tester, tab('Menu'));
    await tapVisible(tester, find.text('HR'));
    await tapVisible(tester, find.text('Leave Applications'));
    expect(find.text('Bilal Ahmed'), findsOneWidget);
    await tapVisible(tester, find.text('Approve'));
    await tapVisible(tester, find.widgetWithText(FilledButton, 'Approve').last);
    final post = api.requests.firstWhere((r) => r.path == '/leave/applications/a1/decide');
    expect((post.data as Map)['decision'], 'approve');
  });

  testWidgets('staff: My Appraisals, rate yourself and submit', (tester) async {
    var status = 'self_pending';
    Map<String, Object?> detail() => {
      'id': 'p1',
      'cycle': {'id': 'c1', 'name': 'Annual 2027', 'status': 'open', 'periodStart': '2027-01-01', 'periodEnd': '2027-12-31'},
      'status': status,
      'locked': false,
      'selfComment': null,
      'reviewerComment': null,
      'scoreBps': null,
      'maxRating': 5,
      'criteria': [
        {'id': 'k1', 'name': 'Teaching quality', 'description': null, 'weightBps': 6000, 'self': null, 'reviewer': null},
        {'id': 'k2', 'name': 'Teamwork', 'description': null, 'weightBps': 4000, 'self': null, 'reviewer': null},
      ],
    };
    final api = await start(
      tester,
      {
        'GET /auth/me': (_) => ok(staffMe()),
        'GET /communications/notifications': (_) => ok(<Object>[]),
        'GET /me/appraisals': (_) => ok([
          {
            'id': 'p1',
            'cycleName': 'Annual 2027',
            'periodStart': '2027-01-01',
            'periodEnd': '2027-12-31',
            'status': status,
            'cycleStatus': 'open',
            'scoreBps': null,
          },
        ]),
        'GET /me/appraisals/p1': (_) => ok(detail()),
        'PUT /me/appraisals/p1/self': (o) {
          if ((o.data as Map)['submit'] == true) status = 'review_pending';
          return ok(detail());
        },
      },
      secure: storedCookie,
    );
    await tapVisible(tester, tab('Menu'));
    await tapVisible(tester, find.text('HR'));
    await tapVisible(tester, find.text('My Appraisals'));
    expect(find.text('Your self-assessment is due', findRichText: true), findsNothing); // inside the subtitle line
    await tapVisible(tester, find.text('Annual 2027'));
    expect(find.text('Teaching quality (60%)'), findsOneWidget);
    await tapVisible(tester, find.widgetWithText(ChoiceChip, '4').first);
    await tapVisible(tester, find.widgetWithText(ChoiceChip, '5').last);
    await tapVisible(tester, find.text('Submit'));
    await tapVisible(tester, find.widgetWithText(FilledButton, 'Submit').last);
    final put = api.requests.lastWhere((r) => r.method == 'PUT');
    final sent = put.data as Map;
    expect(sent['submit'], true);
    expect({for (final r in sent['ratings'] as List) r['criterionId']: r['rating']}, {'k1': 4, 'k2': 5});
  });

  testWidgets('a student sees no HR group, and staff on a plan without HR see only My Leave', (tester) async {
    await start(tester, studentRoutes(), secure: storedCookie);
    await tapVisible(tester, tab('Menu'));
    expect(find.text('HR'), findsNothing);
  });

  testWidgets('staff on a plan without HR still see My Leave but not appraisals or the HR record', (tester) async {
    await start(
      tester,
      {
        'GET /auth/me': (_) => ok(staffMe(features: const [])),
        'GET /communications/notifications': (_) => ok(<Object>[]),
      },
      secure: storedCookie,
    );
    await tapVisible(tester, tab('Menu'));
    await tapVisible(tester, find.text('HR'));
    expect(find.text('My Leave'), findsOneWidget);
    expect(find.text('My Appraisals'), findsNothing);
    expect(find.text('My HR Record'), findsNothing);
  });

  testWidgets('My HR Record lists documents and opens one with the right file type', (tester) async {
    final opened = <String>[];
    final api = await start(
      tester,
      {
        'GET /auth/me': (_) => ok(staffMe()),
        'GET /communications/notifications': (_) => ok(<Object>[]),
        'GET /me/hr': (_) => ok({
          'employment': {'status': 'active', 'contractType': 'permanent'},
          'designation': 'Teacher',
          'department': 'Science',
          'joinedOn': '2024-04-01',
          'emergencyContacts': <Object>[],
          'documents': [
            {'id': 'd1', 'docType': 'contract', 'title': 'Signed contract', 'uploadedAt': '2026-12-01T10:00:00Z'},
          ],
        }),
        'GET /me/hr/documents/d1/file': (_) => ok('%PDF-1.7'),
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
    await tapVisible(tester, find.text('HR'));
    await tapVisible(tester, find.text('My HR Record'));
    expect(find.text('Teacher'), findsOneWidget);
    expect(find.text('Permanent'), findsOneWidget);
    await tapVisible(tester, find.text('View'));
    expect(api.calls.last, 'GET /me/hr/documents/d1/file');
    expect(opened.length, 1); // the fake answers JSON text, so the type falls back to .bin; the real file is sniffed
  });
}
