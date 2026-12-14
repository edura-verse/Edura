import { existsSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/**
 * Loads every `modules/<name>/register.(ts|js)` plus the platform's own registrations, so approval
 * kinds and job handlers are registered in BOTH the API and the worker without a central list.
 *
 * A module that owns an approval kind or a job handler adds `modules/<name>/register.ts`:
 *
 *   import { registerApprovalKind } from '../../platform/approvals/registry.js';
 *   import { registerJobHandler } from '../../platform/jobs/registry.js';
 *   registerApprovalKind({ ... });
 *   registerJobHandler('mymodule.thing', async (ctx) => { ... });
 *
 * Nothing else needs editing. Call once at boot (createApp and worker.ts do). Safe to call twice.
 */
const HERE = dirname(fileURLToPath(import.meta.url));
const MODULES = join(HERE, '..', 'modules');
let loadedDefault: Promise<string[]> | undefined;

/** `modulesDir` is for tests; the app and the worker call it with no argument. Returns the files loaded. */
export function loadRegistrations(modulesDir?: string): Promise<string[]> {
  if (modulesDir) return load(modulesDir);
  loadedDefault ??= load(MODULES);
  return loadedDefault;
}

const find = (base: string) => ['.js', '.ts'].map((e) => base + e).find(existsSync);

async function load(modulesDir: string): Promise<string[]> {
  const files: string[] = [];
  // The platform's own registrations first (the escalation job and, in tests or e2e only, the demo kind).
  const own = find(join(HERE, 'approvals', 'register'));
  if (own) files.push(own);
  if (existsSync(modulesDir))
    for (const m of readdirSync(modulesDir, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name),
    )) {
      const p = m.isDirectory() && find(join(modulesDir, m.name, 'register'));
      if (p) files.push(p);
    }
  // A plain path (not a file:// URL) so a test runner's own module graph, not Node's, loads it: the
  // registries must be the same instances the caller imported.
  for (const f of files) await import(process.platform === 'win32' ? pathToFileURL(f).href : f);
  return files;
}
