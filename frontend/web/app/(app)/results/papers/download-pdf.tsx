'use client';

import { useEffect } from 'react';

/**
 * Saves the paper as a PDF through the browser's (or the Android app's) print screen with
 * "Save as PDF": real text, the exact printed layout, Urdu included. The page title becomes the
 * file name until printing is over.
 */
function save(fileName: string) {
  const before = document.title;
  document.title = fileName;
  window.addEventListener('afterprint', () => (document.title = before), { once: true });
  window.print();
}

export function DownloadPdf({ fileName, auto }: { fileName: string; auto?: boolean }) {
  // biome-ignore lint/correctness/useExhaustiveDependencies: open the save screen once, on arrival
  useEffect(() => {
    if (auto) save(fileName);
  }, []);
  return (
    <button type="button" className="btn no-print" onClick={() => save(fileName)}>
      Download PDF
    </button>
  );
}
