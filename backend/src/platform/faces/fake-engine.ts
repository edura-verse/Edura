import { createHash } from 'node:crypto';
import type { FaceEngine, FaceReading } from './engine.js';

/**
 * Test stand-in (env FACE_ENGINE=fake, refused in production): a "photo" is JSON describing what
 * the real engine would see, e.g. {"person":"ali","yaw":0.2}. Same person => same embedding;
 * different people => unrelated ones. {"faces":0} or {"faces":2} for no face / two faces.
 */
export class FakeFaceEngine implements FaceEngine {
  async read(buf: Buffer): Promise<FaceReading> {
    let f: { faces?: number; person?: string; yaw?: number; box?: number };
    try {
      f = JSON.parse(buf.toString('utf8'));
    } catch {
      return { count: 0 };
    }
    const count = f.faces ?? 1;
    if (count !== 1) return { count };
    const yaw = f.yaw ?? 0;
    const size = f.box ?? 200;
    const bytes = createHash('sha512')
      .update(f.person ?? 'someone')
      .digest();
    const embedding = Array.from({ length: 128 }, (_, i) => (bytes[i % 64] as number) - 127.5);
    return {
      count: 1,
      face: {
        box: [100, 100, size, size],
        score: 0.95,
        landmarks: [
          [100, 100],
          [160, 100],
          [130 + yaw * 60, 130],
          [110, 160],
          [150, 160],
        ],
        embedding,
      },
    };
  }
}
