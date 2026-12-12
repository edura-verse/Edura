import 'package:flutter/material.dart';

/// Edura's design tokens, copied from the website's `:root` in
/// frontend/web/app/globals.css (Figma "Edura", Dec 2026). Change them there first.
/// The website has no dark mode, so neither does the app.
abstract final class Edu {
  static const bg = Color(0xFFF7F7F2); // warm paper page
  static const surface = Color(0xFFFFFFFF);
  static const surface2 = Color(0xFFF0F4EE);
  static const border = Color(0xFFDDE3DC);
  static const borderStrong = Color(0xFFCBD5CD);
  static const text = Color(0xFF243C34);
  static const muted = Color(0xFF65716B);
  static const primary = Color(0xFF285C49); // forest green
  static const primaryHover = Color(0xFF1E4A3A);
  static const primarySoft = Color(0xFFEAF1EB);
  static const danger = Color(0xFFA8322A);
  static const dangerBg = Color(0xFFFBEEEC);
  static const dangerBorder = Color(0xFFEFC6C0);
  static const warn = Color(0xFF8A601F);
  static const warnBg = Color(0xFFF8F0DE);
  static const warnBorder = Color(0xFFECDCB6);
  static const okBorder = Color(0xFFC9DCCD);
  static const info = Color(0xFF3B5F86);
  static const infoBg = Color(0xFFEEF3F8);

  // Module colour pairs [ink, tint] (the website's --c-*), used for the sign-in doors.
  static const blue = (Color(0xFF1F5FBF), Color(0xFFE9F1FC));
  static const green = (Color(0xFF1D6F46), Color(0xFFE6F4EC));
  static const orange = (Color(0xFFB4470F), Color(0xFFFDEEE4));
  static const red = (Color(0xFFB1263B), Color(0xFFFCEBEE));
  static const teal = (Color(0xFF0D6B6B), Color(0xFFE2F3F2));

  static const radius = 6.0;
  static const radiusLg = 12.0;
}

