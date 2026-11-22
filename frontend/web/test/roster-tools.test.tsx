import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { RosterTools } from '../app/(app)/courses/[id]/roster-tools';

const names = ['Amna', 'Bilal', 'Chand', 'Dua', 'Eman', 'Farhan', 'Gul'];
const students = names.map((name, i) => ({ userId: `u${i}`, name }));

describe('classroom tools', () => {
  it('has nothing to offer a class of fewer than two', () => {
    const { container } = render(<RosterTools students={students.slice(0, 1)} />);
    expect(container.textContent).toBe('');
  });

  it('picks the number asked for, all different, all from the class', async () => {
    render(<RosterTools students={students} />);
    await userEvent.clear(screen.getByLabelText('Pick'));
    await userEvent.type(screen.getByLabelText('Pick'), '3');
    for (let i = 0; i < 20; i++) {
      await userEvent.click(screen.getByRole('button', { name: 'Pick at random' }));
      const picked = (screen.getByRole('status').textContent ?? '').replace('🎲 ', '').split(', ');
      expect(picked).toHaveLength(3);
      expect(new Set(picked).size).toBe(3);
      for (const p of picked) expect(names).toContain(p);
    }
  });

  it('does not always choose the same student', async () => {
    render(<RosterTools students={students} />);
    const seen = new Set<string>();
    for (let i = 0; i < 60; i++) {
      await userEvent.click(screen.getByRole('button', { name: 'Pick at random' }));
      seen.add(screen.getByRole('status').textContent ?? '');
    }
    expect(seen.size).toBeGreaterThan(3);
  });

  it('splits the class into groups so that everyone is in exactly one', async () => {
    render(<RosterTools students={students} />);
    await userEvent.click(screen.getByRole('button', { name: 'Make groups' })); // groups of 3 by default
    const groups = screen
      .getAllByRole('listitem')
      .map((li) => (li.textContent ?? '').replace('Group: ', '').split(', '));
    expect(groups).toHaveLength(2); // 7 students in groups of about 3
    expect(groups.flat().sort()).toEqual([...names].sort());
    expect(
      Math.max(...groups.map((g) => g.length)) - Math.min(...groups.map((g) => g.length)),
    ).toBeLessThanOrEqual(1); // evenly sized
  });
});
