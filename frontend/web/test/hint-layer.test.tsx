import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { HintLayer } from '../app/(app)/hint-layer';

// jsdom has no PointerEvent: a MouseEvent carrying pointerType is what the layer reads.
const ptr = (type: string, pointerType: 'mouse' | 'touch') =>
  Object.assign(new MouseEvent(type, { bubbles: true, cancelable: true }), { pointerType });
const bubble = () => document.querySelector('.hint-bubble');

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function setup() {
  const pressed = vi.fn();
  render(
    <>
      <HintLayer />
      <button type="button" data-hint="Saves the marks." onClick={pressed}>
        Save
      </button>
      <button type="button" data-hint="Locks the day." data-hint-info="">
        i
      </button>
      <p>elsewhere</p>
    </>,
  );
  return { save: screen.getByText('Save'), info: screen.getByText('i'), pressed };
}

it('hover shows the hint after a short wait, and leaving hides it', () => {
  const { save } = setup();
  fireEvent(save, ptr('pointerover', 'mouse'));
  expect(bubble()).toBeNull();
  act(() => vi.advanceTimersByTime(400));
  expect(bubble()?.textContent).toBe('Saves the marks.');
  fireEvent(screen.getByText('elsewhere'), ptr('pointerover', 'mouse'));
  expect(bubble()).toBeNull();
});

it('a long press on a phone shows the hint and does not press the button; a tap still presses it', () => {
  const { save, pressed } = setup();
  fireEvent(save, ptr('pointerdown', 'touch'));
  act(() => vi.advanceTimersByTime(500));
  fireEvent(save, ptr('pointerup', 'touch'));
  fireEvent.click(save);
  expect(bubble()?.textContent).toBe('Saves the marks.');
  expect(pressed).not.toHaveBeenCalled();

  fireEvent(save, ptr('pointerdown', 'touch'));
  fireEvent(save, ptr('pointerup', 'touch'));
  fireEvent.click(save);
  expect(pressed).toHaveBeenCalledTimes(1);
  expect(bubble()).toBeNull(); // the tap also closed the open hint
});

it('the ⓘ opens and closes its hint; Escape closes it too', () => {
  const { info } = setup();
  fireEvent.click(info);
  expect(bubble()?.textContent).toBe('Locks the day.');
  fireEvent.click(info);
  expect(bubble()).toBeNull();
  fireEvent.click(info);
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(bubble()).toBeNull();
});

it('keyboard focus shows the hint at once', () => {
  const { save } = setup();
  // jsdom cannot tell keyboard focus from a click: say it was the keyboard.
  vi.spyOn(save, 'matches').mockImplementation((s: string) => s === ':focus-visible');
  fireEvent.focusIn(save);
  expect(bubble()?.textContent).toBe('Saves the marks.');
  fireEvent.focusOut(save);
  expect(bubble()).toBeNull();
});
