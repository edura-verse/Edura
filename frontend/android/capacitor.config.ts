import type { CapacitorConfig } from '@capacitor/cli';

// Both come from the environment, already checked by scripts/sync.mjs.
const url = process.env.EDURA_SERVER_URL ?? 'http://localhost:3000';
const version = process.env.EDURA_VERSION_NAME ?? '0.0.0-dev';

const config: CapacitorConfig = {
  appId: 'app.edura.android', // build.gradle's applicationId is what counts (plan Task 0 step 2)
  appName: 'Edura',
  webDir: 'www',
  server: {
    // The app is the live website: every web deploy reaches every phone at once (plan A1).
    url,
    // Never true: Capacitor would write a cleartext-everywhere network_security_config.xml. Debug builds
    // reach http://localhost through their own src/debug network_security_config.xml instead.
    cleartext: false,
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
