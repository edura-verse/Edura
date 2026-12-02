import { sniff } from '../../files/application/files.service.js';

export type ChatKind = 'image' | 'video' | 'audio' | 'voice' | 'doc';
const MB = 1024 * 1024;
export const CHAT_LIMITS: Record<ChatKind, number> = {
  image: 5 * MB,
  video: 20 * MB,
  audio: 8 * MB,
  voice: 6 * MB, // 5 minutes of browser-recorded speech is 1-4 MB
  doc: 10 * MB,
};
export const VOICE_MAX_S = 300;

const at = (b: Buffer, s: string, i = 0) => b.subarray(i, i + s.length).toString('latin1') === s;
const EBML = (b: Buffer) => b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3;
const ext = (name: string) => name.toLowerCase().match(/\.([a-z0-9]{1,5})$/)?.[1] ?? '';

const OOXML: Record<string, string> = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};
const OLE: Record<string, string> = {
  doc: 'application/msword',
  xls: 'application/vnd.ms-excel',
  ppt: 'application/vnd.ms-powerpoint',
};
const utf8 = new TextDecoder('utf-8', { fatal: true });

/**
 * What a chat file really is, from its bytes (the name only picks between formats that share a
 * container, e.g. .docx vs .xlsx, and never makes a file acceptable on its own). Anything not
 * listed is refused: zip archives, programs, HTML, SVG.
 */
export function sniffChat(
  b: Buffer,
  name: string,
  voice = false,
): { kind: ChatKind; contentType: string } | null {
  if (voice) {
    if (EBML(b)) return { kind: 'voice', contentType: 'audio/webm' };
    if (at(b, 'OggS')) return { kind: 'voice', contentType: 'audio/ogg' };
    if (at(b, 'ftyp', 4)) return { kind: 'voice', contentType: 'audio/mp4' };
    return null;
  }
  const known = sniff(b);
  if (known)
    return { kind: known.kind === 'pdf' ? 'doc' : known.kind, contentType: known.contentType };
  if (at(b, 'ftyp', 4))
    return { kind: 'video', contentType: at(b, 'qt  ', 8) ? 'video/quicktime' : 'video/mp4' };
  if (EBML(b)) return { kind: 'video', contentType: 'video/webm' };
  const e = ext(name);
  // Office files are zips; only ones that carry the Office manifest pass, never a plain zip.
  if (at(b, 'PK\x03\x04') && OOXML[e] && b.includes('[Content_Types].xml'))
    return { kind: 'doc', contentType: OOXML[e] };
  if (
    b.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) &&
    OLE[e]
  )
    return { kind: 'doc', contentType: OLE[e] };
  if (e === 'txt' || e === 'csv') {
    try {
      utf8.decode(b);
    } catch {
      return null;
    }
    if (!b.includes(0))
      return { kind: 'doc', contentType: e === 'csv' ? 'text/csv' : 'text/plain' };
  }
  return null;
}

/** How a message with no text shows in the chat list and in notifications. */
export function fileLabel(f: { kind: string; name: string; duration: number | null }) {
  if (f.kind === 'voice') {
    const s = f.duration ?? 0;
    return `Voice message (${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')})`;
  }
  if (f.kind === 'doc') return `Document: ${f.name}`;
  return { image: 'Photo', video: 'Video', audio: 'Audio' }[f.kind] ?? 'File';
}
