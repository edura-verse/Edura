import { describe, expect, it } from 'vitest';
import { describeAnswer, describeSolution, pieces, typeLabel, when } from '../lib/quiz';

const opts = [
  { id: 'a', text: 'Three' },
  { id: 'b', text: 'Four' },
];

describe('answers as sentences', () => {
  it('names the chosen options instead of showing ids', () => {
    expect(describeAnswer('mcq', pieces('mcq', { options: opts }), 'b')).toBe('Four');
    expect(describeAnswer('multi', pieces('multi', { options: opts }), ['a', 'b'])).toBe(
      'Three, Four',
    );
    expect(describeAnswer('true_false', {}, false)).toBe('False');
  });
  it('shows matches, orders and groups readably, from a teacher body or a student view', () => {
    const body = {
      pairs: [
        { id: 'p1', left: 'Lahore', right: 'Punjab' },
        { id: 'p2', left: 'Karachi', right: 'Sindh' },
      ],
    };
    expect(describeAnswer('matching', pieces('matching', body), { p1: 'p1', p2: 'p1' })).toBe(
      'Lahore → Punjab · Karachi → Punjab',
    );
    const view = { lefts: [{ id: 'p1', text: 'Lahore' }], rights: [{ id: 'p1', text: 'Punjab' }] };
    expect(describeAnswer('matching', pieces('matching', view), { p1: 'p1' })).toBe(
      'Lahore → Punjab',
    );
    const items = {
      items: [
        { id: 'i1', text: 'one' },
        { id: 'i2', text: 'two' },
      ],
    };
    expect(describeAnswer('ordering', pieces('ordering', items), ['i2', 'i1'])).toBe(
      '1. two  2. one',
    );
    const cat = {
      buckets: [{ id: 'u', name: 'Up' }],
      items: [{ id: 'x', text: 'Sky', bucketId: 'u' }],
    };
    expect(describeAnswer('categorize', pieces('categorize', cat), { x: 'u' })).toBe('Sky → Up');
  });
  it('says so when there is no answer, and summarises a drawing', () => {
    expect(describeAnswer('mcq', {}, null)).toBe('No answer');
    expect(describeAnswer('short_answer', {}, '')).toBe('No answer');
    expect(describeAnswer('drawing', {}, { strokes: [{}, {}] })).toBe('A drawing of 2 strokes');
  });
});

describe('solutions as sentences', () => {
  it('describes every type a teacher can author', () => {
    expect(describeSolution('mcq', { options: opts, correctId: 'a' })).toBe('Three');
    expect(describeSolution('true_false', { correct: true })).toBe('True');
    expect(describeSolution('short_answer', { accepted: ['Paris', 'paris'] })).toBe(
      'Paris or paris',
    );
    expect(describeSolution('numeric', { answer: 3.14, tolerance: 0.01, unit: 'cm' })).toBe(
      '3.14 (± 0.01) cm',
    );
    expect(describeSolution('fill_blank', { blanks: { '1': { accepted: ['x', 'y'] } } })).toBe(
      '1: x or y',
    );
    expect(describeSolution('long_answer', { rubric: 'Mention primes' })).toBe(
      'Guide: Mention primes',
    );
    expect(describeSolution('drawing', {})).toBe('Marked by the teacher');
  });
});

describe('labels and dates', () => {
  it('labels every type, including drawing', () => {
    expect(typeLabel('drawing')).toContain('Drawing');
    expect(typeLabel('mystery')).toBe('mystery');
  });
  it('formats a date in Pakistan time and tolerates nothing', () => {
    expect(when('2026-11-18T19:30:00Z')).toMatch(/19 Nov 2026/); // 00:30 the next day in Karachi
    expect(when(null)).toBe('');
  });
});
