# Edura Android App: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship Edura as an installable Android app (APK, no Play Store). New versions reach phones without the user doing anything, through a zero-cost build-and-release pipeline, with transport, storage, WebView and release-chain security.

**Architecture:** A thin native Android shell built with Capacitor loads the live Edura site (`https://<domain>`) in a hardened WebView, so every web deploy reaches every phone the moment it goes live. The shell adds the few things a WebView lacks: file downloads, printing, an offline page, the back button and a self-updater. The self-updater checks `https://get.<domain>/android/latest.json` (Cloudflare R2), downloads the new APK, verifies it and installs it (silently on Android 12+). GitHub Actions builds, signs, verifies and publishes each release.

**Tech Stack:** Capacitor 9 (Android only), Java 21 toolchain, Android Gradle Plugin from the Capacitor template, androidx.webkit, JUnit 4. GitHub Actions, Cloudflare R2 + custom domain (Terraform, `infra/cloudflare`), the existing Next.js 16 web app and NestJS/Fastify API (unchanged except a few small edits).

**Spec:** this document. Part A (decisions) is the spec. Part B (tasks) implements it.

---

# Part A: Decisions (the spec)

## A1. What the app is

| Option | Verdict | Why |
|---|---|---|
| **Capacitor shell loading the live site** (`server.url`) | **Chosen** | Edura's web app is server-rendered: Next.js 16 server components, `proxy.ts` (URL mask, session check before render), `/api` rewrite, httpOnly session cookies. Inside the app's WebView all of it works unchanged, because the page origin *is* `https://<domain>` and cookies stay first-party. Every web deploy is instantly live in the app. One codebase, one UI (the Figma redesign included). Capacitor already provides the hard WebView parts: the file chooser for uploads, the microphone permission bridge, external links opening in the browser, the error page, and the WebView version gate. It also keeps an iOS build possible later. |
| Capacitor with the web bundled in the APK, plus over-the-air bundles (Capgo etc.) | Rejected | It needs `next export` (a static site), which Edura cannot produce without rewriting server components, `proxy.ts` and auth. Offline gains nothing, because every screen needs the API. |
| Trusted Web Activity (Bubblewrap) | Rejected | The page renders inside Chrome, outside our process. We could not add the downloads/print fixes, hide the app from the Recents screen, run the self-updater around it or show an app lock. It also depends on Chrome being installed and up to date. |
| React Native / Expo / Flutter rewrite | Rejected | It means rewriting every screen and keeping two UIs forever. Expo's hosted updates are paid beyond the free tier. |
| PWA only | Rejected | The owner asked for APKs. A PWA cannot be installed from a file or self-update in a controlled way. |

Capacitor's docs say `server.url` is "not intended for use in production". That warning exists because app stores reject thin wrappers and because a remote page is not available offline. Neither applies here: there is no store, and Edura is online-only anyway. The risk is that a future Capacitor major changes `server.url` behaviour. The PR build (Task 8) and the device checklist (Task 12) catch that at upgrade time.

## A2. How updates reach phones (two layers)

1. **Web layer (≈95% of all changes: screens, features, fixes, backend).** Deploying the website updates every app at once. No APK is built and the user does nothing.
2. **Native shell (rare: manifest, permissions, Java code, Capacitor upgrade, icon).** This layer uses a release workflow plus the in-app updater:
   - The app checks `latest.json` on every open, at most once every 6 h once it is up to date. Debug and test builds never self-update.
   - Optional updates download **only on Wi-Fi/unmetered networks**, because mobile data costs money in Pakistan. Required updates download on any network.
   - Before anything is shown or installed, the APK must match the manifest's SHA-256 and the manifest's version code, be newer than the installed app, and be signed by the same key as the installed app. A forged or broken manifest therefore can never block the app or install anything.
   - **Android 12+**: after a one-time "Allow from this source" for Edura, optional updates install **silently while the app is in the background**. The next open is the new version (`USER_ACTION_NOT_REQUIRED` + `UPDATE_PACKAGES_WITHOUT_USER_ACTION`; Android allows this for an app "updating itself" with a recent target SDK).
   - **Android 7–11**, or when Android insists on a confirmation: a one-tap "Update ready → Install" dialog, then Android's own confirmation.
   - **Required updates** (`minVersionCode`) show a dialog that cannot be dismissed until the update is installed.

## A3. Where files live

- New R2 bucket **`edura-app`** (APAC, like the others), served read-only at **`https://get.<domain>/android/`** through an R2 custom domain. Object listing is off. Egress is free.
- `android/edura-X.Y.Z.apk`: immutable, cached one year at the edge.
- `android/latest.json`: the pointer, cached for 5 minutes. It is uploaded **after** the APK, so an app never sees a manifest whose APK is missing.
- The APK is not served by the AWS host, which is off most of the day and is a small instance, and it is not baked into the web image.
- **Download page**: a public `/download` page on the website reads `latest.json` and links to the APK. It shows the SHA-256, the signing-certificate fingerprint and the install steps.

`latest.json` format:

```json
{
  "versionCode": 1002003,
  "versionName": "1.2.3",
  "url": "https://get.example.com/android/edura-1.2.3.apk",
  "sha256": "64 lowercase hex characters",
  "size": 6123456,
  "minVersionCode": 1000000,
  "notes": "One line, for the release record"
}
```

Version code: `MAJOR*1000000 + MINOR*1000 + PATCH`, so `1.2.3 → 1002003`. MINOR and PATCH are ≤ 999.

## A4. Identity and signing

- **Package name (applicationId)**: the production domain reversed, plus `.app` (for `edura.pk` this gives `pk.edura.app`). Owning the domain guarantees nobody else registered the name. It is **set once, on Domain day, before the first release, and never changed**; a new id is a different app. The Java code package stays `app.edura.android` whatever the applicationId is. Debug builds add `.debug`, so a test build and the real app can sit side by side.
- **Release key**: one PKCS#12 keystore, RSA 4096, 30-year validity, alias `edura`. APK signature schemes v1+v2+v3: v1 only so that Android 7–8.1 can report the signer of a downloaded update to the updater; v3 allows key rotation later. Custody:
  - GitHub repository secrets, used only by the release workflow.
  - An `age`-encrypted copy to the owner's offline backup key (the same practice as the database backups), in the password manager and on an offline USB stick.
  - The password lives in the password manager separately.
  - **Losing the key means no installed app can ever be updated again, and the package cannot be registered with Google.**
- **Android developer verification** (Google): devices certified by Google will require apps to come from a verified developer, sideloaded apps included.
  - From 30 Sept 2026 this applies in Brazil, Indonesia, Singapore and Thailand. **Worldwide expansion, Pakistan included, comes in 2027.**
  - The free "limited distribution" account covers only 50 devices, which is not enough for schools.
  - Plan: a **full Android Developer Console account ($25 once, government ID)**, then register the package name and the release-certificate SHA-256 before the 2027 date (Task 13).
  - Installs over adb stay exempt (development).

## A5. Security model

