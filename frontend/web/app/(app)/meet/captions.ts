/** The parts of the Web Speech API used here (not in every TypeScript DOM library). */
interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult:
    | ((e: {
        resultIndex: number;
        results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>;
      }) => void)
    | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  start(): void;
  abort(): void;
}
type RecognitionCtor = new () => Recognition;

const ctor = (): RecognitionCtor | undefined =>
  typeof window === 'undefined'
    ? undefined
    : ((window as unknown as { SpeechRecognition?: RecognitionCtor }).SpeechRecognition ??
      (window as unknown as { webkitSpeechRecognition?: RecognitionCtor }).webkitSpeechRecognition);

export const speechSupported = () => ctor() !== undefined;

export const LANGS = [
  { code: 'en-US', label: 'English' },
  { code: 'ur-PK', label: 'اردو' },
] as const;
const KEY = 'edura.captionLang';
export const savedLang = (): string => {
  const v = typeof localStorage === 'undefined' ? null : localStorage.getItem(KEY);
  return LANGS.some((l) => l.code === v) ? (v as string) : 'en-US';
};
export const saveLang = (code: string) => localStorage.setItem(KEY, code);

/**
 * The browser's own speech recognition on this person's microphone, while a recording runs and
 * they are unmuted. In Chrome the audio goes to Google's speech service (the user guide says so).
 * Chrome ends a session about every minute; it is restarted while still wanted.
 */
export class LiveCaptions {
  private r: Recognition | null = null;
  private lang = '';

  constructor(private readonly onSentence: (text: string) => void) {}

  set(on: boolean, lang: string): void {
    if (on && this.r && this.lang === lang) return;
    this.stop();
    const C = ctor();
    if (!on || !C) return;
    const r = new C();
    r.lang = lang;
    r.continuous = true;
    r.interimResults = false;
    r.onresult = (e) => {
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        const text = res?.isFinal ? res[0].transcript.replace(/\s+/g, ' ').trim() : '';
        if (text) this.onSentence(text.slice(0, 500));
      }
    };
    r.onend = () => {
      if (this.r !== r) return;
      setTimeout(() => {
        if (this.r === r)
          try {
            r.start();
          } catch {
            // already started
          }
      }, 250);
    };
    r.onerror = (e) => {
      // No microphone permission, or the speech service is blocked: stop trying.
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') this.stop();
    };
    this.r = r;
    this.lang = lang;
    r.start();
  }

  stop(): void {
    const r = this.r;
    this.r = null;
    r?.abort();
  }
}
