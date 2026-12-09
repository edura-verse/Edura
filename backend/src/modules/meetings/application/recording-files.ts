import { awsEncode } from '../../../platform/storage/sigv4.js';

/** One subtitle on screen: from startMs to endMs of the recording. */
export interface Cue {
  startMs: number;
  endMs: number;
  name: string;
  text: string;
}

/** Normal speech is about 15 characters a second. */
const MS_PER_CHAR = 65;
const AFTER_MS = 2000;

/**
 * Subtitle timing (the only place it is worked out). Speech recognition reports a sentence once
 * it is finished, so the cue starts before at_ms by roughly the time it took to say (1 to 8 s)
 * and stays 2 s after. Two people talking at once give overlapping cues; players stack them.
 */
export function cues(rows: { atMs: number; name: string; text: string }[]): Cue[] {
  return [...rows]
    .sort((a, b) => a.atMs - b.atMs)
    .map((r) => ({
      startMs: Math.max(0, r.atMs - Math.min(8000, Math.max(1000, r.text.length * MS_PER_CHAR))),
      endMs: r.atMs + AFTER_MS,
      name: r.name,
      text: r.text,
    }));
}

/** One line, and never the "-->" that separates cue times. */
const line = (s: string) => s.replace(/\s+/g, ' ').replace(/-->/g, '->').trim();
const stamp = (ms: number, sep: ',' | '.') => {
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${p(Math.floor(ms / 3_600_000))}:${p(Math.floor(ms / 60_000) % 60)}:${p(Math.floor(ms / 1000) % 60)}${sep}${p(ms % 1000, 3)}`;
};

export function toSrt(list: Cue[]): string {
  return list
    .map(
      (c, i) =>
        `${i + 1}\n${stamp(c.startMs, ',')} --> ${stamp(c.endMs, ',')}\n${line(`${c.name}: ${c.text}`)}\n`,
    )
    .join('\n');
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function toVtt(list: Cue[]): string {
  return `WEBVTT\n\n${list
    .map(
      (c) =>
        `${stamp(c.startMs, '.')} --> ${stamp(c.endMs, '.')}\n<v ${esc(line(c.name))}>${esc(line(c.text))}\n`,
    )
    .join('\n')}`;
}

/** "Maths class 2026-12-09.mp4": the meeting's title and its date in Pakistan. */
export function fileName(title: string, startedAt: Date, ext: 'mp4' | 'srt'): string {
  const day = startedAt.toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' });
  const safe = title
    .replace(/[\\/:*?"<>|\p{Cc}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100);
  return `${safe || 'Meeting'} ${day}.${ext}`;
}

/** A download header that keeps non-English titles (RFC 6266 filename*). */
export function contentDisposition(name: string): string {
  return `attachment; filename="${name.replace(/[^\x20-\x7e]|"/g, '_')}"; filename*=UTF-8''${awsEncode(name)}`;
}
