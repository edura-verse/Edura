import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'app_test.dart' show start, storedCookie, tab, tapVisible;
import 'fake_api.dart';

/// Stage 6 (communication hub): message history shows emergency notices, and each person chooses
/// which outside channels may reach them. Compose is web only.
void main() {
  Map<String, Object?> pref(
    String channel, {
    bool out = false,
    bool available = true,
    bool contact = true,
  }) => {
    'channel': channel,
    'optedOut': out,
    'available': available,
    'contactOnFile': contact,
  };

  testWidgets(
    'message history marks an emergency notice, and links to the preferences',
    (tester) async {
      await start(tester, {
        ...guardianRoutes(),
        'GET /communications/notifications': (_) => ok([
          {
            ...notifications.first,
            'id': 'n2',
            'title': 'School closed today',
            'emergency': true,
          },
          {
            ...notifications.first,
            'id': 'n3',
            'title': 'Sports day',
            'emergency': false,
          },
        ]),
      }, secure: storedCookie);
      await tapVisible(tester, tab('Notifications'));
      expect(find.text('School closed today'), findsOneWidget);
      expect(find.text('Emergency'), findsOneWidget); // only the emergency one
      expect(find.text('Sports day'), findsOneWidget);
      expect(find.text('Notification preferences'), findsOneWidget);
    },
  );

  testWidgets(
    'notification preferences: switches per outside channel, saved on the server',
    (tester) async {
      var sms = false;
      final api = await start(tester, {
        ...guardianRoutes(),
        'GET /communications/notifications': (_) => ok(<Object>[]),
        'GET /communications/preferences': (_) => ok({
          'inApp': 'always',
          'channels': [
            pref('email'),
            pref('sms', out: sms),
            pref('whatsapp', available: false),
          ],
        }),
        'PUT /communications/preferences/sms': (o) {
          sms = (o.data as Map)['optedOut'] == true;
          return const Answer(204);
        },
      }, secure: storedCookie);
      await tapVisible(tester, tab('Notifications'));
      await tapVisible(tester, find.text('Notification preferences'));
      expect(find.text('Email'), findsOneWidget);
      expect(find.text('SMS'), findsOneWidget);
      expect(find.text('WhatsApp'), findsOneWidget);
      expect(
        find.text('Your institute has not switched this on yet.'),
        findsOneWidget,
      );
      expect(
        find.textContaining('In-app notifications always arrive'),
        findsOneWidget,
      );
      await tapVisible(tester, find.byKey(const ValueKey('pref-sms')));
      expect(api.calls, contains('PUT /communications/preferences/sms'));
      final put = api.requests.firstWhere((r) => r.method == 'PUT');
      expect(put.data, {'optedOut': true});
      // The screen reloads from the server: the switch now shows off.
      expect(
        tester
            .widget<SwitchListTile>(find.byKey(const ValueKey('pref-sms')))
            .value,
        isFalse,
      );
      expect(
        tester
            .widget<SwitchListTile>(find.byKey(const ValueKey('pref-email')))
            .value,
        isTrue,
      );
    },
  );

  testWidgets('a failed save says why and keeps the old value', (tester) async {
    await start(tester, {
      ...guardianRoutes(),
      'GET /communications/notifications': (_) => ok(<Object>[]),
      'GET /communications/preferences': (_) => ok({
        'inApp': 'always',
        'channels': [
          pref('email'),
          pref('sms', contact: false),
          pref('whatsapp'),
        ],
      }),
      'PUT /communications/preferences/email': (_) =>
          problem(429, 'RATE_LIMITED'),
    }, secure: storedCookie);
    await tapVisible(tester, tab('Notifications'));
    await tapVisible(tester, find.text('Notification preferences'));
    expect(
      find.text('No phone number on file, so nothing can be sent.'),
      findsOneWidget,
    );
    await tapVisible(tester, find.byKey(const ValueKey('pref-email')));
    expect(find.textContaining('Too many attempts'), findsOneWidget);
    expect(
      tester
          .widget<SwitchListTile>(find.byKey(const ValueKey('pref-email')))
          .value,
      isTrue,
    );
  });

  testWidgets('the account screen links to the preferences', (tester) async {
    await start(tester, {
      ...guardianRoutes(),
      'GET /communications/notifications': (_) => ok(<Object>[]),
      'GET /communications/preferences': (_) => ok({
        'inApp': 'always',
        'channels': [pref('email'), pref('sms'), pref('whatsapp')],
      }),
      'GET /auth/account': (_) =>
          ok({'roles': <Object>[], 'signIns': <String>[]}),
    }, secure: storedCookie);
    await tapVisible(tester, tab('Account'));
    await tapVisible(tester, find.byKey(const ValueKey('notification-prefs')));
    expect(
      find.text(
        'Choose how you want to hear from your institute.',
        findRichText: true,
      ),
      findsNothing,
    );
    expect(
      find.textContaining('In-app notifications always arrive'),
      findsOneWidget,
    );
  });
}
