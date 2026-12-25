import 'package:dio/dio.dart';
import 'package:flutter/material.dart' show Color;
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../app/theme.dart';
import '../../core/api.dart';

/// Who is signed in, from `GET /auth/me`. Roles and permissions only decide what the app shows;
/// the backend checks every request on its own.
class Session {
  const Session({
    required this.userId,
    required this.name,
    required this.institution,
    required this.roles,
    required this.permissions,
    required this.features,
    required this.campus,
    required this.mfaRequired,
    required this.mfaVerified,
    required this.mustChangePassword,
    this.mustVerifyEmail = false,
    this.canDeferEmail = false,
    this.institutionId,
    this.campusId,
    this.orgLevel = false,
    this.canOrgLevel = false,
    this.campuses = const [],
    this.institutes = const [],
    this.slug,
    this.brandColor,
    this.hasLogo = false,
  });

  factory Session.fromJson(Map<String, dynamic> j) => Session(
    userId: j['userId'] as String? ?? '',
    name: j['displayName'] as String? ?? '',
    institution: j['institutionName'] as String? ?? '',
    roles: List<String>.from(j['roles'] as List? ?? const []),
    permissions: Set<String>.from(j['permissions'] as List? ?? const []),
    features: Set<String>.from(
      (j['plan'] as Map?)?['features'] as List? ?? const [],
    ),
    campus:
        ((j['campus'] as Map?)?['name'] as String?) ??
        (j['orgLevel'] == true ? 'All campuses' : ''),
    mfaRequired: j['mfaRequired'] == true,
    mfaVerified: j['mfaVerified'] == true,
    mustChangePassword: j['mustChangePassword'] == true,
    mustVerifyEmail: j['mustVerifyEmail'] == true,
    canDeferEmail: j['canDeferEmail'] == true,
    institutionId: j['institutionId'] as String?,
    campusId: (j['campus'] as Map?)?['id'] as String?,
    orgLevel: j['orgLevel'] == true,
    canOrgLevel: j['canOrgLevel'] == true,
    campuses: _places(j['campuses']),
    institutes: _places(j['institutes']),
    slug: j['institutionSlug'] as String?,
    brandColor: j['brandColor'] as String?,
    hasLogo: j['hasLogo'] == true,
  );

  static List<Place> _places(Object? list) => [
    for (final p in list is List ? list : const [])
      if (p is Map)
        (id: p['id'] as String? ?? '', name: p['name'] as String? ?? ''),
  ];

  final String userId;
  final String name;
  final String institution;
  final List<String> roles;
  final Set<String> permissions;
  final Set<String> features; // what the school's plan includes
  final String campus;
  final bool mfaRequired;
  final bool mfaVerified;
  final bool mustChangePassword;

  /// A username account that must confirm an email first (spec 2026-12-15 §2.3).
  final bool mustVerifyEmail;

  /// The confirm-email step may still be put off (once, for 7 days).
  final bool canDeferEmail;
  final String? institutionId; // null: in 2+ schools and none chosen yet
  final String? campusId;
  final bool orgLevel;
  final bool canOrgLevel; // may work across all campuses at once
  final List<Place> campuses;
  final List<Place> institutes; // the schools this person belongs to
  final String?
  slug; // the school code: its public logo is GET /branding/<slug>/logo
  final String?
  brandColor; // the school's own colour, #rrggbb (Admin -> Settings)
  final bool hasLogo;

  /// The website's top-bar pickers (campus-switch.tsx) show only when there is a choice.
  bool get canSwitchCampus => canOrgLevel || campuses.length > 1;
  bool get canSwitchSchool => institutes.length > 1;

  bool can(String permission) => permissions.contains(permission);
  bool get needsMfa => mfaRequired && !mfaVerified;
  String get firstName => name.split(' ').first;
  String get initials => name
      .split(' ')
      .where((w) => w.isNotEmpty)
      .take(2)
      .map((w) => w[0])
      .join()
      .toUpperCase();

  /// The portal name the website's sidebar shows (PORTAL in frontend/web/app/(app)/topbar.tsx).
  String get portal {
    if (roles.any((r) => r != 'teacher' && r != 'student' && r != 'guardian'))
      return 'Admin';
    if (roles.contains('teacher')) return 'Teacher';
    if (roles.contains('guardian')) return 'Parent';
    return 'Student';
  }
}

typedef Place = ({String id, String name});

/// Local settings (remembered sign-in door and email). Loaded while the splash screen shows.
final prefsProvider = FutureProvider<SharedPreferences>(
  (ref) => SharedPreferences.getInstance(),
);

const rememberedLoginKey = 'login.remembered';
const rememberedDoorKey = 'login.door';

/// Signed in or not. Starts by asking the backend whether the stored session is still valid.
class SessionNotifier extends AsyncNotifier<Session?> {
  Dio get _dio => ref.read(dioProvider);

  @override
  Future<Session?> build() async {
    if (await ref.read(sessionCookieProvider).read() == null) return null;
    return _me();
  }

  Future<Session?> _me() async {
    try {
      final r = await _dio.get<Map<String, dynamic>>('/auth/me');
      return Session.fromJson(r.data!);
    } on DioException catch (e) {
      if (e.response?.statusCode == 401)
        return null; // the stored session has ended
      rethrow;
    }
  }

  /// `POST /auth/login`, the same request the website's sign-in form sends. Throws the
  /// [DioException] so the form can show the backend's reason.
  Future<void> signIn({
    required String door,
    required String password,
    String? email,
    String? school,
    String? username,
    String? code,
  }) async {
    await _dio.post<void>(
      '/auth/login',
      data: {
        'email': ?email,
        'school': ?school,
        'username': ?username,
        'password': password,
        'door': door,
        if (code != null && code.isNotEmpty) 'code': code,
      },
    );
    state = AsyncData(await _me());
  }

  Future<void> signOut() async {
    try {
      await _dio.post<void>(
        '/auth/logout',
      ); // revokes the session on the server
    } on DioException {
      // Offline or already ended: the token is dropped from the phone either way.
    }
    await ref.read(sessionCookieProvider).clear();
    state = const AsyncData(null);
  }

  /// Works in another school (`POST /auth/switch`) or campus (`POST /auth/scope`; null = all
  /// campuses), as the website's top-bar pickers. The backend checks the choice and rotates the
  /// session cookie; every screen then reloads for the new place.
  Future<void> switchTo({String? institutionId, String? campusId}) async {
    await (institutionId != null
        ? _dio.post<void>(
            '/auth/switch',
            data: {'institutionId': institutionId},
          )
        : _dio.post<void>('/auth/scope', data: {'campusId': campusId}));
    state = AsyncData(await _me());
  }

  /// The backend refused the session (see dioProvider).
  void expired() {
    if (!state.isLoading) state = const AsyncData(null);
  }
}

final sessionProvider = AsyncNotifierProvider<SessionNotifier, Session?>(
  SessionNotifier.new,
);

/// The school colour as a Color, or Edura's own when unset or not #rrggbb.
Color brandOf(Session s) {
  final c = s.brandColor;
  if (c == null || !RegExp(r'^#[0-9a-fA-F]{6}$').hasMatch(c))
    return Edu.primary;
  return Color(int.parse('FF${c.substring(1)}', radix: 16));
}
