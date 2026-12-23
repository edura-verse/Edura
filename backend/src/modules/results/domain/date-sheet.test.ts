import { describe, expect, it } from 'vitest';
import { addMinutes, examDays, generateDateSheet, type SheetClass } from './date-sheet.js';

const subj = (...names: string[]) => names.map((n) => ({ subjectId: n.toLowerCase(), name: n }));
const FIVE = subj('English', 'Urdu', 'Maths', 'Islamiat', 'GK');
const cls = (id: string, grade: string, section: string, subjects = FIVE): SheetClass => ({
  classId: id,
  grade,
  section,
  subjects,
});
const grade1 = [cls('1a', 'Grade 1', 'A'), cls('1b', 'Grade 1', 'B'), cls('1c', 'Grade 1', 'C')];
const base = {
  startDate: '2027-01-11', // a Monday
  skipWeekends: true,
  skipDates: [] as string[],
  papersPerDay: 1,
  seed: 7,
};

describe('examDays', () => {
  it('skips weekends and listed dates', () => {
    expect(examDays('2027-01-14', 4, true, ['2027-01-15'])).toEqual([
      '2027-01-14',
      '2027-01-18',
      '2027-01-19',
      '2027-01-20',
    ]);
  });
  it('keeps weekends when asked to', () => {
    expect(examDays('2027-01-15', 3, false, [])).toEqual([
      '2027-01-15',
      '2027-01-16',
      '2027-01-17',
    ]);
  });
});

describe('generateDateSheet', () => {
  it('rotate: every section sits every subject once and no day repeats a subject across sections', () => {
    const r = generateDateSheet({ ...base, classes: grade1, modes: { 'Grade 1': 'rotate' } });
    for (const c of grade1) {
      const mine = r.papers.filter((p) => p.classId === c.classId);
      expect(new Set(mine.map((p) => p.subjectId)).size).toBe(5);
      expect(new Set(mine.map((p) => p.date)).size).toBe(5);
    }
    for (const day of r.days) {
      const subjects = r.papers.filter((p) => p.date === day).map((p) => p.subjectId);
      expect(new Set(subjects).size).toBe(subjects.length);
    }
  });

  it('same: every section sits the same subject on the same day', () => {
    const r = generateDateSheet({ ...base, classes: grade1, modes: { 'Grade 1': 'same' } });
    for (const day of r.days) {
      const subjects = r.papers.filter((p) => p.date === day).map((p) => p.subjectId);
      expect(new Set(subjects).size).toBe(1);
      expect(subjects).toHaveLength(3);
    }
  });

  it('is repeatable for a seed and different for another', () => {
    const a = generateDateSheet({ ...base, classes: grade1, modes: {} });
    const b = generateDateSheet({ ...base, classes: grade1, modes: {} });
    const c = generateDateSheet({ ...base, seed: 8, classes: grade1, modes: {} });
    expect(b).toEqual(a);
    expect(c.papers).not.toEqual(a.papers);
  });

  it('never puts a paper on a weekend or a holiday', () => {
    const r = generateDateSheet({ ...base, skipDates: ['2027-01-13'], classes: grade1, modes: {} });
    expect(r.days).toEqual(['2027-01-11', '2027-01-12', '2027-01-14', '2027-01-15', '2027-01-18']);
  });

  it('a class with fewer subjects only sits its own', () => {
    const three = [
      cls('2a', 'Grade 2', 'A', subj('English', 'Urdu', 'Maths')),
      cls('2b', 'Grade 2', 'B'),
    ];
    const r = generateDateSheet({ ...base, classes: three, modes: { 'Grade 2': 'rotate' } });
    expect(r.papers.filter((p) => p.classId === '2a')).toHaveLength(3);
    expect(r.papers.filter((p) => p.classId === '2b')).toHaveLength(5);
  });

  it('two papers a day fits the sheet into fewer days, with slots 0 and 1', () => {
    const r = generateDateSheet({
      ...base,
      papersPerDay: 2,
      classes: grade1.slice(0, 1),
      modes: {},
    });
    expect(r.days).toHaveLength(3);
    expect(r.papers.filter((p) => p.slot === 1)).toHaveLength(2);
  });

  it('grades of different lengths share the same first day', () => {
    const six = subj('English', 'Urdu', 'Maths', 'Islamiat', 'Science', 'Social');
    const r = generateDateSheet({
      ...base,
      classes: [grade1[0] as SheetClass, cls('4a', 'Grade 4', 'A', six)],
      modes: {},
    });
    expect(r.days).toHaveLength(6);
    expect(r.papers.filter((p) => p.classId === '1a')).toHaveLength(5);
    expect(r.papers.filter((p) => p.date === '2027-01-11')).toHaveLength(2);
  });
});

describe('addMinutes', () => {
  it('adds and wraps', () => {
    expect(addMinutes('09:00', 150)).toBe('11:30');
    expect(addMinutes('23:30', 60)).toBe('00:30');
  });
});
