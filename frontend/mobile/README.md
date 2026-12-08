# Edura for Android (Flutter)

Phase 1: splash, sign-in, school office dashboard, profile and the full menu, on **demo data**.
Sign-in is a demo that only works in debug builds; it contacts no server. Real sign-in comes in the auth phase.

Flutter SDK: `/opt/flutter/bin` (add it to PATH).

```sh
flutter pub get
flutter analyze
flutter test
flutter run                                    # emulator or phone, debug
flutter run --dart-define=API_URL=https://...  # later, once screens call the backend
```

- Design tokens: `lib/app/theme.dart`, copied from `frontend/web/app/globals.css`. Change the website first.
- Icons: `lib/app/icons.dart`, the same paths as `frontend/web/app/icons.tsx`.
- Menu: `lib/core/nav.dart`, the same groups as `frontend/web/app/(app)/nav-config.ts`.
- The backend decides every permission and tenant. Never put a secret or an access rule in this app.
