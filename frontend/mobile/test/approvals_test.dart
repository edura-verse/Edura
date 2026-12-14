import 'package:dio/dio.dart';
import 'package:edura_mobile/core/nav.dart';
import 'package:edura_mobile/features/auth/session.dart' show Session;
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';

import 'app_test.dart' show start, storedCookie, tapVisible;
import 'fake_api.dart';

// os-s1: the Approvals queue on the phone (list, one request with its timeline, approve, reject with a
// reason, withdraw), served by the same /approvals API as the website.

/// The detail screen is a long lazy list: scroll to [f] before using it.
Future<void> reveal(WidgetTester tester, Finder f) async {
  await tester.scrollUntilVisible(f, 200, scrollable: find.byType(Scrollable).first);
  await tester.pumpAndSettle();
}

Future<void> tapScrolling(WidgetTester tester, Finder f) async {
  await reveal(tester, f);
  await tester.tap(f);
  await tester.pumpAndSettle();
}

Map<String, Object?> item(String id, String summary, {String status = 'pending', String by = 'Sara Ahmed'}) =>
    {
      'id': id,
      'kind': 'demo',
      'kindTitle': 'Demo request',
      'summary': summary,
      'amountMinor': 250000,
      'status': status,
      'currentStep': 0,
      'stepCount': 2,
      'waitingFor': status == 'pending' ? 'finance:manage' : null,
      'requestedBy': 'u2',
      'requester': by,
      'createdAt': '2026-12-12 09:00:00+05',
      'decidedAt': null,
    };

Map<String, Object?> detail({
  bool canDecide = true,
  bool canCancel = false,
  String? cannotDecide,
  String status = 'pending',
}) => {
  ...item('a1', 'Refund PKR 2,500 to Ali Raza', status: status),
  'subjectId': 's1',
  'steps': [
    {
      'index': 0,
      'permission': 'finance:manage',
      'minAmountMinor': null,
      'state': 'current',
      'approvedBy': null,
    },
    {
      'index': 1,
      'permission': 'approvals:manage',
      'minAmountMinor': 500000,
      'state': 'waiting',
      'approvedBy': null,
    },
  ],
  'timeline': [
    {
      'id': 't1',
      'action': 'request',
      'step': 0,
      'actor': 'Sara Ahmed',
      'onBehalfOf': null,
      'note': null,
      'at': '2026-12-12 09:00:00+05',
    },
  ],
  'details': [
    {'label': 'Student', 'value': 'Ali Raza'},
  ],
  'canDecide': canDecide,
  'cannotDecide': cannotDecide,
  'canCancel': canCancel,
};

Map<String, Answer Function(RequestOptions)> base({List<String> more = const []}) => {
  'GET /auth/me': (_) => ok(adminMe(morePermissions: more)),
  'GET /dashboard': (_) => ok(dashboard),
  'GET /audit': (_) => ok(<Object>[]),
  'GET /communications/notifications': (_) => ok(<Object>[]),
};

Map<String, dynamic> page(List<Object?> items) => {
  'items': items,
  'page': 1,
  'pageSize': 50,
  'total': items.length,
  'totalPages': 1,
};

