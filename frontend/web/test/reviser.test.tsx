import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const nav = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => nav }));
vi.mock('../lib/client', async (orig) => ({
  ...(await orig<typeof import('../lib/client')>()),
  send: vi.fn(),
}));

import { type Due, Reviser } from '../app/(app)/learn/revise/reviser';
import { send } from '../lib/client';

const items: Due[] = [
  {
    questionId: 'q1',
    quiz: 'Algebra quiz',
    type: 'mcq',
    prompt: 'Pick four',
    points: 2,
    view: {
      options: [
        { id: 'a', text: 'Three' },
        { id: 'b', text: 'Four' },
      ],
    },
  },
  {
    questionId: 'q2',
    quiz: 'Algebra quiz',
    type: 'numeric',
    prompt: 'Seven plus one',
    points: 2,
    view: { unit: null },
  },
];
const reply = (data: Record<string, unknown>, ok = true) =>
  vi.mocked(send).mockResolvedValueOnce({ ok, data });
beforeEach(() => vi.mocked(send).mockReset());

describe('revision', () => {
  it('marks on the server, shows the result and the next review date, then moves on', async () => {
    reply({
      correct: true,
      fraction: 1,
      points: 2,
      badges: [],
      nextDue: '2026-11-24',
      solution: { correctId: 'b' },
      explanation: 'Two and two.',
    });
    render(<Reviser items={items} />);
    expect(screen.getByText('Question 1 of 2')).toBeTruthy();
    const check = screen.getByRole('button', { name: 'Check my answer' }) as HTMLButtonElement;
    expect(check.disabled).toBe(true); // nothing chosen yet
    await userEvent.click(screen.getByLabelText('Four'));
    await userEvent.click(check);
    expect(send).toHaveBeenCalledWith('POST', '/learning/revise/q1', { answer: 'b' });
    expect(await screen.findByText(/Correct\./)).toBeTruthy();
    expect(screen.getByText(/\+2 points/)).toBeTruthy();
    expect(screen.getByText(/see this again on 2026-11-24/)).toBeTruthy();
    expect(screen.getByText('Two and two.')).toBeTruthy();
    expect(screen.getByLabelText('Three').matches(':disabled')).toBe(true); // locked after answering
    await userEvent.click(screen.getByRole('button', { name: 'Next question' }));
    expect(screen.getByText('Question 2 of 2')).toBeTruthy();
  });

  it('shows the right answer after a miss, then a summary and a way back', async () => {
    reply({
      correct: true,
      fraction: 1,
      points: 2,
      badges: ['Revision Hero'],
      nextDue: 'x',
      solution: {},
      explanation: null,
    });
    reply({
      correct: false,
      fraction: 0,
      points: 0,
      badges: [],
      nextDue: 'y',
      solution: { answer: 8, tolerance: 0 },
      explanation: null,
    });
    render(<Reviser items={items} />);
    await userEvent.click(screen.getByLabelText('Four'));
    await userEvent.click(screen.getByRole('button', { name: 'Check my answer' }));
    expect(await screen.findByText(/Revision Hero/)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Next question' }));
    await userEvent.type(screen.getByLabelText('Seven plus one'), '7');
    await userEvent.click(screen.getByRole('button', { name: 'Check my answer' }));
    expect(await screen.findByText(/Not this time/)).toBeTruthy();
    expect(screen.getByText('Answer: 8')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Finish' }));
    expect(screen.getByText(/You got 1 of 2 right/)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Back to my learning' }));
    expect(nav.push).toHaveBeenCalledWith('/learn');
  });

  it('keeps the question open and explains when the server refuses', async () => {
    reply({ code: 'RATE_LIMITED' }, false);
    render(<Reviser items={items} />);
    await userEvent.click(screen.getByLabelText('Four'));
    await userEvent.click(screen.getByRole('button', { name: 'Check my answer' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/Too many attempts/);
    expect(screen.queryByText(/Correct\./)).toBeNull();
    expect(
      (screen.getByRole('button', { name: 'Check my answer' }) as HTMLButtonElement).disabled,
    ).toBe(false); // can try again
  });
});
