'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { messageFor, send } from '../../../lib/client';
import { Glyph, mmss, SendIcon, sizeLabel } from './bits';
import s from './messages.module.css';

const MB = 1024 * 1024;
type Kind = 'image' | 'video' | 'audio' | 'doc';
/** Same caps as the server (attachments.ts); checked here first so nothing too big is uploaded. */
const CAP: Record<Kind, number> = { image: 5 * MB, video: 20 * MB, audio: 8 * MB, doc: 10 * MB };
const CAP_TEXT: Record<Kind, string> = {
  image: 'Photos can be up to 5 MB.',
  video: 'Videos can be up to 20 MB (about 1 to 2 minutes).',
  audio: 'Audio files can be up to 8 MB.',
  doc: 'Documents can be up to 10 MB.',
};
const DOCS = '.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv';
export const VOICE_MAX_S = 300;
const OWN = {
  UNSUPPORTED_MEDIA_TYPE:
    'That type of file cannot be sent. Send photos, videos, audio, PDF, Word, Excel, PowerPoint or text files.',
  PAYLOAD_TOO_LARGE: 'That file is too large.',
  STORAGE_NOT_CONFIGURED: 'Sending files is not switched on for this organization yet.',
  AUTHZ_PERMISSION_DENIED: 'You cannot write to that person.',
  CAMPUS_NOT_ALLOWED: 'You can only write to people on your own campus.',
};

export function kindOf(f: { type: string; name: string }): Kind | null {
  if (f.type.startsWith('image/')) return 'image';
  if (/^video\/(mp4|quicktime|webm)$/.test(f.type)) return 'video';
  if (f.type.startsWith('audio/')) return 'audio';
  if (/\.(pdf|docx?|xlsx?|pptx?|txt|csv)$/i.test(f.name)) return 'doc';
  return null;
}

/** Big phone photos (and HEIC) become a JPEG of at most 1600 px: a 6 MB photo sends as ~400 KB. */
async function shrink(f: File): Promise<{ blob: Blob; name: string }> {
  if (f.type === 'image/gif' || (f.size < MB && /^image\/(png|jpeg|webp)$/.test(f.type)))
    return { blob: f, name: f.name };
  try {
    const bmp = await createImageBitmap(f);
    const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k);
    c.height = Math.round(bmp.height * k);
    c.getContext('2d')?.drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/jpeg', 0.85));
    return blob
      ? { blob, name: f.name.replace(/\.[^.]*$/, '') + '.jpg' }
      : { blob: f, name: f.name };
  } catch {
    return { blob: f, name: f.name };
  }
}

type Up = { ok: boolean; data: { id?: string; code?: string } };
/** Raw bytes to the chat upload route, with progress (fetch cannot report upload progress). */
function upload(blob: Blob, query: string, pct: (n: number) => void): Promise<Up> {
  return new Promise((done) => {
    const x = new XMLHttpRequest();
    x.open('POST', `/api/messages/upload?${query}`);
    x.setRequestHeader('content-type', 'application/octet-stream');
    x.upload.onprogress = (e) => e.lengthComputable && pct(Math.round((e.loaded / e.total) * 100));
    x.onload = () => {
      let data = {};
      try {
        data = JSON.parse(x.responseText);
      } catch {}
      done({ ok: x.status >= 200 && x.status < 300, data });
    };
    x.onerror = () => done({ ok: false, data: { code: 'NETWORK' } });
    x.send(blob);
  });
}

interface Item {
  key: number;
  blob: Blob;
  name: string;
  kind: Kind;
  url: string;
  err?: string;
  pct?: number;
}

const MENU = [
  { key: 'doc', label: 'Document', glyph: 'doc', accept: DOCS },
  { key: 'media', label: 'Photos & videos', glyph: 'photo', accept: 'image/*,video/*' },
  { key: 'camera', label: 'Camera', glyph: 'camera', accept: 'image/*,video/*', capture: true },
  { key: 'audio', label: 'Audio', glyph: 'audio', accept: 'audio/*' },
] as const;

