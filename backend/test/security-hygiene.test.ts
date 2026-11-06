import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = new URL('../..', import.meta.url).pathname;
const web = join(root, 'frontend', 'web');

function files(dir: string, ok: (f: string) => boolean): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    if (['node_modules', '.next', 'dist', 'coverage'].includes(name)) return [];
    const p = join(dir, name);
    return statSync(p).isDirectory() ? files(p, ok) : ok(p) ? [p] : [];
  });
}
const isSource = (f: string) => /\.(ts|tsx|js|jsx|mjs|json|css|html)$/.test(f);

describe('secrets hygiene', () => {
  it('.env files are git-ignored and never tracked (only .env.example)', () => {
    expect(readFileSync(join(root, '.gitignore'), 'utf8')).toMatch(/^\.env$/m);
    let tracked: string[] = [];
    try {
      tracked = execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' }).split('\n');
    } catch {
      return; // not a git checkout (e.g. exported tarball): nothing to verify
    }
    const envFiles = tracked.filter(
      (f) => /(^|\/)\.env(\..*)?$/.test(f) && !f.endsWith('.env.example'),
    );
    expect(envFiles).toEqual([]);
  });

  it('.env.example contains only the known fake local values, never a real-looking secret', () => {
    const example = readFileSync(join(root, '.env.example'), 'utf8');
    const value = (k: string) => example.match(new RegExp(`^${k}=(.*)$`, 'm'))?.[1];
    expect(value('APP_ENCRYPTION_KEY')).toBe('ZGV2LW9ubHktZmFrZS1rZXktMzItYnl0ZXMtbG5nISE=');
    for (const k of ['DATABASE_URL', 'MIGRATOR_DATABASE_URL', 'PLATFORM_DATABASE_URL']) {
      expect(value(k), k).toMatch(/_dev@localhost:/);
    }
    expect(example).not.toMatch(
      /(sk_live|AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY-----)/,
    );
  });

  it('the frontend contains no secrets, keys, or backend credentials', () => {
    const offenders: string[] = [];
    for (const f of files(web, isSource)) {
      const text = readFileSync(f, 'utf8');
      const rel = relative(root, f);
      if (/NEXT_PUBLIC_\w*(KEY|SECRET|TOKEN|PASSWORD|PRIVATE|CREDENTIAL)/i.test(text))
        offenders.push(`${rel}: secret-looking NEXT_PUBLIC_ variable`);
      if (
        /(APP_ENCRYPTION_KEY|DATABASE_URL|MIGRATOR_|PLATFORM_DATABASE|SESSION_COOKIE_NAME)/.test(
          text,
        )
      )
        offenders.push(`${rel}: references a backend secret`);
      if (
        /(sk_live|AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY-----)/.test(
          text,
        )
      )
        offenders.push(`${rel}: key-looking literal`);
    }
    expect(offenders).toEqual([]);
  });

  it('the frontend only reads an allow-listed set of environment variables', () => {
    const allowed = new Set(['NODE_ENV', 'API_ORIGIN']);
    const used = new Set<string>();
    for (const f of files(web, (p) => /\.(ts|tsx|mjs|js)$/.test(p))) {
      for (const m of readFileSync(f, 'utf8').matchAll(/process\.env\.([A-Z0-9_]+)/g))
        used.add(m[1] as string);
    }
    expect([...used].filter((v) => !allowed.has(v))).toEqual([]);
  });

  it('API_ORIGIN is server-side only (never NEXT_PUBLIC_ and never in a client component)', () => {
    for (const f of files(web, (p) => /\.(ts|tsx)$/.test(p))) {
      const text = readFileSync(f, 'utf8');
      if (/^['"]use client['"]/m.test(text)) {
        expect(text, `${relative(root, f)} is a client component`).not.toMatch(/process\.env\./);
      }
    }
  });
});

describe('login is checked on the server for every page', () => {
  // Adding a public page is a security decision: it must be listed here deliberately.
  // Public marketing pages never show private data; they use getSession() only to vary the header.
  const PUBLIC_PAGES = ['page.tsx', 'signup/page.tsx']; // relative to frontend/web/app

  it('every page calls requireSession(), except the listed public pages and the sign-in pages', () => {
    const pages = files(join(web, 'app'), (p) => /\/page\.(tsx|ts)$/.test(p));
    expect(pages.length).toBeGreaterThanOrEqual(2);
    for (const page of pages) {
      const text = readFileSync(page, 'utf8');
      const rel = relative(root, page);
      const inApp = relative(join(web, 'app'), page);
      if (/(^|\/)login\//.test(inApp)) {
        // Sign-in pages: signed-in users are redirected away from them.
        expect(text, rel).toMatch(/getSession\(\)/);
      } else if (PUBLIC_PAGES.includes(inApp)) {
        expect(text, `${rel} is public and must not require a session`).not.toMatch(
          /requireSession\(\)/,
        );
      } else {
        expect(
          text,
          `${rel} must call requireSession() (layouts do not re-run on navigation)`,
        ).toMatch(/await (requireSession|requirePermission)\(/);
      }
      expect(text, `${rel} must be a server component`).not.toMatch(/^['"]use client['"]/m);
    }
  });
});
