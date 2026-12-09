import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock('../lib/client', async (orig) => ({
  ...(await orig<typeof import('../lib/client')>()),
  send: vi.fn(),
}));

import { Player, type PlayView } from '../app/(app)/play/game/[id]/player';
import { send } from '../lib/client';

const base = { id: 'p1', topicId: 't1', levelId: 'l1', completed: false };
const ok = (data: Record<string, unknown>) => ({ ok: true, data });
beforeEach(() => vi.mocked(send).mockReset());

describe('game player', () => {
  it('sends a tapped answer, shows right or wrong, brings a wrong one back, then ends with the score', async () => {
    const choice = {
      type: 'choice' as const,
      prompt: 'What is the opposite of “big”?',
      display: null,
      options: [
        { id: 'a', text: 'small' },
        { id: 'b', text: 'cold' },
      ],
      answered: false,
    };
    const play: PlayView = {
      ...base,
      game: 'quiz',
      rounds: [
        choice,
        { type: 'truefalse', statement: '“hot” goes with “cold”.', answered: false },
      ],
    };
    vi.mocked(send)
      .mockResolvedValueOnce(
        ok({ earned: 0, possible: 1, solution: 'a', more: { ...choice, retry: true } }),
      )
      .mockResolvedValueOnce(ok({ earned: 1, possible: 1, solution: true }))
      .mockResolvedValueOnce(
        ok({
          earned: 1,
          possible: 1,
          solution: 'a',
          finished: { score: 1, total: 2, percent: 50, stars: 1, cleared: false, next: null },
        }),
      );
    render(<Player play={play} />);
    await userEvent.click(screen.getByRole('button', { name: 'cold' }));
    expect(send).toHaveBeenLastCalledWith('POST', '/games/play/plays/p1/answers', {
      round: 0,
      answer: 'b',
    });
    expect(screen.getByText(/Not this time.*come back/)).toBeTruthy();
    expect(screen.getByText('Round 1 of 3')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'small' }).className).toContain('right');
    expect(screen.getByRole('button', { name: 'cold' }).className).toContain('wrong');
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    await userEvent.click(screen.getByRole('button', { name: 'True' }));
    expect(send).toHaveBeenLastCalledWith('POST', '/games/play/plays/p1/answers', {
      round: 1,
      answer: true,
    });
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    // The wrong one again, at the end.
    expect(screen.getByText('Let’s try this one again.')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'small' }));
    expect(send).toHaveBeenLastCalledWith('POST', '/games/play/plays/p1/answers', {
      round: 2,
      answer: 'a',
    });
    await userEvent.click(screen.getByRole('button', { name: 'See my score' }));
    expect(screen.getByText(/You need 75% right on the first try/)).toBeTruthy();
    // No dead end: Keep going asks the server for the next thing to play.
    vi.mocked(send).mockResolvedValueOnce(ok({ id: 'p2' }));
    await userEvent.click(screen.getByRole('button', { name: 'Keep going' }));
    expect(send).toHaveBeenLastCalledWith('POST', '/games/play/topics/t1/next', {});
  });

  it('in the quiz shows nothing until the end, then the weak levels', async () => {
    const play: PlayView = {
      ...base,
      levelId: null,
      game: 'quiz_final',
      rounds: [
        { type: 'truefalse', statement: 'A', answered: false },
        { type: 'truefalse', statement: 'B', answered: false },
      ],
    };
    vi.mocked(send)
      .mockResolvedValueOnce(ok({ recorded: true }))
      .mockResolvedValueOnce(
        ok({
          recorded: true,
          finished: {
            score: 1,
            total: 2,
            percent: 50,
            passed: false,
            weak: [{ levelId: 'l2', title: 'Animals' }],
            review: [],
          },
        }),
      );
    render(<Player play={play} />);
    await userEvent.click(screen.getByRole('button', { name: 'False' }));
    expect(screen.queryByText(/Well done|Not this time/)).toBeNull();
    expect(screen.getByText('Question 2 of 2')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'True' }));
    expect(screen.getByText(/practise “Animals” again/)).toBeTruthy();
  });

  it('sort: tap a thing, then its basket; check sends where each went', async () => {
    const play: PlayView = {
      ...base,
      game: 'sort',
      rounds: [
        {
          type: 'sort',
          baskets: [
            { id: 'b0', text: 'Farm animals' },
            { id: 'b1', text: 'Wild animals' },
          ],
          things: [
            { id: 't0', text: 'cow' },
            { id: 't1', text: 'lion' },
          ],
          answered: false,
        },
      ],
    };
    vi.mocked(send).mockResolvedValueOnce(
      ok({
        earned: 2,
        possible: 2,
        solution: { t0: 'b0', t1: 'b1' },
        finished: { score: 2, total: 2, percent: 100, stars: 3, cleared: true, next: null },
      }),
    );
    render(<Player play={play} />);
    const check = screen.getByRole('button', { name: 'Check' }) as HTMLButtonElement;
    expect(check.disabled).toBe(true);
    await userEvent.click(screen.getByRole('button', { name: 'cow' }));
    await userEvent.click(screen.getByRole('button', { name: 'Farm animals' }));
    await userEvent.click(screen.getByRole('button', { name: 'lion' }));
    await userEvent.click(screen.getByRole('button', { name: 'Wild animals' }));
    await userEvent.click(screen.getByRole('button', { name: 'Check' }));
    expect(send).toHaveBeenCalledWith('POST', '/games/play/plays/p1/answers', {
      round: 0,
      answer: { t0: 'b0', t1: 'b1' },
    });
    expect(screen.getByText(/Well done/)).toBeTruthy();
  });

  it('memory: matched pairs stay up and every flip is sent at the end', async () => {
    const play: PlayView = {
      ...base,
      game: 'memory',
      rounds: [
        {
          type: 'memory',
          cards: [
            { id: 'c0', text: 'big', pair: 'p0' },
            { id: 'c1', text: 'hot', pair: 'p1' },
            { id: 'c2', text: 'small', pair: 'p0' },
            { id: 'c3', text: 'cold', pair: 'p1' },
          ],
          answered: false,
        },
      ],
    };
    vi.mocked(send).mockResolvedValueOnce(
      ok({
        earned: 2,
        possible: 2,
        solution: null,
        finished: {
          score: 2,
          total: 2,
          percent: 100,
          stars: 3,
          cleared: true,
          next: { levelId: 'l2', title: 'Animals' },
        },
      }),
    );
    render(<Player play={play} />);
    const cards = screen.getAllByRole('button', { name: 'Hidden card' });
    await userEvent.click(cards[0] as HTMLElement);
    await userEvent.click(cards[2] as HTMLElement);
    expect(screen.getByRole('button', { name: 'big' }).className).toContain('found');
    await userEvent.click(screen.getAllByRole('button', { name: 'Hidden card' })[0] as HTMLElement);
    await userEvent.click(screen.getAllByRole('button', { name: 'Hidden card' })[0] as HTMLElement);
    expect(send).toHaveBeenCalledWith('POST', '/games/play/plays/p1/answers', {
      round: 0,
      answer: [
        ['c0', 'c2'],
        ['c1', 'c3'],
      ],
    });
    expect(screen.getByText(/“Animals” is open now/)).toBeTruthy();
  });

  it('word builder: tap letters, undo, and check the word', async () => {
    const play: PlayView = {
      ...base,
      game: 'word',
      rounds: [
        {
          type: 'word',
          hint: 'Opposite: small',
          tiles: ['g', 'i', 'b'],
          say: null,
          answered: false,
        },
      ],
    };
    vi.mocked(send).mockResolvedValueOnce(
      ok({
        earned: 1,
        possible: 1,
        solution: 'big',
        finished: { score: 1, total: 1, percent: 100, stars: 3, cleared: true, next: null },
      }),
    );
    render(<Player play={play} />);
    for (const l of ['b', 'g']) await userEvent.click(screen.getByRole('button', { name: l }));
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    for (const l of ['i', 'g']) await userEvent.click(screen.getByRole('button', { name: l }));
    await userEvent.click(screen.getByRole('button', { name: 'Check' }));
    expect(send).toHaveBeenCalledWith('POST', '/games/play/plays/p1/answers', {
      round: 0,
      answer: 'big',
    });
  });
});
