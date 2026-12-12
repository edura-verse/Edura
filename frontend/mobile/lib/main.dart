import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'app/router.dart';
import 'app/theme.dart';
import 'core/sounds.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  await Sounds.load();
  runApp(const ProviderScope(child: EduraApp()));
}

class EduraApp extends ConsumerWidget {
  const EduraApp({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) => MaterialApp.router(
    title: 'Edura',
    debugShowCheckedModeBanner: false,
    theme: eduraTheme(),
    routerConfig: ref.watch(routerProvider),
    builder: (_, child) => TapSounds(child: child ?? const SizedBox.shrink()),
  );
}
