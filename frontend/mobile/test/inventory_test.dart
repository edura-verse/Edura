// os-s8: Inventory and assets on the phone (scan, assign, return, My Assets, stock count).
import 'package:dio/dio.dart';
import 'package:edura_mobile/core/api.dart';
import 'package:edura_mobile/core/nav.dart';
import 'package:edura_mobile/main.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'fake_api.dart';

const _cookie = {'session.cookie': 'edura_session=tok123'};

Future<FakeApi> _start(WidgetTester tester, Map<String, Answer Function(RequestOptions)> routes) async {
  SharedPreferences.setMockInitialValues({});
  FlutterSecureStorage.setMockInitialValues(Map.of(_cookie));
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

Map<String, Answer Function(RequestOptions)> _base(List<String> perms) => {
  'GET /auth/me': (_) => ok(adminMe(morePermissions: perms)),
  'GET /communications/notifications': (_) => ok(<Object>[]),
};

GoRouter _router(WidgetTester tester) => GoRouter.of(tester.element(find.byType(NavigationBar)));

Future<void> _tap(WidgetTester tester, Finder f) async {
  await tester.ensureVisible(f);
  await tester.pumpAndSettle();
  await tester.tap(f);
  await tester.pumpAndSettle();
}

Map<String, Object?> _asset({String status = 'in_store', String? assignee}) => {
  'id': 'a1',
  'tagNo': 'LAP-000012',
  'item': 'Laptop',
  'serialNo': 'SN-77',
  'status': status,
  'purchaseDate': '2026-01-15',
  'purchaseCostMinor': 12000000,
  'location': 'Main store',
  'assignee': assignee,
  'depreciation': {'bookValueMinor': 8400000},
};

void main() {
  test('a label address opens the asset in the app; My Assets maps to its screen', () {
    expect(
      appRoute('https://x.edura.app/inventory/assets/tag/LAP-000012'),
      '/inventory/scan?code=LAP-000012',
    );
    expect(appRoute('/inventory/my-assets'), '/inventory/my-assets');
    expect(appRoute('/inventory/assets/tag/..%2F..'), isNull);
  });

  testWidgets('My Assets lists what the staff member holds', (tester) async {
    await _start(tester, {
      ..._base([]),
      'GET /inventory/my-assets': (_) => ok([
        {
          'id': 'a1',
          'tagNo': 'LAP-000012',
          'item': 'Laptop',
          'serialNo': 'SN-77',
          'status': 'assigned',
          'assignedAt': '2026-11-02 09:00:00+05',
        },
      ]),
    });
    _router(tester).go('/inventory/my-assets');
    await tester.pumpAndSettle();
    expect(find.text('LAP-000012 · Laptop'), findsOneWidget);
    expect(find.text('Serial SN-77 · Since 2 Nov 2026'), findsOneWidget);
    expect(find.text('Assigned'), findsOneWidget);
  });

  testWidgets('find by tag, assign to a staff member, then take it back', (tester) async {
    var status = 'in_store';
    final api = await _start(tester, {
      ..._base(['inventory:read', 'inventory:manage']),
      'GET /inventory/assets/scan': (_) =>
          ok(_asset(status: status, assignee: status == 'assigned' ? 'Sana Ali' : null)),
      'GET /inventory/assets/a1': (_) =>
          ok(_asset(status: status, assignee: status == 'assigned' ? 'Sana Ali' : null)),
      'GET /inventory/holders': (_) => ok([
        {'id': 'u1', 'name': 'Sana Ali'},
      ]),
      'POST /inventory/assets/a1/assign': (_) {
        status = 'assigned';
        return const Answer(204);
      },
      'POST /inventory/assets/a1/return': (_) {
        status = 'in_store';
        return const Answer(204);
      },
    });
    _router(tester).go('/inventory/scan');
    await tester.pumpAndSettle();
    await tester.enterText(
      find.byType(TextField).first,
      'https://x.edura.app/inventory/assets/tag/LAP-000012',
    );
    await _tap(tester, find.text('Find asset'));
    expect(api.requests.firstWhere((r) => r.path == '/inventory/assets/scan').queryParameters, {
      'code': 'https://x.edura.app/inventory/assets/tag/LAP-000012',
    });
    expect(find.text('LAP-000012 · Laptop'), findsOneWidget);
    expect(find.text('In store'), findsOneWidget);
    expect(find.text('PKR 84,000'), findsOneWidget); // value today, to the rupee from paisa

    await _tap(tester, find.text('Assign'));
    await tester.pumpAndSettle();
    await _tap(tester, find.byType(DropdownButtonFormField<String>));
    await _tap(tester, find.text('Sana Ali').last);
    await _tap(tester, find.widgetWithText(FilledButton, 'Assign'));
    final post = api.requests.firstWhere((r) => r.path == '/inventory/assets/a1/assign');
    expect(post.data, {'toKind': 'staff', 'toId': 'u1'});
    expect(find.text('Assigned'), findsOneWidget);
    expect(find.text('Held by'), findsOneWidget);

    await _tap(tester, find.text('Take back'));
    await _tap(tester, find.text('Damaged'));
    await _tap(tester, find.widgetWithText(FilledButton, 'Take back'));
    expect(api.requests.lastWhere((r) => r.path == '/inventory/assets/a1/return').data, {
      'condition': 'damaged',
    });
    expect(find.text('In store'), findsOneWidget);
  });

  testWidgets('read-only staff see the asset but no Assign or Take back', (tester) async {
    await _start(tester, {
      ..._base(['inventory:read']),
      'GET /inventory/assets/scan': (_) => ok(_asset()),
    });
    _router(tester).go('/inventory/scan?code=LAP-000012');
    await tester.pumpAndSettle();
    expect(find.text('LAP-000012 · Laptop'), findsOneWidget);
    expect(find.text('Assign'), findsNothing);
  });

  testWidgets('an unknown tag shows the not-found words, not a crash', (tester) async {
    await _start(tester, {
      ..._base(['inventory:read']),
      'GET /inventory/assets/scan': (_) => problem(404, 'RESOURCE_NOT_FOUND'),
    });
    _router(tester).go('/inventory/scan');
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField).first, 'NOPE-000001');
    await _tap(tester, find.text('Find asset'));
    expect(find.text('That item was not found. It may have been removed.'), findsOneWidget);
  });

  testWidgets('stock count: only typed items are sent, with one idempotency key; a retry reuses it', (
    tester,
  ) async {
    var fail = true;
    final api = await _start(tester, {
      ..._base(['inventory:read', 'inventory:manage']),
      'GET /inventory/locations': (_) => ok([
        {'id': 'l1', 'name': 'Main store', 'kind': 'store'},
      ]),
      'GET /inventory/stock': (_) => ok({
        'total': 2,
        'rows': [
          {'itemId': 'i1', 'item': 'Pens', 'unit': 'box', 'qty': 10},
          {'itemId': 'i2', 'item': 'Paper', 'unit': 'ream', 'qty': 4},
        ],
      }),
      'POST /inventory/stock-counts': (_) {
        if (fail) {
          fail = false;
          return problem(503, 'UNAVAILABLE');
        }
        return const Answer(201, {'adjusted': 1});
      },
    });
    _router(tester).go('/inventory/count');
    await tester.pumpAndSettle();
    await _tap(tester, find.byType(DropdownButtonFormField<String>));
    await _tap(tester, find.text('Main store').last);
    expect(find.text('On the books: 10 box'), findsOneWidget);
    await tester.enterText(find.byKey(const Key('count-i1')), '0'); // zero is a real count
    await _tap(tester, find.text('Book count'));
    await _tap(tester, find.text('Book count')); // retry after the failure
    final posts = api.requests.where((r) => r.path == '/inventory/stock-counts').toList();
    expect(posts, hasLength(2));
    final first = posts[0].data as Map;
    expect(first['locationId'], 'l1');
    expect(first['lines'], [
      {'itemId': 'i1', 'countedQty': 0},
    ]);
    expect(first['idempotencyKey'], (posts[1].data as Map)['idempotencyKey']);
    expect(find.text('Count booked for 1 item.'), findsOneWidget);
  });

  testWidgets('stock count refuses an empty or non-numeric entry before sending', (tester) async {
    final api = await _start(tester, {
      ..._base(['inventory:read', 'inventory:manage']),
      'GET /inventory/locations': (_) => ok([
        {'id': 'l1', 'name': 'Main store', 'kind': 'store'},
      ]),
      'GET /inventory/stock': (_) => ok({
        'total': 1,
        'rows': [
          {'itemId': 'i1', 'item': 'Pens', 'unit': 'box', 'qty': 10},
        ],
      }),
    });
    _router(tester).go('/inventory/count');
    await tester.pumpAndSettle();
    await _tap(tester, find.byType(DropdownButtonFormField<String>));
    await _tap(tester, find.text('Main store').last);
    await _tap(tester, find.text('Book count'));
    expect(find.text('Type the counted quantity for at least one item.'), findsOneWidget);
    await tester.enterText(find.byKey(const Key('count-i1')), '-3');
    await _tap(tester, find.text('Book count'));
    expect(find.text('Counted quantities must be whole numbers, zero or more.'), findsOneWidget);
    expect(api.requests.where((r) => r.method == 'POST'), isEmpty);
  });
}
