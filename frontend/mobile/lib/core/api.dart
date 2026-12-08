import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

/// The Edura API (NestJS, routes under /v1; local dev backend on port 4000, which the Android emulator reaches as 10.0.2.2). Point a build at a server with
/// `flutter run --dart-define=API_URL=https://...`; no URL or secret is baked into the app.
const apiUrl = String.fromEnvironment('API_URL', defaultValue: 'http://10.0.2.2:4000');

/// One client for the whole app, so connection reuse and timeouts are shared.
/// Not used yet: phase 1 runs on demo data. Sign-in (the session cookie) is added in the auth phase;
/// the backend decides every permission and tenant, never this app.
final dioProvider = Provider<Dio>((ref) {
  final dio = Dio(
    BaseOptions(
      baseUrl: '$apiUrl/v1',
      connectTimeout: const Duration(seconds: 10),
      receiveTimeout: const Duration(seconds: 20),
      headers: {'accept': 'application/json'},
    ),
  );
  ref.onDispose(dio.close);
  return dio;
});
