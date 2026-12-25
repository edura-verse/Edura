import { describe, expect, it } from 'vitest';
import { renderDateSheets } from './date-sheet-pdf.js';

const school = {
  name: 'Alpha School',
  address: null,
  phone: null,
  email: null,
  brandColor: null,
  logo: null,
};
const rows = [
  {
    date: '2026-12-21',
    subject: 'Maths',
    startTime: '09:00',
    endTime: '11:00',
    format: 'written',
  },
  { date: '2026-12-22', holiday: 'Gap day' },
];

describe('renderDateSheets', () => {
  it('makes one page for each class', async () => {
    const pdf = await renderDateSheets(school, 'Midterm', [
      { name: 'Grade 1 · A', rows },
      { name: 'Grade 1 · B', rows },
      { name: 'Grade 2 · A', rows },
    ]);
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.toString('latin1').match(/\/Type \/Page\b/g)).toHaveLength(3);
  });

  it('carries on to a second page when a class has many papers', async () => {
    const many = Array.from({ length: 40 }, (_, i) => ({
      date: `2026-12-${String(i + 1).padStart(2, '0')}`,
      subject: `Subject ${i}`,
      startTime: '09:00',
      endTime: '11:00',
      format: 'oral',
    }));
    const pdf = await renderDateSheets(school, 'Final', [{ name: 'Grade 9 · A', rows: many }]);
    expect(pdf.toString('latin1').match(/\/Type \/Page\b/g)?.length).toBeGreaterThan(1);
  });
});
