# Button hints (web and mobile)

Owner request 2026-12-12: every button explains what it does; a visible ⓘ on buttons whose result is not obvious or cannot be undone.

## Decisions
- **Every button** gets a hint, shown on hover (after 0.4 s) or keyboard focus on the web, and on a long press (0.5 s) on web touch screens and in the Flutter app. A long press shows the hint instead of pressing the button.
- **ⓘ** only on hints marked `info: true`: Finalise, record payment, delete, archive, create vouchers, one-time passwords and similar.
- **One list for both apps:** `frontend/web/lib/hints.ts`. The Flutter copy `frontend/mobile/lib/core/hints.dart` is generated from it by `frontend/web/test/hints.test.ts` (`UPDATE_HINTS=1`). That test fails CI when the copies differ, when a hint is unused, when an `info` hint lacks its ⓘ, or when a button in a covered area has no hint.
- A typed TypeScript list was chosen over YAML plus a Python script: a mistyped hint name fails `tsc` and `flutter analyze`, and CI needs no extra tools.
- **Web:** `data-hint` and `aria-description` on the button (`hintProps(id)`); `ModalButton`, `DataForm` and `ActionButton` take `hint={hint(id)}`. One `HintLayer` in the app layout shows a light bubble as a popover, so it is never clipped by cards and sits above open dialogs. `<InfoHint id>` is the ⓘ.
- **Flutter:** `Tooltip(message: Hints.x, child: button)` with a light tooltip theme; the `InfoHint(Hints.x)` widget opens a bottom sheet.
- Signed-in app only: the public website and the platform portal are excluded.
- English only, like the rest of Edura.

## Stages (one PR each)
1. Foundation, plus attendance (class, subject, staff), students, fees and vouchers, Collect Fee and dashboards. *(this PR)*
2. Academics: classes, subjects, timetable, calendar, homework, courses, exams, results, report cards, quizzes.
3. Admin, settings, billing, organization, integrations, messages, library and the rest. Each stage adds its folders to `COVERED_WEB` / `COVERED_MOBILE`.
