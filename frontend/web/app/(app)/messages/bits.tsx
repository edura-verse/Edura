import s from './messages.module.css';

/** Owner decision 2026-11-25: people are told their chats are kept and may be reviewed. */
export const KEPT = "Messages are kept and may be reviewed by your organization's administration.";

export interface ThreadRow {
  id: string;
  with: { id: string; name: string };
  last: string | null;
  lastAt: string | null;
  unread: number;
}

// Times are formatted on the server only (Pakistan time), so the browser never re-renders them differently.
const TZ = 'Asia/Karachi';
export const clock = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-GB', {
    timeZone: TZ,
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
const dayOf = (d: string | Date) =>
  new Date(d).toLocaleDateString('en-GB', {
    timeZone: TZ,
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
export const dayLabel = (iso: string) => {
  const d = dayOf(iso);
  if (d === dayOf(new Date())) return 'Today';
  if (d === dayOf(new Date(Date.now() - 864e5))) return 'Yesterday';
  return d;
};
export const withTimes = (threads: ThreadRow[]) =>
  threads.map((t) => ({
    ...t,
    time: !t.lastAt ? '' : dayLabel(t.lastAt) === 'Today' ? clock(t.lastAt) : dayLabel(t.lastAt),
  }));

const TONES = ['blue', 'green', 'orange', 'teal', 'red', 'yellow'];

/** Initials in a coloured circle; the colour is stable per name. */
export function Avatar({ name, small }: { name: string; small?: boolean }) {
  const initials =
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0])
      .join('')
      .toUpperCase() || '?';
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const t = TONES[h % TONES.length];
  return (
    <span
      aria-hidden
      className={small ? `${s.avatar} ${s.avatarSm}` : s.avatar}
      style={{ background: `var(--c-${t}-bg)`, color: `var(--c-${t})` }}
    >
      {initials}
    </span>
  );
}

export type Status = 'sent' | 'delivered' | 'read';
const TICK_LABEL: Record<Status, string> = { sent: 'Sent', delivered: 'Delivered', read: 'Read' };

/** WhatsApp ticks on my messages: one grey (sent), two grey (delivered), two blue (read). */
export function Ticks({ status }: { status: Status }) {
  return (
    <svg
      className={status === 'read' ? `${s.ticks} ${s.read}` : s.ticks}
      width="16"
      height="11"
      viewBox="0 0 16 11"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      role="img"
      aria-label={TICK_LABEL[status]}
    >
      <title>{TICK_LABEL[status]}</title>
      <path d="M1 5.5 4 8.5 10.5 1.5" />
      {status !== 'sent' && <path d="M7.5 8 8 8.5 14.5 1.5" />}
    </svg>
  );
}

export const SendIcon = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
    <path d="M3.4 20.4 21 12 3.4 3.6 3.4 10l12.6 2-12.6 2z" />
  </svg>
);

/** A file sent in a chat (spec 2026-12-02-chat-attachments-design.md). */
export interface ChatFile {
  id: string;
  kind: string;
  name: string;
  size: number;
  duration: number | null;
}

export const sizeLabel = (n: number) =>
  n < 1024 * 1024
    ? `${Math.max(1, Math.round(n / 1024))} KB`
    : `${(n / 1024 / 1024).toFixed(1)} MB`;
export const mmss = (s: number) =>
  `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

const GLYPHS = {
  clip: 'm21 11-8.6 8.6a5.5 5.5 0 0 1-7.8-7.8l8.6-8.6a3.7 3.7 0 0 1 5.2 5.2l-8.6 8.6a1.8 1.8 0 0 1-2.6-2.6L15 7.6',
  mic: 'M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5 11a7 7 0 0 0 14 0M12 18v3',
  doc: 'M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8zM14 3v5h5M9 13h6M9 17h6',
  photo: 'M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15 9.5h.01',
  camera: 'M3 8h4l2-3h6l2 3h4v11H3zM12 10a3.5 3.5 0 1 0 0 7 3.5 3.5 0 1 0 0-7',
  audio: 'M9 18V5l11-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM20 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
  download: 'M12 4v11M7 10l5 5 5-5M5 20h14',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
  close: 'M6 6l12 12M18 6 6 18',
} as const;

export function Glyph({ name, size = 22 }: { name: keyof typeof GLYPHS; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d={GLYPHS[name]} />
    </svg>
  );
}

/** How a file shows inside a bubble. `base` is the review route for the super admin. */
export function Attachment({
  file,
  base = '/api/messages/files',
}: {
  file: ChatFile;
  base?: string;
}) {
  const src = `${base}/${file.id}`;
  if (file.kind === 'image')
    return (
      <a href={src} target="_blank" rel="noopener" className={s.photo} title="Open full size">
        {/* biome-ignore lint/performance/noImgElement: a private file behind the session, not a static asset */}
        <img src={src} alt={file.name} loading="lazy" />
      </a>
    );
  if (file.kind === 'video')
    // biome-ignore lint/a11y/useMediaCaption: videos people send each other have no caption track
    return <video className={s.video} src={src} controls preload="metadata" playsInline />;
  if (file.kind === 'voice' || file.kind === 'audio')
    return (
      <span className={s.voice}>
        {file.kind === 'voice' ? <Glyph name="mic" size={18} /> : <Glyph name="audio" size={18} />}
        {/* biome-ignore lint/a11y/useMediaCaption: a voice message has no caption track */}
        <audio
          src={src}
          controls
          preload="metadata"
          aria-label={file.kind === 'voice' ? 'Voice message' : file.name}
        />
        {file.duration !== null && <small>{mmss(file.duration)}</small>}
      </span>
    );
  return (
    <a href={src} download={file.name} className={s.doc}>
      <Glyph name="doc" size={26} />
      <span>
        <strong>{file.name}</strong>
        <small>{sizeLabel(file.size)}</small>
      </span>
      <Glyph name="download" size={20} />
    </a>
  );
}
