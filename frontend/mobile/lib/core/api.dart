import 'dart:convert';

import 'package:dio/dio.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

import '../features/auth/session.dart';
import 'widgets.dart';

/// The Edura website. The app calls its `/api`, which forwards to the backend's `/v1` exactly as it
/// does for the browser: the backend's own address stays private, and the website stamps the real
/// client IP that the backend's rate limits use. Set per build with
/// `--dart-define=SITE_URL=https://...`; the default is the local website as the Android emulator sees it.
const siteUrl = String.fromEnvironment('SITE_URL', defaultValue: 'http://10.0.2.2:3000');
const appVersion = '0.6.0';

/// Keeps the cookies the backend sets and sends them back on every request, as a browser does: the
/// opaque, revocable session token (`edura_session`) and the trusted-device cookie (`edura_device`),
/// never a password. Stored with flutter_secure_storage (encrypted with a key in the Android
/// Keystore), never in plain text.
class SessionCookie {
  SessionCookie(this._storage);
  final FlutterSecureStorage _storage;
  static const _key = 'session.cookies'; // JSON, name -> value
  static const _oldKey = 'session.cookie'; // one "name=value" pair, kept by builds before the device cookie
  // Production names the session cookie `__Host-edura_session`; any cookie but the device one is it.
  static const _device = 'edura_device';
  Map<String, String>? _jar;

  Future<Map<String, String>> _load() async {
    final cached = _jar;
    if (cached != null) return cached;
    final jar = <String, String>{};
    final raw = await _storage.read(key: _key);
    if (raw != null) {
      try {
        jar.addAll(Map<String, String>.from(jsonDecode(raw) as Map));
      } on FormatException {
        // Unreadable: start empty, which only means signing in again.
      }
    }
    // An app updated from an older build stays signed in: its one pair moves into the jar.
    final old = await _storage.read(key: _oldKey);
    if (old != null) {
      final eq = old.indexOf('=');
      if (raw == null && eq > 0) {
        jar[old.substring(0, eq)] = old.substring(eq + 1);
        await _save(jar);
      }
      await _storage.delete(key: _oldKey);
    }
    return _jar = jar;
  }

  Future<void> _save(Map<String, String> jar) =>
      jar.isEmpty ? _storage.delete(key: _key) : _storage.write(key: _key, value: jsonEncode(jar));

  /// The `cookie` header value, or null when there is nothing to send.
  Future<String?> read() async {
    final jar = await _load();
    return jar.isEmpty ? null : jar.entries.map((e) => '${e.key}=${e.value}').join('; ');
  }

  /// Whether a session (not just the device cookie) is held: the device cookie outlives sign-out.
  Future<bool> hasSession() async => (await _load()).keys.any((k) => k != _device);

  /// Drops the session only. The device cookie stays: it is what lets a returning person sign in even
  /// while the account is in a security cooldown, so it must outlive sign-out.
  Future<void> clear() async {
    final jar = await _load();
    jar.removeWhere((k, _) => k != _device);
    await _save(jar);
  }

  /// Applies `Set-Cookie` headers by name: a new value replaces the old (sign-in, rotation); an
  /// empty or expired one (sign-out) removes only that cookie.
  Future<void> take(List<String>? setCookies) async {
    if (setCookies == null || setCookies.isEmpty) return;
    final jar = await _load();
    for (final header in setCookies) {
      final parts = header.split(';');
      final pair = parts.first.trim();
      final eq = pair.indexOf('=');
      if (eq <= 0) continue;
      final name = pair.substring(0, eq), value = pair.substring(eq + 1);
      final gone = value.isEmpty || parts.skip(1).any((a) => a.trim().toLowerCase() == 'max-age=0');
      if (gone) {
        jar.remove(name);
      } else {
        jar[name] = value;
      }
    }
    await _save(jar);
  }
}

final sessionCookieProvider = Provider((ref) => SessionCookie(const FlutterSecureStorage()));

/// The router's root navigator, so the client can ask for a password over whatever screen is open.
final rootNavigatorKeyProvider = Provider((ref) => GlobalKey<NavigatorState>(debugLabel: 'root'));

