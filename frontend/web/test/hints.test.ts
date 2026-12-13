import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { placeTip } from '../app/(app)/hint-layer';
import { HINTS } from '../lib/hints';

/**
 * Button hints (lib/hints.ts) stay complete and in step on the web and in the Flutter app.
 * After changing lib/hints.ts, regenerate the app's copy:
 *   UPDATE_HINTS=1 corepack pnpm --filter web exec vitest run test/hints.test.ts
 */
const WEB = join(__dirname, '..');
const MOBILE = join(WEB, '..', 'mobile');
const DART = join(MOBILE, 'lib', 'core', 'hints.dart');

/** Areas where every button must carry a hint. Each rollout stage adds its areas here. */
const COVERED_WEB = [
  'app/(app)/academics/attendance',
  'app/(app)/attendance',
  'app/(app)/attendance-prompt.tsx',
  'app/(app)/dashboard',
  'app/(app)/fees',
  'app/(app)/finance/collect',
  'app/(app)/modal-button.tsx',
  'app/(app)/people/staff-attendance',
  'app/(app)/students',
];
const COVERED_MOBILE = [
  'lib/features/attendance',
  'lib/features/dashboard',
  'lib/features/fees',
  'lib/features/students',
];

type Id = keyof typeof HINTS;
const ids = Object.keys(HINTS) as Id[];
const dartName = (id: string) =>
  id
    .split(/[._]/)
    .map((w, i) => (i === 0 ? w : w[0]?.toUpperCase() + w.slice(1)))
    .join('');
const dartString = (s: string) =>
  `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\$/g, '\\$')}'`;

function dartFile() {
  const lines = ids.map((id) => {
    const h = HINTS[id] as { text: string; info?: true };
    // Laid out the way `dart format` (page width 110) leaves it, so formatting never changes it.
    const one = `  static const ${dartName(id)} = ${dartString(h.text)};`;
    const decl =
      one.length <= 110 ? one : `  static const ${dartName(id)} =\n      ${dartString(h.text)};`;
    return `  /// ${id}${h.info ? ' (with ⓘ)' : ''}\n${decl}`;
  });
  return `// GENERATED from frontend/web/lib/hints.ts by frontend/web/test/hints.test.ts. Do not edit by hand:
// change the web file, then run UPDATE_HINTS=1 corepack pnpm --filter web exec vitest run test/hints.test.ts

/// What each button does: shown on a long press (Tooltip) and by the ⓘ (InfoHint).
class Hints {
  Hints._();

${lines.join('\n\n')}
}
`;
}

const files = (root: string, ext: string, paths: string[]): string[] =>
  paths.flatMap((p) => {
    const full = join(root, p);
    if (statSync(full).isFile()) return [full];
    return readdirSync(full, { recursive: true })
      .map((f) => join(full, String(f)))
      .filter((f) => f.endsWith(ext) && statSync(f).isFile());
  });
const read = (f: string) => readFileSync(f, 'utf8');

/** The JSX opening tag starting at `i`, up to its closing `>` (braces skipped). */
function tagAt(src: string, i: number) {
  let depth = 0;
  for (let j = i + 1; j < src.length; j++) {
    const c = src[j];
    if (c === '{') depth++;
    else if (c === '}') depth--;
    else if (c === '>' && depth === 0) return src.slice(i, j + 1);
  }
  return src.slice(i);
}
/** A Dart call's text from its opening parenthesis to the matching one. */
function callAt(src: string, open: number) {
  let depth = 0;
  for (let j = open; j < src.length; j++) {
    if (src[j] === '(') depth++;
    else if (src[j] === ')' && --depth === 0) return src.slice(open, j + 1);
  }
  return src.slice(open);
}
const line = (src: string, i: number) => src.slice(0, i).split('\n').length;

