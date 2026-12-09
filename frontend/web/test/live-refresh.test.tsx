import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const refresh = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

import { LiveRefresh } from '../app/(app)/live-refresh';

/** A stand-in EventSource the test drives by hand. */
class FakeSource {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSED = 2;
  static last: FakeSource;
  readyState = FakeSource.CONNECTING;
  onopen: (() => void) | null = null;
  onmessage: ((m?: { data: string }) => void) | null = null;
  constructor(readonly url: string) {
    FakeSource.last = this;
  }
  open() {
    this.readyState = FakeSource.OPEN;
    this.onopen?.();
  }
  close() {
    this.readyState = FakeSource.CLOSED;
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  refresh.mockClear();
  vi.stubGlobal('EventSource', FakeSource);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('refreshes once per burst of events, and not on the first connect', () => {
  render(<LiveRefresh seconds={8} />);
  expect(FakeSource.last.url).toBe('/api/messages/stream');
  act(() => FakeSource.last.open());
  expect(refresh).not.toHaveBeenCalled();
  act(() => {
    FakeSource.last.onmessage?.();
    FakeSource.last.onmessage?.();
    vi.advanceTimersByTime(200);
  });
  expect(refresh).toHaveBeenCalledTimes(1);
});

it('passes "typing" on to the page without re-reading it', () => {
  render(<LiveRefresh seconds={8} />);
  act(() => FakeSource.last.open());
  const seen = vi.fn();
  window.addEventListener('edura:live', (e) => seen((e as CustomEvent).detail));
  act(() => {
    FakeSource.last.onmessage?.({ data: JSON.stringify({ threadId: 't1', typing: true }) });
    vi.advanceTimersByTime(200);
  });
  expect(seen).toHaveBeenCalledWith({ threadId: 't1', typing: true });
  expect(refresh).not.toHaveBeenCalled();
});

it('while the stream is open, only the 60 s safety refresh runs', () => {
  render(<LiveRefresh seconds={8} />);
  act(() => FakeSource.last.open());
  act(() => vi.advanceTimersByTime(56_000));
  expect(refresh).not.toHaveBeenCalled();
  act(() => vi.advanceTimersByTime(8_000));
  expect(refresh).toHaveBeenCalledTimes(1);
});

it('falls back to the old interval while the stream is down, and catches up on reconnect', () => {
  render(<LiveRefresh seconds={8} />);
  act(() => vi.advanceTimersByTime(8_000)); // never connected
  expect(refresh).toHaveBeenCalledTimes(1);
  act(() => FakeSource.last.open());
  act(() => FakeSource.last.open()); // the browser reconnected after a drop
  expect(refresh).toHaveBeenCalledTimes(2);
});

it('closes the stream when the page goes away', () => {
  const { unmount } = render(<LiveRefresh />);
  unmount();
  expect(FakeSource.last.readyState).toBe(FakeSource.CLOSED);
});
