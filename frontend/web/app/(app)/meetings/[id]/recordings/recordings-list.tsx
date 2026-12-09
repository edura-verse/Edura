'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { LuDownload } from 'react-icons/lu';
import { messageFor } from '../../../../../lib/client';
import { timeLeft } from '../../../../../lib/recording';
import { BurnError, burn, canBurn } from './burn';

export interface Rec {
  id: string;
  startedAt: string;
  stoppedAt: string | null;
  expiresAt: string | null;
  bytes: number | null;
  state: 'recording' | 'ready' | 'expired';
}

const GONE = 'This recording was deleted after 72 hours.';
const OWN = {
  RECORDING_EXPIRED: GONE,
  RECORDING_NOT_READY: 'This recording is still being made.',
  RECORDING_NOT_CONFIGURED: 'Recording is not set up for Edura yet.',
  UNSUPPORTED: 'This browser cannot add subtitles to the video. Use Chrome or Edge.',
};
const when = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Karachi',
  });

async function link(meetingId: string, rid: string, download: boolean) {
  const r = await fetch(
    `/api/meetings/${meetingId}/recordings/${rid}/video${download ? '?download=1' : ''}`,
    { credentials: 'same-origin' },
  );
  const body = (await r.json().catch(() => ({}))) as { url?: string; code?: string };
  if (!r.ok || !body.url) throw new BurnError(body.code);
  return body.url;
}

/** The player gets a fresh 5-minute link whenever the old one stops working, at the same second. */
function Player({ meetingId, rid }: { meetingId: string; rid: string }) {
  const v = useRef<HTMLVideoElement>(null);
  const tries = useRef(0);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(
    async (at: number) => {
      try {
        const url = await link(meetingId, rid, false);
        const el = v.current;
        if (!el) return;
        el.src = url;
        if (at)
          el.addEventListener(
            'loadedmetadata',
            () => {
              el.currentTime = at;
              void el.play().catch(() => undefined);
            },
            { once: true },
          );
      } catch (e) {
        setErr(messageFor(e instanceof BurnError ? e.code : undefined, OWN));
      }
    },
    [meetingId, rid],
  );
  useEffect(() => {
    void load(0);
  }, [load]);
  if (err) return <p className="status warn">{err}</p>;
  return (
    // biome-ignore lint/a11y/useMediaCaption: the subtitles track is the caption
    <video
      ref={v}
      className="rec-player"
      controls
      preload="metadata"
      onPlaying={() => {
        tries.current = 0;
      }}
      onError={() => {
        if (++tries.current > 3) setErr('The video could not be played. Try again later.');
        else void load(v.current?.currentTime ?? 0);
      }}
    >
      <track
        kind="subtitles"
        srcLang="en"
        label="Subtitles"
        src={`/api/meetings/${meetingId}/recordings/${rid}/captions?format=vtt`}
        default
      />
    </video>
  );
}

function Item({ meetingId, title, r }: { meetingId: string; title: string; r: Rec }) {
  const [now, setNow] = useState(Date.now());
  const [watching, setWatching] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  // Read after mount: the server render has no window (no hydration mismatch).
  const [burnable, setBurnable] = useState(false);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => {
    setBurnable(canBurn());
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => {
      clearInterval(t);
      abort.current?.abort();
    };
  }, []);
  const left = r.state === 'ready' ? timeLeft(r.expiresAt, now) : null;
  const minutes =
    r.stoppedAt &&
    Math.max(1, Math.round((Date.parse(r.stoppedAt) - Date.parse(r.startedAt)) / 60_000));

  const downloadVideo = async () => {
    setMsg(null);
    try {
      window.location.href = await link(meetingId, r.id, true);
    } catch (e) {
      setMsg(messageFor(e instanceof BurnError ? e.code : undefined, OWN));
    }
  };
  const downloadBurned = async () => {
    setMsg(null);
    setProgress(0);
    const ac = new AbortController();
    abort.current = ac;
    try {
      const blob = await burn(meetingId, r.id, setProgress, ac.signal);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `${title} with subtitles.mp4`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
    } catch (e) {
      if (!ac.signal.aborted) setMsg(messageFor(e instanceof BurnError ? e.code : undefined, OWN));
    } finally {
      setProgress(null);
      abort.current = null;
    }
  };

  return (
    <li className="card">
      <div className="card-body stack-sm">
        <strong>
          {when(r.startedAt)}
          {minutes ? ` · ${minutes} min` : ''}
        </strong>
        {r.state === 'recording' && (
          <p className="muted">Still being recorded. You can watch it once the teacher stops.</p>
        )}
        {(r.state === 'expired' || (r.state === 'ready' && !left)) && (
          <p className="muted">{GONE}</p>
        )}
        {left && (
          <>
            <p className="muted">{left}</p>
            {watching && <Player meetingId={meetingId} rid={r.id} />}
            <div className="row">
              {!watching && (
                <button type="button" className="btn" onClick={() => setWatching(true)}>
                  Watch
                </button>
              )}
              <button type="button" className="btn secondary" onClick={() => void downloadVideo()}>
                <LuDownload /> Download video
              </button>
              <a
                className="btn secondary"
                href={`/api/meetings/${meetingId}/recordings/${r.id}/captions?format=srt`}
                download
              >
                <LuDownload /> Download subtitles
              </a>
              {burnable &&
                (progress === null ? (
                  <button
                    type="button"
                    className="btn secondary"
                    onClick={() => void downloadBurned()}
                  >
                    <LuDownload /> Download with subtitles
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn ghost"
                    onClick={() => abort.current?.abort()}
                  >
                    Cancel
                  </button>
                ))}
            </div>
            {progress !== null && (
              <div className="stack-sm">
                <progress className="rec-progress" value={progress} max={1} />
                <span className="muted">
                  Adding subtitles: {Math.round(progress * 100)}%. Keep this tab open.
                </span>
              </div>
            )}
          </>
        )}
        {msg && <p className="status warn">{msg}</p>}
      </div>
    </li>
  );
}

export function RecordingList({
  meetingId,
  title,
  recordings,
}: {
  meetingId: string;
  title: string;
  recordings: Rec[];
}) {
  if (!recordings.length) return <p className="muted">This meeting was not recorded.</p>;
  return (
    <ul className="rec-list stack">
      {recordings.map((r) => (
        <Item key={r.id} meetingId={meetingId} title={title} r={r} />
      ))}
    </ul>
  );
}
