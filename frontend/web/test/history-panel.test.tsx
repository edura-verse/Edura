import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { HistoryPanel } from '../app/(app)/history-panel';
import { fmtDateTime } from '../lib/format';
import { apiGet } from '../lib/session';

vi.mock('../lib/session', () => ({ apiGet: vi.fn() }));

const show = async () => render(await HistoryPanel({ type: 'user', id: 'u1' }));

describe('History panel', () => {
  it('lists what happened, newest first, with Pakistan-time dates', async () => {
    vi.mocked(apiGet).mockResolvedValue([
      { id: '1', at: '2026-12-08 21:56:44.123456+00', text: 'Ayesha Khan added student Ali' },
      {
        id: '2',
        at: '2026-12-07 08:00:00+00',
        text: 'Ayesha Khan updated Ali’s profile: phone changed',
      },
    ]);
    await show();
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    expect(screen.getByText('Ayesha Khan added student Ali')).toBeTruthy();
    expect(screen.getByText(fmtDateTime('2026-12-08 21:56:44.123456+00'))).toBeTruthy();
    expect(fmtDateTime('2026-12-08 21:56:44+00')).toContain('02:56'); // Pakistan is UTC+5
  });

  it('says nothing has happened yet when there is no history', async () => {
    vi.mocked(apiGet).mockResolvedValue([]);
    await show();
    expect(screen.getByText('No changes recorded yet.')).toBeTruthy();
  });

  it('says it could not load, instead of "no changes", when the request failed', async () => {
    vi.mocked(apiGet).mockResolvedValue(null);
    await show();
    expect(screen.getByText(/Could not load history/)).toBeTruthy();
    expect(screen.queryByText('No changes recorded yet.')).toBeNull();
  });
});
