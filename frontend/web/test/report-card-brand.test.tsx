import { fireEvent, render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { type Card, ReportCard } from '../app/(app)/results/report-card';

const card: Card = {
  school: { name: 'Beacon School', address: null, phone: null },
  exam: { name: 'Mid-term', className: 'Class 5', sessionName: '2026', status: 'published' },
  subjects: [],
  result: {
    name: 'Ali',
    rollNo: null,
    marks: {},
    total: 0,
    max: 0,
    percent: 0,
    grade: 'A',
    position: 1,
    passed: true,
  },
  classSize: 1,
  attendance: { present: 0, total: 0, percent: null },
  remarks: [],
  skills: [],
};

describe('report card branding', () => {
  it('prints the school logo and colour band', () => {
    const { container } = render(
      <ReportCard c={card} brand={{ code: 'beacon', brandColor: '#aa3366', hasLogo: true }} />,
    );
    const img = container.querySelector('img');
    expect(img?.getAttribute('src')).toBe('/api/branding/beacon/logo');
    const band = container.querySelector<HTMLElement>('.brand-band');
    expect(band?.style.background).toBe('rgb(170, 51, 102)');
    // a broken logo hides itself; the layout stays
    if (img) fireEvent.error(img);
    expect(img?.style.display).toBe('none');
  });

  it('no logo, no image', () => {
    const { container } = render(
      <ReportCard c={card} brand={{ code: 'beacon', brandColor: null, hasLogo: false }} />,
    );
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('.brand-band')).not.toBeNull();
  });
});