/**
 * The message bar: text, files (paperclip menu, each file sent as its own message with the caption
 * on the first) and voice messages (tap the mic, up to 5 minutes). Without `id`, the first message
 * starts the chat with `to`.
 */
export function Composer({ id, to }: { id?: string; to?: string }) {
  const router = useRouter();
  const [body, setBody] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [menu, setMenu] = useState(false);
  const [touch, setTouch] = useState(false);
  const [items, setItems] = useState<Item[]>([]);
  const [rec, setRec] = useState<number | null>(null); // seconds recorded, while recording
  // Whether this server can take files at all: off, the buttons say so instead of failing.
  const [files, setFiles] = useState(true);
  const inputs = useRef<Record<string, HTMLInputElement | null>>({});
  const recorder = useRef<{ r: MediaRecorder; start: number; keep: boolean } | null>(null);
  const seq = useRef(0);
  const typedAt = useRef(0);

  useEffect(() => setTouch(window.matchMedia?.('(pointer: coarse)').matches ?? false), []);
  useEffect(() => {
    let gone = false;
    Promise.resolve()
      .then(() => fetch('/api/messages/abilities', { credentials: 'same-origin' }))
      .then((r) => (r.ok ? r.json() : null))
      .then((a: { files?: boolean } | null) => !gone && a?.files === false && setFiles(false))
      .catch(() => undefined);
    return () => {
      gone = true;
    };
  }, []);
  useEffect(() => {
    if (!menu) return;
    const close = (e: Event) =>
      (e instanceof KeyboardEvent ? e.key === 'Escape' : true) && setMenu(false);
    document.addEventListener('keydown', close);
    document.addEventListener('click', close);
    return () => {
      document.removeEventListener('keydown', close);
      document.removeEventListener('click', close);
    };
  }, [menu]);
  // Free the previews when the tray empties or the screen closes.
  const urls = useRef<string[]>([]);
  urls.current = items.map((i) => i.url);
  useEffect(
    () => () => {
      for (const u of urls.current) URL.revokeObjectURL(u);
    },
    [],
  );
  // A recording left running when the screen closes is thrown away.
  useEffect(
    () => () => {
      if (recorder.current) {
        recorder.current.keep = false;
        recorder.current.r.stop();
      }
    },
    [],
  );

  /** One message; returns the conversation id (a new chat gets one from its first message). */
  async function post(thread: string | undefined, payload: { body?: string; fileId?: string }) {
    const { ok, data } = thread
      ? await send('POST', `/messages/threads/${thread}/messages`, payload)
      : await send('POST', '/messages/threads', { toUserId: to, ...payload });
    if (!ok) {
      setErr(
        data.code === 'AUTHZ_PERMISSION_DENIED' && thread
          ? 'You can no longer send messages to this person, but you can still read this conversation.'
          : `That message did not send. ${messageFor(data.code, OWN)} What you wrote is still here.`,
      );
      return null;
    }
    return thread ?? (typeof data.id === 'string' ? data.id : null);
  }
  function finish(thread: string | null) {
    if (!thread) return;
    if (!id) router.push(`/messages/${thread}`);
    else router.refresh();
  }

  async function add(list: FileList | null) {
    setMenu(false);
    setErr(null);
    const picked: Item[] = [];
    for (const f of Array.from(list ?? []).slice(0, 10)) {
      const kind = kindOf(f);
      const { blob, name } = kind === 'image' ? await shrink(f) : { blob: f, name: f.name };
      picked.push({
        key: ++seq.current,
        blob,
        name,
        kind: kind ?? 'doc',
        url: URL.createObjectURL(blob),
        err: !kind
          ? OWN.UNSUPPORTED_MEDIA_TYPE
          : blob.size > CAP[kind]
            ? CAP_TEXT[kind]
            : undefined,
      });
    }
    setItems((x) => [...x, ...picked].slice(0, 10));
  }
  function drop(key: number) {
    setItems((x) => {
      const gone = x.find((i) => i.key === key);
      if (gone) URL.revokeObjectURL(gone.url);
      return x.filter((i) => i.key !== key);
    });
  }

  async function sendText() {
    const thread = await post(id, { body });
    if (thread) {
      setBody('');
      finish(thread);
    }
  }
  async function sendFiles() {
    let thread = id;
    let caption = body.trim();
    for (const it of items) {
      const up = await upload(it.blob, `name=${encodeURIComponent(it.name)}`, (pct) =>
        setItems((x) => x.map((i) => (i.key === it.key ? { ...i, pct } : i))),
      );
      if (!up.ok || !up.data.id) {
        setItems((x) =>
          x.map((i) =>
            i.key === it.key ? { ...i, pct: undefined, err: messageFor(up.data.code, OWN) } : i,
          ),
        );
        break;
      }
      const t = await post(thread, { fileId: up.data.id, ...(caption ? { body: caption } : {}) });
      if (!t) break;
      thread = t;
      caption = '';
      setBody('');
      drop(it.key);
    }
    finish(thread ?? null);
  }

  async function startVoice() {
    setErr(null);
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setErr('This browser cannot record voice messages.');
      return;
    }
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      setErr(
        'Edura cannot use your microphone. Allow the microphone for this site in your browser settings, then try again.',
      );
      return;
    }
    const type = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4'].find((t) =>
      MediaRecorder.isTypeSupported?.(t),
    );
    const r = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
    const chunks: Blob[] = [];
    const me = { r, start: Date.now(), keep: true };
    recorder.current = me;
    r.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    r.onstop = () => {
      for (const t of stream.getTracks()) t.stop();
      recorder.current = null;
      setRec(null);
      const secs = Math.min(Math.round((Date.now() - me.start) / 1000), VOICE_MAX_S);
      if (me.keep && chunks.length)
        void sendVoice(new Blob(chunks, { type: r.mimeType || 'audio/webm' }), secs);
    };
    r.start(1000);
    setRec(0);
  }
  function stopVoice(keep: boolean) {
    const cur = recorder.current;
    if (!cur) return;
    cur.keep = keep;
    if (cur.r.state !== 'inactive') cur.r.stop();
  }
  async function sendVoice(blob: Blob, secs: number) {
    setBusy(true);
    const ext = blob.type.includes('mp4') ? 'm4a' : blob.type.includes('ogg') ? 'ogg' : 'webm';
    const up = await upload(blob, `name=voice.${ext}&voice=1&duration=${secs}`, () => {});
    if (!up.ok || !up.data.id) setErr(messageFor(up.data.code, OWN));
    else finish(await post(id, { fileId: up.data.id }));
    setBusy(false);
  }
  // The recording timer, and the 5-minute stop.
  const recording = rec !== null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs while recording; stopVoice reads a ref
  useEffect(() => {
    if (!recording) return;
    const t = setInterval(() => {
      const cur = recorder.current;
      if (!cur) return;
      const n = Math.floor((Date.now() - cur.start) / 1000);
      setRec(n);
      if (n >= VOICE_MAX_S) stopVoice(true);
    }, 250);
    return () => clearInterval(t);
  }, [recording]);

  const blocked = items.some((i) => i.err);
  const sending = busy || items.some((i) => i.pct !== undefined);

  return (
    <>
      {!files && (
        <p className={s.off} id="files-off">
          File sending is not set up on this server, so you cannot attach files or record voice
          messages. Ask your Edura administrator to set up file storage.
        </p>
      )}
      {err && (
        <p role="alert" className={s.err}>
          {err}
        </p>
      )}
      {items.length > 0 && (
        <ul className={s.tray} aria-label="Files to send">
          {items.map((i) => (
            <li key={i.key} className={i.err ? s.trayBad : undefined}>
              {i.kind === 'image' ? (
                // biome-ignore lint/performance/noImgElement: a local preview (blob URL)
                <img src={i.url} alt="" />
              ) : i.kind === 'video' ? (
                // biome-ignore lint/a11y/useMediaCaption: a muted preview frame
                <video src={i.url} muted preload="metadata" />
              ) : (
                <Glyph name={i.kind === 'audio' ? 'audio' : 'doc'} size={28} />
              )}
              <span className={s.trayText}>
                <strong>{i.name}</strong>
                <small>
                  {i.err ?? (i.pct !== undefined ? `Sending… ${i.pct}%` : sizeLabel(i.blob.size))}
                </small>
              </span>
              {i.pct !== undefined && <progress max={100} value={i.pct} />}
              <button
                type="button"
                className={s.iconBtn}
                aria-label={`Remove ${i.name}`}
                disabled={sending}
                onClick={() => drop(i.key)}
              >
                <Glyph name="close" size={18} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {rec !== null ? (
        <div className={s.composer}>
          <button
            type="button"
            className={s.iconBtn}
            aria-label="Cancel voice message"
            onClick={() => stopVoice(false)}
          >
            <Glyph name="trash" />
          </button>
          <span className={s.recording} role="timer" aria-live="off">
            <i aria-hidden /> {mmss(rec)} <small>/ {mmss(VOICE_MAX_S)}</small>
          </span>
          <button
            type="button"
            className={s.send}
            aria-label="Send voice message"
            onClick={() => stopVoice(true)}
          >
            <SendIcon />
          </button>
        </div>
      ) : (
        <form
          className={s.composer}
          onSubmit={async (e) => {
            e.preventDefault();
            setErr(null);
            setBusy(true);
            await (items.length ? sendFiles() : sendText());
            setBusy(false);
          }}
        >
          <div className={s.attach}>
            <button
              type="button"
              className={s.iconBtn}
              aria-label="Attach"
              aria-haspopup="menu"
              aria-expanded={menu}
              aria-describedby={files ? undefined : 'files-off'}
              title={files ? undefined : 'File sending is not set up on this server'}
              disabled={sending || !files}
              onClick={(e) => {
                e.stopPropagation();
                setMenu((m) => !m);
              }}
            >
              <Glyph name="clip" />
            </button>
            {menu && (
              <div className={s.menu} role="menu">
                {MENU.filter((m) => m.key !== 'camera' || touch).map((m) => (
                  <button
                    key={m.key}
                    type="button"
                    role="menuitem"
                    onClick={() => inputs.current[m.key]?.click()}
                  >
                    <span className={s[`menu_${m.key}`]}>
                      <Glyph name={m.glyph} size={20} />
                    </span>
                    {m.label}
                  </button>
                ))}
              </div>
            )}
            {MENU.map((m) => (
              <input
                key={m.key}
                ref={(el) => {
                  inputs.current[m.key] = el;
                }}
                type="file"
                hidden
                aria-label={m.label}
                accept={m.accept}
                multiple={m.key !== 'camera'}
                {...('capture' in m ? { capture: 'environment' as const } : {})}
                onChange={(e) => {
                  void add(e.target.files);
                  e.target.value = '';
                }}
              />
            ))}
          </div>
          <input
            type="text"
            maxLength={4000}
            aria-label={items.length ? 'Caption' : 'Your message'}
            placeholder={items.length ? 'Add a caption' : 'Type a message'}
            value={body}
            onChange={(e) => {
              setBody(e.target.value);
              // Tell the other person "typing…", at most every 3 s (their line fades after 4 s).
              if (id && e.target.value && Date.now() - typedAt.current > 3000) {
                typedAt.current = Date.now();
                void send('POST', `/messages/threads/${id}/typing`);
              }
            }}
          />
          {body.trim() || items.length ? (
            <button
              type="submit"
              className={s.send}
              aria-label="Send"
              disabled={sending || blocked}
            >
              <SendIcon />
            </button>
          ) : (
            <button
              type="button"
              className={s.send}
              aria-label="Record voice message"
              aria-describedby={files ? undefined : 'files-off'}
              title={files ? undefined : 'File sending is not set up on this server'}
              disabled={busy || !files}
              onClick={() => void startVoice()}
            >
              <Glyph name="mic" />
            </button>
          )}
        </form>
      )}
    </>
  );
}