void main() {
  testWidgets('the queue lists what waits for me and opens one request with its steps and timeline', (
    tester,
  ) async {
    final api = await start(tester, {
      ...base(),
      'GET /approvals': (o) => ok(
        page(
          o.queryParameters['view'] == 'queue'
              ? [item('a1', 'Refund PKR 2,500 to Ali Raza')]
              : [item('a9', 'Old request', status: 'approved')],
        ),
      ),
      'GET /approvals/a1': (_) => ok(detail()),
    }, secure: storedCookie);
    GoRouter.of(tester.element(find.byType(NavigationBar))).go('/approvals');
    await tester.pumpAndSettle();
    expect(find.text('Refund PKR 2,500 to Ali Raza'), findsOneWidget);
    expect(find.textContaining('Step 1 of 2: Finance – manage'), findsOneWidget);
    expect(api.requests.last.queryParameters['view'], 'queue');
    await tapVisible(tester, find.text('History'));
    expect(find.text('Old request'), findsOneWidget);
    expect(api.requests.last.queryParameters['view'], 'history');
    await tapVisible(tester, find.text('To decide'));
    await tapVisible(tester, find.text('Refund PKR 2,500 to Ali Raza'));
    expect(api.calls.last, 'GET /approvals/a1');
    expect(find.text('Ali Raza'), findsOneWidget); // the module's own details, at the top
    await reveal(tester, find.text('Who has to approve'));
    expect(find.text('Who has to approve'), findsOneWidget);
    expect(find.text('Finance – manage'), findsOneWidget); // step 1, as a person reads the permission
    expect(find.text('Approvals – manage'), findsOneWidget); // step 2
    await reveal(tester, find.text('Timeline'));
    expect(find.text('Timeline'), findsOneWidget);
    expect(find.textContaining('Sara Ahmed asked for approval'), findsOneWidget);
  });

  testWidgets('approve sends the note; a refusal is shown in words', (tester) async {
    var refuse = false;
    final api = await start(tester, {
      ...base(),
      'GET /approvals': (_) => ok(page([item('a1', 'Refund PKR 2,500 to Ali Raza')])),
      'GET /approvals/a1': (_) => ok(detail()),
      'POST /approvals/a1/approve': (_) =>
          refuse ? problem(403, 'APPROVAL_SAME_APPROVER') : ok(<String, Object?>{}),
    }, secure: storedCookie);
    GoRouter.of(tester.element(find.byType(NavigationBar))).go('/approvals/a1');
    await tester.pumpAndSettle();
    await reveal(tester, find.widgetWithText(TextField, 'Note (optional)'));
    await tester.enterText(find.widgetWithText(TextField, 'Note (optional)'), 'looks fine');
    refuse = true;
    await tapScrolling(tester, find.text('Approve'));
    expect(find.textContaining('A different person has to approve this one'), findsOneWidget);
    refuse = false;
    await tapScrolling(tester, find.text('Approve'));
    final post = api.requests.where((r) => r.method == 'POST').last;
    expect(post.path, '/approvals/a1/approve');
    expect(post.data, {'note': 'looks fine'});
  });

  testWidgets('reject needs a reason of at least 3 characters and sends it', (tester) async {
    final api = await start(tester, {
      ...base(),
      'GET /approvals': (_) => ok(page([item('a1', 'Refund PKR 2,500 to Ali Raza')])),
      'GET /approvals/a1': (_) => ok(detail()),
      'POST /approvals/a1/reject': (_) => ok(<String, Object?>{}),
    }, secure: storedCookie);
    GoRouter.of(tester.element(find.byType(NavigationBar))).go('/approvals/a1');
    await tester.pumpAndSettle();
    await tapScrolling(tester, find.text('Reject'));
    expect(find.text('Why are you rejecting this?'), findsOneWidget);
    final send = find.widgetWithText(FilledButton, 'Reject request');
    expect(tester.widget<FilledButton>(send).onPressed, isNull); // no reason yet
    await tester.enterText(find.widgetWithText(TextField, 'Reason'), 'no');
    await tester.pump();
    expect(tester.widget<FilledButton>(send).onPressed, isNull); // too short
    await tester.enterText(find.widgetWithText(TextField, 'Reason'), 'Wrong amount');
    await tester.pump();
    await tester.tap(send);
    await tester.pumpAndSettle();
    final post = api.requests.where((r) => r.method == 'POST').single;
    expect(post.path, '/approvals/a1/reject');
    expect(post.data, {'reason': 'Wrong amount'});
  });

  testWidgets('your own request cannot be decided here; you may withdraw it after confirming', (
    tester,
  ) async {
    final api = await start(tester, {
      ...base(),
      'GET /approvals': (_) => ok(page([item('a1', 'Refund PKR 2,500 to Ali Raza')])),
      'GET /approvals/a1': (_) =>
          ok(detail(canDecide: false, canCancel: true, cannotDecide: 'APPROVAL_OWN_REQUEST')),
      'POST /approvals/a1/cancel': (_) => ok(<String, Object?>{}),
    }, secure: storedCookie);
    GoRouter.of(tester.element(find.byType(NavigationBar))).go('/approvals/a1');
    await tester.pumpAndSettle();
    expect(find.text('Approve'), findsNothing);
    expect(find.text('Reject'), findsNothing);
    await tapScrolling(tester, find.text('Withdraw request'));
    expect(find.text('Withdraw this request?'), findsOneWidget);
    await tester.tap(find.widgetWithText(FilledButton, 'Withdraw'));
    await tester.pumpAndSettle();
    expect(api.requests.where((r) => r.method == 'POST').single.path, '/approvals/a1/cancel');
  });

  test('the menu: staff get Approvals, students and guardians do not; rules need approvals:manage', () {
    Session as(List<String> roles, List<String> perms) => Session(
      userId: 'u',
      name: 'N',
      institution: 'I',
      roles: roles,
      permissions: perms.toSet(),
      features: const {},
      campus: '',
      mfaRequired: false,
      mfaVerified: false,
      mustChangePassword: false,
    );
    List<String> admin(Session s) => [
      for (final g in nav)
        if (g.label == 'Admin')
          for (final i in g.items)
            if (i.visibleTo(s)) i.label,
    ];
    expect(admin(as(['teacher'], const [])), contains('Approvals'));
    expect(admin(as(['teacher'], const [])), isNot(contains('Approval Rules')));
    expect(admin(as(['student'], const [])), isNot(contains('Approvals')));
    expect(admin(as(['guardian'], const [])), isNot(contains('Approvals')));
    final manager = admin(as(['owner'], ['approvals:manage', 'settings:manage']));
    expect(manager, containsAll(['Approvals', 'Approval Rules', 'Background Tasks']));
    expect(appRoute('/approvals'), '/approvals');
    expect(
      appRoute('/approvals/0f1b6d52-6c0c-4a54-8d3e-1c8b7f2f9a10'),
      '/approvals/0f1b6d52-6c0c-4a54-8d3e-1c8b7f2f9a10',
    );
  });
}
