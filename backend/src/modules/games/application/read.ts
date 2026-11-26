import { unzipSync } from 'fflate';
import { AppError } from '../../../platform/errors/app-error.js';
import { type OutTopic, toOutline } from './outline.js';
import { readDocx, readPptx } from './read-office.js';
import { readPdf } from './read-pdf.js';

export const MAX_UPLOAD = 20 * 1024 * 1024;

/** Decided from the bytes, never the file name. Old binary .doc/.ppt get their own message. */
export function kindOf(bytes: Uint8Array): 'pdf' | 'docx' | 'pptx' {
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 8));
  if (head.startsWith('%PDF-')) return 'pdf';
  if (head.startsWith('\xD0\xCF\x11\xE0')) throw new AppError('GAMES_OLD_FILE_FORMAT');
  if (head.startsWith('PK\x03\x04')) {
    const names: string[] = [];
    try {
      unzipSync(bytes, { filter: (f) => names.push(f.name) < 0 }); // lists names, unzips nothing
    } catch {
      throw new AppError('UNSUPPORTED_MEDIA_TYPE');
    }
    if (names.includes('word/document.xml')) return 'docx';
    if (names.includes('ppt/presentation.xml')) return 'pptx';
  }
  throw new AppError('UNSUPPORTED_MEDIA_TYPE');
}

/** A teacher's course file as topics and levels of text blocks (the rules come after). */
export async function readCourseFile(bytes: Uint8Array, name: string): Promise<OutTopic[]> {
  if (bytes.length > MAX_UPLOAD) throw new AppError('PAYLOAD_TOO_LARGE');
  const kind = kindOf(bytes);
  const pieces =
    kind === 'pdf' ? await readPdf(bytes) : kind === 'docx' ? readDocx(bytes) : readPptx(bytes);
  if (!pieces.some((p) => p.kind !== 'heading')) throw new AppError('GAMES_NO_TEXT');
  return toOutline(pieces, name);
}
