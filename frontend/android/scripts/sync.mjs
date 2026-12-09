// Checks the address the app opens and writes the offline page with it. `pnpm run sync` then copies
// everything into the Android project (cap sync). EDURA_SERVER_URL: https://<domain> for real
// builds; http://localhost:3000 (default) for a debug build on a phone after `adb reverse tcp:3000 tcp:3000`.
import { readFileSync, writeFileSync } from 'node:fs';

const raw = process.env.EDURA_SERVER_URL ?? 'http://localhost:3000';
if (!/^https:\/\/[a-z0-9.-]+$/.test(raw) && raw !== 'http://localhost:3000') {
  throw new Error(`EDURA_SERVER_URL must be https://<host> with no path or slash (got "${raw}")`);
}
const page = readFileSync(new URL('../www/offline.template.html', import.meta.url), 'utf8');
writeFileSync(
  new URL('../www/offline.html', import.meta.url),
  page.replaceAll('__EDURA_URL__', `${raw}/`),
);
