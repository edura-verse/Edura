# Edura for Android (Flutter)

Real sign-in through the website's five doors (with the one-time code when needed), a Home for each role
on live data (the school office dashboard, and the teacher, student and guardian dashboards from
`frontend/web/app/(app)/dashboard/roles.tsx`), daily class attendance (staff mark and finalise a
class's register for today or an earlier day; students and guardians see their own totals), fee vouchers read-only (staff: totals, search, status filter and
each voucher's breakdown and payments; families: their own vouchers) with voucher PDFs, Collect fee at the
counter, Messages (text conversations), Rahbar the assistant, notifications (a link opens its screen), your account, a bottom bar (Home,
Notifications, Menu, Account) and the website's full menu, filtered by your permissions. Screens not in
the app yet are grey in the menu.

Flutter SDK: `/opt/flutter/bin` (add it to PATH).

```sh
flutter pub get
flutter analyze
flutter test
flutter run                                              # debug, talks to the local website at http://10.0.2.2:3000
flutter run --release --dart-define=SITE_URL=https://... # a real site; release builds refuse plain http
```

How it talks to Edura:

- It calls the website's `/api`, which forwards to the backend, exactly as the browser does. The backend's
  own address stays private and the website stamps the real client IP for rate limits.
- Sign-in is the website's own `POST /api/auth/login`. The session cookie the backend sets is kept with
  flutter_secure_storage (encrypted with an Android Keystore key) and sent back on each request. No password
  or token is ever stored in plain text, and the backend needed no change.
- A refused call (403, 404) leaves its block empty, as the website does; no answer at all shows "Could not
  reach Edura". Dates and "today" are Pakistan's (UTC+5), whatever the phone's time zone.
- A 401 anywhere but sign-in means the session ended: the app forgets it and returns to sign-in.
- Accounts that must change a temporary password or turn on two-step verification are sent to the website first.

Files:

- Design tokens: `lib/app/theme.dart`, copied from `frontend/web/app/globals.css`. Change the website first.
- Icons: `lib/app/icons.dart`, the same paths as `frontend/web/app/icons.tsx`.
- Menu: `lib/core/nav.dart`, the same groups and visibility rules as `frontend/web/app/(app)/nav-config.ts`.
- PDFs are saved in the app's own cache and opened with the phone's PDF viewer (open_filex). The media
  permissions open_filex declares are removed in `android/app/src/main/AndroidManifest.xml`: the app needs none.
- The backend decides every permission and tenant. Never put a secret or an access rule in this app.
