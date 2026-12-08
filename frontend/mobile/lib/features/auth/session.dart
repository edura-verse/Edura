import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// Who is signed in, as the screens need it. In the auth phase this is filled from the
/// backend's `GET /v1/auth/me`; the screens do not change.
class Session {
  const Session({
    required this.name,
    required this.email,
    required this.role,
    required this.school,
    required this.campus,
  });

  final String name;
  final String email;
  final String role; // shown to the person only; the backend decides what they may do
  final String school;
  final String campus;

  String get initials =>
      name.split(' ').where((w) => w.isNotEmpty).take(2).map((w) => w[0]).join().toUpperCase();
}

/// Local settings. Loaded once while the splash screen shows.
final prefsProvider = FutureProvider<SharedPreferences>((ref) => SharedPreferences.getInstance());

const rememberedEmailKey = 'login.rememberedEmail';

/// DEMO SIGN-IN. NOT REAL AUTHENTICATION: it accepts any details, talks to no server and keeps
/// no password or token. It only works in debug builds, so a release build can never ship it.
/// Replace [signIn] and [signOut] with calls to the backend in the auth phase.
class SessionNotifier extends Notifier<Session?> {
  @override
  Session? build() => null; // nothing is restored: every launch starts signed out

  /// Throws [DemoSignInUnavailable] outside debug builds.
  Future<void> signIn({required String login, required String password, required bool remember}) async {
    if (!kDebugMode) throw const DemoSignInUnavailable();
    final prefs = ref.read(prefsProvider).value;
    if (remember) {
      await prefs?.setString(rememberedEmailKey, login);
    } else {
      await prefs?.remove(rememberedEmailKey);
    }
    state = Session(
      name: 'Hassan Raza',
      email: login,
      role: 'Administrator',
      school: 'Greenfield School',
      campus: 'Main campus',
    );
  }

  void signOut() => state = null;
}

final sessionProvider = NotifierProvider<SessionNotifier, Session?>(SessionNotifier.new);

class DemoSignInUnavailable implements Exception {
  const DemoSignInUnavailable();
  @override
  String toString() => 'Sign-in is not connected to Edura yet.';
}
