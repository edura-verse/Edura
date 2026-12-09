import { describe, expect, it } from 'vitest';
import { fileLabel, sniffChat } from './attachments.js';

const head = (h: number[] | string, size = 64) => {
  const b = Buffer.alloc(size);
  Buffer.from(h as string, typeof h === 'string' ? 'latin1' : undefined).copy(b);
  return b;
};
const zip = (inside: string) =>
  Buffer.concat([Buffer.from('PK\x03\x04', 'latin1'), Buffer.alloc(26), Buffer.from(inside)]);
const kind = (b: Buffer, name: string, voice = false) =>
  sniffChat(b, name, voice)?.contentType ?? null;

describe('what a chat file is', () => {
  it('knows photos, videos, audio and PDFs from their bytes', () => {
    expect(kind(head([0xff, 0xd8, 0xff]), 'x.bin')).toBe('image/jpeg');
    expect(kind(head('\0\0\0\x18ftypmp42'), 'clip.mp4')).toBe('video/mp4');
    expect(kind(head('\0\0\0\x14ftypqt  '), 'clip.mov')).toBe('video/quicktime');
    expect(kind(head([0x1a, 0x45, 0xdf, 0xa3]), 'clip.webm')).toBe('video/webm');
    expect(kind(head('\0\0\0\x20ftypM4A '), 'a.m4a')).toBe('audio/mp4');
    expect(sniffChat(head('%PDF-1.7'), 'r.pdf')?.kind).toBe('doc');
  });

  it('takes Office files only with the Office manifest, never a plain zip or a renamed one', () => {
    expect(kind(zip('[Content_Types].xml word/'), 'r.docx')).toMatch(/wordprocessingml/);
    expect(kind(zip('[Content_Types].xml xl/'), 'r.xlsx')).toMatch(/spreadsheetml/);
    expect(kind(zip('evil.exe'), 'r.docx')).toBeNull();
    expect(kind(zip('[Content_Types].xml'), 'r.zip')).toBeNull();
    expect(kind(head([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), 'old.doc')).toBe(
      'application/msword',
    );
  });

  it('takes text only when it is UTF-8 without NUL bytes', () => {
    expect(kind(Buffer.from('name,mark\nAli,9\n'), 'marks.csv')).toBe('text/csv');
    expect(kind(Buffer.from('سلام'), 'note.txt')).toBe('text/plain');
    expect(kind(Buffer.from([0x41, 0, 0x42]), 'note.txt')).toBeNull();
    expect(kind(Buffer.from([0x41, 0xc3, 0x28]), 'note.txt')).toBeNull();
    expect(kind(Buffer.from('<html><script>'), 'page.html')).toBeNull();
    expect(kind(Buffer.from('<svg onload=x>'), 'pic.svg')).toBeNull();
  });

  it('accepts only recorder formats as a voice message', () => {
    expect(sniffChat(head([0x1a, 0x45, 0xdf, 0xa3]), 'v', true)).toEqual({
      kind: 'voice',
      contentType: 'audio/webm',
    });
    expect(kind(head('OggS'), 'v', true)).toBe('audio/ogg');
    expect(kind(head('\0\0\0\x18ftypmp42'), 'v', true)).toBe('audio/mp4');
    expect(kind(head('%PDF-1.7'), 'v', true)).toBeNull();
  });

  it('labels messages that carry only a file', () => {
    expect(fileLabel({ kind: 'voice', name: 'v', duration: 42 })).toBe('Voice message (0:42)');
    expect(fileLabel({ kind: 'voice', name: 'v', duration: 125 })).toBe('Voice message (2:05)');
    expect(fileLabel({ kind: 'doc', name: 'fees.pdf', duration: null })).toBe('Document: fees.pdf');
    expect(fileLabel({ kind: 'image', name: 'a', duration: null })).toBe('Photo');
  });
});