describe('button hints', () => {
  it('the Flutter copy matches lib/hints.ts', () => {
    if (process.env.UPDATE_HINTS) writeFileSync(DART, dartFile());
    expect(read(DART), 'run with UPDATE_HINTS=1 to regenerate hints.dart').toBe(dartFile());
  });

  const webSrc = files(WEB, '.tsx', ['app'])
    .concat(files(WEB, '.ts', ['app', 'lib']).filter((f) => !f.endsWith('lib/hints.ts')))
    .map(read)
    .join('\n');
  const mobileSrc = files(MOBILE, '.dart', ['lib'])
    .filter((f) => f !== DART)
    .map(read)
    .join('\n');
  const usedOnWeb = (id: string) => {
    if (webSrc.includes(`'${id}'`) || webSrc.includes(`"${id}"`)) return true;
    // A hint chosen by a template: `attendance.mark.${value}` uses every attendance.mark.* hint.
    return [...webSrc.matchAll(/`([a-z_.]+\.)\$\{/g)].some((m) => id.startsWith(m[1] as string));
  };
  const usedOnMobile = (id: string) => mobileSrc.includes(`Hints.${dartName(id)}`);

  it('every hint is used on the web or in the app', () => {
    expect(ids.filter((id) => !usedOnWeb(id) && !usedOnMobile(id))).toEqual([]);
  });

  it('hints marked info have their ⓘ wherever they are used', () => {
    const info = ids.filter((id) => (HINTS[id] as { info?: true }).info);
    const missing = info.flatMap((id) => [
      ...(usedOnWeb(id) && !webSrc.includes(`<InfoHint id="${id}"`) ? [`web ${id}`] : []),
      ...(usedOnMobile(id) && !mobileSrc.includes(`InfoHint(Hints.${dartName(id)}`)
        ? [`app ${id}`]
        : []),
    ]);
    expect(missing).toEqual([]);
  });

  it('every button in a covered web area has a hint', () => {
    const bare: string[] = [];
    for (const f of files(WEB, '.tsx', COVERED_WEB)) {
      const src = read(f);
      for (const m of src.matchAll(/<(button|Link|a|ModalButton|DataForm|ActionButton)[\s>]/g)) {
        const tag = tagAt(src, m.index ?? 0);
        const isButton =
          m[1] === 'button' ||
          ['ModalButton', 'DataForm', 'ActionButton'].includes(m[1] as string) ||
          /className=(?:"[^"]*\bbtn\b[^"]*"|\{[^}]*\bbtn\b[^}]*\})/.test(tag);
        if (isButton && !/hintProps\(|hintAttrs\(|\bhint=/.test(tag))
          bare.push(`${relative(WEB, f)}:${line(src, m.index ?? 0)} <${m[1]}>`);
      }
    }
    expect(bare).toEqual([]);
  });

  it('every button in a covered area of the app has a hint', () => {
    const bare: string[] = [];
    for (const f of files(MOBILE, '.dart', COVERED_MOBILE)) {
      const src = read(f);
      const re =
        /\b(FilledButton|OutlinedButton|TextButton|ElevatedButton|IconButton)(\.icon|\.tonal|\.tonalIcon|\.filled|\.outlined)?\(/g;
      for (const m of src.matchAll(re)) {
        const at = m.index ?? 0;
        const before = src.slice(Math.max(0, at - 160), at);
        const args = callAt(src, at + m[0].length - 1);
        // `hint` is a widget's field that its callers fill from Hints (role_homes.dart actions).
        const wrapped = /Tooltip\(\s*message:\s*(?:Hints\.\w+|hint),\s*child:\s*$/.test(before);
        const own = m[1] === 'IconButton' && /tooltip:\s*Hints\.\w+/.test(args);
        if (!wrapped && !own) bare.push(`${relative(MOBILE, f)}:${line(src, at)} ${m[0]}`);
      }
    }
    expect(bare).toEqual([]);
  });
});

describe('hint bubble placement', () => {
  it('sits above the button, centred', () => {
    expect(placeTip({ left: 400, right: 500, top: 300, bottom: 340 }, 1200)).toEqual({
      x: 450,
      y: 292,
      below: false,
    });
  });
  it('goes below near the top of the screen and stays on screen at the edges', () => {
    expect(placeTip({ left: 0, right: 40, top: 10, bottom: 50 }, 1200)).toEqual({
      x: 148,
      y: 58,
      below: true,
    });
    expect(placeTip({ left: 1180, right: 1200, top: 300, bottom: 330 }, 1200).x).toBe(1052);
  });
});
