import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock('../lib/client', async (orig) => ({
  ...(await orig<typeof import('../lib/client')>()),
  send: vi.fn(),
}));

import { Play, type Q } from '../app/(app)/literacy/play/[id]/play';
import { send } from '../lib/client';

const questions: Q[] = [
  {
    id: 'q1',
    prompt: 'How many can you see?',
    display: '🍎🍎🍎',
    options: [
      { id: 'o0', text: '2' },
      { id: 'o1', text: '3' },
      { id: 'o2', text: '4' },
    ],
  },
  {
    id: 'q2',
    prompt: 'What is this?',
    display: '🐱',
    options: [
      { id: 'o0', text: 'dog' },
      { id: 'o1', text: 'cat' },
      { id: 'o2', text: 'hat' },
    ],
  },
];
beforeEach(() => vi.mocked(send).mockReset());

describe('the early-literacy game', () => {
  it('goes through the questions one at a time and sends every answer for marking', async () => {
    vi.mocked(send).mockResolvedValueOnce({
      ok: true,
      data: {
        score: 1,
        total: 2,
        points: 1,
        badges: ['Quiz Starter'],
        review: [
          {
            id: 'q1',
            prompt: questions[0]?.prompt,
            display: '🍎🍎🍎',
            options: questions[0]?.options,
            correctId: 'o1',
            yourId: 'o1',
            correct: true,
          },
          {
            id: 'q2',
            prompt: questions[1]?.prompt,
            display: '🐱',
            options: questions[1]?.options,
            correctId: 'o1',
            yourId: 'o0',
            correct: false,
          },
        ],
      },
    });
    render(<Play id="s1" questions={questions} />);
    expect(screen.getByText('Question 1 of 2')).toBeTruthy();
    expect(screen.getByRole('img', { name: '🍎🍎🍎' })).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Back' }) as HTMLButtonElement).disabled).toBe(true);
    await userEvent.click(screen.getByLabelText('3'));
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText('Question 2 of 2')).toBeTruthy();
    await userEvent.click(screen.getByLabelText('dog'));
    await userEvent.click(screen.getByRole('button', { name: 'Finish' }));
    expect(send).toHaveBeenCalledWith('POST', '/literacy/sessions/s1/finish', {
      answers: { q1: 'o1', q2: 'o0' },
    });
    expect(await screen.findByText(/1 out of 2/)).toBeTruthy();
    expect(screen.getByText(/earned 1 points/)).toBeTruthy();
    expect(screen.getByText(/Quiz Starter/)).toBeTruthy();
    expect(screen.getByText(/You said “dog”. The answer is “cat”/)).toBeTruthy(); // the miss is explained
    expect(screen.getByRole('link', { name: 'More activities' }).getAttribute('href')).toBe(
      '/literacy',
    );
  });

  it('lets a child go back and change an answer, and finish with questions left blank', async () => {
    vi.mocked(send).mockResolvedValueOnce({
      ok: true,
      data: { score: 0, total: 2, points: 0, badges: [], review: [] },
    });
    render(<Play id="s2" questions={questions} />);
    await userEvent.click(screen.getByLabelText('2'));
    await userEvent.click(screen.getByLabelText('4')); // changed their mind
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    await userEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect((screen.getByLabelText('4') as HTMLInputElement).checked).toBe(true); // remembered
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    await userEvent.click(screen.getByRole('button', { name: 'Finish' }));
    expect(send).toHaveBeenCalledWith('POST', '/literacy/sessions/s2/finish', {
      answers: { q1: 'o2' },
    }); // q2 left blank
  });

  it('shows an error and stays on the last question if marking fails', async () => {
    vi.mocked(send).mockResolvedValueOnce({ ok: false, data: { code: 'NETWORK' } });
    render(<Play id="s3" questions={questions} />);
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    await userEvent.click(screen.getByRole('button', { name: 'Finish' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/Could not reach the server/);
    expect(screen.getByRole('button', { name: 'Finish' })).toBeTruthy();
  });
});
