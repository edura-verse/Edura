import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cosine, MATCH, posesMatch, yawOf } from './liveness.js';
import { MODELS, OnnxFaceEngine } from './onnx-engine.js';

const models = join(import.meta.dirname, '../../../models');
const photo = (n: string) =>
  readFileSync(join(import.meta.dirname, '../../../test/fixtures/faces', n));
const ready = Object.values(MODELS).every((m) => existsSync(join(models, m)));

// The models are fetched by backend/scripts/fetch-face-models.mjs (CI does it before the tests).
describe.skipIf(!ready && !process.env.CI)('face engine (YuNet + SFace)', () => {
  const engine = new OnnxFaceEngine(models);

  it('matches the same person and not a different one', async () => {
    const [a1, a2, b1] = await Promise.all(
      ['a1.jpg', 'a2.jpg', 'b1.jpg'].map((n) => engine.read(photo(n))),
    );
    for (const r of [a1, a2, b1]) expect(r?.count).toBe(1);
    const same = cosine(a1?.face?.embedding ?? [], a2?.face?.embedding ?? []);
    const other = cosine(a1?.face?.embedding ?? [], b1?.face?.embedding ?? []);
    expect(same).toBeGreaterThanOrEqual(MATCH);
    expect(other).toBeLessThan(MATCH);
  });

  it('finds no face where there is none, and survives a broken file', async () => {
    expect((await engine.read(photo('none.jpg'))).count).toBe(0);
    expect((await engine.read(Buffer.from('not a jpeg'))).count).toBe(0);
  });

  it('three identical frames fail the head-turn check', async () => {
    const r = await engine.read(photo('a1.jpg'));
    const yaw = yawOf(r.face?.landmarks ?? []);
    expect(Math.abs(yaw)).toBeLessThan(0.1); // a portrait looks straight at the camera
    expect(posesMatch(['left', 'front', 'right'], [yaw, yaw, yaw])).toBe(false);
  });
});
