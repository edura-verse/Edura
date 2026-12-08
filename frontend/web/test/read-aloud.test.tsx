import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { pickVoice, ReadAloud } from '../app/(app)/read-aloud';
import { plain } from '../lib/markdown';

const V = [
  { lang: 'en-US', name: 'US' },
  { lang: 'en-GB', name: 'GB' },
  { lang: 'ur-PK', name: 'Urdu' },
];

describe('pickVoice', () => {
  it('uses Urdu for Urdu text', () => expect(pickVoice(V, 'آج کی حاضری')?.name).toBe('Urdu'));
  it('prefers en-PK then en-GB for English', () => {
    expect(pickVoice(V, 'Hello')?.name).toBe('GB');
    expect(pickVoice([...V, { lang: 'en-PK', name: 'PK' }], 'Hello')?.name).toBe('PK');
  });
  it('returns null when nothing fits', () =>
    expect(pickVoice([{ lang: 'fr-FR', name: 'F' }], 'Hello')).toBeNull());
});

describe('plain', () => {
  it('drops the formatting marks and links so only words are read', () => {
    expect(plain('# Title\n\nSome **bold** and *soft* words\n\n- one\n- two')).toBe(
      'Title\n\nSome bold and soft words\n\none\ntwo',
    );
    expect(plain('Read https://x.test/a now')).toBe('Read  now');
  });
});

describe('ReadAloud', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    // @ts-expect-error jsdom has no speech; remove what the test added
    delete window.speechSynthesis;
  });

  it('is hidden where the browser cannot speak', () => {
    const { container } = render(<ReadAloud text="Hello" />);
    expect(container.firstChild).toBeNull();
  });

  it('speaks the text, then stops it on a second press', () => {
    const synth = { speak: vi.fn(), cancel: vi.fn(), getVoices: () => V };
    vi.stubGlobal('speechSynthesis', synth);
    vi.stubGlobal(
      'SpeechSynthesisUtterance',
      class {
        voice: unknown;
        lang = '';
        constructor(public text: string) {}
      },
    );
    render(<ReadAloud text="Hello class" />);
    fireEvent.click(screen.getByRole('button', { name: 'Read aloud' }));
    expect(synth.speak).toHaveBeenCalledTimes(1);
    expect(synth.speak.mock.calls[0][0]).toMatchObject({ text: 'Hello class', lang: 'en-GB' });
    fireEvent.click(screen.getByRole('button', { name: 'Stop reading' }));
    expect(screen.getByRole('button', { name: 'Read aloud' })).toBeTruthy();
  });
});
