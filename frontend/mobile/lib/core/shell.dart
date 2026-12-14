import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../app/icons.dart';
import '../app/theme.dart';
import '../features/assistant/rahbar.dart';
import '../features/auth/session.dart';
import '../features/notifications/notifications.dart';
import 'api.dart';
import 'nav.dart';
import 'sounds.dart';
import 'widgets.dart';

/// The bottom bar's tabs. Menu has no route: it opens the full menu from the right.
const _tabs = [
  ('home', 'Home', '/dashboard'),
  ('bell', 'Notifications', '/notifications'),
  ('grid', 'Menu', null),
  ('user', 'Account', '/profile'),
];

/// The signed-in frame: logo and your initials on top, the bottom bar, the full menu from the
/// right and Rahbar floating above the bar.
class AppShell extends ConsumerWidget {
  const AppShell({super.key, required this.location, required this.child});
  final String location;
  final Widget child;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final s = ref.watch(sessionProvider).value;
    return Scaffold(
      appBar: AppBar(
        titleSpacing: 20,
        title: const EduLogo(),
        actions: [
          if (s != null)
            Padding(
              padding: const EdgeInsets.only(right: 16),
              child: Tooltip(
                message: 'My account',
                child: InkWell(
                  customBorder: const CircleBorder(),
                  onTap: () => context.go('/profile'),
                  child: CircleAvatar(
                    radius: 17,
                    backgroundColor: Edu.primarySoft,
                    foregroundColor: Edu.primary,
                    child: Text(
                      s.initials,
                      style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600),
                    ),
                  ),
                ),
              ),
            ),
        ],
      ),
      endDrawer: const _Menu(),
      body: child,
      bottomNavigationBar: _BottomBar(location),
      // Rahbar: flat green with a soft green shadow (Material's default shadow reads as a dark outline).
      // Hidden in a conversation, where it would cover the message box.
      floatingActionButton: location.startsWith('/messages/')
          ? null
          : DecoratedBox(
              decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(Edu.radiusLg),
                boxShadow: const [BoxShadow(color: Color(0x33285C49), blurRadius: 18, offset: Offset(0, 6))],
              ),
              child: FloatingActionButton.extended(
                onPressed: () => showRahbar(context),
                backgroundColor: Edu.primary,
                foregroundColor: Colors.white,
                elevation: 0,
                focusElevation: 0,
                hoverElevation: 0,
                highlightElevation: 0,
                shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(Edu.radiusLg)),
                icon: const EduIcon('help', color: Colors.white),
                label: const Text('Rahbar', style: TextStyle(fontWeight: FontWeight.w600)),
              ),
            ),
    );
  }
}

/// Material 3 navigation bar in Edura's colours: white, a hairline and soft shadow on top, a green
/// pill behind the active tab, and the unread count on Notifications.
class _BottomBar extends ConsumerWidget {
  const _BottomBar(this.location);
  final String location;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final unread = unreadCount(ref.watch(notificationsProvider).value ?? const []);
    // A sound when a reload brings more unread notifications (not on the first load).
    ref.listen(notificationsProvider, (before, now) {
      final was = before?.value;
      final after = now.value;
      if (was != null && after != null && unreadCount(after) > unreadCount(was)) Sounds.play('notification');
    });
    final index = _tabs.indexWhere((t) => t.$3 == location);
    return DecoratedBox(
      decoration: const BoxDecoration(
        color: Edu.surface,
        border: Border(top: BorderSide(color: Edu.border)),
        boxShadow: [BoxShadow(color: Color(0x0F243C34), blurRadius: 16, offset: Offset(0, -4))],
      ),
      child: NavigationBar(
        selectedIndex: index < 0 ? 0 : index,
        onDestinationSelected: (i) {
          final route = _tabs[i].$3;
          route == null ? Scaffold.of(context).openEndDrawer() : context.go(route);
        },
        destinations: [
          for (final (icon, label, _) in _tabs)
            NavigationDestination(
              tooltip: '',
              label: label,
              icon: _badged(icon, unread, EduIcon(icon, size: 22, color: Edu.muted)),
              selectedIcon: _badged(icon, unread, EduIcon(icon, size: 22, color: Edu.primary)),
            ),
        ],
      ),
    );
  }

  Widget _badged(String icon, int unread, Widget child) => icon == 'bell' && unread > 0
      ? Badge(label: Text(unread > 99 ? '99+' : '$unread'), child: child)
      : child;
}

/// The website's sidebar as a drawer: the person's portal, Overview, then the groups from nav.dart
/// filtered as the website filters them. Items whose screen is not in the app yet are grey and
/// say so when tapped.
class _Menu extends ConsumerWidget {
  const _Menu();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final here = GoRouterState.of(context).matchedLocation;
    final s = ref.watch(sessionProvider).value;
    if (s == null) return const Drawer();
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
        message: 'You will need your password to sign in again.',
        action: 'Sign out',
      );
      if (ok) await notifier.signOut();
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

    final groups = [for (final g in nav) (g, g.items.where((i) => i.visibleTo(s)).toList())]
        .where((g) => g.$2.isNotEmpty);

    return Drawer(
      child: SafeArea(
        child: ListView(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 16),
          children: [
            // The school's own colour (Admin -> Settings) as a thin band; Edura green when unset.
            Container(key: const Key('brand-band'), height: 3, color: brandOf(s)),
            const SizedBox(height: 12),
            Padding(
              padding: const EdgeInsets.fromLTRB(8, 0, 8, 16),
              child: Row(
                children: [
                  if (s.hasLogo && s.slug != null)
                    Image.network(
                      '$siteUrl/api/branding/${s.slug}/logo',
                      key: const Key('school-logo'),
                      height: 32,
                      width: 44,
                      fit: BoxFit.contain,
                      errorBuilder: (_, _, _) => const EduMark(size: 36),
                    )
                  else
                    const EduMark(size: 36),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(s.institution, style: const TextStyle(fontWeight: FontWeight.w600)),
                        if (s.campus.isNotEmpty) Text(s.campus, style: t.bodySmall),
                      ],
                    ),
                  ),
                ],
              ),
            ),
            const Divider(),
            Padding(
              padding: const EdgeInsets.fromLTRB(12, 16, 12, 8),
              child: Text('${s.portal} portal', style: t.labelMedium?.copyWith(color: Edu.muted)),
            ),
            row('grid', 'Overview', route: '/dashboard'),
            for (final (g, items) in groups)
              Theme(
                // No lines above and below an open group.
                data: Theme.of(context).copyWith(dividerColor: Colors.transparent),
                child: ExpansionTile(
                  initiallyExpanded: items.any((i) => i.route == here),
                  tilePadding: const EdgeInsets.symmetric(horizontal: 12),
                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(Edu.radius)),
                  collapsedShape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(Edu.radius)),
                  iconColor: Edu.primary,
                  collapsedIconColor: Edu.muted,
                  leading: EduIcon(g.icon, color: Edu.muted),
                  title: Text(g.label, style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w500)),
                  children: [
                    for (final (n, i) in items.indexed) ...[
                      // Sub-headings only when this person's entries span more than one section.
                      if (i.section != null &&
                          items.map((x) => x.section).toSet().length > 1 &&
                          (n == 0 || items[n - 1].section != i.section))
                        Padding(
                          padding: const EdgeInsets.fromLTRB(56, 12, 12, 4),
                          child: Text(
                            i.section!.toUpperCase(),
                            style: t.labelSmall?.copyWith(color: Edu.muted, fontWeight: FontWeight.w600),
                          ),
                        ),
                      row(null, i.label, route: i.route),
                    ],
                  ],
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