| Threat | Control |
|---|---|
| Network eavesdropping or tampering | HTTPS only. Network Security Config: no cleartext and **system CAs only** (a user-installed CA, the usual MITM trick, is refused). TLS 1.2+ at Cloudflare (`edge.tf`) and HSTS from the app. Debug builds alone allow `http://localhost` and user CAs. |
| Certificate pinning | **Deliberately not done.** Cloudflare rotates edge certificates and CAs on its own schedule. A pinned app would lose the site **and its own update channel** at the next rotation, which cannot be fixed remotely for sideloaded installs. The system-CA-only rule, Certificate Transparency in Android's WebView and HSTS cover the realistic attacks. |
| Session theft from the phone | The session is the existing httpOnly, Secure, SameSite=Lax cookie (24 h), stored in app-private storage that Android's file-based encryption protects at rest. `allowBackup=false` plus data-extraction rules keep it out of Google Drive backups **and** device-to-device transfer. Nothing secret goes in localStorage; this is already the web app's rule. Signed-in pages are `no-store`, so no student data is left in the WebView's disk cache (checked in Task 12). |
| Shoulder-surfing / app switcher | The Recents thumbnail is hidden on Android 13+ (`setRecentsScreenshotEnabled(false)`). Screenshots stay allowed, because timetables and vouchers are legitimately shared. An optional biometric/PIN **app lock** comes in 1.1 (Task 14). |
| A malicious page reaching native code | Navigation is locked to the Edura origin, and every other host opens in the system browser. No extra Capacitor plugins are installed. The only native entry point is one message channel (`EduraNative`) and one start-up script, both **restricted by `allowedOriginRules` to `https://<domain>`** and to the main frame. It accepts three messages: print, save these bytes, and save this same-origin URL. File and content URL access is off, geolocation is off and mixed content is blocked. WebView debugging is off in release builds (CI checks `debuggable`). Safe Browsing is on and WebView metrics are opted out (children's data). |
| Downloaded files | Android's own "Save to…" picker (Storage Access Framework) is used, so the app needs **no storage permission**. The session cookie is sent only to the Edura origin. A redirect to another host (signed R2 file links) is followed once, without the cookie. |
| Fake or tampered updates | Every check in A2 applies, and **Android itself refuses an update signed by another key and refuses downgrades**. Update URLs must sit under the compiled-in `https://get.<domain>/android/` prefix and match `edura-X.Y.Z.apk`. The install-result receiver is not exported. |
| Fake APKs on other sites | Users install only from the Edura website. The download page shows the SHA-256 and the signing fingerprint. After developer verification, Android itself shows the verified developer. |
| Compromised release pipeline | Releases run from `main` only, triggered only by logins in `ANDROID_RELEASERS`. Actions are pinned by SHA and the Gradle wrapper is validated. The lockfile is frozen. The existing Trivy secret scan runs, and keystores are git-ignored. CI checks that the APK's signing certificate equals `ANDROID_CERT_SHA256`, that the permission list equals the reviewed `expected-permissions.txt`, and that the APK is not debuggable. The R2 token can write only `edura-app`. (GitHub Free private repos have no "environments" with required reviewers; GitHub Pro at $4/month would add that. Not adopted while the owner is the only writer.) |
| Server side | Unchanged and already strong: the backend checks the session on every route, rate limits, RLS and CSP. The app gets **no** special API, token or longer session. |

Also deliberately **not** done, each with its reason:

- Root/emulator detection and Play Integrity: bypassable, and Play Integrity cannot vouch for an app that isn't on Play. The server enforces everything.
- Signing the manifest separately: the APK checks in A2 plus Android's signer check already cover it.
- Crash or analytics SDKs: children's data, and the native code is tiny. Adoption is measured from `sessions.user_agent` (runbook).
- Global FLAG_SECURE.
- Staged rollouts: `required_from` plus the live web layer are enough. Add rollouts above roughly 5,000 installs.
- App Links: no Edura emails exist yet. Add them when password-reset or invite emails ship.

## A6. Things found while planning (current code)

1. **Voice messages are blocked by our own header.** `frontend/web/next.config.ts` sends `Permissions-Policy: microphone=()`, which disables `getUserMedia` for the page itself, on the website **and** in the app. `messages/attach.tsx` records with `getUserMedia`. Fix: `microphone=(self)` (Task 4). Check it in a desktop browser too; it is probably broken there today.
2. **Capacitor shows its error page for *any* main-frame HTTP error.** Its `BridgeWebViewClient.onReceivedHttpError` ignores the status code, so Edura's own 404/403/401/429 pages would turn into "can't reach Edura". The shell replaces that client and shows the offline page only for 502/503/504/520–530 (Task 2).
3. **Android's WebView ignores `window.print()`, `<a download>` and `blob:` links.** Edura uses them in `security/mfa-setup.tsx` (recovery-codes PDF), `students/import/importer.tsx` (passwords CSV, template), `results/exams/[id]/broadsheet/csv.tsx`, `messages/bits.tsx` (chat files), `people-ui.tsx` and `learn/certificate/[id]/print-button.tsx` (print). The shell handles them without any web change (Task 3).
4. **The APK needs a fixed address.** The quick-tunnel URL changes on every start, so **Domain day is a prerequisite for releases** (not for building and testing Phases 1–3).
5. **The server is off most of the day** (auto-off after 3.5 h). The app shows a clean offline page, but before real users the "Real users" step in `infra-architecture.md` (wider power schedule) applies to the app exactly as to the website.
6. **Next.js 16 needs Chrome 111+**, so the shell requires Android System WebView ≥ 111 (`minWebViewVersion: 111`). Phones on Android 7+ with Play Store updates meet this. Older ones get the offline page, telling them to update WebView. Android 5–6 are out (Capacitor 9's floor is Android 7, API 24).
7. **Ads** (Adsterra, Basic/Standard plans): ad clicks leave the app for the browser, which is Capacitor's default and the right behaviour. Task 12 checks that Adsterra's terms allow in-app WebView traffic. If they don't, ads are hidden when the user agent contains `EduraAndroid/` (a one-line condition in the ads package).

## A7. Cost

| Item | Cost |
|---|---|
| Capacitor, Android SDK, JDK, Android Studio emulators | $0 |
| GitHub Actions: ~10 min per release, ~8 min per PR touching the app, inside the 2,000 free minutes on a private repo | $0 |
| R2 `edura-app`: under 1 GB for 100+ releases, zero egress, a few thousand reads a day | $0 (free tier: 10 GB, 10 M reads/month) |
| Domain | already planned for Domain day (~$10/year) |
| Android Developer Console, full account | **$25 once**, needed before the 2027 worldwide enforcement |
| Push notifications later (FCM) | $0 |
| Optional: GitHub Pro (protected release environment) | $4/month, not adopted |

---

## Global Constraints

- Work on branch `feat/android-app` from `origin/main` in a worktree **outside** the repo: `git worktree add -b feat/android-app /home/hassan-ali/Eduverse-android origin/main`. Never touch the owner's uncommitted files. No commit, push, PR or merge without the owner's approval; the owner merges.
- Capacitor **9.x, exact versions pinned** (`-E`). No Capacitor plugins beyond `@capacitor/core`, `@capacitor/android` and `@capacitor/cli`. No Firebase, analytics or crash SDKs in 1.0.
- minSdk **24**, compileSdk/targetSdk as in the Capacitor 9 template (**≥ 35**; silent updates on Android 16 need target ≥ 34, and on the next Android ≥ 35). JDK **21**.
- `minWebViewVersion` **111** (Next.js 16).
- Server origin: exactly `https://<domain>` for real builds and `http://localhost:3000` for local debug builds. Update base: exactly `https://get.<domain>/android/`, empty for debug/test builds.
- Java code package `app.edura.android`. applicationId per A4.
- User-facing native text is English, short and plain, matching the website's tone.
- Every new GitHub Action is pinned by full commit SHA with the tag in a comment, like the existing workflows. Find the SHA with `gh api repos/<owner>/<action>/commits/<tag> --jq .sha`. Untrusted inputs reach `run:` scripts only through `env:`, never via `${{ }}` inside the script.
- Biome runs only on changed files (`corepack pnpm exec biome check <files>`), never `--write` on the whole repo.
- Every user-visible change updates the user guide in the same change (CLAUDE.md): Tasks 10, 11 and 14.

## Review Focus

1. **Edura's own error pages inside the app.** Opening `/no-such-page`, a page the role may not see (403), the 401 page and the 429 page must show Edura's page, not the offline page. Pinned by `WebRulesTest.serverDownOnlyForGatewayErrors` (Task 2) and device check 4 (Task 12).
2. **Exports where the page revokes the blob link right after clicking** (recovery-codes PDF, new-passwords CSV, broadsheet CSV) must still save a correct file. Pinned by device check 6 (Task 12). The bridge script keeps each Blob for 60 s (Task 3).
3. **A manifest pointing elsewhere, with a wrong hash, a wrong signer or an absurd size** must never block the app, show a dialog or install anything. Pinned by `UpdatePolicyTest` (Task 5) and device check 14e (Task 12).
4. **An update when Edura may not install apps yet, or on Android 7–11.** The user gets one clear dialog, then Android's settings or confirmation. No loop, no crash, no silent failure. Pinned by device checks 14b and 14c (Task 12) and by the `needsTap` fallback in Task 6.
5. **Server switched off (Cloudflare 502/530).** The app shows the offline page with a working **Try again** that returns to the signed-in app once the server is back. Pinned by `WebRulesTest` (Task 2) and device check 5 (Task 12).

---

## File structure

```
frontend/android/                         new pnpm workspace package @edura/android (matches frontend/*)
  package.json                            Capacitor 9 deps (exact), "sync" script
  capacitor.config.ts                     server.url, errorPath, UA suffix, WebView floor
  expected-permissions.txt                the reviewed permission list (CI compares)
  scripts/sync.mjs                        validates EDURA_SERVER_URL, writes www/offline.html
  www/index.html                          required by Capacitor's webDir; never shown
  www/offline.template.html               offline / old-WebView page (→ offline.html, git-ignored)
  .gitignore                              www/offline.html
  android/                                generated by `cap add android`, committed
    app/build.gradle                      ids, versions, BuildConfig, signing, R8, deps
    app/proguard-rules.pro                keep rules
    app/src/main/AndroidManifest.xml      permissions, backup off, NSC, receiver
    app/src/main/java/app/edura/android/
      MainActivity.java                   registers EduraShell before the bridge starts
      EduraShell.java                     WebView hardening, back button, recents, lifecycle → updater
      EduraWebViewClient.java             offline page only for gateway errors
      NativeBridge.java                   print + downloads (origin-restricted)
      AppUpdater.java                     check, download, verify, install
      InstallResultReceiver.java          Android's install result (not exported)
      UpdatePolicy.java                   pure: parse/validate manifest, decide, accept APK
      WebRules.java                       pure: gateway errors, same-origin, safe file names
      Io.java                             pure: bounded stream copy
    app/src/main/res/raw/edura_bridge.js  start-up script: print, downloads
    app/src/main/res/xml/network_security_config.xml
    app/src/main/res/xml/data_extraction_rules.xml
    app/src/debug/res/xml/network_security_config.xml
    app/src/test/java/app/edura/android/UpdatePolicyTest.java
    app/src/test/java/app/edura/android/WebRulesTest.java
.github/workflows/android.yml             PR build + on-demand test APK
.github/workflows/android-release.yml     signed release → R2 → tag
infra/cloudflare/main.tf                  + bucket edura-app
infra/cloudflare/edge.tf                  + custom domain get.<domain>
frontend/web/next.config.ts               microphone=(self)
frontend/web/proxy.ts                     /download is public
frontend/web/app/download/page.tsx        download page
frontend/web/app/site-menu.tsx            "Get the app" link (hidden inside the app)
backend/src/modules/tenancy/http/signup.controller.ts   reserve school code "download"
docs/user-guide/build.py                  new entry 3.10 + LINKS + good-to-know row
infra-architecture.md                     Android release section, secrets, cost row
.gitignore                                *.p12 *.jks *.keystore
```

---

# Part B: Tasks

## Phase 0: One-time owner setup (no code)

### Task 0: Keys, names, accounts

These steps are done by the owner, on the owner's laptop. Never paste a key or password into chat.

- [ ] **Step 1: Domain day** (existing checklist in `infra-architecture.md` §12). Needed before Task 7's apply and before any release. Phases 1–3 can start now.
- [ ] **Step 2: Fix the applicationId.** Reverse the domain and add `.app` (`edura.pk` → `pk.edura.app`). Record it in this plan and in `infra-architecture.md`. It is written into `app/build.gradle` in Task 9 Step 1.
- [ ] **Step 3: Create the release key** (JDK's `keytool`):

```bash
keytool -genkeypair -v -storetype PKCS12 -keystore edura-release.p12 -alias edura \
  -keyalg RSA -keysize 4096 -validity 10950 -dname "CN=Edura, O=Edura, C=PK"
# Certificate fingerprint, lowercase hex without colons (what CI compares):
keytool -list -v -storetype PKCS12 -keystore edura-release.p12 -alias edura \
  | sed -n 's/.*SHA256: //p' | tr -d ':' | tr '[:upper:]' '[:lower:]'
```

- [ ] **Step 4: Back it up three ways.** Encrypt it: `age -r <owner backup public key> -o edura-release.p12.age edura-release.p12`. Store the `.age` file in the password manager and on an offline USB stick. Store the keystore password as a separate password-manager entry. Keep the plain `.p12` only until Step 5 is done, then `shred -u edura-release.p12`.
- [ ] **Step 5: GitHub secrets and variables:**

```bash
base64 -w0 edura-release.p12 | gh secret set ANDROID_KEYSTORE_B64
gh secret set ANDROID_KEYSTORE_PASSWORD            # prompts; PKCS#12 uses one password for store and key
gh variable set ANDROID_CERT_SHA256 --body "<fingerprint from Step 3>"
gh variable set ANDROID_RELEASERS --body '["<your GitHub login>"]'
# DOMAIN already exists as the edge.tf switch (Domain day).
```

- [ ] **Step 6: The R2 write token**, after Task 7 has created the bucket. Cloudflare → R2 → Manage API tokens → **Object Read & Write on `edura-app` only** → `gh secret set APP_R2_ACCESS_KEY_ID` / `APP_R2_SECRET_ACCESS_KEY`. `CLOUDFLARE_ACC_ID` already exists (used by `backup.yml`). Rotate it with the other R2 tokens every 90 days.
- [ ] **Step 7: Android Developer Console**, before the 2027 worldwide date: a full account ($25, CNIC/passport). Registration is Task 13.

---

## Phase 1: The shell

### Task 1: Capacitor project that opens Edura

**Files:**
- Create: `frontend/android/package.json`, `capacitor.config.ts`, `scripts/sync.mjs`, `www/index.html`, `www/offline.template.html`, `.gitignore`
- Create (generated): `frontend/android/android/**` via `cap add android`
- Modify: `.gitignore` (root)

**Interfaces:**
- Produces: `pnpm --filter @edura/android run sync` (reads `EDURA_SERVER_URL`, `EDURA_VERSION_NAME`). The Android project lives at `frontend/android/android`. The offline page is served by Capacitor as `bridge.getErrorUrl()`.

- [ ] **Step 1: Local toolchain** (only for local builds and emulators; CI does not need it). Install Android Studio (free) with SDK Platform 36, the build-tools, and emulator images for API 24, 28, 30, 33 and 36. Install JDK 21.
- [ ] **Step 2: Package**

```json
{
  "name": "@edura/android",
  "private": true,
  "version": "0.0.0",
  "type": "module",
  "scripts": {
    "sync": "node scripts/sync.mjs && cap sync android"
  }
}
```

```bash
cd /home/hassan-ali/Eduverse-android/frontend/android
corepack pnpm add -E @capacitor/core@9 @capacitor/android@9
corepack pnpm add -DE @capacitor/cli@9
```

- [ ] **Step 3: `capacitor.config.ts`**

```ts
import type { CapacitorConfig } from '@capacitor/cli';

// Both come from the environment, already checked by scripts/sync.mjs.
const url = process.env.EDURA_SERVER_URL ?? 'http://localhost:3000';
const version = process.env.EDURA_VERSION_NAME ?? '0.0.0-dev';

const config: CapacitorConfig = {
  appId: 'app.edura.android', // build.gradle's applicationId is what counts (Task 0 step 2)
  appName: 'Edura',
  webDir: 'www',
  server: {
    // The app is the live website: every web deploy reaches every phone at once (plan A1).
    url,
    cleartext: url.startsWith('http://'), // only http://localhost passes sync.mjs (debug builds)
    errorPath: 'offline.html',
    allowNavigation: [], // any other host opens in the phone's browser
  },
  android: {
    appendUserAgent: `EduraAndroid/${version}`, // sessions list, adoption numbers, feature checks
    minWebViewVersion: 111, // Next.js 16 needs Chrome 111+; older WebViews get offline.html
    allowMixedContent: false,
    webContentsDebuggingEnabled: false, // debug builds turn it on themselves
  },
};

export default config;
```

- [ ] **Step 4: `scripts/sync.mjs`**

```js
// Checks the address the app opens and writes the offline page with it. `pnpm run sync` then copies
// everything into the Android project (cap sync). EDURA_SERVER_URL: https://<domain> for real
// builds; http://localhost:3000 (default) for a debug build on a phone after `adb reverse tcp:3000 tcp:3000`.
import { readFileSync, writeFileSync } from 'node:fs';

const raw = process.env.EDURA_SERVER_URL ?? 'http://localhost:3000';
if (!/^https:\/\/[a-z0-9.-]+$/.test(raw) && raw !== 'http://localhost:3000') {
  throw new Error(`EDURA_SERVER_URL must be https://<host> with no path or slash (got "${raw}")`);
}
const page = readFileSync(new URL('../www/offline.template.html', import.meta.url), 'utf8');
writeFileSync(new URL('../www/offline.html', import.meta.url), page.replaceAll('__EDURA_URL__', `${raw}/`));
```

- [ ] **Step 5: `www/index.html`** (Capacitor needs a web folder with an index; this file is never shown because `server.url` is set):

```html
<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Edura</title></head><body></body></html>
```

- [ ] **Step 6: `www/offline.template.html`**

```html
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Edura</title>
<style>
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #f8fafc;
         color: #1f2937; font: 16px/1.5 system-ui, sans-serif; }
  main { max-width: 22rem; padding: 2rem 1.5rem; text-align: center; }
  h1 { margin: 0 0 .5rem; font-size: 1.25rem; }
  p { margin: 0 0 1rem; color: #4b5563; }
  a { display: inline-block; padding: .75rem 1.5rem; border-radius: .5rem; background: #1d4ed8;
      color: #fff; font-weight: 600; text-decoration: none; }
</style>
</head>
<body>
<main>
  <h1>Edura can't be reached</h1>
  <p>Check that your phone is connected to the internet, then try again.</p>
  <p>If this keeps happening, update <b>Android System WebView</b> and <b>Chrome</b> from the Play Store.</p>
  <a href="__EDURA_URL__">Try again</a>
</main>
</body>
</html>
```

- [ ] **Step 7: Ignore generated and secret files.** `frontend/android/.gitignore`: `www/offline.html`. Root `.gitignore`: add `*.p12`, `*.jks` and `*.keystore`.
- [ ] **Step 8: Generate the Android project.** Run `corepack pnpm run sync && corepack pnpm exec cap add android`. Check that `android/.gitignore` from the template ignores `app/build`, `app/src/main/assets/public` and `capacitor.config.json`.
- [ ] **Step 9: First run.** Start the local stack (`db:dev`, API and web as in the local verification notes). Connect a phone or emulator, run `adb reverse tcp:3000 tcp:3000`, then `cd android && ./gradlew installDebug`. Expected: Edura's home page opens in the app, and signing in as `owner@alpha.test` works.
- [ ] **Step 10: Lint only the new files:** `corepack pnpm exec biome check frontend/android/capacitor.config.ts frontend/android/scripts/sync.mjs`. Expected: no errors.
- [ ] **Step 11: Commit** (after owner approval): `git add frontend/android .gitignore pnpm-lock.yaml && git commit -m "feat(android): Capacitor shell that opens the Edura site"`

### Task 2: Hardening, error pages, back button

**Files:**
- Create: `EduraShell.java`, `EduraWebViewClient.java`, `WebRules.java`, `Io.java`, `res/xml/network_security_config.xml`, `res/xml/data_extraction_rules.xml`, `src/debug/res/xml/network_security_config.xml`, `test/.../WebRulesTest.java`
- Modify: `MainActivity.java`, `AndroidManifest.xml`

**Interfaces:**
- Produces: `WebRules.serverDown(int)`, `WebRules.sameOrigin(String url, String origin)`, `WebRules.safeFileName(String)`, `Io.copy(InputStream, OutputStream, long max)`, `BuildConfig.SERVER_ORIGIN`, `BuildConfig.UPDATE_BASE`. `EduraShell` hooks `AppUpdater` (Task 6) and `NativeBridge` (Task 3).

- [ ] **Step 0: Build settings.** From Task 9 Step 1, copy into `app/build.gradle` now: the `env` / `serverUrl` / `updateBase` lines with their two checks, `namespace`, the `versionCode` / `versionName` / both `buildConfigField` lines, `buildFeatures { buildConfig true }` and the `debug { applicationIdSuffix '.debug' }` build type. Signing, R8 and the final applicationId follow in Task 9.

- [ ] **Step 1: Write the failing test** `app/src/test/java/app/edura/android/WebRulesTest.java`

```java
package app.edura.android;

import static org.junit.Assert.*;

import org.junit.Test;

public class WebRulesTest {
    private static final String O = "https://example.com";

    @Test
    public void serverDownOnlyForGatewayErrors() {
        for (int s : new int[] {502, 503, 504, 520, 521, 522, 523, 524, 525, 526, 527, 530})
            assertTrue("" + s, WebRules.serverDown(s));
        for (int s : new int[] {200, 301, 400, 401, 403, 404, 429, 500})
            assertFalse("" + s, WebRules.serverDown(s)); // Edura's own pages must show
    }

    @Test
    public void sameOriginIsExact() {
        assertTrue(WebRules.sameOrigin("https://example.com/api/files/1", O));
        assertTrue(WebRules.sameOrigin("https://EXAMPLE.com/x", O));
        assertFalse(WebRules.sameOrigin("http://example.com/x", O));
        assertFalse(WebRules.sameOrigin("https://example.com.evil.net/x", O));
        assertFalse(WebRules.sameOrigin("https://user@example.com/x", O));
        assertFalse(WebRules.sameOrigin("https://example.com:8443/x", O));
        assertFalse(WebRules.sameOrigin("blob:https://example.com/0b1c", O));
        assertFalse(WebRules.sameOrigin("not a url", O));
        assertTrue(WebRules.sameOrigin("http://localhost:3000/x", "http://localhost:3000"));
    }

    @Test
    public void safeFileNames() {
        String n = WebRules.safeFileName("../../etc/passwd");
        assertFalse(n.contains("/"));
        assertFalse(n.startsWith("."));
        assertEquals("download", WebRules.safeFileName(""));
        assertEquals("download", WebRules.safeFileName(null));
        assertEquals("report card.pdf", WebRules.safeFileName("report card.pdf"));
        assertEquals(120, WebRules.safeFileName("a".repeat(300)).length());
    }
}
```

- [ ] **Step 2: Run it and see it fail.** `cd frontend/android/android && ./gradlew testDebugUnitTest --tests '*WebRulesTest*'`. Expected: compilation failure, `WebRules` not found.
- [ ] **Step 3: `WebRules.java` and `Io.java`**

```java
package app.edura.android;

import java.net.URI;
import java.net.URISyntaxException;
import java.util.Locale;

/** Small pure rules for the WebView. No Android calls, so JVM tests cover them. */
final class WebRules {
    private WebRules() {}

    /** Cloudflare/gateway answers meaning "the server is off or unreachable". Everything else is Edura's own page. */
    static boolean serverDown(int status) {
        return status == 502 || status == 503 || status == 504 || (status >= 520 && status <= 530);
    }

    /** True only when url has exactly this origin (scheme, host, port). origin has no trailing slash. */
    static boolean sameOrigin(String url, String origin) {
        try {
            URI u = new URI(url);
            if (u.getScheme() == null || u.getHost() == null || u.getRawUserInfo() != null) return false;
            String o = u.getScheme().toLowerCase(Locale.ROOT) + "://" + u.getHost().toLowerCase(Locale.ROOT)
                    + (u.getPort() == -1 ? "" : ":" + u.getPort());
            return o.equals(origin);
        } catch (URISyntaxException e) {
            return false;
        }
    }

    /** A name the "Save to" picker can use: no path parts, no control characters, not hidden, at most 120 chars. */
    static String safeFileName(String name) {
        String n = name == null ? "" : name.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "_").replaceAll("^[.\\s]+", "").trim();
        if (n.length() > 120) n = n.substring(0, 120);
        return n.isEmpty() ? "download" : n;
    }
}
```

```java
package app.edura.android;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;

final class Io {
    private Io() {}

    /** Copies in to out; fails once more than max bytes arrive. Returns the bytes copied. */
    static long copy(InputStream in, OutputStream out, long max) throws IOException {
        byte[] buf = new byte[64 * 1024];
        long total = 0;
        for (int n; (n = in.read(buf)) != -1; ) {
            total += n;
            if (total > max) throw new IOException("more than " + max + " bytes");
            out.write(buf, 0, n);
        }
        return total;
    }
}
```

- [ ] **Step 4: Run the tests and see them pass.** Same command. Expected: 3 tests, all PASS.
- [ ] **Step 5: Network Security Config.** `app/src/main/res/xml/network_security_config.xml`:

```xml
<?xml version="1.0" encoding="utf-8"?>
<!-- HTTPS only, and only certificates from the phone's system store: a user-installed CA (the usual
     way to intercept traffic) is refused. No pinning: see plan A5. -->
<network-security-config>
    <base-config cleartextTrafficPermitted="false">
        <trust-anchors>
            <certificates src="system" />
        </trust-anchors>
    </base-config>
</network-security-config>
```

`app/src/debug/res/xml/network_security_config.xml` (debug builds only):

```xml
<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
    <base-config cleartextTrafficPermitted="false">
        <trust-anchors>
            <certificates src="system" />
        </trust-anchors>
    </base-config>
    <!-- The local dev server through `adb reverse`. -->
    <domain-config cleartextTrafficPermitted="true">
        <domain includeSubdomains="false">localhost</domain>
    </domain-config>
    <debug-overrides>
        <trust-anchors>
            <certificates src="user" />
        </trust-anchors>
    </debug-overrides>
</network-security-config>
```

- [ ] **Step 6: No backups, no device transfer.** `app/src/main/res/xml/data_extraction_rules.xml`:

```xml
<?xml version="1.0" encoding="utf-8"?>
<!-- The WebView's cookie store holds the session: it must never leave the phone (Android 12+). -->
<data-extraction-rules>
    <cloud-backup>
        <exclude domain="root" path="." />
        <exclude domain="file" path="." />
        <exclude domain="database" path="." />
        <exclude domain="sharedpref" path="." />
        <exclude domain="external" path="." />
    </cloud-backup>
    <device-transfer>
        <exclude domain="root" path="." />
        <exclude domain="file" path="." />
        <exclude domain="database" path="." />
        <exclude domain="sharedpref" path="." />
        <exclude domain="external" path="." />
    </device-transfer>
</data-extraction-rules>
```

- [ ] **Step 7: Manifest.** Add or replace these in `AndroidManifest.xml` and keep the rest of the template (the main activity and its FileProvider):

```xml
<uses-permission android:name="android.permission.INTERNET" />
<uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />
<!-- Voice messages (and Live Meetings later): asked at first use, not at install. -->
<uses-permission android:name="android.permission.RECORD_AUDIO" />
<uses-permission android:name="android.permission.MODIFY_AUDIO_SETTINGS" />
<!-- The app installs its own updates (plan A2). -->
<uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" />
<uses-permission android:name="android.permission.UPDATE_PACKAGES_WITHOUT_USER_ACTION" />

<application
    android:allowBackup="false"
    android:fullBackupContent="false"
    android:dataExtractionRules="@xml/data_extraction_rules"
    android:networkSecurityConfig="@xml/network_security_config"
    android:enableOnBackInvokedCallback="true"
    ...template attributes...>
    <meta-data android:name="android.webkit.WebView.EnableSafeBrowsing" android:value="true" />
    <meta-data android:name="android.webkit.WebView.MetricsOptOut" android:value="true" />
    ...template activity and provider...
</application>
```

No CAMERA, storage or location permission. Photo attachments use the gallery and file picker; the camera app can still be chosen without the permission.

- [ ] **Step 8: `EduraWebViewClient.java`**

```java
package app.edura.android;

import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebViewClient;

/**
 * Capacitor's client loads the offline page for ANY main-frame HTTP error, which would hide Edura's
 * own 404/403/401/429 pages. Here only "server off or unreachable" answers get the offline page.
 * Network failures (no internet, DNS) still go through Capacitor's onReceivedError, unchanged.
 */
final class EduraWebViewClient extends BridgeWebViewClient {
    private final Bridge bridge;

    EduraWebViewClient(Bridge bridge) {
        super(bridge);
        this.bridge = bridge;
    }

    @Override
    public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
        if (!request.isForMainFrame() || !WebRules.serverDown(response.getStatusCode())) return;
        String offline = bridge.getErrorUrl();
        if (offline != null) view.loadUrl(offline);
    }
}
```

- [ ] **Step 9: `EduraShell.java`**, a local Capacitor plugin. Its `load()` runs while the bridge starts, **before the first page loads**, so the hardening, the error client and the start-up script (Task 3) apply to the very first page. It has no `@PluginMethod`, so pages cannot call it.

```java
package app.edura.android;

import android.os.Build;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import androidx.appcompat.app.AppCompatActivity;
import com.getcapacitor.Plugin;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "EduraShell")
public class EduraShell extends Plugin {
    private AppUpdater updater;

