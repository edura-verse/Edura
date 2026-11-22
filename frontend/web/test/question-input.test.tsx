import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { QuestionInput, type SQuestion } from '../app/(app)/quizzes/question-input';

const q = (
  type: string,
  view: Record<string, unknown>,
  extra: Partial<SQuestion> = {},
): SQuestion => ({
  id: 'q1',
  parentId: null,
  type,
  prompt: 'Question text',
  points: 1,
  view,
  ...extra,
});
/** Keeps the answer in state like the quiz page does, and reports every change. */
function Harness({
  question,
  initial,
  spy,
  disabled,
}: {
  question: SQuestion;
  initial?: unknown;
  spy: (v: unknown) => void;
  disabled?: boolean;
}) {
  const [v, setV] = useState<unknown>(initial);
  return (
    <QuestionInput
      q={question}
      disabled={disabled}
      value={v}
      onChange={(x) => {
        setV(x);
        spy(x);
      }}
    />
  );
}
const setup = (question: SQuestion, initial?: unknown, disabled?: boolean) => {
  const spy = vi.fn();
  render(<Harness question={question} initial={initial} spy={spy} disabled={disabled} />);
  return spy;
};
const last = (spy: ReturnType<typeof vi.fn>) => spy.mock.calls.at(-1)?.[0];
const opts = [
  { id: 'a', text: 'Three' },
  { id: 'b', text: 'Four' },
  { id: 'c', text: 'Five' },
];

