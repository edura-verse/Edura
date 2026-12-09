import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'app/router.dart';
import 'app/theme.dart';

void main() => runApp(const ProviderScope(child: EduraApp()));

class EduraApp extends ConsumerWidget {
  const EduraApp({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) => MaterialApp.router(
    title: 'Edura',
    debugShowCheckedModeBanner: false,
    theme: eduraTheme(),
    routerConfig: ref.watch(routerProvider),
  );
}
