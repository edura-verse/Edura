'use client';

import { useEffect, useState } from 'react';
import { Icon } from '../icons';

type V = { lang: string; name: string };

/** Urdu voice for Urdu-script text, else English (Pakistan, then UK, then any); null when the device has none. */
export function pickVoice<T extends V>(voices: T[], text: string): T | null {
  const urdu = /[؀-ۿ]/.test(text);
  const by = (p: (l: string) => boolean) => voices.find((v) => p(v.lang.toLowerCase())) ?? null;
  return urdu
    ? by((l) => l.startsWith('ur'))
    : (by((l) => l === 'en-pk') ?? by((l) => l === 'en-gb') ?? by((l) => l.startsWith('en')));
}

/** Reads plain text with the browser's own speech (free, no server). Hidden where speech is missing. */
export function ReadAloud({ text }: { text: string }) {
  const [ok, setOk] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  useEffect(() => {
    const has = typeof window !== 'undefined' && 'speechSynthesis' in window;
    setOk(has);
    if (has) window.speechSynthesis.getVoices(); // Chrome fills the voice list only after this first call
    return () => window.speechSynthesis?.cancel();
  }, []);
  if (!ok || !text.trim()) return null;
  return (
    <button
      type="button"
      className="icon-btn"
      aria-pressed={speaking}
      aria-label={speaking ? 'Stop reading' : 'Read aloud'}
      title={speaking ? 'Stop reading' : 'Read aloud'}
      onClick={() => {
        const s = window.speechSynthesis;
        if (speaking) {
          s.cancel();
          setSpeaking(false);
          return;
        }
        s.cancel();
        const u = new SpeechSynthesisUtterance(text.slice(0, 5000));
        const v = pickVoice(s.getVoices(), text);
        if (v) {
          u.voice = v as SpeechSynthesisVoice;
          u.lang = v.lang;
        }
        u.onend = u.onerror = () => setSpeaking(false);
        s.speak(u);
        setSpeaking(true);
      }}
    >
      <Icon name="volume" size={18} />
    </button>
  );
}
