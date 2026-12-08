import 'package:edura_mobile/core/format.dart';
import 'package:edura_mobile/features/auth/session.dart';
import 'package:edura_mobile/main.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// Scrolls [f] into view first: on a small phone the form scrolls.
Future<void> tapVisible(WidgetTester tester, Finder f) async {
  await tester.ensureVisible(f);
  await tester.pumpAndSettle();
  await tester.tap(f);
}

void main() {
  test('rupees and dates read like the website', () {
    expect(pkr(842500), 'PKR 842,500');
    expect(pkr(4500), 'PKR 4,500');
    expect(pkr(999), 'PKR 999');
    expect(pkr(0), 'PKR 0');
    expect(pkr(-1250000), '-PKR 1,250,000');
    expect(longDate(DateTime(2026, 12, 2)), 'Wednesday, 2 Dec 2026');
  });

  Future<ProviderContainer> start(WidgetTester tester, [Map<String, Object> prefs = const {}]) async {
    SharedPreferences.setMockInitialValues(prefs);
    // A small Android phone: 360 x 780 dp. Layout overflows fail the test.
    tester.view.physicalSize = const Size(1080, 2340);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(const ProviderScope(child: EduraApp()));
    await tester.pumpAndSettle();
    return ProviderScope.containerOf(tester.element(find.byType(EduraApp)));
  }

  testWidgets('demo sign-in, dashboard, profile and sign-out', (tester) async {
    final container = await start(tester);

    expect(find.text('Sign in to Edura'), findsOneWidget);
    expect(find.text('Demo: sample data, not connected to Edura'), findsOneWidget);

    await tapVisible(tester, find.text('Sign in'));
    await tester.pump();
    expect(find.text('Enter your email or username.'), findsOneWidget);
    expect(find.text('Enter your password.'), findsOneWidget);

    await tester.enterText(find.byType(TextFormField).at(0), 'office@greenfield.edu.pk');
    await tester.enterText(find.byType(TextFormField).at(1), 'anything');
    await tapVisible(tester, find.text('Remember my email'));
    await tapVisible(tester, find.text('Sign in'));
    await tester.pumpAndSettle();

    expect(find.text('A calmer school day'), findsOneWidget);
    expect(find.text('PKR 842,500'), findsWidgets);
    expect(find.text('94.2%'), findsOneWidget);
    await tester.scrollUntilVisible(find.text('Recent activity'), 300);
    expect(find.text('Recent activity'), findsOneWidget);

    await tester.tap(find.byTooltip('Menu'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('My Account'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('My Account').last);
    await tester.pumpAndSettle();
    expect(find.text('Hassan Raza'), findsOneWidget);
    expect(find.text('Administrator'), findsOneWidget);

    await tester.scrollUntilVisible(find.text('Sign out'), 300);
    await tester.tap(find.text('Sign out'));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(FilledButton, 'Sign out'));
    await tester.pumpAndSettle();

    expect(container.read(sessionProvider), isNull);
    expect(find.text('Sign in to Edura'), findsOneWidget);
    // "Remember my email" kept the email, never the password.
    expect(find.text('office@greenfield.edu.pk'), findsOneWidget);
    final prefs = await SharedPreferences.getInstance();
    expect(prefs.getKeys(), {rememberedEmailKey});
  });

  testWidgets('forgot password explains who resets it', (tester) async {
    await start(tester);
    await tapVisible(tester, find.text('Forgot password?'));
    await tester.pumpAndSettle();
    expect(find.textContaining('Ask your school administrator'), findsOneWidget);
  });

  testWidgets('sign out from the menu', (tester) async {
    await start(tester);
    await tester.enterText(find.byType(TextFormField).at(0), 'office@greenfield.edu.pk');
    await tester.enterText(find.byType(TextFormField).at(1), 'x');
    await tapVisible(tester, find.text('Sign in'));
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('Menu'));
    await tester.pumpAndSettle();
    expect(find.text('Admin portal'), findsOneWidget);
    await tester.tap(find.text('Finance'));
    await tester.pumpAndSettle();
    await tapVisible(tester, find.text('Collect Fee'));
    await tester.pumpAndSettle();
    expect(find.textContaining('Collect Fee is not in the app yet'), findsOneWidget);
    await tester.tap(find.byTooltip('Menu'));
    await tester.pumpAndSettle();
    await tapVisible(tester, find.text('Sign out'));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(FilledButton, 'Sign out'));
    await tester.pumpAndSettle();
    expect(find.text('Sign in to Edura'), findsOneWidget);
  });
}