/// One client for the whole app, so connections and timeouts are shared. It only carries the
/// session: the backend decides every permission and tenant, never this app.
final dioProvider = Provider<Dio>((ref) {
  final cookie = ref.read(sessionCookieProvider);
  final navigator = ref.read(rootNavigatorKeyProvider);
  final dio = Dio(
    BaseOptions(
      baseUrl: '$siteUrl/api',
      connectTimeout: const Duration(seconds: 10),
      receiveTimeout: const Duration(seconds: 20),
      headers: {'accept': 'application/json', 'user-agent': 'EduraApp/$appVersion (Android)'},
    ),
  );
  dio.interceptors.add(
    QueuedInterceptorsWrapper(
      onRequest: (o, h) async {
        final c = await cookie.read();
        if (c != null) o.headers['cookie'] = c;
        h.next(o);
      },
      onResponse: (r, h) async {
        await cookie.take(r.headers['set-cookie']);
        h.next(r);
      },
      onError: (e, h) async {
        final r = e.response;
        if (r != null) await cookie.take(r.headers['set-cookie']);
        // A 401 on sign-in means wrong details or a code is needed; on step-up it is never sent for
        // a wrong password. Anywhere else the session has ended (expired, revoked, signed out on
        // another device): back to sign-in.
        if (r?.statusCode == 401 && !const {'/auth/login', '/auth/step-up'}.contains(e.requestOptions.path)) {
          await cookie.clear();
          ref.read(sessionProvider.notifier).expired();
        }
        h.next(e);
      },
    ),
  );
  // Risky admin actions are refused until the person has proved their password in the last 10
  // minutes: ask for it once, then send the same request again. Not queued with the interceptor
  // above: the retry goes through the whole chain and, if it failed, would wait behind this one.
  Future<bool>? asking; // one dialog, however many calls were refused meanwhile
  dio.interceptors.add(
    InterceptorsWrapper(
      onError: (e, h) async {
        final context = navigator.currentContext;
        if (e.response?.statusCode != 403 ||
            errorCode(e) != 'AUTH_STEP_UP_REQUIRED' ||
            e.requestOptions.extra['stepUp'] == true ||
            context == null) {
          return h.next(e);
        }
        final ok = await (asking ??= askPassword(context, (password, code) async {
          try {
            await dio.post<void>(
              '/auth/step-up',
              data: {'password': password, 'code': ?code},
              options: Options(extra: {'stepUp': true}),
            );
            return null;
          } on DioException catch (failure) {
            return friendlyError(failure);
          }
        }).whenComplete(() => asking = null));
        if (!ok) return h.next(e); // cancelled: the original refusal stands
        e.requestOptions.extra['stepUp'] = true; // once only
        try {
          h.resolve(await dio.fetch<dynamic>(e.requestOptions));
        } on DioException catch (retry) {
          h.reject(retry);
        }
      },
    ),
  );
  ref.onDispose(dio.close);
  return dio;
});

/// A GET whose refusal means "nothing to show" (null), as the website's apiGet: one block the
/// person may not read never blanks the whole screen. No answer at all (offline) still throws.
Future<Object?> softGet(Dio dio, String path, [Map<String, Object?>? query]) async {
  try {
    return (await dio.get<Object?>(path, queryParameters: query)).data;
  } on DioException catch (e) {
    if (e.response == null) rethrow;
    return null;
  }
}

/// The backend's error `code` (application/problem+json), or NETWORK when no answer came.
String errorCode(Object e) {
  final body = _problem(e);
  if (body != null && body['code'] is String) return body['code'] as String;
  if (e is DioException) {
    return e.response == null ? 'NETWORK' : 'HTTP_${e.response!.statusCode}';
  }
  return 'UNKNOWN';
}

/// Google's standard error code (`canonicalCode`, google.rpc.Code) the backend sends beside `code`.
String? canonicalCode(Object e) {
  final c = _problem(e)?['canonicalCode'];
  return c is String ? c : null;
}

Map? _problem(Object e) {
  if (e is! DioException) return null;
  var body = e.response?.data;
  // A download (voucher PDF) asks for bytes, so its problem+json error arrives as bytes too.
  if (body is List<int>) body = _json(body);
  return body is Map ? body : null;
}

Object? _json(List<int> bytes) {
  try {
    return jsonDecode(utf8.decode(bytes));
  } on FormatException {
    return null;
  }
}

/// os-s9: the AI teacher suite's refusals, in the website's words (frontend/web/lib/client.ts).
const aiMessages = {
  'AI_UNAVAILABLE':
      'The AI service is not available right now. Nothing was saved or counted. Please try again later.',
  'AI_QUOTA_EXCEEDED': 'Your organization has used all its AI generations for this month. An administrator can see the limit under AI Settings on the website.',
  'AI_BAD_OUTPUT': 'The AI did not give a usable answer, even after a second try. Nothing was saved. Try again, or change the topic a little.',
  'AI_DISABLED': 'The AI tools are switched off for your organization or for your role. An administrator can change this on the website under AI Settings.',
  'AI_NOT_READY': 'That is not finished yet, or it cannot be changed in its current state.',
};