    @Override
    public void load() {
        AppCompatActivity activity = getActivity();
        WebView web = getBridge().getWebView();
        WebSettings s = web.getSettings();
        s.setAllowFileAccess(false); // Capacitor serves its own files from https://localhost, not file://
        s.setAllowContentAccess(false);
        s.setGeolocationEnabled(false);
        getBridge().setWebViewClient(new EduraWebViewClient(getBridge()));
        if (Build.VERSION.SDK_INT >= 33) activity.setRecentsScreenshotEnabled(false); // no student data in the app switcher
        new NativeBridge(activity, web); // Task 3
        updater = new AppUpdater(activity); // Task 6
        activity.getOnBackPressedDispatcher().addCallback(activity, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (web.canGoBack()) web.goBack();
                else activity.moveTaskToBack(true); // keep the app (and the sign-in) alive, like Home
            }
        });
    }

    @Override
    protected void handleOnResume() {
        updater.onForeground();
    }

    @Override
    protected void handleOnStop() {
        updater.onBackground();
    }
}
```

Until Tasks 3 and 6 land, comment out the `NativeBridge`/`AppUpdater` lines and the two lifecycle bodies. Each later task restores its own line.

- [ ] **Step 10: `MainActivity.java`**

```java
package app.edura.android;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(EduraShell.class); // before super: it prepares the WebView before the first page loads
        super.onCreate(savedInstanceState);
    }
}
```

- [ ] **Step 11: Device check against the local stack.** Expected results:
  - `/no-such-page` shows Edura's not-found page.
  - Stop `dev:web` and reload: the offline page appears. Start `dev:web` again and tap **Try again**: Edura is back.
  - The back button walks back through pages, and at the first page it sends the app to the background.
  - On Android 13+, the Recents thumbnail is blank.
  - If attaching a photo fails with `setAllowContentAccess(false)`, set it to `true`. It only governs `content://` page loads. Record the change in the file's comment.
- [ ] **Step 12: Commit:** `git commit -m "feat(android): harden the WebView; offline page only when the server is down"`

---

## Phase 2: What the WebView lacks

### Task 3: Printing and downloads

