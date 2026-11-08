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
  it('no .env file of any kind is tracked, .env.example included (owner decision 2026-11-06)', () => {
    const ignore = readFileSync(join(root, '.gitignore'), 'utf8');
    expect(ignore).toMatch(/^\.env$/m);
    expect(ignore).toMatch(/^\.env\.\*$/m);
    expect(ignore).not.toMatch(/^!\.env/m);
    let tracked: string[] = [];
    try {
      tracked = execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' }).split('\n');
    } catch {
      return; // not a git checkout (e.g. exported tarball): nothing to verify
    }
    expect(tracked.filter((f) => /(^|\/)\.env(\..*)?$/.test(f))).toEqual([]);
  });

  it('docker-compose.yml takes every password and key from .env, never a literal', () => {
    const compose = readFileSync(join(root, 'docker-compose.yml'), 'utf8');
    for (const line of compose.split('\n').filter((l) => /PASSWORD|_KEY|DATABASE_URL/.test(l)))
      expect(line, line.trim()).toMatch(/\$\{[A-Z_]+:\?/);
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
    // CLIENT_IP_HEADER names a request header (lib/client-ip.ts, server-side); it holds no secret.
    const allowed = new Set(['NODE_ENV', 'API_ORIGIN', 'CLIENT_IP_HEADER']);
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
  const PUBLIC_PAGES = ['page.tsx', 'home/page.tsx', 'how-it-works/page.tsx', 'signup/page.tsx']; // relative to frontend/web/app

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

describe('campus scope', () => {
  it('ALL_CAMPUSES (organization-wide scope) is used only in the pinned trusted places', () => {
    const ALLOWED = new Set([
      'src/platform/db/db.ts',
      'src/platform/authz/actor.ts',
      'src/modules/me/http/me.controller.ts',
      'src/modules/identity/http/auth.controller.ts',
      'src/modules/identity/application/auth.service.ts',
      'src/modules/identity/application/mfa.service.ts',
      'src/modules/tenancy/application/tenancy.service.ts',
      // Campus management (campuses:manage) and the shared template roles are organization-level.
      'src/modules/tenancy/application/campuses.service.ts',
    ]);
    const hits = execFileSync('grep', ['-rl', 'ALL_CAMPUSES', 'src', '--include=*.ts'], {
      cwd: join(root, 'backend'),
    })
      .toString()
      .trim()
      .split('\n')
      .filter((f) => !f.endsWith('.test.ts'));
    expect(hits.length).toBeGreaterThan(0);
    for (const f of hits) expect(ALLOWED, `${f} uses ALL_CAMPUSES`).toContain(f);
  });
});
