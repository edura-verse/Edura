// Rahbar accuracy on the held-out questions in accuracy.cases.ts.
// Run alone with the report: pnpm vitest run src/modules/assistant/accuracy.test.ts
import { describe, expect, it } from 'vitest';
import { CASES, type Tag } from './accuracy.cases.js';
import { GUIDES } from './content/guides.js';
import { INTENTS } from './content/intents.js';
import { MANUAL } from './content/manual.js';
import { type Understood, understand } from './engine.js';
import { normalize } from './text.js';

const label = (u: Understood) =>
  u.kind === 'intent'
    ? u.intent
    : u.kind === 'guide'
      ? u.guideId
      : u.kind === 'manual'
        ? u.manualId
        : u.kind;

// ponytail: ratchet. Raise to the new score whenever accuracy improves; never lower it.
const FLOOR = 37; // 2026-11-23 baseline on 1000 questions, letter-matching engine (37.4%)

describe('Rahbar accuracy (held-out questions)', () => {
  it('no test question is also a training phrase', () => {
    const trained = new Set(
      [
        ...INTENTS.flatMap((i) => Object.values(i.phrases).flat()),
        ...GUIDES.flatMap((g) => [...Object.values(g.title), ...Object.values(g.asks).flat()]),
        ...MANUAL.flatMap((m) => [m.title, ...m.asks]),
      ].map(normalize),
    );
    expect(CASES.map((c) => c[1]).filter((q) => trained.has(normalize(q)))).toEqual([]);
  });

  it(`answers at least ${FLOOR}% correctly`, () => {
    const ids = new Set([
      ...INTENTS.map((i) => i.id),
      ...GUIDES.map((g) => g.id),
      ...MANUAL.map((m) => m.id),
      'denied',
      'unsure',
    ]);
    const by = new Map<Tag, [number, number]>();
    const wrong: string[] = [];
    for (const [tag, q, ctx, ok] of CASES) {
      const want = ok.split(' ');
      for (const w of want) if (!ids.has(w)) throw new Error(`unknown answer id ${w} (${q})`);
      // An off-topic intent is the same as not knowing.
      const got = label(understand(q, ctx)).replace(/^offtopic$/, 'unsure');
      const hit = want.includes(got);
      const [h, n] = by.get(tag) ?? [0, 0];
      by.set(tag, [h + (hit ? 1 : 0), n + 1]);
      if (!hit) wrong.push(`  [${tag}] ${q}  ->  ${got}   (want ${want.join('|')})`);
    }
    const total = CASES.length - wrong.length;
    const pct = Math.round((1000 * total) / CASES.length) / 10;
    console.log(
      `\nRahbar accuracy: ${pct}% (${total}/${CASES.length})\n` +
        [...by].map(([t, [h, n]]) => `  ${t.padEnd(10)} ${h}/${n}`).join('\n') +
        `\nWrong:\n${wrong.join('\n')}\n`,
    );
    expect(pct).toBeGreaterThanOrEqual(FLOOR);
  });
});
