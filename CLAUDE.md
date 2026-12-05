# Edura: standing rules for Claude

## Keep the user guide in sync (owner rule, 2026-11-22)

Whenever a change adds, removes or alters something a person using Edura can see or do (a screen, menu entry, button, field, role, permission, rule or message), update the user guide **in the same change**. Internal-only changes (refactors, tests, infra, migrations with no visible effect) need no guide update; say "no guide change needed" in the hand-over.

1. **Edit the content** in `docs/user-guide/build.py`. It is the only source (`chapter(...)` / `F(...)` feature entries, plus the quick-reference, FAQ, glossary and good-to-know tables). A removed feature means deleting its entry and any mention of it in those tables.
2. **Gate new sections** in `GATE` in `docs/user-guide/export-assistant.py` (section number -> permission or role). A section with no entry is answered to anyone signed in. Adding or removing a feature renumbers the sections after it, so re-check the numbers.
3. **Rebuild the PDF:** `python3 docs/user-guide/build.py` (needs `google-chrome` and `pdftotext`). It writes `docs/user-guide/Edura-User-Guide.pdf` and the HTML beside it.
4. **Regenerate the assistant's knowledge and the search box's features:** `python3 docs/user-guide/export-assistant.py`. It rewrites `backend/src/modules/assistant/content/manual.ts` (what the in-app assistant answers from) and `frontend/web/app/(app)/features.ts` (the Features group of the search box). Never hand-edit either file. A new or renamed feature that opens somewhere needs its link in `LINKS` in `build.py` (the script stops if a link names a feature that no longer exists).
5. **Check the result:** the build prints the feature count and how many were located in the PDF; open the changed pages.

These outputs are generated files. If they have uncommitted changes you did not make this session, ask before regenerating them.

## Keep the Android app in step (owner rule, 2026-12-05)

The Android app (`frontend/android`) is a shell that opens the live website, so a new web feature reaches every phone with the normal website deploy: no APK is needed. Only when a feature needs something the WebView lacks (a new permission, a new `EduraNative` bridge message, a native screen) does the shell change:

1. Make the native change in `frontend/android` in the same branch as the web feature, and add any new permission to `frontend/android/expected-permissions.txt` (the release fails on an unreviewed permission).
2. Web code that uses a new bridge message checks the app version in `navigator.userAgent` (`EduraAndroid/X.Y.Z`) first, so older apps keep working.
3. A merge to `main` that changes `frontend/android` releases the next patch version by itself (`android-release.yml`). If the web change cannot work on older apps, ship the shell first: merge the native change on its own, have the owner run **android-release** by hand with `required_from` set to that version, and only then merge (and deploy) the web change that needs it.
4. Unit tests: `cd frontend/android/android && ./gradlew testDebugUnitTest` (JDK 21, Android SDK; the Capacitor CLI needs Node 24).
