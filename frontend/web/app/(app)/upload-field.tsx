'use client';

import { useState } from 'react';
import { messageFor } from '../../lib/client';
import { type FileRef, Media } from './media';

const ACCEPT = {
  image: 'image/png,image/jpeg,image/gif,image/webp',
  /** PNG or JPEG only: what certificate PDFs can draw. */
  picture: 'image/png,image/jpeg',
  audio: 'audio/mpeg,audio/ogg,audio/wav,audio/mp4,.mp3,.ogg,.wav,.m4a',
  pdf: 'application/pdf',
  any: 'image/*,audio/*,application/pdf',
} as const;
const OWN = {
  UNSUPPORTED_MEDIA_TYPE:
    'That file type is not allowed. Use a PNG, JPEG, GIF or WebP image, an MP3, OGG, WAV or M4A clip, or a PDF.',
  PAYLOAD_TOO_LARGE: 'That file is too large (images up to 5 MB, audio and PDFs up to 8 MB).',
  STORAGE_NOT_CONFIGURED: 'File uploads are not switched on for this organization yet.',
};

/**
 * Sends one file to the school's storage and reports what was stored. The bytes go to the app's own
 * address (never to a third party from the browser), and the server decides what the file is.
 */
export function UploadField({
  kind = 'any',
  value,
  onChange,
  label = 'Add a file',
}: {
  kind?: keyof typeof ACCEPT;
  value: FileRef | null;
  onChange: (f: FileRef | null) => void;
  label?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function pick(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch(`/api/files?name=${encodeURIComponent(file.name)}`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/octet-stream' },
        body: file,
      });
      const data = (await res.json().catch(() => ({}))) as {
        id?: string;
        kind?: string;
        code?: string;
      };
      if (res.ok && data.id) onChange({ id: data.id, kind: data.kind ?? null });
      else setErr(messageFor(data, OWN));
    } catch {
      setErr(messageFor('NETWORK'));
    }
    setBusy(false);
  }

  return (
    <div className="upload stack-sm">
      {value && <Media file={value} />}
      <div className="row">
        <label className="btn secondary small upload-pick">
          {busy ? 'Uploading…' : value ? 'Replace file' : label}
          <input
            type="file"
            accept={ACCEPT[kind]}
            disabled={busy}
            onChange={(e) => void pick(e.target.files?.[0])}
          />
        </label>
        {value && (
          <button type="button" className="btn secondary small" onClick={() => onChange(null)}>
            Remove
          </button>
        )}
      </div>
      {err && (
        <p role="alert" className="alert">
          {err}
        </p>
      )}
    </div>
  );
}
