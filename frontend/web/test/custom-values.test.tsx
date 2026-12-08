import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CustomValues, customFormFields } from '../app/(app)/custom-values';

const defs = [
  { key: 'a', label: 'A', type: 'text' as const, options: [], required: true },
  { key: 'b', label: 'B', type: 'number' as const, options: [], required: false },
  { key: 'c', label: 'C', type: 'date' as const, options: [], required: false },
  { key: 'd', label: 'D', type: 'boolean' as const, options: [], required: false },
  { key: 'e', label: 'E', type: 'choice' as const, options: ['x', 'y'], required: false },
];

describe('custom fields on forms', () => {
  it('maps all five types', () => {
    const f = customFormFields(defs, { d: true });
    expect(f.map((x) => x.type)).toEqual(['text', 'number', 'date', 'select', 'select']);
    expect(f.map((x) => x.name)).toEqual([
      'custom.a',
      'custom.b',
      'custom.c',
      'custom.d',
      'custom.e',
    ]);
    expect(f[0]?.required).toBe(true);
    expect(f[3]?.defaultValue).toBe('true');
    expect(f[4]?.options).toEqual([
      { value: 'x', label: 'x' },
      { value: 'y', label: 'y' },
    ]);
  });

  it('shows the values a person has, and nothing when there are none', () => {
    const { container, rerender } = render(<CustomValues defs={defs} values={{}} />);
    expect(container.textContent).toBe('');
    rerender(<CustomValues defs={defs} values={{ a: 'hello', c: '2026-03-01', d: false }} />);
    expect(screen.getByText('hello')).toBeTruthy();
    expect(screen.getByText('1 Mar 2026')).toBeTruthy();
    expect(screen.getByText('No')).toBeTruthy();
    expect(screen.queryByText('B:')).toBeNull();
  });
});
