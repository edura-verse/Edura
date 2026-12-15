'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type KeyboardEvent, type PointerEvent, useRef, useState } from 'react';
import { fieldProblems, messageFor, send } from '../../../../lib/client';
import { fileUrl } from '../../media';
import { UploadField } from '../../upload-field';
import { postPdf } from '../certificates/shared';
import s from '../certificates.module.css';
import { type Template, TemplateGrid } from '../template-grid';

const KEYS = ['name', 'title', 'body', 'date', 'serial', 'signature'] as const;
type Key = (typeof KEYS)[number];
interface Field {
  x: number;
  y: number;
  size: number;
  color: string;
}
type Fields = Record<Key, Field | null>;
type Orientation = 'landscape' | 'portrait';
export interface Design {
  id: string;
  name: string;
  fileId: string;
  orientation: Orientation;
  fields: { name: Field } & Partial<Fields>;
}

const LABEL: Record<Key, string> = {
  name: 'Student name',
  title: 'Title',
  body: 'Wording',
  date: 'Date',
  serial: 'Serial number',
  signature: 'Signature',
};
const SAMPLE: Record<Key, string> = {
  name: 'Student Name',
  title: 'Certificate of Merit',
  body: 'For outstanding performance this term.',
  date: new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }),
  serial: 'Serial CRT-2026-0000',
  signature: 'Signature',
};
const START: Record<Key, Field> = {
  title: { x: 50, y: 28, size: 30, color: '#1f2937' },
  name: { x: 50, y: 45, size: 36, color: '#1f2937' },
  body: { x: 50, y: 60, size: 14, color: '#374151' },
  date: { x: 25, y: 85, size: 12, color: '#374151' },
  serial: { x: 50, y: 93, size: 9, color: '#6b7280' },
  signature: { x: 75, y: 85, size: 12, color: '#374151' },
};
/** A4 in points: the text size on screen follows the page width. */
const PAGE_W: Record<Orientation, number> = { landscape: 841.89, portrait: 595.28 };
const clamp = (n: number) => Math.round(Math.min(100, Math.max(0, n)) * 10) / 10;

