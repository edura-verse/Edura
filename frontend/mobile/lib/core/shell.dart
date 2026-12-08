import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../app/icons.dart';
import '../app/theme.dart';
import '../features/auth/session.dart';
import 'nav.dart';
import 'widgets.dart';

/// The signed-in frame from the Figma mobile screens: logo, bell and menu on top, the menu opens
/// from the right, Rahbar floats bottom-right.
class AppShell extends ConsumerWidget {
  const AppShell({super.key, required this.body});
  final Widget body;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    return Scaffold(
      appBar: AppBar(
        titleSpacing: 20,
        title: const EduLogo(),
        actions: [
          IconButton(
            tooltip: 'Notifications',
            onPressed: () => notInAppYet(context, 'Notifications'),
            icon: const EduIcon('bell', size: 22),
          ),
          Builder(
            builder: (context) => IconButton(
              tooltip: 'Menu',
              onPressed: () => Scaffold.of(context).openEndDrawer(),
              icon: const EduIcon('menu', size: 22),
            ),
          ),
          const SizedBox(width: 8),
        ],
      ),
      endDrawer: const _Menu(),
      body: Column(
        children: [
          const DemoBanner(),
          Expanded(child: body),
        ],
      ),
      floatingActionButton: FloatingActionButton.extended(
        onPressed: () => notInAppYet(context, 'Rahbar'),
        backgroundColor: Edu.primary,
        foregroundColor: Colors.white,
        elevation: 2,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(Edu.radius)),
        icon: const EduIcon('help', color: Colors.white),
        label: const Text('Rahbar', style: TextStyle(fontWeight: FontWeight.w600)),
      ),
    );
  }
}

/// The website's sidebar as a drawer: Overview, then the groups from nav.dart. Items whose screen is
/// not in the app yet are grey and say so when tapped.
class _Menu extends ConsumerWidget {
  const _Menu();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final here = GoRouterState.of(context).matchedLocation;
    final session = ref.watch(sessionProvider);
    final t = Theme.of(context).textTheme;

    void open(String label, String? route) {
      Navigator.pop(context);
      route == null ? notInAppYet(context, label) : context.go(route);
    }

    Future<void> signOut() async {
      final notifier = ref.read(sessionProvider.notifier); // the menu is gone by the time they answer
      Navigator.pop(context);
      final ok = await confirm(
        context,
        title: 'Sign out?',
        message: 'You will need your email and password to sign in again.',
        action: 'Sign out',
      );
      if (ok) notifier.signOut();
    }

    Widget row(String? icon, String label, {String? route, VoidCallback? onTap, Color? colour}) {
      final active = route != null && here == route;
      final fg = colour ?? (active || route != null || icon != null ? Edu.text : Edu.muted);
      return ListTile(
        dense: icon == null,
        visualDensity: VisualDensity.compact,
        selected: active,
        selectedColor: Edu.primary,
        selectedTileColor: Edu.primarySoft,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(Edu.radius)),
        contentPadding: EdgeInsets.only(left: icon == null ? 52 : 12, right: 12),
        leading: icon == null ? null : EduIcon(icon, color: active ? Edu.primary : colour ?? Edu.muted),
        title: Text(
          label,
          style: TextStyle(
            fontSize: icon == null ? 14 : 15,
            fontWeight: FontWeight.w500,
            color: active ? Edu.primary : fg,
          ),
        ),
        onTap: onTap ?? () => open(label, route),
      );
    }

    return Drawer(
      child: SafeArea(
        child: ListView(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 16),
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(8, 0, 8, 16),
              child: Row(
                children: [
                  const EduMark(size: 36),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(session?.school ?? '', style: const TextStyle(fontWeight: FontWeight.w600)),
                        Text(session?.campus ?? '', style: t.bodySmall),
                      ],
                    ),
                  ),
                ],
              ),
            ),
            const Divider(),
            Padding(
              padding: const EdgeInsets.fromLTRB(12, 16, 12, 8),
              child: Text('Admin portal', style: t.labelMedium?.copyWith(color: Edu.muted)),
            ),
            row('grid', 'Overview', route: '/dashboard'),
            for (final g in nav)
              Theme(
                // No lines above and below an open group.
                data: Theme.of(context).copyWith(dividerColor: Colors.transparent),
                child: ExpansionTile(
                  initiallyExpanded: g.items.any((i) => i.route == here),
                  tilePadding: const EdgeInsets.symmetric(horizontal: 12),
                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(Edu.radius)),
                  collapsedShape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(Edu.radius)),
                  iconColor: Edu.primary,
                  collapsedIconColor: Edu.muted,
                  leading: EduIcon(g.icon, color: Edu.muted),
                  title: Text(g.label, style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w500)),
                  children: [for (final i in g.items) row(null, i.label, route: i.route)],
                ),
              ),
            const SizedBox(height: 8),
            const Divider(),
            const SizedBox(height: 8),
            row('logout', 'Sign out', onTap: signOut, colour: Edu.danger),
            Padding(
              padding: const EdgeInsets.fromLTRB(12, 16, 12, 0),
              child: Text(
                'Grey items are on the Edura website for now. They come to the app step by step.',
                style: t.bodySmall,
              ),
            ),
          ],
        ),
      ),
    );
  }
}
