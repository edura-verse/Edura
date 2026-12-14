import { describe, expect, it } from 'vitest';
import { analyse, type BPaper, paperMarks, scaleMarks, sectionMarks } from './balance.js';

const q = (id: string, marks: number, difficulty?: 'easy' | 'medium' | 'hard') => ({
  id,
  type: 'mcq',
  marks,
  ...(difficulty ? { difficulty } : {}),
});

describe('marks balancing (hand-worked)', () => {
  // Section A: four 1-mark questions (4). Section B: two 3-mark questions (6). Total 10.
  const paper: BPaper = {
    sections: [
      { id: 'a', heading: 'A', questions: [q('1', 1), q('2', 1), q('3', 1), q('4', 1)] },
      { id: 'b', heading: 'B', questions: [q('5', 3), q('6', 3)] },
    ],
  };
  const marks = (p: BPaper) => p.sections.flatMap((s) => s.questions.map((x) => x.marks));

  it('counts "attempt any N" as the N highest', () => {
    const s = {
      id: 's',
      heading: 'S',
      attemptAny: 2,
      questions: [q('1', 1), q('2', 4), q('3', 3)],
    };
    expect(sectionMarks(s)).toBe(7);
    expect(paperMarks({ sections: [s] })).toBe(7);
  });

  it('doubling: 10 -> 20 scales every question by two', () => {
    const r = scaleMarks(paper, 20);
    expect(r.exact).toBe(true);
    expect(marks(r.paper)).toEqual([2, 2, 2, 2, 6, 6]);
  });

  it('halving: 10 -> 15 gives half marks where needed', () => {
    const r = scaleMarks(paper, 15);
    expect(marks(r.paper)).toEqual([1.5, 1.5, 1.5, 1.5, 4.5, 4.5]);
    expect(paperMarks(r.paper)).toBe(15);
  });

  it('10 -> 7 uses the largest remainder: the first two small questions keep a mark', () => {
    // factor 0.7 in half marks (14 units): 1.4, 1.4, 1.4, 1.4, 4.2, 4.2 -> floors 1,1,1,1,4,4 = 12; the two
    // spare units go to the largest fractions (.4, first two by position).
    const r = scaleMarks(paper, 7);
    expect(marks(r.paper)).toEqual([1, 1, 0.5, 0.5, 2, 2]);
    expect(r.exact).toBe(true);
    expect(paperMarks(r.paper)).toBe(7);
  });

  it('no question drops below half a mark', () => {
    const r = scaleMarks(paper, 4);
    expect(Math.min(...marks(r.paper))).toBeGreaterThanOrEqual(0.5);
    expect(paperMarks(r.paper)).toBe(4);
  });

  it('with "attempt any", the counted questions add up to the target', () => {
    const p: BPaper = {
      sections: [
        { id: 'a', heading: 'A', attemptAny: 2, questions: [q('1', 2), q('2', 2), q('3', 2)] },
        { id: 'b', heading: 'B', questions: [q('4', 6)] },
      ],
    };
    expect(paperMarks(p)).toBe(10);
    const r = scaleMarks(p, 20);
    expect(marks(r.paper)).toEqual([4, 4, 4, 12]);
    expect(r.exact).toBe(true);
  });

  it('an empty paper cannot be scaled and says so', () => {
    expect(scaleMarks({ sections: [] }, 10).exact).toBe(false);
  });

  it('does not change the input paper', () => {
    const before = JSON.stringify(paper);
    scaleMarks(paper, 7);
    expect(JSON.stringify(paper)).toBe(before);
  });
});

describe('paper analysis', () => {
  it('reports the spread and what looks wrong', () => {
    const p: BPaper = {
      sections: [
        { id: 'a', heading: 'Section A', questions: [q('1', 1, 'easy'), q('2', 1, 'easy')] },
        { id: 'b', heading: 'Section B', questions: [q('3', 8, 'medium')] },
        { id: 'c', heading: 'Section C', attemptAny: 3, questions: [q('4', 5)] },
      ],
    };
    const a = analyse(p, 10);
    expect(a.totalMarks).toBe(15);
    expect(a.difference).toBe(5);
    expect(a.sections.map((s) => [s.marks, s.share])).toEqual([
      [2, 13.3],
      [8, 53.3],
      [5, 33.3],
    ]);
    expect(a.byDifficulty.find((d) => d.difficulty === 'easy')?.marks).toBe(2);
    expect(a.warnings.join('|')).toMatch(/worth 15 marks but the exam is out of 10 \(\+5\)/);
    expect(a.warnings.join('|')).toMatch(/Section C: "attempt any 3" but it has only 1 questions/);
    expect(a.warnings.join('|')).toMatch(/no hard questions/);
    expect(a.warnings.join('|')).not.toMatch(/carries/); // 53% is not over 60%
  });

  it('a balanced paper has no warnings', () => {
    const p: BPaper = {
      sections: [
        { id: 'a', heading: 'A', questions: [q('1', 5, 'easy'), q('2', 5, 'hard')] },
        { id: 'b', heading: 'B', questions: [q('3', 5, 'medium'), q('4', 5, 'hard')] },
      ],
    };
    expect(analyse(p, 20).warnings).toEqual([]);
  });
});
