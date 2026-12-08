import 'package:flutter/material.dart';

import '../../core/widgets.dart';

/// Shown while the app loads its settings; the router moves on as soon as they are ready.
class SplashScreen extends StatelessWidget {
  const SplashScreen({super.key});

  @override
  Widget build(BuildContext context) => const Scaffold(
    body: Center(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          EduMark(size: 64),
          SizedBox(height: 16),
          EduLogo(size: 34),
          SizedBox(height: 32),
          LoadingView(label: 'Starting Edura'),
        ],
      ),
    ),
  );
}
