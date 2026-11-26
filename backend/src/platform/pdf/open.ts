import { AppError } from '../errors/app-error.js';

export const MAX_PAGES = 300;

/** Opens an uploaded PDF for reading its text only: no font loading, no network, no scripts. */
export async function openPdf(bytes: Uint8Array) {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  let doc: Awaited<ReturnType<typeof getDocument>['promise']>;
  try {
    doc = await getDocument({
      data: new Uint8Array(bytes),
      useWorkerFetch: false,
      enableXfa: false,
      disableFontFace: true,
      useSystemFonts: false,
      isOffscreenCanvasSupported: false,
      stopAtErrors: false,
      verbosity: 0,
    }).promise;
  } catch {
    throw new AppError('UNSUPPORTED_MEDIA_TYPE');
  }
  if (doc.numPages > MAX_PAGES) {
    await doc.destroy();
    throw new AppError('PAYLOAD_TOO_LARGE');
  }
  return doc;
}