/** The organization's certificate designs. New and Edit open the editor on its own page. */
export function Designs({ designs }: { designs: Design[] }) {
  const router = useRouter();
  const [confirming, setConfirming] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function archive(id: string) {
    const res = await send('DELETE', `/certificates/designs/${id}`);
    setConfirming(null);
    if (!res.ok) return setErr(messageFor(res.data.code));
    router.refresh();
  }

  return (
    <section className="card">
      <header className="card-head">
        <h2>Your designs</h2>
        <Link className="btn small" href="/results/certificate-designs/edit">
          New design
        </Link>
      </header>
      {err && (
        <p role="alert" className="alert">
          {err}
        </p>
      )}
      {designs.length === 0 ? (
        <p className="empty-state">
          No designs yet. Upload a picture of your certificate to make one.
        </p>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Page</th>
                <th className="actions">Actions</th>
              </tr>
            </thead>
            <tbody>
              {designs.map((d) => (
                <tr key={d.id}>
                  <td>{d.name}</td>
                  <td>{d.orientation === 'portrait' ? 'Portrait' : 'Landscape'}</td>
                  <td className="actions">
                    <div className="row">
                      <Link
                        className="btn small secondary"
                        href={`/results/certificate-designs/edit?id=${d.id}`}
                      >
                        Edit
                      </Link>
                      {confirming === d.id ? (
                        <>
                          <span>Archive? Certificates already issued keep it.</span>
                          <button
                            type="button"
                            className="btn small secondary danger-text"
                            onClick={() => archive(d.id)}
                          >
                            Yes, archive
                          </button>
                          <button
                            type="button"
                            className="btn small secondary"
                            onClick={() => setConfirming(null)}
                          >
                            Keep
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          className="btn small secondary danger-text"
                          onClick={() => setConfirming(d.id)}
                        >
                          Archive
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/** The editor page's body: saving or cancelling goes back to the list. */
export function DesignEditor({ design }: { design: Design | null }) {
  const router = useRouter();
  return (
    <Editor
      design={design}
      onDone={() => {
        router.push('/results/certificate-designs');
        router.refresh();
      }}
    />
  );
}

function Editor({ design, onDone }: { design: Design | null; onDone: () => void }) {
  const [name, setName] = useState(design?.name ?? '');
  const [orientation, setOrientation] = useState<Orientation>(design?.orientation ?? 'landscape');
  const [fileId, setFileId] = useState(design?.fileId ?? '');
  const [fields, setFields] = useState<Fields>(
    () =>
      Object.fromEntries(
        KEYS.map((k) => [k, design ? (design.fields[k] ?? null) : START[k]]),
      ) as Fields,
  );
  const [sel, setSel] = useState<Key>('name');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const drag = useRef<{ key: Key; px: number; py: number; x: number; y: number } | null>(null);

  const set = (k: Key, f: Field | null) => setFields((all) => ({ ...all, [k]: f }));
  const move = (k: Key, x: number, y: number) => {
    const f = fields[k];
    if (f) set(k, { ...f, x: clamp(x), y: clamp(y) });
  };

  function down(e: PointerEvent<HTMLButtonElement>, k: Key) {
    const f = fields[k];
    if (!f) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { key: k, px: e.clientX, py: e.clientY, x: f.x, y: f.y };
    setSel(k);
  }
  function moving(e: PointerEvent<HTMLButtonElement>) {
    const d = drag.current;
    const r = stage.current?.getBoundingClientRect();
    if (!d || !r) return;
    move(
      d.key,
      d.x + ((e.clientX - d.px) / r.width) * 100,
      d.y + ((e.clientY - d.py) / r.height) * 100,
    );
  }
  function nudge(e: KeyboardEvent<HTMLButtonElement>, k: Key) {
    const step = e.shiftKey ? 5 : 0.5;
    const [dx, dy] =
      { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[
        e.key
      ] ?? [];
    const f = fields[k];
    if (dx === undefined || dy === undefined || !f) return;
    e.preventDefault();
    move(k, f.x + dx, f.y + dy);
  }

  const body = () => ({ fileId, orientation, fields: { ...fields, name: fields.name as Field } });
  const problem = (data: { code?: string; detail?: unknown }) =>
    fieldProblems(data, { name: 'Name', fileId: 'Background picture' }) ?? messageFor(data.code);

  async function preview() {
    setBusy(true);
    setMsg(null);
    const e = await postPdf('/certificates/designs/preview', body(), 'certificate-preview.pdf');
    setBusy(false);
    if (e) setMsg({ ok: false, text: e });
  }

  async function save() {
    if (!name.trim()) return setMsg({ ok: false, text: 'Give the design a name.' });
    setBusy(true);
    setMsg(null);
    const res = design
      ? await send('PATCH', `/certificates/designs/${design.id}`, { name, ...body() })
      : await send('POST', '/certificates/designs', { name, ...body() });
    setBusy(false);
    if (!res.ok) return setMsg({ ok: false, text: problem(res.data) });
    onDone();
  }

  const W = PAGE_W[orientation];
  return (
    <section className="card">
      <header className="card-head">
        <h2>{design ? `Edit ${design.name}` : 'New design'}</h2>
      </header>
      <div className="card-body form">
        <label>
          Name
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} required />
        </label>
        <label>
          Page
          <select
            value={orientation}
            onChange={(e) => setOrientation(e.target.value as Orientation)}
          >
            <option value="landscape">A4 landscape</option>
            <option value="portrait">A4 portrait</option>
          </select>
        </label>
        <div>
          <p className="hint">
            Background picture: a PNG or JPEG of the whole certificate without the student's
            details. It is stretched to fill the page.
          </p>
          <UploadField
            kind="picture"
            value={null}
            onChange={(f) => f && setFileId(f.id)}
            label={fileId ? 'Replace picture' : 'Upload picture'}
          />
        </div>
        <p className="hint">
          Drag each piece of text to its place. Or select one and use the arrow keys (hold Shift to
          move further).
        </p>
        <div
          ref={stage}
          className={s.stage}
          style={{
            aspectRatio: orientation === 'landscape' ? '297 / 210' : '210 / 297',
            maxWidth: orientation === 'landscape' ? 760 : 460,
            containerType: 'inline-size',
            backgroundImage: fileId ? `url(${fileUrl(fileId)})` : undefined,
          }}
        >
          {KEYS.map((k) => {
            const f = fields[k];
            if (!f) return null;
            return (
              <button
                key={k}
                type="button"
                className={s.tag}
                aria-pressed={sel === k}
                aria-label={`${LABEL[k]}: drag, or use the arrow keys to move`}
                style={{
                  left: `${f.x}%`,
                  top: `${f.y}%`,
                  color: f.color,
                  fontSize: `${(f.size / W) * 100}cqw`,
                  fontFamily:
                    k === 'name' || k === 'title' ? '"Times New Roman", serif' : undefined,
                  fontWeight: k === 'name' || k === 'title' ? 700 : 400,
                  fontStyle: k === 'name' ? 'italic' : 'normal',
                  borderTop: k === 'signature' ? `1px solid ${f.color}` : undefined,
                }}
                onPointerDown={(e) => down(e, k)}
                onPointerMove={moving}
                onPointerUp={() => {
                  drag.current = null;
                }}
                onFocus={() => setSel(k)}
                onKeyDown={(e) => nudge(e, k)}
              >
                {SAMPLE[k]}
              </button>
            );
          })}
        </div>
        <fieldset className="choice">
          <legend>Text on the certificate</legend>
          {KEYS.map((k) => {
            const f = fields[k];
            return (
              <div key={k} className={s.fieldRow}>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={!!f}
                    disabled={k === 'name'}
                    onChange={() => set(k, f ? null : START[k])}
                  />
                  <span>
                    <strong>{LABEL[k]}</strong>
                    {k === 'name' && ' (always shown)'}
                  </span>
                </label>
                {f && (
                  <>
                    <label>
                      Size (pt)
                      <input
                        type="number"
                        min={6}
                        max={96}
                        value={f.size}
                        onChange={(e) =>
                          set(k, { ...f, size: Math.min(96, Math.max(6, Number(e.target.value))) })
                        }
                      />
                    </label>
                    <label>
                      Colour
                      <input
                        type="color"
                        value={f.color}
                        onChange={(e) => set(k, { ...f, color: e.target.value })}
                      />
                    </label>
                  </>
                )}
              </div>
            );
          })}
        </fieldset>
        {msg && (
          <p role={msg.ok ? 'status' : 'alert'} className={msg.ok ? 'notice-ok' : 'alert'}>
            {msg.text}
          </p>
        )}
        <div className="row">
          <button type="button" className="btn" disabled={busy || !fileId} onClick={save}>
            {busy ? 'Working…' : 'Save design'}
          </button>
          <button
            type="button"
            className="btn secondary"
            disabled={busy || !fileId}
            onClick={preview}
          >
            Preview PDF
          </button>
          <button type="button" className="btn secondary" onClick={onDone}>
            Cancel
          </button>
        </div>
      </div>
    </section>
  );
}

/** The template every pathway certificate PDF uses. */
export function DefaultTemplate({ templates, value }: { templates: Template[]; value: string }) {
  const [key, setKey] = useState(value);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className="stack-sm">
      <p className="hint">The look used when a student downloads a pathway certificate.</p>
      <TemplateGrid templates={templates} value={key} onChange={setKey} />
      {msg && (
        <p role={msg.ok ? 'status' : 'alert'} className={msg.ok ? 'notice-ok' : 'alert'}>
          {msg.text}
        </p>
      )}
      <div className="row">
        <button
          type="button"
          className="btn"
          disabled={busy || !key}
          onClick={async () => {
            setBusy(true);
            const res = await send('PUT', '/certificates/settings', { defaultTemplate: key });
            setBusy(false);
            setMsg(
              res.ok
                ? { ok: true, text: 'Saved.' }
                : { ok: false, text: messageFor(res.data.code) },
            );
          }}
        >
          {busy ? 'Saving…' : 'Use this template'}
        </button>
      </div>
    </div>
  );
}
