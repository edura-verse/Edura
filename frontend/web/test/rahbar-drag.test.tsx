import { fireEvent, render, screen } from '@testing-library/react';
import { beforeAll, expect, it, vi } from 'vitest';

vi.mock('next/link', () => ({
  default: ({ children }: { children: React.ReactNode }) => children,
}));

import { Assistant } from '../app/(app)/assistant';

beforeAll(() => {
  Element.prototype.setPointerCapture = () => {};
});

// jsdom's fireEvent drops clientX on pointer events, so send MouseEvent-shaped ones.
const ptr = (type: string, x: number, y: number) =>
  Object.assign(new MouseEvent(type, { bubbles: true, clientX: x, clientY: y, button: 0 }), {
    pointerId: 1,
  });

it('drags Rahbar without opening the chat, saves the spot, and a plain click still opens it', () => {
  render(<Assistant />);
  const fab = screen.getByRole('button', { name: 'Rahbar' });
  // Sitting in its corner: 16px from the right and bottom of jsdom's 1024x768 window.
  fab.getBoundingClientRect = () => ({ right: 1008, bottom: 752 }) as DOMRect;

  fireEvent(fab, ptr('pointerdown', 500, 500));
  fireEvent(fab, ptr('pointermove', 400, 300));
  fireEvent(fab, ptr('pointerup', 400, 300));
  fireEvent.click(fab);
  expect(fab.getAttribute('aria-expanded')).toBe('false');
  expect(fab.style.right).toBe('116px');
  expect(fab.style.bottom).toBe('216px');
  expect(JSON.parse(localStorage.getItem('rahbar-pos') ?? '{}')).toEqual({ r: 116, b: 216 });

  fireEvent(fab, ptr('pointerdown', 400, 300));
  fireEvent(fab, ptr('pointermove', 402, 301)); // wobble, not a drag
  fireEvent(fab, ptr('pointerup', 402, 301));
  fireEvent.click(fab);
  expect(fab.getAttribute('aria-expanded')).toBe('true');
});
