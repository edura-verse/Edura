import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/api.dart';
import '../../core/widgets.dart';
import 'session.dart';

/// Shown while the app loads its settings and checks the saved session with the backend.
/// If the server cannot be reached it says so and offers to try again.
class SplashScreen extends ConsumerWidget {
  const SplashScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final session = ref.watch(sessionProvider);
    return Scaffold(
      body: Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const EduMark(size: 64),
            const SizedBox(height: 16),
            const EduLogo(size: 34),
            const SizedBox(height: 32),
            if (session.hasError && !session.isLoading)
              ErrorView(
                message: friendlyError(session.error!),
                onRetry: () => ref.invalidate(sessionProvider),
              )
            else
              const LoadingView(label: 'Starting Edura'),
          ],
        ),
      ),
    );
  }
}