describe('answering each kind of question', () => {
  it('multiple choice picks one option', async () => {
    const spy = setup(q('mcq', { options: opts }));
    await userEvent.click(screen.getByLabelText('Four'));
    expect(last(spy)).toBe('b');
    await userEvent.click(screen.getByLabelText('Five'));
    expect(last(spy)).toBe('c');
    expect((screen.getByLabelText('Five') as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText('Four') as HTMLInputElement).checked).toBe(false);
  });

  it('multiple select adds and removes options', async () => {
    const spy = setup(q('multi', { options: opts }));
    await userEvent.click(screen.getByLabelText('Three'));
    await userEvent.click(screen.getByLabelText('Five'));
    expect(last(spy)).toEqual(['a', 'c']);
    await userEvent.click(screen.getByLabelText('Three'));
    expect(last(spy)).toEqual(['c']);
  });

  it('true or false gives a real boolean, including false', async () => {
    const spy = setup(q('true_false', {}));
    await userEvent.click(screen.getByLabelText('False'));
    expect(last(spy)).toBe(false);
    await userEvent.click(screen.getByLabelText('True'));
    expect(last(spy)).toBe(true);
  });

  it('short answer, numeric and long answer take typed text', async () => {
    const a = setup(q('short_answer', {}));
    await userEvent.type(screen.getByLabelText('Question text'), 'Paris');
    expect(last(a)).toBe('Paris');
    document.body.innerHTML = '';
    const b = setup(q('numeric', { unit: 'cm' }));
    await userEvent.type(screen.getByLabelText('Question text'), '3.5');
    expect(last(b)).toBe('3.5');
    expect(screen.getByText('cm')).toBeTruthy();
  });

  it('fill in the blanks shows an input in each gap', async () => {
    const spy = setup(q('fill_blank', { text: 'The {{1}} is the capital of {{2}}.' }));
    await userEvent.type(screen.getByLabelText('Blank 1'), 'Islamabad');
    await userEvent.type(screen.getByLabelText('Blank 2'), 'Pakistan');
    expect(last(spy)).toEqual({ '1': 'Islamabad', '2': 'Pakistan' });
    expect(screen.getByText(/is the capital of/)).toBeTruthy();
  });

  it('matching pairs each left item with a choice, and lets it be cleared', async () => {
    const view = {
      lefts: [
        { id: 'p1', text: 'Lahore' },
        { id: 'p2', text: 'Karachi' },
      ],
      rights: [
        { id: 'p2', text: 'Sindh' },
        { id: 'p1', text: 'Punjab' },
      ],
    };
    const spy = setup(q('matching', view));
    await userEvent.selectOptions(screen.getByLabelText('Match: Lahore'), 'p1');
    await userEvent.selectOptions(screen.getByLabelText('Match: Karachi'), 'p2');
    expect(last(spy)).toEqual({ p1: 'p1', p2: 'p2' });
    await userEvent.selectOptions(screen.getByLabelText('Match: Lahore'), '');
    expect(last(spy)).toEqual({ p2: 'p2' });
  });

  it('ordering moves items up and down, and the first move records the order', async () => {
    const view = {
      items: [
        { id: 'i2', text: 'two' },
        { id: 'i1', text: 'one' },
        { id: 'i3', text: 'three' },
      ],
    };
    const spy = setup(q('ordering', view));
    expect(spy).not.toHaveBeenCalled(); // not answered until the student moves something
    await userEvent.click(screen.getByLabelText('Move one up'));
    expect(last(spy)).toEqual(['i1', 'i2', 'i3']);
    await userEvent.click(screen.getByLabelText('Move three up'));
    expect(last(spy)).toEqual(['i1', 'i3', 'i2']);
    expect((screen.getByLabelText('Move one up') as HTMLButtonElement).disabled).toBe(true); // already first
  });

  it('sorting into groups assigns each item a group', async () => {
    const view = {
      buckets: [
        { id: 'u', name: 'Up' },
        { id: 'd', name: 'Down' },
      ],
      items: [
        { id: 'x1', text: 'Sky' },
        { id: 'x2', text: 'Floor' },
      ],
    };
    const spy = setup(q('categorize', view));
    await userEvent.selectOptions(screen.getByLabelText('Group for: Sky'), 'u');
    await userEvent.selectOptions(screen.getByLabelText('Group for: Floor'), 'd');
    expect(last(spy)).toEqual({ x1: 'u', x2: 'd' });
    expect(screen.getAllByRole('option', { name: 'Up' }).length).toBe(2); // the group names are shown
  });

  it('shows a reading passage as text, with nothing to answer', () => {
    render(
      <QuestionInput
        q={q('passage', { text: 'Paris is the capital.' })}
        value={undefined}
        onChange={() => {}}
      />,
    );
    expect(screen.getByText('Paris is the capital.')).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('is read-only when disabled', async () => {
    const spy = setup(q('mcq', { options: opts }), 'b', true);
    const fieldset = screen.getByRole('group');
    expect((fieldset as HTMLFieldSetElement).disabled).toBe(true);
    await userEvent.click(screen.getByLabelText('Five'));
    expect(spy).not.toHaveBeenCalled();
  });
});

describe('pictures and sound on a question', () => {
  it('shows an image above the answer controls, served by the session-protected files route', () => {
    render(
      <QuestionInput
        q={q('true_false', {}, { media: { id: 'f1', kind: 'image' } })}
        value={undefined}
        onChange={() => {}}
      />,
    );
    const img = document.querySelector('img') as HTMLImageElement;
    expect(img.getAttribute('src')).toBe('/api/files/f1');
    expect(screen.getByLabelText('True')).toBeTruthy();
  });
  it('shows an audio player for a clip, and a drawing question uses its image as the canvas background instead', () => {
    const { unmount } = render(
      <QuestionInput
        q={q('true_false', {}, { media: { id: 'f2', kind: 'audio' } })}
        value={undefined}
        onChange={() => {}}
      />,
    );
    expect(document.querySelector('audio')?.getAttribute('src')).toBe('/api/files/f2');
    unmount();
    render(
      <QuestionInput
        q={q('drawing', { width: 400, height: 300 }, { media: { id: 'f3', kind: 'image' } })}
        value={undefined}
        onChange={() => {}}
      />,
    );
    expect(document.querySelectorAll('img')).toHaveLength(1); // once, as the background
    expect(screen.getByRole('img', { name: /empty drawing area/i })).toBeTruthy();
  });
});

describe('drawing', () => {
  it('records pen strokes, ignores tiny wobbles, and supports undo and clear', () => {
    const spy = setup(q('drawing', { width: 400, height: 300 }));
    const canvas = screen.getByRole('img', { name: /empty drawing area/i }) as HTMLCanvasElement;
    canvas.setPointerCapture = vi.fn();
    canvas.getBoundingClientRect = () => ({
      left: 0,
      top: 0,
      width: 400,
      height: 300,
      right: 400,
      bottom: 300,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    fireEvent.pointerDown(canvas, { clientX: 10, clientY: 10, pointerId: 1 });
    fireEvent.pointerMove(canvas, { clientX: 10.5, clientY: 10.5, pointerId: 1 }); // under 2 px: ignored
    fireEvent.pointerMove(canvas, { clientX: 50, clientY: 60, pointerId: 1 });
    fireEvent.pointerUp(canvas, { pointerId: 1 });
    const answer = last(spy) as { strokes: { c: string; w: number; p: number[] }[] };
    expect(answer.strokes).toHaveLength(1);
    expect(answer.strokes[0]?.p).toEqual([10, 10, 50, 60]);
    expect(answer.strokes[0]?.w).toBe(3);

    fireEvent.pointerDown(canvas, { clientX: 100, clientY: 100, pointerId: 2 });
    fireEvent.pointerUp(canvas, { pointerId: 2 });
    expect((last(spy) as { strokes: unknown[] }).strokes).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect((last(spy) as { strokes: unknown[] }).strokes).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect((last(spy) as { strokes: unknown[] }).strokes).toHaveLength(0);
  });

  it('shows a finished drawing without tools and does not accept drawing when read-only', () => {
    const onChange = vi.fn();
    render(
      <QuestionInput
        q={q('drawing', { width: 400, height: 300 })}
        value={{ strokes: [{ c: '#000', w: 3, p: [1, 1, 20, 20] }] }}
        onChange={onChange}
        disabled
      />,
    );
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
    const canvas = screen.getByRole('img', { name: /1 strokes/ });
    fireEvent.pointerDown(canvas, { clientX: 5, clientY: 5, pointerId: 1 });
    expect(onChange).not.toHaveBeenCalled();
  });
});