/// What to tell a person, in the website's words where it has them (frontend/web/app/login/login-form.tsx).
String friendlyError(Object e) => switch (errorCode(e)) {
  final c when aiMessages.containsKey(c) => aiMessages[c]!,
  'NETWORK' => 'Could not reach Edura. Check your connection and try again.',
  'RATE_LIMITED' => 'Too many attempts. Please wait a few minutes and try again.',
  'AUTH_INVALID_CREDENTIALS' =>
    'These details are not correct, or the account is not active yet. Check them and try again.',
  'AUTH_WRONG_SIGN_IN_DOOR' =>
    'This account signs in through a different door. Go back and pick the one that matches your role.',
  'AUTH_MFA_CODE_REQUIRED' => 'Enter the 6-digit code from your authenticator app.',
  'AUTH_MFA_INVALID_CODE' => 'That code is not right or was already used. Try the newest code.',
  'AUTH_MFA_VERIFICATION_REQUIRED' =>
    'Your role needs two-step verification. Turn it on on the Edura website, then sign in again.',
  'AUTH_STEP_UP_REQUIRED' => 'Please confirm your password to do this.',
  'AUTH_STEP_UP_FAILED' => 'That password or code is not right.',
  'AUTHZ_PERMISSION_DENIED' => 'You do not have permission to see this.',
  'RESOURCE_NOT_FOUND' => 'That item was not found. It may have been removed.',
  'ATTENDANCE_FINALIZED' => 'This day is finalised. Ask an administrator to correct it.',
  'ATTENDANCE_DATE_IN_FUTURE' => 'Attendance cannot be marked for a future date.',
  'STUDENT_NOT_IN_CLASS' => 'That student is not in this class.',
  'CAMPUS_NOT_SELECTED' => 'Choose a campus first: Account → Working in, then try again.',
  'TENANT_NOT_SELECTED' => 'Choose an institute first: Account → Working in, then try again.',
  'PLAN_FEATURE_NOT_INCLUDED' => 'Your organization’s plan does not include this feature.',
  'AUTH_PASSWORD_CHANGE_REQUIRED' =>
    'Change your temporary password on the Edura website first, then try again.',
  'VALIDATION_FAILED' => 'Please check the details you entered.',
  'STORAGE_NOT_CONFIGURED' => 'File storage is not set up for this organization yet. Ask Edura support.',
  'PAYLOAD_TOO_LARGE' => 'That file is too large. Pictures can be up to 5 MB.',
  'UNSUPPORTED_MEDIA_TYPE' => 'Pick a PNG or JPEG picture.',
  // os-s3: HR (same words as frontend/web/lib/client.ts)
  'HR_EXITED_USE_REHIRE' => 'This person has left. Use Rehire on their HR record instead.',
  'LEAVE_INSUFFICIENT_BALANCE' => 'There are not enough leave days left for that. Check your balance.',
  'LEAVE_OVERLAP' => 'Leave is already booked on one of those days.',
  'LEAVE_NO_WORKING_DAYS' => 'Those dates have no working days (days off and holidays do not count).',
  'LEAVE_DOCUMENT_REQUIRED' => 'This leave needs a supporting document, for example a medical certificate.',
  'LEAVE_NOT_PENDING' => 'That leave has already been decided or cancelled. Refresh the page.',
  'LEAVE_OWN_REQUEST' => 'You cannot decide your own leave. Ask another approver.',
  'LEAVE_CANNOT_CANCEL' => 'That leave has already started. Ask an approver to cancel it.',
  'APPRAISAL_CYCLE_STATE' => 'That is not possible in the appraisal cycle’s current state.',
  'APPRAISAL_LOCKED' => 'This appraisal belongs to a closed cycle, so it can no longer change.',
  'APPRAISAL_INCOMPLETE' => 'Rate every criterion before submitting.',
  // os-s8
  'INVENTORY_ASSET_INVALID_TRANSITION' => 'That is not possible from the asset’s current status. For example, take it back before assigning it again.',
  'INVENTORY_ASSET_NOT_ASSIGNED' => 'Nobody has this asset right now.',
  'INVENTORY_INSUFFICIENT_STOCK' => 'There is not enough stock for that. Check the quantity on hand.',
  'ORIGIN_NOT_ALLOWED' => 'Edura refused this request. Update the app and try again.',
  _ => _canonicalMessage(canonicalCode(e)),
};

/// For codes the app has no words for, Google's standard code says what kind of error it is
/// (same words as the website's lib/client.ts).
String _canonicalMessage(String? canonical) => switch (canonical) {
  'INVALID_ARGUMENT' => 'Please check the details you entered.',
  'FAILED_PRECONDITION' => 'That cannot be done while it is in its current state. Refresh and check it.',
  'NOT_FOUND' => 'That item was not found. It may have been removed.',
  'ALREADY_EXISTS' => 'That already exists. Use a different name or number.',
  'PERMISSION_DENIED' => 'You do not have permission to do that.',
  'UNAUTHENTICATED' => 'Your session has ended. Sign in again.',
  'RESOURCE_EXHAUSTED' => 'A limit has been reached. Wait a moment, or ask about a bigger plan.',
  'UNAVAILABLE' => 'That is not available right now. Please try again shortly.',
  'UNIMPLEMENTED' => 'That is not available.',
  _ => 'Something went wrong. Please try again.',
};