**Files:**
- Create: `NativeBridge.java`, `app/src/main/res/raw/edura_bridge.js`
- Modify: `app/build.gradle` (add `implementation "androidx.webkit:webkit:$androidxWebkitVersion"`; the variable is defined in the template's `variables.gradle`), `EduraShell.java` (restore the `NativeBridge` line)

**Interfaces:**
- Consumes: `WebRules.sameOrigin`, `WebRules.safeFileName`, `Io.copy`, `BuildConfig.SERVER_ORIGIN`.
- Produces: the JS channel `EduraNative.postMessage(json)` with messages `{t:'print'}`, `{t:'saveData', name, mime, data(base64)}` and `{t:'saveUrl', name, url}`. Task 14 adds `{t:'lock'}` and `{t:'lockState'}`.

- [ ] **Step 1: `res/raw/edura_bridge.js`** (injected before the page's own scripts, only into Edura's origin):

```js
// Injected by the Android app (NativeBridge.java) into Edura pages before their own scripts.
// EduraNative is the message channel Android opened for this origin only.
(() => {
  if (typeof EduraNative === 'undefined') return;
  const post = (m) => EduraNative.postMessage(JSON.stringify(m));

  // Android's WebView ignores window.print(); Android's print service prints or saves a PDF.
  window.print = () => post({ t: 'print' });

  // The WebView also ignores <a download> and blob: links. Keep each Blob the page turns into a
  // link, so it can still be saved when the page revokes the link right after clicking it.
  const blobs = new Map();
  const createURL = URL.createObjectURL.bind(URL);
  const revokeURL = URL.revokeObjectURL.bind(URL);
  URL.createObjectURL = (obj) => {
    const url = createURL(obj);
    if (obj instanceof Blob) blobs.set(url, obj);
    return url;
  };
  URL.revokeObjectURL = (url) => {
    revokeURL(url);
    setTimeout(() => blobs.delete(url), 60_000);
  };

  const save = (a) => {
    const name = a.getAttribute('download') || '';
    if (a.href.startsWith('blob:')) {
      const blob = blobs.get(a.href);
      if (!blob) return false;
      const r = new FileReader();
      r.onload = () => post({ t: 'saveData', name, mime: blob.type, data: String(r.result).split(',')[1] ?? '' });
      r.readAsDataURL(blob);
      return true;
    }
    const url = new URL(a.href, location.href);
    if (url.origin !== location.origin) return false;
    post({ t: 'saveUrl', name, url: url.href });
    return true;
  };

  // a.click() on a link that is not in the page (how the CSV and PDF exports work) never reaches document.
  const click = HTMLElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (!(this.hasAttribute('download') && save(this))) click.call(this);
  };
  // Taps on real download links in the page.
  document.addEventListener('click', (e) => {
    const a = e.target instanceof Element ? e.target.closest('a[download]') : null;
    if (a && !e.defaultPrevented && save(a)) e.preventDefault();
  });
})();
```

- [ ] **Step 2: `NativeBridge.java`**

```java
package app.edura.android;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.print.PrintAttributes;
import android.print.PrintManager;
import android.util.Base64;
import android.webkit.CookieManager;
import android.webkit.URLUtil;
import android.webkit.WebView;
import android.widget.Toast;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.appcompat.app.AppCompatActivity;
import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebMessageCompat;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Printing and file downloads for Edura pages (the WebView does neither). The channel and the
 * start-up script exist only for BuildConfig.SERVER_ORIGIN and only in the main frame (plan A5).
 * Files are saved through Android's "Save to" picker, so the app needs no storage permission.
 */
final class NativeBridge {
    private static final class Pending {
        final String url; // same-origin file to fetch, or null
        final byte[] bytes; // file already in hand, or null
        final String userAgent;

        Pending(String url, byte[] bytes, String userAgent) {
            this.url = url;
            this.bytes = bytes;
            this.userAgent = userAgent;
        }
    }

    private final AppCompatActivity activity;
    private final WebView web;
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private final ActivityResultLauncher<Intent> chooseTarget;
    private Pending pending;

    NativeBridge(AppCompatActivity activity, WebView web) {
        this.activity = activity;
        this.web = web;
        chooseTarget = activity.registerForActivityResult(new ActivityResultContracts.StartActivityForResult(), result -> {
            Pending p = pending;
            pending = null;
            Uri target = result.getData() == null ? null : result.getData().getData();
            if (p != null && result.getResultCode() == Activity.RESULT_OK && target != null) io.execute(() -> write(p, target));
        });
        // Both exist from WebView 87; the app requires 111 (capacitor.config.ts).
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)
                || !WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) return;
        Set<String> edura = Collections.singleton(BuildConfig.SERVER_ORIGIN);
        WebViewCompat.addWebMessageListener(web, "EduraNative", edura, this::onMessage);
        WebViewCompat.addDocumentStartJavaScript(web, raw(R.raw.edura_bridge), edura);
        // Downloads that bypass the script (a server answer with Content-Disposition: attachment).
        web.setDownloadListener((url, ua, disposition, mime, length) -> {
            if (WebRules.sameOrigin(url, BuildConfig.SERVER_ORIGIN))
                save(new Pending(url, null, ua), URLUtil.guessFileName(url, disposition, mime), mime);
            else toast("This file can't be saved in the app.");
        });
    }

    private void onMessage(WebView view, WebMessageCompat message, Uri sourceOrigin, boolean isMainFrame, JavaScriptReplyProxy reply) {
        if (!isMainFrame || message.getData() == null) return;
        try {
            JSONObject m = new JSONObject(message.getData());
            String ua = web.getSettings().getUserAgentString();
            switch (m.getString("t")) {
                case "print":
                    print();
                    break;
                case "saveData":
                    save(new Pending(null, Base64.decode(m.getString("data"), Base64.DEFAULT), ua), m.optString("name"), m.optString("mime"));
                    break;
                case "saveUrl":
                    String url = m.getString("url");
                    if (WebRules.sameOrigin(url, BuildConfig.SERVER_ORIGIN)) save(new Pending(url, null, ua), m.optString("name"), "");
                    break;
                default:
                    break;
            }
        } catch (JSONException | IllegalArgumentException e) {
            // Not a message our script sends: ignore it.
        }
    }

    private void print() {
        PrintManager pm = (PrintManager) activity.getSystemService(Context.PRINT_SERVICE);
        pm.print("Edura", web.createPrintDocumentAdapter("Edura"), new PrintAttributes.Builder().build());
    }

    private void save(Pending p, String name, String mime) {
        pending = p;
        chooseTarget.launch(new Intent(Intent.ACTION_CREATE_DOCUMENT)
                .addCategory(Intent.CATEGORY_OPENABLE)
                .setType(mime == null || mime.isEmpty() ? "application/octet-stream" : mime)
                .putExtra(Intent.EXTRA_TITLE, WebRules.safeFileName(name)));
    }

    private void write(Pending p, Uri target) {
        try (OutputStream out = activity.getContentResolver().openOutputStream(target)) {
            if (out == null) throw new IOException("no output stream");
            if (p.bytes != null) out.write(p.bytes);
            else fetch(p.url, p.userAgent, out);
            toast("Saved.");
        } catch (IOException e) {
            toast("Couldn't save the file. Please try again.");
        }
    }

    /** Same-origin requests carry the session cookie. One redirect elsewhere (a signed file link) is followed without it. */
    private static void fetch(String url, String ua, OutputStream out) throws IOException {
        HttpURLConnection c = open(url, ua, true);
        int code = c.getResponseCode();
        if (code >= 300 && code < 400) {
            URL next = new URL(new URL(url), c.getHeaderField("Location"));
            c.disconnect();
            if (!"https".equals(next.getProtocol()) && !BuildConfig.DEBUG) throw new IOException("insecure redirect");
            c = open(next.toString(), ua, WebRules.sameOrigin(next.toString(), BuildConfig.SERVER_ORIGIN));
            code = c.getResponseCode();
        }
        try {
            if (code != 200) throw new IOException("HTTP " + code);
            try (InputStream in = c.getInputStream()) {
                Io.copy(in, out, Long.MAX_VALUE);
            }
        } finally {
            c.disconnect();
        }
    }

    private static HttpURLConnection open(String url, String ua, boolean withCookie) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setInstanceFollowRedirects(false); // never carry the cookie to another host by accident
        c.setConnectTimeout(15_000);
        c.setReadTimeout(60_000);
        c.setRequestProperty("User-Agent", ua);
        if (withCookie) {
            String cookie = CookieManager.getInstance().getCookie(url);
            if (cookie != null) c.setRequestProperty("Cookie", cookie);
        }
        return c;
    }

    private String raw(int id) {
        try (InputStream in = activity.getResources().openRawResource(id)) {
            ByteArrayOutputStream b = new ByteArrayOutputStream();
            Io.copy(in, b, 1 << 20);
            return new String(b.toByteArray(), StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
    }

    private void toast(String text) {
        activity.runOnUiThread(() -> Toast.makeText(activity, text, Toast.LENGTH_SHORT).show());
    }
}
```

- [ ] **Step 3: Restore** `new NativeBridge(activity, web);` in `EduraShell.load()`.
- [ ] **Step 4: Lint the script:** `corepack pnpm exec biome check frontend/android/android/app/src/main/res/raw/edura_bridge.js`. Expected: clean. If `EduraNative` is reported as undeclared, add `/* global EduraNative */` at the top.
- [ ] **Step 5: Device check** (local stack). Each item opens the "Save to" picker, then the saved file opens correctly:
  - Security → set up two-step verification → recovery-codes PDF.
  - Students → Import → template link, and the new-passwords CSV after an import.
  - Results → exam → broadsheet → CSV.
  - Messages → a received PDF and image ("Download").

  Printing: a certificate's **Print** and the people list's **Print** both open Android's print screen, and **Save as PDF** works.
- [ ] **Step 6: Commit:** `git commit -m "feat(android): printing and file downloads in the app"`

### Task 4: Microphone for voice messages (website fix + app check)

**Files:**
- Modify: `frontend/web/next.config.ts:10`

- [ ] **Step 1: Reproduce on the website.** In desktop Chrome on the local stack, go to Messages → hold to record a voice message. Expected today: recording refused, because `Permissions-Policy: microphone=()` blocks the page.
- [ ] **Step 2: Fix the header**

```ts
  // Voice messages record from the microphone on this site only; camera and location stay off.
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(self), geolocation=()' },
```

- [ ] **Step 3: Check the website.** Recording works in Chrome after the browser's own permission prompt. Run the web tests: `cd frontend/web && corepack pnpm exec vitest run`. Expected: PASS. If a test pins the header, update it to the new value.
- [ ] **Step 4: Check the app.** Recording shows Android's microphone prompt once. Allow → record → send → it plays on another account. Deny → the web app's own "microphone not available" message appears and the app keeps working.
- [ ] **Step 5: Guide.** The guide already describes voice messages, so no guide change is needed (it was a bug). Commit: `git commit -m "fix(web): allow the microphone on Edura's own pages so voice messages record"`

---

## Phase 3: Updates

### Task 5: Update rules (pure, unit-tested)

**Files:**
- Create: `UpdatePolicy.java`, `app/src/test/java/app/edura/android/UpdatePolicyTest.java`
- Modify: `app/build.gradle` (add `testImplementation "org.json:json:20250517"` or the current org.json release; Android's `org.json` is a stub in JVM tests)

**Interfaces:**
- Produces: `UpdatePolicy.parse(String json, String updateBase) → Manifest` (throws `IllegalArgumentException`), `UpdatePolicy.decide(long installed, Manifest) → Action {NONE, OPTIONAL, MANDATORY}`, `UpdatePolicy.mayDownload(Action, boolean metered)`, `UpdatePolicy.acceptApk(Manifest, long installed, long apkVersionCode, String apkSha256, Set<String> apkSigners, Set<String> ownSigners)`. `Manifest` fields: `versionCode`, `minVersionCode`, `url`, `sha256`, `size`.

- [ ] **Step 1: Write the failing test**

```java
package app.edura.android;

import static org.junit.Assert.*;

import java.util.Collections;
import java.util.Set;
import org.junit.Test;

public class UpdatePolicyTest {
    private static final String BASE = "https://get.example.com/android/";
    private static final String SHA = "ab".repeat(32);
    private static final String OK_URL = BASE + "edura-1.0.1.apk";
    private static final Set<String> KEY = Collections.singleton("key-a");

    private static String json(long code, long min, String url, String sha, long size) {
        return "{\"versionCode\":" + code + ",\"minVersionCode\":" + min + ",\"url\":\"" + url
                + "\",\"sha256\":\"" + sha + "\",\"size\":" + size + ",\"notes\":\"x\"}";
    }

    private static UpdatePolicy.Manifest m(long code, long min) {
        return UpdatePolicy.parse(json(code, min, OK_URL, SHA, 5_000_000), BASE);
    }

    @Test
    public void parsesAGoodManifest() {
        UpdatePolicy.Manifest m = m(1000001, 1000000);
        assertEquals(1000001, m.versionCode);
        assertEquals(1000000, m.minVersionCode);
        assertEquals(OK_URL, m.url);
        assertEquals(SHA, m.sha256);
        assertEquals(5_000_000, m.size);
    }

    private static void rejects(String json) {
        try {
            UpdatePolicy.parse(json, BASE);
            fail("accepted: " + json);
        } catch (IllegalArgumentException expected) {
            // ok
        }
    }

    @Test
    public void rejectsAnythingOdd() {
        rejects(json(2, 0, "https://evil.example/android/edura-1.0.1.apk", SHA, 10)); // another host
        rejects(json(2, 0, "http://get.example.com/android/edura-1.0.1.apk", SHA, 10)); // not https
        rejects(json(2, 0, BASE + "../edura-1.0.1.apk", SHA, 10)); // path tricks
        rejects(json(2, 0, BASE + "x/edura-1.0.1.apk", SHA, 10)); // sub-folder
        rejects(json(2, 0, BASE + "edura-1.0.1.apk?x=1", SHA, 10)); // query
        rejects(json(2, 0, OK_URL, "ABC", 10)); // bad hash
        rejects(json(2, 0, OK_URL, SHA.toUpperCase(), 10)); // CI writes lowercase only
        rejects(json(2, 3, OK_URL, SHA, 10)); // required version above the release
        rejects(json(0, 0, OK_URL, SHA, 10)); // no version
        rejects(json(2, 0, OK_URL, SHA, 0)); // empty file
        rejects(json(2, 0, OK_URL, SHA, 500L * 1024 * 1024)); // absurd size
        rejects("not json");
        rejects("{}");
    }

    @Test
    public void decides() {
        assertEquals(UpdatePolicy.Action.NONE, UpdatePolicy.decide(1000001, m(1000001, 0))); // same
        assertEquals(UpdatePolicy.Action.NONE, UpdatePolicy.decide(1000002, m(1000001, 0))); // older
        assertEquals(UpdatePolicy.Action.OPTIONAL, UpdatePolicy.decide(1000000, m(1000001, 1000000)));
        assertEquals(UpdatePolicy.Action.MANDATORY, UpdatePolicy.decide(1000000, m(1000002, 1000001)));
    }

    @Test
    public void optionalUpdatesWaitForWifi() {
        assertFalse(UpdatePolicy.mayDownload(UpdatePolicy.Action.OPTIONAL, true));
        assertTrue(UpdatePolicy.mayDownload(UpdatePolicy.Action.OPTIONAL, false));
        assertTrue(UpdatePolicy.mayDownload(UpdatePolicy.Action.MANDATORY, true));
        assertFalse(UpdatePolicy.mayDownload(UpdatePolicy.Action.NONE, false));
    }

    @Test
    public void acceptsOnlyTheApkThatWasPromised() {
        UpdatePolicy.Manifest m = m(1000001, 0);
        assertTrue(UpdatePolicy.acceptApk(m, 1000000, 1000001, SHA, KEY, KEY));
        assertFalse(UpdatePolicy.acceptApk(m, 1000000, 1000001, SHA, Collections.singleton("key-b"), KEY)); // other signer
        assertFalse(UpdatePolicy.acceptApk(m, 1000000, 1000001, "cd".repeat(32), KEY, KEY)); // other bytes
        assertFalse(UpdatePolicy.acceptApk(m, 1000000, 1000002, SHA, KEY, KEY)); // not the promised version
        assertFalse(UpdatePolicy.acceptApk(m, 1000001, 1000001, SHA, KEY, KEY)); // not newer
        assertFalse(UpdatePolicy.acceptApk(m, 1000000, 1000001, SHA, Collections.emptySet(), KEY)); // unsigned
    }
}
```

- [ ] **Step 2: Run it and see it fail.** `./gradlew testDebugUnitTest --tests '*UpdatePolicyTest*'`. Expected: compilation failure, `UpdatePolicy` not found.
- [ ] **Step 3: `UpdatePolicy.java`**

```java
package app.edura.android;

import java.util.Collections;
import java.util.Set;
import org.json.JSONException;
import org.json.JSONObject;

/** Reads latest.json and decides what to do (plan A2, A3). Pure Java: covered by JVM tests. */
final class UpdatePolicy {
    enum Action { NONE, OPTIONAL, MANDATORY }

    static final long MAX_APK_BYTES = 100L * 1024 * 1024;

    static final class Manifest {
        final long versionCode;
        final long minVersionCode;
        final String url;
        final String sha256;
        final long size;

        Manifest(long versionCode, long minVersionCode, String url, String sha256, long size) {
            this.versionCode = versionCode;
            this.minVersionCode = minVersionCode;
            this.url = url;
            this.sha256 = sha256;
            this.size = size;
        }
    }

    private UpdatePolicy() {}

    /** updateBase is "https://get.<domain>/android/". Anything missing, malformed or elsewhere is refused. */
    static Manifest parse(String json, String updateBase) {
        try {
            JSONObject o = new JSONObject(json);
            long code = o.getLong("versionCode");
            long min = o.optLong("minVersionCode", 0);
            String url = o.getString("url");
            String sha = o.getString("sha256");
            long size = o.getLong("size");
            if (code <= 0 || min < 0 || min > code) throw new IllegalArgumentException("version codes");
            String file = url.startsWith(updateBase) ? url.substring(updateBase.length()) : "";
            if (!file.matches("edura-[0-9]+\\.[0-9]+\\.[0-9]+\\.apk")) throw new IllegalArgumentException("url");
            if (!sha.matches("[0-9a-f]{64}")) throw new IllegalArgumentException("sha256");
            if (size <= 0 || size > MAX_APK_BYTES) throw new IllegalArgumentException("size");
            return new Manifest(code, min, url, sha, size);
        } catch (JSONException e) {
            throw new IllegalArgumentException("json", e);
        }
    }

    static Action decide(long installed, Manifest m) {
        if (m.versionCode <= installed) return Action.NONE;
        return installed < m.minVersionCode ? Action.MANDATORY : Action.OPTIONAL;
    }

    /** Optional updates wait for Wi-Fi (mobile data costs money); required ones download anywhere. */
    static boolean mayDownload(Action a, boolean metered) {
        return a == Action.MANDATORY || (a == Action.OPTIONAL && !metered);
    }

    /** Only the exact APK the manifest promised, newer than this app, from our own key, may be offered. */
    static boolean acceptApk(Manifest m, long installed, long apkVersionCode, String apkSha256,
                             Set<String> apkSigners, Set<String> ownSigners) {
        return apkVersionCode == m.versionCode
                && apkVersionCode > installed
                && m.sha256.equals(apkSha256)
                && !apkSigners.isEmpty()
                && !Collections.disjoint(apkSigners, ownSigners);
    }
}
```

- [ ] **Step 4: Run the tests and see them pass.** Expected: 5 tests, all PASS.
- [ ] **Step 5: Commit:** `git commit -m "feat(android): update manifest rules with tests"`

### Task 6: The updater

**Files:**
- Create: `AppUpdater.java`, `InstallResultReceiver.java`
- Modify: `EduraShell.java` (restore the updater line and the lifecycle bodies), `AndroidManifest.xml` (inside `<application>`: `<receiver android:name=".InstallResultReceiver" android:exported="false" />`)

**Interfaces:**
- Consumes: `UpdatePolicy.*`, `Io.copy`, `BuildConfig.UPDATE_BASE`, `BuildConfig.VERSION_CODE`. SharedPreferences `updates` holds the keys `lastQuietCheck`, `laterFor` and `needsTap`.
- Produces: `AppUpdater(AppCompatActivity)`, `onForeground()`, `onBackground()`.

- [ ] **Step 1: `AppUpdater.java`**

```java
package app.edura.android;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.content.pm.SigningInfo;
import android.app.PendingIntent;
import android.media.AudioManager;
import android.net.ConnectivityManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.util.Log;
import androidx.appcompat.app.AlertDialog;
import androidx.appcompat.app.AppCompatActivity;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Keeps the app itself up to date (plan A2). Checks latest.json when the app opens (at most every
 * 6 h once up to date), downloads optional updates on Wi-Fi only, verifies the APK before anything
 * is shown, then installs it: silently in the background on Android 12+, otherwise after one tap.
 */
final class AppUpdater {
    private static final String TAG = "EduraUpdate";
    private static final long CHECK_EVERY_MS = 6L * 60 * 60 * 1000;

    private final AppCompatActivity activity;
    private final SharedPreferences prefs;
    private final File dir;
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private volatile File ready; // verified APK waiting to be installed
    private volatile UpdatePolicy.Action readyAction = UpdatePolicy.Action.NONE;
    private volatile long readyCode;
    private volatile boolean checking;
    private boolean dialogOpen;

    AppUpdater(AppCompatActivity activity) {
        this.activity = activity;
        prefs = activity.getSharedPreferences("updates", Context.MODE_PRIVATE);
        dir = new File(activity.getCacheDir(), "updates");
    }

    void onForeground() {
        if (BuildConfig.UPDATE_BASE.isEmpty()) return; // debug and test builds never update themselves
        if (ready != null) {
            prompt();
            return;
        }
        if (checking || System.currentTimeMillis() - prefs.getLong("lastQuietCheck", 0) < CHECK_EVERY_MS) return;
        checking = true;
        io.execute(() -> {
            try {
                check();
            } finally {
                checking = false;
            }
        });
    }

    void onBackground() {
        // Android 12+: install while the user is away; the next open is the new version.
        if (ready != null && readyAction == UpdatePolicy.Action.OPTIONAL && silentPossible() && !inCall()) install();
    }

    private void check() {
        try {
            long installed = BuildConfig.VERSION_CODE;
            UpdatePolicy.Manifest m = UpdatePolicy.parse(get(BuildConfig.UPDATE_BASE + "latest.json"), BuildConfig.UPDATE_BASE);
            UpdatePolicy.Action action = UpdatePolicy.decide(installed, m);
            removeDownloadsExcept(m.versionCode);
            if (action == UpdatePolicy.Action.NONE) {
                prefs.edit().putLong("lastQuietCheck", System.currentTimeMillis()).putBoolean("needsTap", false).apply();
                return;
            }
            if (!UpdatePolicy.mayDownload(action, isMetered())) return;
            File apk = new File(dir, "edura-" + m.versionCode + ".apk");
            if (!apk.exists() || !m.sha256.equals(sha256(apk))) download(m.url, apk, m.size);
            PackageManager pm = activity.getPackageManager();
            PackageInfo archive = pm.getPackageArchiveInfo(apk.getPath(), signingFlag());
            if (archive == null
                    || !UpdatePolicy.acceptApk(m, installed, versionCode(archive), sha256(apk), signers(archive),
                            signers(pm.getPackageInfo(activity.getPackageName(), signingFlag())))) {
                Log.w(TAG, "downloaded APK refused");
                apk.delete();
                return;
            }
            ready = apk;
            readyAction = action;
            readyCode = m.versionCode;
            activity.runOnUiThread(this::prompt);
        } catch (IOException | IllegalArgumentException | PackageManager.NameNotFoundException e) {
            Log.w(TAG, "update check failed; trying again at the next open", e);
        }
    }

    private void prompt() {
        if (dialogOpen || ready == null) return;
        boolean required = readyAction == UpdatePolicy.Action.MANDATORY;
        if (!required && silentPossible()) return; // installs by itself in the background
        if (!required && prefs.getLong("laterFor", 0) == readyCode) return; // "Later" was chosen for this version
        dialogOpen = true;
        AlertDialog.Builder b = new AlertDialog.Builder(activity)
                .setTitle(required ? "Update required" : "Update ready")
                .setMessage(required
                        ? "This version of Edura is too old to keep working. Install the update to continue."
                        : "A new version of Edura is ready. It takes a few seconds to install.")
                .setCancelable(!required)
                .setPositiveButton("Install", (d, w) -> installOrAllow())
                .setOnDismissListener(d -> dialogOpen = false);
        if (!required) b.setNegativeButton("Later", (d, w) -> prefs.edit().putLong("laterFor", readyCode).apply());
        b.show();
    }

    private void installOrAllow() {
        if (canInstall()) {
            install();
            return;
        }
        // Once only: Settings → Install unknown apps → Edura → Allow. The dialog comes back on return.
        activity.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:" + activity.getPackageName())));
    }

    private void install() {
        File apk = ready;
        if (apk == null) return;
        io.execute(() -> {
            try {
                PackageInstaller pi = activity.getPackageManager().getPackageInstaller();
                PackageInstaller.SessionParams p = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
                p.setAppPackageName(activity.getPackageName());
                p.setSize(apk.length());
                if (Build.VERSION.SDK_INT >= 31) p.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
                int id = pi.createSession(p);
                try (PackageInstaller.Session s = pi.openSession(id)) {
                    try (InputStream in = new FileInputStream(apk); OutputStream out = s.openWrite("edura.apk", 0, apk.length())) {
                        Io.copy(in, out, apk.length());
                        s.fsync(out);
                    }
                    Intent done = new Intent(activity, InstallResultReceiver.class);
                    int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
                    s.commit(PendingIntent.getBroadcast(activity, id, done, flags).getIntentSender());
                }
            } catch (IOException | RuntimeException e) {
                Log.w(TAG, "install failed", e);
            }
        });
    }

    private boolean canInstall() {
        return Build.VERSION.SDK_INT < 26 || activity.getPackageManager().canRequestPackageInstalls();
    }

    /** Android 12+, allowed once by the user, and Android has not asked for a tap before (needsTap). */
    private boolean silentPossible() {
        return Build.VERSION.SDK_INT >= 31 && canInstall() && !prefs.getBoolean("needsTap", false);
    }

    private boolean inCall() {
        int mode = ((AudioManager) activity.getSystemService(Context.AUDIO_SERVICE)).getMode();
        return mode == AudioManager.MODE_IN_CALL || mode == AudioManager.MODE_IN_COMMUNICATION;
    }

    private boolean isMetered() {
        ConnectivityManager cm = (ConnectivityManager) activity.getSystemService(Context.CONNECTIVITY_SERVICE);
        return cm == null || cm.isActiveNetworkMetered();
    }

    private static String get(String url) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setInstanceFollowRedirects(false);
        c.setConnectTimeout(10_000);
        c.setReadTimeout(10_000);
        try (InputStream in = c.getInputStream()) {
            if (c.getResponseCode() != 200) throw new IOException("HTTP " + c.getResponseCode());
            ByteArrayOutputStream b = new ByteArrayOutputStream();
            Io.copy(in, b, 64 * 1024);
            return new String(b.toByteArray(), StandardCharsets.UTF_8);
        } finally {
            c.disconnect();
        }
    }

    private void download(String url, File apk, long size) throws IOException {
        if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("no cache folder");
        File part = new File(dir, apk.getName() + ".part");
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setInstanceFollowRedirects(false);
        c.setConnectTimeout(15_000);
        c.setReadTimeout(60_000);
        try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(part)) {
            if (c.getResponseCode() != 200) throw new IOException("HTTP " + c.getResponseCode());
            if (Io.copy(in, out, size) != size) throw new IOException("short download");
        } finally {
            c.disconnect();
        }
        if (!part.renameTo(apk)) throw new IOException("rename failed");
    }

    private void removeDownloadsExcept(long versionCode) {
        File[] files = dir.listFiles();
        if (files == null) return;
        for (File f : files) if (!f.getName().equals("edura-" + versionCode + ".apk")) f.delete();
    }

    private static String sha256(File f) throws IOException {
        try (InputStream in = new FileInputStream(f)) {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] buf = new byte[64 * 1024];
            for (int n; (n = in.read(buf)) != -1; ) md.update(buf, 0, n);
            return hex(md.digest());
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    @SuppressWarnings("deprecation")
    private static int signingFlag() {
        return Build.VERSION.SDK_INT >= 28 ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
    }

    @SuppressWarnings("deprecation")
    private static long versionCode(PackageInfo i) {
        return Build.VERSION.SDK_INT >= 28 ? i.getLongVersionCode() : i.versionCode;
    }

    /** SHA-256 of every certificate the package is signed with (its rotation history included). */
    @SuppressWarnings("deprecation")
    private static Set<String> signers(PackageInfo i) {
        Signature[] sigs;
        if (Build.VERSION.SDK_INT >= 28) {
            SigningInfo s = i.signingInfo;
            sigs = s == null ? null : s.hasMultipleSigners() ? s.getApkContentsSigners() : s.getSigningCertificateHistory();
        } else {
            sigs = i.signatures;
        }
        Set<String> out = new HashSet<>();
        if (sigs != null) {
            for (Signature sig : sigs) {
                try {
                    out.add(hex(MessageDigest.getInstance("SHA-256").digest(sig.toByteArray())));
                } catch (NoSuchAlgorithmException e) {
                    throw new IllegalStateException(e);
                }
            }
        }
        return out;
    }

    private static String hex(byte[] b) {
        StringBuilder s = new StringBuilder(b.length * 2);
        for (byte x : b) s.append(String.format("%02x", x));
        return s.toString();
    }
}
```

- [ ] **Step 2: `InstallResultReceiver.java`**

```java
package app.edura.android;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInstaller;
import android.util.Log;

/** Android's answer to an install request. Not exported: only our own PendingIntent reaches it. */
public final class InstallResultReceiver extends BroadcastReceiver {
    @Override
    @SuppressWarnings("deprecation")
    public void onReceive(Context context, Intent intent) {
        int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            // Android wants a tap after all: stop trying silently; the "Update ready" dialog takes over.
            context.getSharedPreferences("updates", Context.MODE_PRIVATE).edit().putBoolean("needsTap", true).apply();
            Intent confirm = intent.getParcelableExtra(Intent.EXTRA_INTENT);
            if (confirm == null) return;
            confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            try {
                context.startActivity(confirm);
            } catch (RuntimeException e) {
                // From the background Android may refuse; the dialog at the next open covers it.
            }
        } else if (status != PackageInstaller.STATUS_SUCCESS) {
            Log.w("EduraUpdate", "install failed: " + intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE));
        }
    }
}
```

- [ ] **Step 3: Restore** `updater = new AppUpdater(activity);` and the two lifecycle bodies in `EduraShell`.
- [ ] **Step 4: Build and run all unit tests.** `./gradlew testDebugUnitTest lintDebug assembleDebug`. Expected: PASS. If lint fails on template warnings, fix them, or create a baseline once with `./gradlew updateLintBaseline` and commit `app/lint-baseline.xml`.
- [ ] **Step 5: End-to-end update tests** need the real bucket and key. They run in Task 12 against `android-test/` after Domain day.
- [ ] **Step 6: Commit:** `git commit -m "feat(android): self-updater (verify first, silent on Android 12+, required updates block)"`

---

## Phase 4: Pipeline

### Task 7: R2 bucket and get.<domain>

**Files:**
- Modify: `infra/cloudflare/main.tf` (locals), `infra/cloudflare/edge.tf`, `infra-architecture.md`

- [ ] **Step 1: Add the bucket** to `local.buckets` in `main.tf`. The existing lifecycle resource gives it the abort-incomplete-uploads rule only; nothing expires.

```hcl
    "edura-app"     = "Android app: APKs and latest.json, public read-only at get.<domain> (edge.tf)"
```

- [ ] **Step 2: Custom domain** at the end of `edge.tf`. Like everything in that file, it is created only once `domain` is set.

```hcl
# Android app downloads and the update check (docs/superpowers/plans/2026-12-05-android-app.md):
# anyone may read https://get.<domain>/android/*; only the release workflow's token may write.
resource "cloudflare_r2_custom_domain" "app" {
  count       = local.edge
  account_id  = var.account_id
  bucket_name = cloudflare_r2_bucket.b["edura-app"].name
  domain      = "get.${var.domain}"
  zone_id     = cloudflare_zone.site[0].id
  enabled     = true
  min_tls     = "1.2"
}
```

- [ ] **Step 3: Validate.** Run `cd infra/cloudflare && terraform init -backend=false && terraform validate`. Expected: "Success!". If an attribute name differs in the pinned provider version, fix it against `terraform providers schema -json`. Read the plan output of the Cloudflare workflow before applying (the owner runs it).
- [ ] **Step 4: Document it.** In `infra-architecture.md`, add a section "Android app releases" covering: the bucket, the address, the token `APP_R2_*` (rotated with the others), the workflows `android.yml` and `android-release.yml`, the key custody (Task 0 Step 4) and a link to this plan. Add a row to the cost table: "R2 edura-app … $0".
- [ ] **Step 5: Commit:** `git commit -m "infra: R2 bucket edura-app served at get.<domain> for Android releases"`

### Task 8: PR build and on-demand test APK

**Files:**
- Create: `.github/workflows/android.yml`

- [ ] **Step 1: Workflow**

```yaml
name: android
# Every PR touching the app builds and tests it. Run by hand with a site address to get a test APK
# (debug-signed, never self-updates; uninstall the previous test APK first: each run has a new debug key).
on:
  pull_request:
    paths: ['frontend/android/**', '.github/workflows/android.yml', '.github/workflows/android-release.yml']
  workflow_dispatch:
    inputs:
      server_url:
        description: Site the test APK opens, e.g. the "Test site" address of the last deploy (https://….trycloudflare.com)
        required: true

permissions:
  contents: read

jobs:
  build:
    runs-on: ubuntu-latest
    timeout-minutes: 25
    env:
      EDURA_SERVER_URL: ${{ inputs.server_url || 'http://localhost:3000' }}
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7
      - uses: pnpm/action-setup@73e46992e05b19abd31f2f3c20e0e7370d762115 # v6
      - uses: actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1 # v7.1.0
        with:
          node-version: 24
          cache: pnpm
      - uses: actions/setup-java@<SHA of the current v5 tag> # v5
        with:
          distribution: temurin
          java-version: 21
      - uses: gradle/actions/wrapper-validation@<SHA of the current tag> # v5
      - run: pnpm install --frozen-lockfile --filter @edura/android
      - name: Prepare the Android project
        working-directory: frontend/android
        run: pnpm run sync
      - name: Test and build
        working-directory: frontend/android/android
        run: ./gradlew --no-daemon testDebugUnitTest lintDebug assembleDebug
      - if: github.event_name == 'workflow_dispatch'
        uses: actions/upload-artifact@<SHA of the current tag> # v5
        with:
          name: edura-test-apk
          path: frontend/android/android/app/build/outputs/apk/debug/app-debug.apk
          retention-days: 7
```

- [ ] **Step 2: Check the YAML.** `python3 -c "import yaml,sys; yaml.safe_load(open('.github/workflows/android.yml'))"`. Expected: no output. After pushing the branch (with approval), the PR shows the `android` check passing.
- [ ] **Step 3: Commit:** `git commit -m "ci(android): build and test the app on PRs; test APKs on demand"`

### Task 9: Signed release workflow

**Files:**
- Modify: `frontend/android/android/app/build.gradle`, `app/proguard-rules.pro`
- Create: `.github/workflows/android-release.yml`, `frontend/android/expected-permissions.txt`

**Interfaces:**
- Consumes: the variables `DOMAIN`, `ANDROID_CERT_SHA256` and `ANDROID_RELEASERS`; the secrets `ANDROID_KEYSTORE_B64`, `ANDROID_KEYSTORE_PASSWORD`, `APP_R2_ACCESS_KEY_ID`, `APP_R2_SECRET_ACCESS_KEY` and `CLOUDFLARE_ACC_ID`.
- Produces: `android/edura-X.Y.Z.apk` and `android/latest.json` in `edura-app`, the git tag `android-vX.Y.Z` and a GitHub release.

- [ ] **Step 1: `app/build.gradle`** (merge into the template's `android {}` block and `dependencies`):

```groovy
def env = System.getenv()
def serverUrl = env.EDURA_SERVER_URL ?: 'http://localhost:3000'
def updateBase = env.EDURA_UPDATE_BASE ?: ''
if (!(serverUrl ==~ /^https:\/\/[a-z0-9.-]+$/ || serverUrl == 'http://localhost:3000'))
    throw new GradleException("EDURA_SERVER_URL must be https://<host> (got ${serverUrl})")
if (!(updateBase.isEmpty() || updateBase ==~ /^https:\/\/get\.[a-z0-9.-]+\/android\/$/))
    throw new GradleException("EDURA_UPDATE_BASE must be https://get.<domain>/android/ (got ${updateBase})")

android {
    namespace 'app.edura.android'
    defaultConfig {
        applicationId '<the id from Task 0 step 2>' // NEVER change after the first release
        versionCode((env.EDURA_VERSION_CODE ?: '1') as int)
        versionName env.EDURA_VERSION_NAME ?: '0.0.0-dev'
        buildConfigField 'String', 'SERVER_ORIGIN', "\"${serverUrl}\""
        buildConfigField 'String', 'UPDATE_BASE', "\"${updateBase}\""
    }
    buildFeatures { buildConfig true }
    signingConfigs {
        release {
            if (env.EDURA_KEYSTORE) {
                storeFile file(env.EDURA_KEYSTORE)
                storeType 'pkcs12'
                storePassword env.EDURA_KEYSTORE_PASSWORD
                keyAlias 'edura'
                keyPassword env.EDURA_KEYSTORE_PASSWORD
                enableV1Signing true // lets Android 7–8.1 report a downloaded update's signer (AppUpdater)
                enableV2Signing true
                enableV3Signing true // key rotation possible later
            }
        }
    }
    buildTypes {
        release {
            minifyEnabled true
            shrinkResources true
            proguardFiles getDefaultProguardFile('proguard-android-optimize.txt'), 'proguard-rules.pro'
            signingConfig env.EDURA_KEYSTORE ? signingConfigs.release : null
        }
        debug {
            applicationIdSuffix '.debug'
        }
    }
}

dependencies {
    implementation "androidx.webkit:webkit:$androidxWebkitVersion"
    testImplementation "org.json:json:20250517"
}
```

`proguard-rules.pro`:

```
# Capacitor finds plugins and bridge classes by reflection.
-keep class com.getcapacitor.** { *; }
-keep class app.edura.android.** { *; }
```

- [ ] **Step 2: `expected-permissions.txt`.** Build once: `./gradlew assembleRelease` (unsigned is fine), then `aapt2 dump permissions app/build/outputs/apk/release/app-release-unsigned.apk | sed -n "s/^uses-permission: name='\([^']*\)'.*/\1/p" | sort`. Review every line against Task 2 Step 7. The list should be the six from the manifest plus androidx's own `<applicationId>.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION`. Commit the reviewed list. From then on, a new permission fails the release until someone reviews it.
- [ ] **Step 3: `.github/workflows/android-release.yml`**

```yaml
name: android-release
# Builds, signs, checks and publishes the Android app: the APK and latest.json go to R2 (edura-app),
# served at https://get.<domain>/android/. Installed apps pick the update up at their next open.
# Web changes never need this: they reach the app with the normal website deploy (plan A2).
on:
  workflow_dispatch:
    inputs:
      version:
        description: Version X.Y.Z, higher than the live one
        required: true
      notes:
        description: One line for the release record
        required: true
      required_from:
        description: Make the update REQUIRED for versions older than this X.Y.Z (blank = keep the live rule)
        required: false

permissions:
  contents: write # the android-vX.Y.Z tag and release

concurrency:
  group: android-release
  cancel-in-progress: false

env:
  AWS_DEFAULT_REGION: auto # R2
  AWS_REQUEST_CHECKSUM_CALCULATION: when_required # R2 rejects the CLI's newer default checksums
  AWS_RESPONSE_CHECKSUM_VALIDATION: when_required

jobs:
  release:
    if: github.ref == 'refs/heads/main' && contains(fromJSON(vars.ANDROID_RELEASERS || '[]'), github.actor)
    runs-on: ubuntu-latest
    timeout-minutes: 30
    env:
      DOMAIN: ${{ vars.DOMAIN }}
      CERT: ${{ vars.ANDROID_CERT_SHA256 }}
      VERSION: ${{ inputs.version }}
      REQUIRED_FROM: ${{ inputs.required_from }}
      NOTES: ${{ inputs.notes }}
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7

      - name: Work out version numbers
        run: |
          code() {
            [[ "$1" =~ ^([0-9]+)\.([0-9]{1,3})\.([0-9]{1,3})$ ]] || { echo "::error::'$1' is not X.Y.Z" >&2; return 1; }
            echo $(( 10#${BASH_REMATCH[1]} * 1000000 + 10#${BASH_REMATCH[2]} * 1000 + 10#${BASH_REMATCH[3]} ))
          }
          test -n "$DOMAIN" || { echo "::error::repository variable DOMAIN is empty: Domain day comes first"; exit 1; }
          test -n "$CERT" || { echo "::error::repository variable ANDROID_CERT_SHA256 is empty"; exit 1; }
          base="https://get.$DOMAIN/android/"
          new=$(code "$VERSION")
          status=$(curl -sS -o live.json -w '%{http_code}' "${base}latest.json")
          case "$status" in
            200) last=$(jq -r .versionCode live.json); keep=$(jq -r '.minVersionCode // 0' live.json) ;;
            404) last=0; keep=0 ;; # first release
            *) echo "::error::could not read the live latest.json (HTTP $status)"; exit 1 ;;
          esac
          (( new > last )) || { echo "::error::$VERSION ($new) is not newer than the live release ($last)"; exit 1; }
          if [ -n "$REQUIRED_FROM" ]; then min=$(code "$REQUIRED_FROM"); else min=$keep; fi
          (( min <= new )) || { echo "::error::required_from is newer than this release"; exit 1; }
          { echo "CODE=$new"; echo "MIN=$min"; echo "BASE=$base"; } >> "$GITHUB_ENV"

      - uses: pnpm/action-setup@73e46992e05b19abd31f2f3c20e0e7370d762115 # v6
      - uses: actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1 # v7.1.0
        with:
          node-version: 24
          cache: pnpm
      - uses: actions/setup-java@<SHA of the current v5 tag> # v5
        with:
          distribution: temurin
          java-version: 21
      - uses: gradle/actions/wrapper-validation@<SHA of the current tag> # v5
      - run: pnpm install --frozen-lockfile --filter @edura/android

      - name: Prepare the Android project
        working-directory: frontend/android
        env:
          EDURA_SERVER_URL: https://${{ vars.DOMAIN }}
          EDURA_VERSION_NAME: ${{ inputs.version }}
        run: pnpm run sync

      - name: Test, build and sign
        working-directory: frontend/android/android
        env:
          EDURA_SERVER_URL: https://${{ vars.DOMAIN }}
          EDURA_VERSION_NAME: ${{ inputs.version }}
          EDURA_KEYSTORE_PASSWORD: ${{ secrets.ANDROID_KEYSTORE_PASSWORD }}
          KEYSTORE_B64: ${{ secrets.ANDROID_KEYSTORE_B64 }}
        run: |
          export EDURA_UPDATE_BASE="$BASE" EDURA_VERSION_CODE="$CODE" EDURA_KEYSTORE="$RUNNER_TEMP/edura.p12"
          trap 'rm -f "$EDURA_KEYSTORE"' EXIT
          base64 -d <<<"$KEYSTORE_B64" > "$EDURA_KEYSTORE"
          ./gradlew --no-daemon testReleaseUnitTest lintRelease assembleRelease

      - name: Check the APK
        run: |
          bt=$(ls -d "$ANDROID_HOME"/build-tools/* | sort -V | tail -1)
          apk=frontend/android/android/app/build/outputs/apk/release/app-release.apk
          "$bt/apksigner" verify --min-sdk-version 24 --print-certs "$apk" > signer.txt
          grep -qi "certificate SHA-256 digest: $CERT" signer.txt || { cat signer.txt; echo "::error::not signed with the Edura release key"; exit 1; }
          "$bt/aapt2" dump badging "$apk" > badging.txt
          grep -q "versionCode='$CODE'" badging.txt || { echo "::error::wrong versionCode"; exit 1; }
          if grep -q "application-debuggable" badging.txt; then echo "::error::debuggable release"; exit 1; fi
          "$bt/aapt2" dump permissions "$apk" | sed -n "s/^uses-permission: name='\([^']*\)'.*/\1/p" | sort > perms.txt
          diff -u frontend/android/expected-permissions.txt perms.txt || { echo "::error::permissions changed: review and update expected-permissions.txt"; exit 1; }
          mv "$apk" "edura-$VERSION.apk"
          { echo "SHA=$(sha256sum "edura-$VERSION.apk" | cut -d' ' -f1)"; echo "SIZE=$(stat -c%s "edura-$VERSION.apk")"; } >> "$GITHUB_ENV"

      - name: Publish to R2
        env:
          AWS_ACCESS_KEY_ID: ${{ secrets.APP_R2_ACCESS_KEY_ID }}
          AWS_SECRET_ACCESS_KEY: ${{ secrets.APP_R2_SECRET_ACCESS_KEY }}
          CF_ACCOUNT: ${{ secrets.CLOUDFLARE_ACC_ID }}
        run: |
          endpoint=https://$CF_ACCOUNT.r2.cloudflarestorage.com
          key=android/edura-$VERSION.apk
          if aws s3api head-object --endpoint-url "$endpoint" --bucket edura-app --key "$key" >/dev/null 2>&1; then
            echo "::error::$key already exists"; exit 1
          fi
          aws s3 cp --quiet --endpoint-url "$endpoint" "edura-$VERSION.apk" "s3://edura-app/$key" \
            --content-type application/vnd.android.package-archive --cache-control "public, max-age=31536000, immutable"
          jq -n --argjson code "$CODE" --arg name "$VERSION" --arg url "${BASE}edura-$VERSION.apk" --arg sha "$SHA" \
                --argjson size "$SIZE" --argjson min "$MIN" --arg notes "$NOTES" \
                '{versionCode:$code, versionName:$name, url:$url, sha256:$sha, size:$size, minVersionCode:$min, notes:$notes}' > latest.json
          # The pointer goes up last: no installed app ever sees a manifest whose APK is missing.
          aws s3 cp --quiet --endpoint-url "$endpoint" latest.json s3://edura-app/android/latest.json \
            --content-type application/json --cache-control "public, max-age=300"
          curl -fsSI "${BASE}edura-$VERSION.apk" > /dev/null || { echo "::error::APK not reachable at get.$DOMAIN"; exit 1; }

      - name: Record the release
        env:
          GH_TOKEN: ${{ github.token }}
        run: |
          gh release create "android-v$VERSION" "edura-$VERSION.apk" latest.json --target "$GITHUB_SHA" \
            --title "Android $VERSION" --notes "$NOTES (versionCode $CODE, required from $MIN, sha256 $SHA)"
```

- [ ] **Step 4: Check the YAML** as in Task 8 Step 2. Run `bash -n` on each `run:` block (copy into a scratch file). Expected: no errors.
- [ ] **Step 5: Commit:** `git commit -m "ci(android): signed release to R2 with signer, version and permission checks"`

---

## Phase 5: Distribution and docs

### Task 10: Download page

**Files:**
- Create: `frontend/web/app/download/page.tsx`
- Modify: `frontend/web/proxy.ts` (`PUBLIC`, `INFO`, `PAGES`), `frontend/web/app/site-menu.tsx`, `backend/src/modules/tenancy/http/signup.controller.ts` (`RESERVED`)

- [ ] **Step 1: Reserve the path.** Add `'download'` to `RESERVED` (signup.controller.ts) and to `PAGES` (proxy.ts). Add `download` to the `PUBLIC` regex and `'/download'` to `INFO`:

```ts
const PUBLIC = /^\/(login(\/[a-z-]+)?|signup|home|how-it-works|pricing|download)?$/;
const INFO = new Set(['/', '/home', '/how-it-works', '/pricing', '/download']);
```

- [ ] **Step 2: Run the tests that pin these lists.** Run `cd frontend/web && corepack pnpm exec vitest run`, then the backend signup/access tests: `cd backend && corepack pnpm exec vitest run src/modules/tenancy`. Expected: PASS. A sweep test that lists public pages needs the new entry, so add it there.
- [ ] **Step 3: The page.** Follow the layout of `app/pricing/page.tsx` (same site shell and classes). The data part is:

```tsx
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Get the Android app · Edura' };

/** Public: the release signing certificate (Task 0 step 3), so anyone can check a downloaded file. */
const CERT_SHA256 = '<fingerprint from Task 0 step 3>';

type Latest = { versionName: string; url: string; sha256: string; size: number };

async function latest(): Promise<Latest | null> {
  const site = process.env.SITE_URL; // already set in production (layout.tsx)
  if (!site) return null;
  const base = `https://get.${new URL(site).host}/android/`;
  try {
    const r = await fetch(`${base}latest.json`, { next: { revalidate: 300 } });
    if (!r.ok) return null;
    const j = (await r.json()) as Latest;
    return j.url.startsWith(base) ? j : null; // never link anywhere else
  } catch {
    return null;
  }
}
```

  The page shows:
  - **Download for Android** (`href={l.url}`), with the version and the size in MB.
  - Four install steps: open the file; if the phone asks, **Settings → Allow from this source**; **Install**; open Edura and sign in.
  - A small "Check the file" block with the SHA-256 and `CERT_SHA256`.
  - "Needs Android 7 or newer. iPhone: use this website in Safari."
  - When `latest()` returns null: "The Android app is coming soon."
- [ ] **Step 4: Menu link.** Add **Get the app** → `/download` in `site-menu.tsx`. Hide it inside the app: render it only when `!navigator.userAgent.includes('EduraAndroid/')`, checked after mount so server and client markup match.
- [ ] **Step 5: Check.** Signed out, `/download` renders. With `SITE_URL` unset locally, it says "coming soon". Signed in, `/download` still opens (INFO). No school can take the code `download`.
- [ ] **Step 6: Commit:** `git commit -m "feat(web): public Android download page"`

### Task 11: User guide, assistant and search

**Files:**
- Modify: `docs/user-guide/build.py`
- Regenerate (never hand-edit): `docs/user-guide/Edura-User-Guide.pdf`, `docs/user-guide/edura-user-guide.html`, `backend/src/modules/assistant/content/manual.ts`, `frontend/web/app/(app)/features.ts`

Check `git status` first. If any of the generated files has uncommitted changes from someone else, ask the owner before regenerating (CLAUDE.md).

- [ ] **Step 1: New entry**, appended at the **end** of the "Getting started" chapter, becoming 3.10. Nothing after it renumbers. No `GATE` entry is needed, because everyone may read it.

```python
    F("Edura app for Android", "Edura website &rarr; Get the app", "Everyone with an Android phone",
      "Edura as an app on your Android phone. It is the same Edura as the website, with the same sign-in, and it keeps itself up to date.",
      ["On your Android phone, open the Edura website and choose <b>Get the app</b>.",
       "Press <b>Download for Android</b>. When the download finishes, open the file.",
       "If your phone says it cannot install apps from this source, choose <b>Settings</b>, turn on <b>Allow from this source</b>, go back and press <b>Install</b>.",
       "Open <b>Edura</b> from your home screen and sign in as usual.",
       "The first time the app has an update, it may ask to <b>install unknown apps</b>: choose <b>Allow</b>. On Android 12 and newer, later updates then install by themselves while you are not using the app."],
      "Teachers, students and guardians open Edura in one tap. Downloads, printing and voice messages work just like on the website.",
      "Edura is not in the Play Store, so your phone may warn you about the file: only download it from the Edura website. If the app says <b>Edura can't be reached</b>, check your internet and press <b>Try again</b>. iPhone users keep using the website in Safari."),
```

- [ ] **Step 2: Tables.** Add a good-to-know row: "Android app: Android 7 or newer, with Android System WebView kept up to date from the Play Store. There is no iPhone app; the website works in Safari." Add a FAQ row: "Is the Android app safe to install? Yes, when it comes from the Edura website. Its file fingerprint is shown on the download page."
- [ ] **Step 3: Link.** Add `"Edura app for Android": "/download",` to `LINKS`.
- [ ] **Step 4: Rebuild and regenerate.** Run `python3 docs/user-guide/build.py`, then `python3 docs/user-guide/export-assistant.py`. Expected: the feature count is up by one, every feature is located in the PDF, and the scripts exit 0. Open page 3.10 in the PDF and check it.
- [ ] **Step 5: Commit:** `git commit -m "docs(guide): Edura app for Android"`

---

## Phase 6: Proof and launch

### Task 12: Device and security checks

Use emulators with API 24 (stock image, old WebView), 28, 30, 33 and 36 (Play images), plus **one real low-end phone** (2–3 GB RAM, the kind common in Pakistan). Write the result of every line into the PR description.

**Before Domain day** use test APKs (Task 8). **After it**, publish internal releases 0.9.x to a test path first: run the release steps by hand with `EDURA_UPDATE_BASE=https://get.<domain>/android-test/` and keys `android-test/*`, so production `android/latest.json` is untouched.

- [ ] 1. **Install** from `/download` in Chrome: the unknown-sources prompt, install, open, then sign in through all four doors. The app stays signed in after a restart (within the 24 h session).
- [ ] 2. **Layout**: every role's main screens; nothing under the status or navigation bar (Android 15+ edge-to-edge); the keyboard never covers the login fields or the chat composer.
- [ ] 3. **Back button**: page by page, then the app goes to the background.
- [ ] 4. **Edura's own errors**: `/no-such-page` shows not-found; a student opening an admin page sees Edura's forbidden page; the 429 page shows. None shows the offline page.
- [ ] 5. **Server off**: power off (or stop the tunnel) and the offline page appears; power on, then **Try again** opens Edura still signed in. The stock API-24 image (old WebView) shows the offline page telling the user to update WebView.
- [ ] 6. **Downloads**: recovery-codes PDF, import template, new-passwords CSV, broadsheet CSV, chat PDF and image. Each one lands in the chosen folder and opens.
- [ ] 7. **Print**: certificate and people list go to Android print and Save as PDF.
- [ ] 8. **Voice**: record, send and play. Denying the microphone does not crash the app.
- [ ] 9. **Uploads**: chat photo from the gallery, a document, and a 20 MB Play & Learn PDF.
- [ ] 10. **External links and ads**: they open in Chrome, never inside the app. Check Adsterra's publisher terms for in-app WebView traffic; if it is not allowed, hide ads when the UA has `EduraAndroid/` (A6.7).
- [ ] 11. **Rahbar**: answers stream in as on the website.
- [ ] 12. **Privacy**: the Recents thumbnail is blank on Android 13+. `chrome://inspect` on a computer does **not** list the release app. `curl -sI` with a session cookie on a signed-in page shows `Cache-Control` containing `no-store`. Security → sessions shows the device as Android (UA).
- [ ] 13. **MITM**: install a user CA plus a proxy (mitmproxy) on a test phone. The release app shows the offline page and loads nothing through the proxy. The debug build does load (expected).
- [ ] 14. **Updates** (against `android-test/`):
  - a. Android 12+ on Wi-Fi with "Install unknown apps" allowed: publish 0.9.1, open the app (first open checks at once), send it to the background, wait a minute and reopen. Settings → Apps → Edura shows 0.9.1.
  - b. Android 9 and 11: an "Update ready" dialog, **Install**, Android's confirmation, done. **Later** is not asked again for that version.
  - c. A required update (`required_from` = the new version): a dialog that cannot be dismissed comes back after cancelling Android's confirmation.
  - d. Metered network (emulator setting): an optional update is not downloaded, but a required one is.
  - e. Tampering: a `latest.json` with a wrong `sha256`, then one with a `url` on another host, then one pointing at an APK signed with a different key. Each produces no dialog, no block and no install; logcat shows `EduraUpdate` refusals.
  - f. Android 7 (API 24): the update installs after the system's unknown-sources confirmation.
- [ ] 15. **Static scan**: run MobSF (free) once on the 0.9.x release APK with `docker run --rm -p 8000:8000 opensecurity/mobile-security-framework-mobsf`. Fix every high finding or write down why it does not apply.

### Task 13: First release and Google registration

- [ ] **Step 1:** Merge (by the owner), deploy the website (download page, microphone fix), then run **android-release** with version `1.0.0`, notes "First release", and `required_from` left blank.
- [ ] **Step 2: Check.** `curl -s https://get.<domain>/android/latest.json` shows 1.0.0. `/download` offers it. A fresh install on the real phone works.
- [ ] **Step 3: Android Developer Console** (full account, $25): register the package name and the release-certificate SHA-256. For an existing package name, the console asks for a small APK signed with the release key. Build it on the laptop from the offline keystore copy, following the console's instructions, then delete the plain keystore again. **Deadline: before Google's 2027 worldwide enforcement.** Check the developer-verification page each month for Pakistan's date.
- [ ] **Step 4:** If Play Protect warns about or blocks the APK on test phones, submit it through Google's Play Protect appeal form. Verification (Step 3) normally ends these warnings.

---

## Phase 7: App lock (version 1.1)

### Task 14: Optional fingerprint/PIN lock

**Design:**
- **Setting.** Security page → **App lock** switch. It is shown only inside the app (`navigator.userAgent.includes('EduraAndroid/')` and `window.EduraNative` present). The page asks the native side for the current state with `{t:'lockState'}`; the reply comes back on `EduraNative.onmessage` as `{"lock":true|false,"possible":true|false}`. It changes the state with `{t:'lock', on}`.
- **Storage and timing.** Native code stores the choice in SharedPreferences, since the choice itself is not a secret. On resume after **2 minutes** in the background, it covers the WebView with an opaque view, then asks for `BiometricPrompt` with `BIOMETRIC_STRONG | DEVICE_CREDENTIAL` (API 30+). API 28–29 use `setDeviceCredentialAllowed(true)`, and API 24–27 use `KeyguardManager.createConfirmDeviceCredentialIntent`.
- **Outcomes.** Success removes the cover. Cancel sends the app to the background.
- **No screen lock.** If the phone has no screen lock (`KeyguardManager.isDeviceSecure()` is false), `possible` is false and the page says "Set a screen lock on your phone first".
- **What it is.** The lock guards a shared phone (a family phone a student uses). It is not a server control, which is why a page script may switch it. A script able to do that could already act as the signed-in user anyway.

**Files:**
- Create: `AppLock.java`
- Modify: `NativeBridge.java` (two message types), `EduraShell.java` (resume/stop hooks), `app/build.gradle` (`implementation "androidx.biometric:biometric:<current stable>"`), the web Security page (one switch component), and `docs/user-guide/build.py` (an "App lock" step under 3.10, plus a mention in the Security chapter), then regenerate as in Task 11.

- [ ] **Step 1:** Pure rule plus test: `AppLock.due(long backgroundedAtMs, long nowMs, boolean enabled)` returns `enabled && backgroundedAtMs > 0 && nowMs - backgroundedAtMs >= 120_000`. JVM test: disabled → false; 119 s → false; 120 s → true; never backgrounded → false.
- [ ] **Step 2:** Implement the cover view, the prompt and the bridge messages above. The device check covers: on/off from the Security page; a lock after 2 min; a cancel sending the app to the background; a phone with no screen lock showing the message.
- [ ] **Step 3:** Guide plus regeneration (Task 11 steps 4–5), release `1.1.0`.

---

## Later (designed, not scheduled)

- **Push notifications (FCM, free).**
  - Firebase project; `google-services.json` in the app. Its API key is not a secret, but restrict it to the package and certificate.
  - The FCM service-account key lives in Parameter Store as `/edura/fcm-service-account`.
  - New tenant table `push_devices` (user, token, created_at) with RLS and an inventory entry. A token is deleted at sign-out and when FCM reports it as invalid.
  - **Data-only messages with no personal content** ("You have a new message in Edura"); the app fetches details after the user taps.
  - The `POST_NOTIFICATIONS` runtime prompt on Android 13+.
  - Triggers: a new direct message, an announcement, published results, fee due.
  - Phones without Google services (newer Huawei) get no push.
  - This is a new feature for the website as well, so plan it on its own.
- **Live Meetings with the screen off.** A foreground service of type `microphone`, so Android does not cut the call when the app is in the background.
- **App Links.** Once Edura sends emails, `/.well-known/assetlinks.json` with the release certificate lets email links open in the app. `proxy.ts`'s matcher already skips paths with a file extension.
- **iOS.** `npx cap add ios` reuses all of this except the updater. It needs an Apple Developer account ($99/year) and the App Store or TestFlight, because iPhones cannot install apps from files. Until then, iPhone users use the website.
- **Play Store.** Upload the **same key** through Play App Signing ("use existing key"), so sideloaded users can switch to the Play version. Disable the self-updater when the installer is Play (`getInstallSourceInfo(...).getInstallingPackageName()` equals `com.android.vending`); Play forbids self-updating.

---

## Runbook

| Situation | What to do |
|---|---|
| A website change (screens, features, fixes) | Deploy the website as usual. **No APK.** Every app has it at its next page load. |
| A native change (Java, manifest, permissions, Capacitor, icon) | Merge to main, then Actions → **android-release** → version X.Y.Z plus notes. Apps install it within 6 h of their next open (Wi-Fi for optional updates). |
| The web needs the new shell (a new bridge message) | Release the shell first with `required_from` = that version, then deploy the web change. Web code checks `navigator.userAgent` for `EduraAndroid/X.Y.Z` before using a new message. |
| A bad release | Android cannot downgrade. Build the last good commit as a **higher** version (1.3.0 bad → 1.3.1 from the 1.2.x code) and release it, required if needed. Most incidents are fixed faster with a web deploy. |
| Which versions are in use | `select substring(user_agent from 'EduraAndroid/([0-9.]+)') as version, count(*) from sessions where created_at > now() - interval '7 days' group by 1 order by 2 desc;` |
| The keystore is lost | Restore it from the `.age` copy (password manager or USB) with the owner's offline age key. If all three copies are gone, no installed app can be updated. Ship a new package name and have users uninstall and reinstall. Prevention: check the backups twice a year. |
| The keystore leaked | Rotate: run `apksigner rotate` to make a lineage to a new key, sign the next release with the new key plus the lineage (v3), update `ANDROID_KEYSTORE_*`, `ANDROID_CERT_SHA256`, the Developer Console and the download page's fingerprint. |
| Every December | Upgrade Capacitor to the new major (it raises targetSdk; silent updates depend on a recent target), run Task 12 checks 1–14 on the newest Android, release. |
| Every 90 days | Rotate `APP_R2_*` with the other R2 tokens (`infra-architecture.md`). |

---

## Self-review

- **Spec coverage:**

  | Requirement | Where |
  |---|---|
  | Android app | Tasks 1–3 |
  | Updates reach phones | A2, Tasks 5, 6, 9 |
  | Pipeline | Tasks 7–9 |
  | APKs installable on any Android 7+ phone | Tasks 9, 10, 12, 13 |
  | Encryption and security | A5, Tasks 2, 3, 6, 9, 12, 14 |
  | Low or zero cost | A7 ($25 once, the rest $0) |
  | No Play Store / App Store | A1, A4, Later |
  | Planning only | nothing is built yet |

- **Placeholders left on purpose:**
  - Values that exist only after owner steps: the applicationId, the certificate fingerprint, the domain.
  - Action SHAs, which must be looked up at implementation time with the command in Global Constraints.
  - Each is named with the step that produces it.
- **Name consistency:** these names match across tasks:
  - `UpdatePolicy.parse/decide/mayDownload/acceptApk` and `WebRules.serverDown/sameOrigin/safeFileName`
  - `Io.copy(in, out, max)`
  - `BuildConfig.SERVER_ORIGIN` / `UPDATE_BASE`
  - prefs `updates`: `lastQuietCheck` / `laterFor` / `needsTap`
  - the messages `print` / `saveData` / `saveUrl` (`lock` / `lockState` in 1.1)
- **Review Focus:** all five lines have a test or a numbered device check in their owning task.

---

## Implementation notes (built 2026-12-05, branch feat/android-app)

Where the build differs from the text above:

- **Android 8 (API 26) is the floor, not Android 7.** The Capacitor 9 template sets minSdk 26 and compileSdk/targetSdk 37. The download page, the guide and `apksigner --min-sdk-version` say Android 8; the API-24 emulator checks in Task 12 move to API 26.
- **The Capacitor 9 CLI needs Node 24** (CI already uses 24) and TypeScript (devDependency) to read `capacitor.config.ts`.
- **`server.cleartext` is always false.** With it on, `cap sync` writes a cleartext-everywhere `network_security_config.xml`. Debug builds reach `http://localhost` through `src/debug/res/xml/network_security_config.xml` only.
- **`EDURA_UPDATE_BASE` also accepts `https://get.<domain>/android-test/`**, the internal test path Task 12 uses.
- **applicationId guard.** `app/build.gradle` keeps `appId = 'app.edura.android'` until Domain day and refuses a signed build while it is unchanged.
- **Releases also run by themselves.** `android-release.yml` runs on a merge to `main` that changes `frontend/android/**`, as the next patch version with the commit's first line as notes. The manual run still picks the version or `required_from`. The job is skipped (not failed) while `DOMAIN` is unset. A standing rule in `CLAUDE.md` ("Keep the Android app in step") tells future changes when the shell must change.
- **"Get the app" is hidden inside the app on the server**, from the request's user agent, instead of after mount.
- **The download page's certificate line** stays hidden until `CERT_SHA256` is filled in (Task 0 step 3).
- **App lock (Task 14)** uses `BIOMETRIC_STRONG | DEVICE_CREDENTIAL` on Android 11+ and `BIOMETRIC_WEAK | DEVICE_CREDENTIAL` on 8–10 (androidx.biometric 1.4.0 handles the screen-lock fallback itself). The time the app went to the background is kept in SharedPreferences, so closing the app does not skip the lock. The Security page shows the switch only when the app answers `{t:'lockState'}`, so the website and 1.0.x apps never show it.
- **`expected-permissions.txt`** also lists `USE_BIOMETRIC` and `USE_FINGERPRINT` (androidx.biometric, for the app lock). Its `…DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION` line carries the applicationId, so it changes with `appId` on Domain day.
- **Icon and splash** are Edura's cap (from `frontend/web/app/icon.svg`) as a vector adaptive icon on `#298559`; Capacitor's default PNGs are gone (every supported phone, Android 8+, uses adaptive icons).
- **Gradle wrapper** uses the `-bin` distribution instead of `-all` (smaller download in CI; sources are only for IDEs).
- **Correction to A5 ("the only native entry point is EduraNative").** Capacitor itself opens `androidBridge` (its plugin channel, allowed for `server.url`) and the `CapacitorHttpAndroidInterface` / `CapacitorCookiesAndroidInterface` JavaScript interfaces. `EduraShell.load()` now removes all three, so the claim holds. Device check: the site works and `window.androidBridge` is undefined.
- **Updater timing (review fixes).** A background install waits until the app has been away 10 minutes, and never runs while the app's own "Save to" or print screen is open. A refused APK is remembered by `versionCode:sha256` and never downloaded twice. After a failed check the next one waits at least an hour (`UpdatePolicy.checkDue`).
- **App lock (review fix).** Only the user's own cancel sends the app to the background. After any other error the cover stays and a tap tries again; if the phone no longer has a screen lock, the cover is removed.
- **Attendance (PR #72) in the app.** Staff face check-in and the students' presence ping use the camera and location while Edura is open. The app therefore asks for `CAMERA`, `ACCESS_COARSE_LOCATION` and `ACCESS_FINE_LOCATION` at first use (no background location), and WebView geolocation stays on. This replaces A5's "geolocation is off" and Task 2's "no camera or location permission". The site's `Permissions-Policy` (`camera=(self), microphone=(self), geolocation=(self)`) keeps all three to Edura's own pages, so ad frames cannot use them. `expected-permissions.txt` is sorted with `LC_ALL=C`, as the release workflow sorts.
