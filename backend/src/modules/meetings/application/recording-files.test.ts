import { describe, expect, it } from 'vitest';
import { contentDisposition, cues, fileName, toSrt, toVtt } from './recording-files.js';

describe('subtitle cues', () => {
  it('starts each cue before the moment the sentence was finished, by its length', () => {
    const list = cues([
      { atMs: 30_000, name: 'Ali', text: 'x'.repeat(40) }, // 40 × 65 ms = 2.6 s
      { atMs: 5_000, name: 'Sara', text: 'Hi' }, // short: at least 1 s
      { atMs: 500, name: 'Sara', text: 'y'.repeat(400) }, // long, near the start: from 0
    ]);
    expect(list.map((c) => [c.startMs, c.endMs, c.name])).toEqual([
      [0, 2_500, 'Sara'],
      [4_000, 7_000, 'Sara'],
      [27_400, 32_000, 'Ali'],
    ]);
  });
});

describe('subtitle files', () => {
  const list = cues([
    { atMs: 3_000, name: 'Ali <b>', text: 'one & two --> three\nfour' },
    { atMs: 3_725_500, name: 'Sara', text: 'Later' },
  ]);
  it('writes SRT that a player can parse, whatever the text says', () => {
    expect(toSrt(list)).toBe(
      '1\n00:00:01,440 --> 00:00:05,000\nAli <b>: one & two -> three four\n\n' +
        '2\n01:02:04,500 --> 01:02:07,500\nSara: Later\n',
    );
  });
  it('writes WebVTT with the speaker as a voice and the text escaped', () => {
    expect(toVtt(list)).toBe(
      'WEBVTT\n\n' +
        '00:00:01.440 --> 00:00:05.000\n<v Ali &lt;b&gt;>one &amp; two -&gt; three four\n\n' +
        '01:02:04.500 --> 01:02:07.500\n<v Sara>Later\n',
    );
  });
  it('names files after the meeting and its Pakistan date, safely', () => {
    const d = new Date('2026-12-09T20:30:00Z'); // 10 December in Karachi
    expect(fileName('Maths: "Algebra" / 9B', d, 'mp4')).toBe('Maths Algebra 9B 2026-12-10.mp4');
    expect(fileName('ریاضی', d, 'srt')).toBe('ریاضی 2026-12-10.srt');
    expect(contentDisposition('ریاضی 2026-12-10.mp4')).toBe(
      `attachment; filename="_____ 2026-12-10.mp4"; filename*=UTF-8''%D8%B1%DB%8C%D8%A7%D8%B6%DB%8C%202026-12-10.mp4`,
    );
  });
});
