import { describe, expect, it } from 'vitest';
import { cosine, poseOf, posesMatch, randomOrder, template, yawOf } from './liveness.js';

/** Landmarks of a face whose nose sits `yaw` eye-distances right of the eye midpoint. */
const face = (yaw: number): [number, number][] => [
  [100, 100],
  [160, 100],
  [130 + yaw * 60, 130],
  [110, 160],
  [150, 160],
];

describe('head turn', () => {
  it('reads yaw from landmarks', () => {
    expect(yawOf(face(0))).toBeCloseTo(0);
    expect(yawOf(face(0.25))).toBeCloseTo(0.25);
  });
  it('classifies poses', () => {
    expect(poseOf(0.02)).toBe('front');
    expect(poseOf(0.2)).toBe('left');
    expect(poseOf(-0.2)).toBe('right');
    expect(poseOf(0.11)).toBeNull();
  });
  it('accepts the asked order only', () => {
    expect(posesMatch(['right', 'front', 'left'], [-0.2, 0, 0.2])).toBe(true);
    expect(posesMatch(['left', 'front', 'right'], [-0.2, 0, 0.2])).toBe(false);
  });
  it('refuses three identical frames (a photo held up)', () => {
    expect(posesMatch(['front', 'front', 'front'], [0, 0, 0])).toBe(false);
    expect(posesMatch(['left', 'front', 'right'], [0, 0, 0])).toBe(false);
  });
  it('shuffles all three poses', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 200; i++) seen.add(randomOrder().join());
    expect(seen.size).toBe(6);
    expect([...seen].every((o) => o.split(',').sort().join() === 'front,left,right')).toBe(true);
  });
});

describe('matching', () => {
  it('cosine and template', () => {
    expect(cosine([1, 0], [1, 0])).toBeCloseTo(1);
    expect(cosine([1, 0], [0, 1])).toBeCloseTo(0);
    const t = template([
      [2, 0],
      [0, 2],
    ]);
    expect(t[0]).toBeCloseTo(Math.SQRT1_2);
    expect(t[1]).toBeCloseTo(Math.SQRT1_2);
  });
});
