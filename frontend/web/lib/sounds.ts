'use client';

/** Short interface sounds (public/sounds, CC0). The same names exist in the Flutter app. */
export type Sound =
  | 'press'
  | 'toggle-on'
  | 'toggle-off'
  | 'success'
  | 'error'
  | 'notification'
  | 'receive'
  | 'achievement';

/** Per device, like the theme: on unless this browser turned it off in My account. */
const KEY = 'edura_sounds';
const VOLUME = 0.35;

export const soundsOn = () => {
  try {
    return localStorage.getItem(KEY) !== 'off';
  } catch {
    return false;
  }
};
export const setSoundsOn = (on: boolean) => {
  try {
    localStorage.setItem(KEY, on ? 'on' : 'off');
  } catch {}
};

const cache = new Map<Sound, HTMLAudioElement>();

/** Plays one sound; never throws (autoplay blocks, missing file, no audio device). */
export function play(name: Sound) {
  if (typeof window === 'undefined' || !soundsOn()) return;
  let a = cache.get(name);
  if (!a) {
    a = new Audio(`/sounds/${name}.mp3`);
    a.volume = VOLUME;
    cache.set(name, a);
  }
  a.currentTime = 0;
  // play() returns no promise in some browsers (and jsdom): `?.`, or this throws.
  void a.play()?.catch(() => {});
}
