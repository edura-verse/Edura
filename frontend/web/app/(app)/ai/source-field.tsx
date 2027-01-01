'use client';

import { useState } from 'react';
import { messageFor } from '../../../lib/client';
import { FileField } from '../file-field';

// The test creator's PDF: the server reads its text and the page sends that text with the form.

export interface Source {
  name: string;
  pages: number;
  fromPage: number;
  toPage: number;
  text: string;
  truncated?: boolean;
}

const OWN = {
  AI_PDF_NO_TEXT:
    'No text could be read from those pages. A scanned PDF has only pictures of pages; upload the original file instead.',
  UNSUPPORTED_MEDIA_TYPE: 'That file could not be read. Upload a PDF without a password.',
  PAYLOAD_TOO_LARGE: 'That PDF is too big: 20 MB and 300 pages at most.',
  VALIDATION_FAILED: 'Check the page numbers.',
};
const MOST_BYTES = 20 * 1024 * 1024;

export function SourceField({
  source,
  onSource,
  onBusy,
}: {
  source: Source | null;
  onSource: (s: Source | null) => void;
  onBusy: (busy: boolean) => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Bumped to empty the file box again.
  const [box, setBox] = useState(0);

  async function read(f: File, range?: { from: string; to: string }) {
    setError(null);
    if (f.size > MOST_BYTES) return setError(OWN.PAYLOAD_TOO_LARGE);
    const q = new URLSearchParams({ name: f.name.slice(0, 200) });
    if (range?.from) q.set('from', range.from);
    if (range?.to) q.set('to', range.to);
    setBusy(true);
    onBusy(true);
    try {
      const res = await fetch(`/api/ai-tools/source?${q}`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/octet-stream' },
        body: f,
      });
      const data = (await res.json().catch(() => ({}))) as Source & { code?: string };
      if (!res.ok) {
        setError(messageFor(data.code, OWN));
        return;
      }
      onSource(data);
      setFrom(String(data.fromPage));
      setTo(String(data.toPage));
    } catch {
      setError(messageFor('NETWORK'));
    } finally {
      setBusy(false);
      onBusy(false);
    }
  }

  function remove() {
    setFile(null);
    onSource(null);
    setError(null);
    setBox((n) => n + 1);
  }

  return (
    <div className="stack-sm">
      <label>
        Your PDF (optional)
        <FileField
          key={box}
          drop="PDF, up to 20 MB"
          accept=".pdf,application/pdf"
          busy={busy}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            setFile(f);
            onSource(null);
            void read(f);
          }}
        />
      </label>
      {file && (
        <div className="row page-range">
          <label>
            From page
            <input
              type="number"
              min={1}
              max={300}
              value={from}
              onChange={(e) => setFrom(e.target.value)}
            />
          </label>
          <label>
            To page
            <input
              type="number"
              min={1}
              max={300}
              value={to}
              onChange={(e) => setTo(e.target.value)}
            />
          </label>
          <button
            type="button"
            className="btn small secondary"
            disabled={busy}
            onClick={() => read(file, { from, to })}
          >
            Read these pages
          </button>
          <button type="button" className="btn small secondary" disabled={busy} onClick={remove}>
            Remove PDF
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className="alert">
          {error}
        </p>
      )}
      {source && (
        <p role="status" className={source.truncated ? 'alert warn' : 'muted'}>
          {source.truncated
            ? `This file is long: pages ${source.fromPage} to ${source.toPage} of ${source.pages} were read. Change the pages to use another part.`
            : `Pages ${source.fromPage} to ${source.toPage} of ${source.pages} were read.`}
        </p>
      )}
    </div>
  );
}