ThemeData eduraTheme() {
  const scheme = ColorScheme(
    brightness: Brightness.light,
    primary: Edu.primary,
    onPrimary: Colors.white,
    primaryContainer: Edu.primarySoft,
    onPrimaryContainer: Edu.primary,
    secondary: Edu.primary,
    onSecondary: Colors.white,
    secondaryContainer: Edu.primarySoft,
    onSecondaryContainer: Edu.primary,
    error: Edu.danger,
    onError: Colors.white,
    errorContainer: Edu.dangerBg,
    onErrorContainer: Edu.danger,
    surface: Edu.surface,
    onSurface: Edu.text,
    onSurfaceVariant: Edu.muted,
    surfaceContainerLowest: Edu.surface,
    surfaceContainerLow: Edu.bg,
    surfaceContainer: Edu.surface2,
    surfaceContainerHigh: Edu.surface2,
    surfaceContainerHighest: Edu.surface2,
    outline: Edu.borderStrong,
    outlineVariant: Edu.border,
  );
  const rounded = RoundedRectangleBorder(borderRadius: BorderRadius.all(Radius.circular(Edu.radius)));
  // A button text style must name the font: it replaces the theme's, so without it buttons fall back to Roboto.
  const buttonText = TextStyle(
    fontFamily: 'Inter',
    fontSize: 14,
    fontWeight: FontWeight.w600,
    letterSpacing: -0.07,
  );
  const buttonSize = Size(0, 42);
  const buttonPadding = EdgeInsets.symmetric(horizontal: 18);
  OutlineInputBorder field(Color c, [double w = 1]) => OutlineInputBorder(
    borderRadius: BorderRadius.circular(Edu.radius),
    borderSide: BorderSide(color: c, width: w),
  );

  return ThemeData(
    useMaterial3: true,
    colorScheme: scheme,
    fontFamily: 'Inter',
    scaffoldBackgroundColor: Edu.bg,
    // Button hints (core/hints.dart): a long press shows them, light like the website's bubble.
    tooltipTheme: TooltipThemeData(
      showDuration: const Duration(seconds: 4),
      waitDuration: const Duration(milliseconds: 400),
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
      margin: const EdgeInsets.symmetric(horizontal: 16),
      textStyle: const TextStyle(fontSize: 13, height: 1.45, color: Edu.text, letterSpacing: 0),
      decoration: BoxDecoration(
        color: Edu.surface,
        border: Border.all(color: Edu.borderStrong),
        borderRadius: BorderRadius.circular(Edu.radius),
        boxShadow: const [
          BoxShadow(color: Color(0x2E243C34), blurRadius: 24, offset: Offset(0, 10), spreadRadius: -12),
        ],
      ),
    ),
    splashFactory: InkSparkle.splashFactory,
    // Every style sets letterSpacing: Material's defaults (0.25-0.5) look loose next to the website's Inter.
    // Website: body 14px/1.55, h1 ~26-34px 600, h2 15px 600, letter-spacing -0.015em on headings.
    textTheme: const TextTheme(
      displaySmall: TextStyle(fontSize: 30, fontWeight: FontWeight.w600, height: 1.2, letterSpacing: -0.45),
      headlineSmall: TextStyle(fontSize: 26, fontWeight: FontWeight.w600, height: 1.25, letterSpacing: -0.4),
      titleLarge: TextStyle(fontSize: 22, fontWeight: FontWeight.w600, height: 1.25, letterSpacing: -0.3),
      titleMedium: TextStyle(fontSize: 16, fontWeight: FontWeight.w600, height: 1.35, letterSpacing: -0.2),
      titleSmall: TextStyle(fontSize: 14, fontWeight: FontWeight.w600, height: 1.4),
      bodyLarge: TextStyle(fontSize: 15, height: 1.55, letterSpacing: -0.07),
      bodyMedium: TextStyle(fontSize: 14, height: 1.55, letterSpacing: -0.07),
      bodySmall: TextStyle(fontSize: 12.5, height: 1.45, letterSpacing: 0, color: Edu.muted),
      labelLarge: TextStyle(fontSize: 14, fontWeight: FontWeight.w500, letterSpacing: 0),
      labelMedium: TextStyle(fontSize: 13, fontWeight: FontWeight.w500, letterSpacing: 0),
      labelSmall: TextStyle(fontSize: 12, fontWeight: FontWeight.w500, letterSpacing: 0),
    ).apply(bodyColor: Edu.text, displayColor: Edu.text),
    appBarTheme: const AppBarTheme(
      backgroundColor: Edu.surface,
      foregroundColor: Edu.text,
      surfaceTintColor: Colors.transparent,
      elevation: 0,
      scrolledUnderElevation: 0,
      shape: Border(bottom: BorderSide(color: Edu.border)),
    ),
    filledButtonTheme: FilledButtonThemeData(
      style: FilledButton.styleFrom(
        backgroundColor: Edu.primary,
        foregroundColor: Colors.white,
        disabledBackgroundColor: Edu.primary.withValues(alpha: 0.6),
        disabledForegroundColor: Colors.white,
        minimumSize: buttonSize,
        padding: buttonPadding,
        shape: rounded,
        textStyle: buttonText,
      ),
    ),
    // `.btn.secondary`: white, strong border, green text.
    outlinedButtonTheme: OutlinedButtonThemeData(
      style: OutlinedButton.styleFrom(
        foregroundColor: Edu.primary,
        backgroundColor: Edu.surface,
        side: const BorderSide(color: Edu.borderStrong),
        minimumSize: buttonSize,
        padding: buttonPadding,
        shape: rounded,
        textStyle: buttonText,
      ),
    ),
    textButtonTheme: TextButtonThemeData(
      style: TextButton.styleFrom(foregroundColor: Edu.primary, shape: rounded, textStyle: buttonText),
    ),
    inputDecorationTheme: InputDecorationTheme(
      filled: true,
      fillColor: Edu.surface,
      isDense: true,
      contentPadding: const EdgeInsets.symmetric(horizontal: 12, vertical: 12),
      hintStyle: const TextStyle(color: Color(0xFF7A8294)),
      border: field(Edu.borderStrong),
      enabledBorder: field(Edu.borderStrong),
      focusedBorder: field(Edu.primary, 1.5),
      errorBorder: field(Edu.danger),
      focusedErrorBorder: field(Edu.danger, 1.5),
    ),
    cardTheme: const CardThemeData(
      color: Edu.surface,
      surfaceTintColor: Colors.transparent,
      elevation: 0,
      margin: EdgeInsets.zero,
      shape: RoundedRectangleBorder(
        side: BorderSide(color: Edu.border),
        borderRadius: BorderRadius.all(Radius.circular(Edu.radiusLg)),
      ),
    ),
    dividerTheme: const DividerThemeData(color: Edu.border, thickness: 1, space: 1),
    drawerTheme: const DrawerThemeData(
      backgroundColor: Edu.surface,
      surfaceTintColor: Colors.transparent,
      shape: RoundedRectangleBorder(),
    ),
    dialogTheme: const DialogThemeData(
      backgroundColor: Edu.surface,
      surfaceTintColor: Colors.transparent,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.all(Radius.circular(Edu.radiusLg))),
    ),
    snackBarTheme: const SnackBarThemeData(
      backgroundColor: Edu.text,
      behavior: SnackBarBehavior.floating,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.all(Radius.circular(Edu.radius))),
    ),
    checkboxTheme: const CheckboxThemeData(
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.all(Radius.circular(4))),
      side: BorderSide(color: Edu.borderStrong, width: 1.5),
    ),
    switchTheme: SwitchThemeData(
      trackOutlineColor: WidgetStateProperty.resolveWith(
        (s) => s.contains(WidgetState.selected) ? Edu.primary : Edu.borderStrong,
      ),
    ),
    // Bottom bar: white, hairline on top (added by the shell), soft green pill behind the active tab.
    navigationBarTheme: NavigationBarThemeData(
      backgroundColor: Edu.surface,
      surfaceTintColor: Colors.transparent,
      elevation: 0,
      height: 66,
      indicatorColor: Edu.primarySoft,
      indicatorShape: const StadiumBorder(),
      labelBehavior: NavigationDestinationLabelBehavior.alwaysShow,
      labelTextStyle: WidgetStateProperty.resolveWith(
        (s) => TextStyle(
          fontFamily: 'Inter',
          fontSize: 12,
          fontWeight: s.contains(WidgetState.selected) ? FontWeight.w600 : FontWeight.w500,
          color: s.contains(WidgetState.selected) ? Edu.primary : Edu.muted,
        ),
      ),
    ),
    badgeTheme: const BadgeThemeData(backgroundColor: Edu.danger, textColor: Colors.white),
    progressIndicatorTheme: const ProgressIndicatorThemeData(
      color: Edu.primary,
      linearTrackColor: Edu.primarySoft,
    ),
  );
}
