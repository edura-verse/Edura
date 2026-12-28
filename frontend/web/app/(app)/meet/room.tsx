'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  LuCaptions,
  LuCaptionsOff,
  LuCircleDot,
  LuCopy,
  LuHand,
  LuMaximize,
  LuMessageSquare,
  LuMic,
  LuMicOff,
  LuMonitorUp,
  LuPhoneOff,
  LuPresentation,
  LuUsers,
  LuVideo,
  LuVideoOff,
  LuX,
} from 'react-icons/lu';
import type { Op } from '../../../lib/board';
import { messageFor, send } from '../../../lib/client';
import { pickMime } from '../../../lib/recording';
import { LANGS, LiveCaptions, savedLang, saveLang, speechSupported } from './captions';
import { deviceProblem } from './media-errors';
import { MeetingRecorder } from './recorder';
import { type MediaKind, MeetingRtc, rtcErrorCode } from './rtc';
import { type OpsListener, Whiteboard } from './whiteboard';

export interface JoinInfo {
  id: string;
  title: string;
  description: string | null;
  host: string;
  startsAt: string;
  startedAt: string | null;
  status: 'scheduled' | 'live' | 'ended' | 'cancelled';
  role: 'host' | 'student';
  video: boolean;
  recording: boolean;
}
interface Person {
  userId: string;
  name: string;
  host: boolean;
  tracks: Partial<Record<MediaKind, string>>;
}
interface RoomView {
  /** `media`: the server holds this person's media session (false after it was forgotten). */
  you: { userId: string; host: boolean; admitted: boolean; media?: boolean };
  settings: {
    locked: boolean;
    waitingRoom: boolean;
    chatOpen: boolean;
    boardOpen: boolean;
    boardEdit: boolean;
  };
  people: Person[];
  sharer: string | null;
  shareAllowed: string | null;
  requested: boolean;
  waiting?: { userId: string; name: string }[];
  requests?: { userId: string; name: string }[];
  banned?: { userId: string; name: string }[];
  recording: { id: string; startedAt: string } | null;
}
interface Msg {
  id: string;
  userId: string;
  name: string;
  body: string;
  at: string;
}
type Phase =
  | 'lobby'
  | 'connecting'
  | 'in'
  | 'refused'
  | 'removed'
  | 'banned'
  | 'rejected'
  | 'ended';
type Stage = 'board' | 'screen' | 'grid';

const OWN: Record<string, string> = {
  MEETING_NOT_LIVE: 'This meeting has not started yet, or it has ended.',
  MEETING_BANNED: 'The teacher has removed you from this meeting.',
  MEETING_LOCKED: 'The teacher has locked this meeting. Ask them to unlock it.',
  MEETING_SCREEN_BUSY: 'Someone else is sharing their screen. Wait until they stop.',
  MEETING_VIDEO_NOT_CONFIGURED:
    'Video is not set up for Edura yet. The whiteboard and chat still work.',
  MEETING_NOT_IN_ROOM: 'You are not in the meeting. Join again.',
};
const GIVE_UP =
  'Your audio and video keep failing to connect. Check your internet, then leave and join the meeting again.';
const hhmmss = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const p = (n: number) => String(n).padStart(2, '0');
  return `${Math.floor(s / 3600) ? `${Math.floor(s / 3600)}:` : ''}${p(Math.floor(s / 60) % 60)}:${p(s % 60)}`;
};
const time = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

function VideoTile({
  stream,
  muted,
  label,
  big,
}: {
  stream?: MediaStream;
  muted?: boolean;
  label: string;
  big?: boolean;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (ref.current && ref.current.srcObject !== (stream ?? null))
      ref.current.srcObject = stream ?? null;
  }, [stream]);
  return (
    <div className={`mt-tile${big ? ' big' : ''}`}>
      {stream ? (
        <video ref={ref} autoPlay playsInline muted={muted} />
      ) : (
        <span className="mt-avatar" aria-hidden="true">
          {label.trim().slice(0, 1).toUpperCase()}
        </span>
      )}
      <span className="mt-name">{label}</span>
    </div>
  );
}
function Audio({ stream }: { stream: MediaStream }) {
  const ref = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.srcObject = stream;
  }, [stream]);
  // biome-ignore lint/a11y/useMediaCaption: live classroom audio; there is no caption track to give
  return <audio ref={ref} autoPlay />;
}

/**
 * The live meeting: video (when Edura has it set up), whiteboard, screen sharing, people and chat.
 * Every control here is also enforced by the API; the page only offers what the server allows.
 */
export function MeetingRoom({ info, code }: { info: JoinInfo; code: string }) {
  const router = useRouter();
  const host = info.role === 'host';
  const [phase, setPhase] = useState<Phase>('lobby');
  const [reason, setReason] = useState<string | null>(null);
  const [room, setRoom] = useState<RoomView | null>(null);
  const [conn, setConn] = useState<'live' | 'reconnecting'>('live');
  const [panel, setPanel] = useState<'people' | 'chat' | null>(null);
  const [stage, setStage] = useState<Stage | null>(null);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [unread, setUnread] = useState(0);
  const [toasts, setToasts] = useState<{ id: number; text: string }[]>([]);
  const [now, setNow] = useState(Date.now());
  const [wantMic, setWantMic] = useState(host);
  const [wantCam, setWantCam] = useState(host);
  const [, bump] = useState(0);
  const [mediaErr, setMediaErr] = useState<string | null>(null);
  const [rtcReady, setRtcReady] = useState(false);
  const es = useRef<EventSource | null>(null);
  const reopen = useRef<(retry: number) => void>(() => undefined);
  const everIn = useRef(false);
  /** The connection a restart is running for (a new connection after Join again must not be blocked by an old one's backoff). */
  const restarting = useRef<MeetingRtc | null>(null);
  const hadMedia = useRef(false);
  const stateRestarts = useRef(0);
  const syncFails = useRef(0);
  const [syncTry, setSyncTry] = useState(0);
  const rtc = useRef<MeetingRtc | null>(null);
  const local = useRef<MediaStream | null>(null);
  const listeners = useRef(new Set<OpsListener>());
  const rootRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef(panel);
  panelRef.current = panel;
  const recorder = useRef<MeetingRecorder | null>(null);
  const localScreen = useRef<MediaStream | null>(null);
  const roomRef = useRef<RoomView | null>(null);
  const mineStream = useRef<{ track: MediaStreamTrack; stream: MediaStream } | null>(null);
  const [recBusy, setRecBusy] = useState(false);
  const [lines, setLines] = useState<{ key: number; name: string; text: string }[]>([]);
  const [showCc, setShowCc] = useState(true);
  const [lang, setLang] = useState('en-US');
  const [canSpeak, setCanSpeak] = useState(true);
  const captions = useRef<LiveCaptions | null>(null);
  roomRef.current = room;

  const toast = useCallback((text: string) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-3), { id, text }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 5000);
  }, []);
  const subscribe = useCallback((fn: OpsListener) => {
    listeners.current.add(fn);
    return () => {
      listeners.current.delete(fn);
    };
  }, []);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const stopLocal = useCallback(() => {
    rtc.current?.close();
    rtc.current = null;
    for (const t of local.current?.getTracks() ?? []) t.stop();
    local.current = null;
  }, []);

  /** Closes everything this page holds open. The recording keeps what was made (stop() uploads the rest). */
  const shutDown = useCallback(() => {
    const r = recorder.current;
    recorder.current = null;
    void r?.stop();
    es.current?.close();
    es.current = null;
    stopLocal();
  }, [stopLocal]);

  const leaveRoom = useCallback(
    (next: Phase) => {
      shutDown();
      setPhase(next);
    },
    [shutDown],
  );

  const media = useCallback(async (kind: MediaKind, on: boolean) => {
    const r = rtc.current;
    if (!r) return;
    setMediaErr(null);
    let stream: MediaStream | undefined;
    try {
      if (!on) {
        await r.unpublish(kind);
        if (kind === 'video') local.current = null;
        if (kind === 'screen') localScreen.current = null;
      } else {
        stream =
          kind === 'screen'
            ? await navigator.mediaDevices.getDisplayMedia({
                video: { frameRate: 15 },
                audio: false,
              })
            : await navigator.mediaDevices.getUserMedia(
                kind === 'audio'
                  ? { audio: { echoCancellation: true, noiseSuppression: true } }
                  : {
                      video: {
                        width: { ideal: 640 },
                        height: { ideal: 360 },
                        frameRate: { max: 24 },
                      },
                    },
              );
        const track = stream.getTracks()[0] as MediaStreamTrack;
        // The browser's own "Stop sharing" button.
        track.onended = () => void r.unpublish(kind).then(() => bump((n) => n + 1));
        if (kind === 'video') local.current = stream;
        if (kind === 'screen') localScreen.current = stream;
        await r.publish(kind, track);
      }
    } catch (e) {
      if (on) {
        // Nothing was sent: let go of what was just opened, so the light goes out and the page says "off".
        for (const t of stream?.getTracks() ?? []) t.stop();
        if (kind === 'video') local.current = null;
        if (kind === 'screen') localScreen.current = null;
      }
      setMediaErr(deviceProblem(e, kind) ?? messageFor(rtcErrorCode(e), OWN));
    }
    bump((n) => n + 1);
  }, []);

  /**
   * (Re)starts this person's media: a fresh session with the server, then their microphone and camera
   * again. Used for the first start (so a failed first request is tried again), when the media
   * connection fails, and when the server has forgotten the session after a long drop.
   */
  const restartMedia = useCallback(
    async (want?: { mic: boolean; cam: boolean }) => {
      const r = rtc.current;
      if (!r || restarting.current === r) return;
      restarting.current = r;
      const mic = want?.mic ?? r.isSending('audio');
      const cam = want?.cam ?? r.isSending('video');
      hadMedia.current = false;
      setRtcReady(false);
      if (!want) toast('Reconnecting your audio and video…');
      try {
        for (let attempt = 1; attempt <= 5; attempt++) {
          try {
            await r.start();
            setRtcReady(true);
            setMediaErr(null);
            if (mic) await media('audio', true);
            if (cam) await media('video', true);
            return;
          } catch (e) {
            if (rtc.current !== r) return; // they have left meanwhile
            setMediaErr(messageFor(rtcErrorCode(e), OWN));
            if (attempt === 5) setMediaErr(GIVE_UP);
            else await new Promise((done) => setTimeout(done, 2500 * attempt));
            if (rtc.current !== r) return;
          }
        }
      } finally {
        if (restarting.current === r) restarting.current = null;
      }
    },
    [media, toast],
  );

  /** The chat so far (on admission, and again when the stream comes back after messages could be missed). */
  const loadChat = useCallback(
    () =>
      void fetch(`/api/meetings/${info.id}/chat`, { credentials: 'same-origin' })
        .then((r) => (r.ok ? r.json() : []))
        .then((list: Msg[]) =>
          setMsgs((cur) => [...list, ...cur.filter((m) => !list.some((x) => x.id === m.id))]),
        )
        .catch(() => undefined),
    [info.id],
  );

  // Open the room's event stream (the server checks invite, ban, lock and that it is live).
  // `retry` counts the failed reopenings in a row, after the page was already in the room.
  const openStream = useCallback(
    (retry: number) => {
      const source = new EventSource(`/api/meetings/${info.id}/stream`);
      es.current = source;
      let opened = false;
      source.onopen = () => {
        if (everIn.current) loadChat();
        opened = true;
        everIn.current = true;
        setConn('live');
      };
      source.onerror = async () => {
        if (source.readyState !== EventSource.CLOSED) return setConn('reconnecting');
        // The browser gave up (the server refused, or a gateway in front of it answered with an error): ask why.
        source.close();
        const r = await fetch(`/api/meetings/join/${code}`, { credentials: 'same-origin' }).catch(
          () => null,
        );
        if (es.current !== source) return; // they have left meanwhile
        const body = ((await r?.json().catch(() => ({}))) ?? {}) as {
          code?: string;
          status?: string;
        };
        if (body.code === 'MEETING_BANNED') return leaveRoom('banned');
        if (r?.ok && body.status !== 'live') return leaveRoom('ended');
        const trouble = !r || r.status >= 500; // the network or the server, not a refusal
        if (everIn.current && (trouble || retry < 6)) {
          // Was in the meeting and the stream dropped: keep trying until it is back. A few failed
          // tries with the meeting still open mean the teacher locked it, and then we say so.
          setConn('reconnecting');
          const next = trouble || opened ? 0 : retry + 1; // only refusals with the meeting open count
          setTimeout(
            () => es.current === source && reopen.current(next),
            Math.min(15_000, 2000 * (trouble ? 3 : retry + 1)),
          );
          return;
        }
        setReason(
          r?.ok ? (OWN.MEETING_LOCKED as string) : messageFor(r ? body.code : 'NETWORK', OWN),
        );
        leaveRoom('refused');
      };
      source.onmessage = (m) => {
        const e = JSON.parse(m.data) as Record<string, unknown> & { type: string };
        switch (e.type) {
          case 'room': {
            const v = e as unknown as RoomView;
            setRoom(v);
            if (v.you.admitted) setPhase('in');
            break;
          }
          case 'ops':
            for (const fn of listeners.current) fn(e.ops as { seq: number; op: Op }[]);
            break;
          case 'chat':
            setMsgs((list) =>
              list.some((x) => x.id === (e.m as Msg).id) ? list : [...list, e.m as Msg],
            );
            if (panelRef.current !== 'chat') setUnread((n) => n + 1);
            break;
          case 'caption': {
            const key = Date.now() + Math.random();
            setLines((l) =>
              [...l, { key, name: e.name as string, text: e.text as string }].slice(-2),
            );
            setTimeout(() => setLines((l) => l.filter((x) => x.key !== key)), 8000);
            break;
          }
          case 'joined':
            toast(`${e.name} joined`);
            break;
          case 'left':
            toast(`${e.name} left`);
            break;
          case 'share-request':
            toast(`${e.name} asks to share their screen`);
            break;
          case 'share-allowed':
            toast('The teacher allowed you to share your screen. Press Share screen.');
            break;
          case 'share-denied':
            toast('The teacher did not allow screen sharing this time.');
            break;
          case 'share-stopped':
            void rtc.current?.unpublish('screen', true).then(() => bump((n) => n + 1));
            toast('Screen sharing was stopped.');
            break;
          case 'muted':
            void rtc.current?.unpublish('audio', true).then(() => bump((n) => n + 1));
            toast('The teacher muted your microphone.');
            break;
          case 'removed':
            leaveRoom(e.banned ? 'banned' : 'removed');
            break;
          case 'rejected':
            leaveRoom('rejected');
            break;
          case 'ended':
            leaveRoom('ended');
            break;
        }
      };
    },
    [info.id, code, leaveRoom, toast, loadChat],
  );
  reopen.current = openStream;

  const join = useCallback(() => {
    setPhase('connecting');
    setReason(null);
    everIn.current = false;
    openStream(0);
  }, [openStream]);

  // Leaving the page only closes things. It must not set the phase: React runs this cleanup once right
  // after mounting in development, and that used to show every live meeting as "This meeting has ended".
  useEffect(() => shutDown, [shutDown]);

  // Once let in: chat history and (with video set up) the media session with the lobby choices.
  const admitted = phase === 'in';
  // biome-ignore lint/correctness/useExhaustiveDependencies: start once per admission; the lobby choices are read then
  useEffect(() => {
    if (!admitted) return;
    loadChat();
    if (!info.video) return;
    const r = new MeetingRtc(info.id, () => bump((n) => n + 1));
    rtc.current = r;
    void restartMedia({ mic: wantMic, cam: wantCam });
    return () => {
      r.close();
      setRtcReady(false);
    };
  }, [admitted, info.id, info.video]);

  // The media connection itself failed (network change, laptop asleep): start a fresh one, a few times.
  const rtcState = rtc.current?.state ?? 'off';
  useEffect(() => {
    if (rtcState === 'connected') stateRestarts.current = 0;
    else if (rtcState === 'failed' || rtcState === 'closed') {
      if (stateRestarts.current < 4) {
        stateRestarts.current += 1;
        void restartMedia();
      } else setMediaErr(GIVE_UP);
    }
  }, [rtcState, restartMedia]);

  // The server forgot this person's media session (they were away longer than it waits): start again.
  const serverMedia = room?.you.admitted ? room.you.media : undefined;
  useEffect(() => {
    if (serverMedia) hadMedia.current = true;
    else if (serverMedia === false && hadMedia.current && info.video) void restartMedia();
  }, [serverMedia, info.video, restartMedia]);

  // Receive what the others send (everyone's audio, cameras, and the shared screen).
  // biome-ignore lint/correctness/useExhaustiveDependencies: syncTry only runs this again after a failed request
  useEffect(() => {
    const r = rtc.current;
    if (!room || !rtcReady || !r) return;
    const want = room.people
      .filter((p) => p.userId !== room.you.userId)
      .flatMap((p) =>
        (Object.entries(p.tracks) as [MediaKind, string][]).map(([kind, trackName]) => ({
          userId: p.userId,
          kind,
          trackName,
        })),
      );
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    r.sync(want).then(
      () => {
        syncFails.current = 0;
      },
      () => {
        if (!live) return;
        // One failed request must not leave people unseen until the room happens to change again.
        syncFails.current += 1;
        if (syncFails.current >= 4) {
          syncFails.current = 0;
          void restartMedia(); // a fresh session clears whatever got stuck
        } else timer = setTimeout(() => setSyncTry((n) => n + 1), 1500 * syncFails.current);
      },
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [room, rtcReady, syncTry, restartMedia]);

  /** What the recording shows (spec change 1): shared screen, else the whiteboard, else cameras. */
  const picture = useCallback(() => {
    const v = roomRef.current;
    const r = rtc.current;
    const me = v?.you.userId;
    const streamOf = (p: Person, kind: MediaKind) =>
      p.userId === me
        ? kind === 'video'
          ? (local.current ?? undefined)
          : kind === 'screen'
            ? (localScreen.current ?? undefined)
            : undefined
        : p.tracks[kind]
          ? r?.streams.get(`${p.userId}:${p.tracks[kind]}`)
          : undefined;
    const people = v?.people ?? [];
    const sharer = people.find((p) => p.userId === v?.sharer);
    const hostP = people.find((p) => p.host);
    const screen = sharer && streamOf(sharer, 'screen');
    const board = !screen && !!v?.settings.boardOpen;
    const presenterP = screen ? sharer : board ? hostP : undefined;
    const presenterCam = presenterP && streamOf(presenterP, 'video');
    return {
      screen,
      board,
      presenter:
        presenterP && presenterCam ? { stream: presenterCam, name: presenterP.name } : undefined,
      cams: people.flatMap((p) => {
        const s = streamOf(p, 'video');
        return s ? [{ stream: s, name: p.name }] : [];
      }),
    };
  }, []);

  /** The host's microphone plus everyone's pulled audio. Same stream objects each tick (the mixer keys on them). */
  const recordAudio = useCallback(() => {
    const v = roomRef.current;
    const r = rtc.current;
    const mine = r?.localTrack('audio') ?? null;
    if (mine && mineStream.current?.track !== mine)
      mineStream.current = { track: mine, stream: new MediaStream([mine]) };
    const own = mine ? mineStream.current?.stream : undefined;
    return [
      ...(own ? [own] : []),
      ...(v?.people ?? []).flatMap((p) => {
        const s =
          p.userId !== v?.you.userId && p.tracks.audio
            ? r?.streams.get(`${p.userId}:${p.tracks.audio}`)
            : undefined;
        return s ? [s] : [];
      }),
    ];
  }, []);

  const toggleRecord = async () => {
    setRecBusy(true);
    try {
      if (recorder.current) {
        const r = recorder.current;
        recorder.current = null;
        await r.stop();
      } else if (roomRef.current?.recording) {
        // Left running by a tab that closed: finish it from what was uploaded.
        await send(
          'POST',
          `/meetings/${info.id}/recordings/${roomRef.current.recording.id}/complete`,
        );
      } else {
        const r = new MeetingRecorder({
          meetingId: info.id,
          title: info.title,
          picture,
          audio: recordAudio,
          subscribe,
          onFailed: toast,
        });
        await r.start();
        recorder.current = r;
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : 'The recording could not start.');
    } finally {
      setRecBusy(false);
    }
  };
  const recordHint = !info.recording
    ? 'Recording is not set up for Edura yet.'
    : typeof MediaRecorder === 'undefined' || !pickMime((t) => MediaRecorder.isTypeSupported(t))
      ? 'Recording needs Chrome or Edge.'
      : null;

  useEffect(() => {
    setLang(savedLang());
    setShowCc(localStorage.getItem('edura.cc') !== 'off');
    setCanSpeak(speechSupported());
  }, []);

  const micOn = rtc.current?.isSending('audio') ?? false;
  const recordingId = room?.recording?.id ?? null;
  useEffect(() => {
    captions.current ??= new LiveCaptions(
      (text) => void send('POST', `/meetings/${info.id}/captions`, { text }),
    );
    captions.current.set(admitted && recordingId !== null && micOn, lang);
  }, [admitted, recordingId, micOn, lang, info.id]);
  useEffect(() => () => captions.current?.stop(), []);

  const act = async (body: Record<string, unknown>) => {
    const { ok, data } = await send('POST', `/meetings/${info.id}/host`, body);
    if (!ok) toast(messageFor(data.code as string | undefined, OWN));
  };

  const stageNow: Stage = useMemo(() => {
    const options: Stage[] = [
      ...(room?.settings.boardOpen ? (['board'] as const) : []),
      ...(room?.sharer ? (['screen'] as const) : []),
      'grid',
    ];
    return stage && options.includes(stage) ? stage : (options[0] as Stage);
  }, [room, stage]);

  // ── Screens before and after the room ─────────────────────────────────
  const back = (
    <Link className="btn secondary" href="/meetings">
      Back to meetings
    </Link>
  );
  if (
    phase === 'banned' ||
    phase === 'removed' ||
    phase === 'rejected' ||
    phase === 'ended' ||
    phase === 'refused'
  ) {
    const text = {
      banned: 'The teacher has removed you from this meeting. You cannot join it again.',
      removed: 'The teacher removed you from the meeting. You can join again.',
      rejected: 'The teacher did not let you in this time. You can ask again.',
      ended: 'This meeting has ended.',
      refused: reason ?? 'You could not join the meeting.',
    }[phase];
    return (
      <section className="card mt-gate">
        <div className="card-body stack-sm">
          <h1>{info.title}</h1>
          <p>{text}</p>
          <div className="row">
            {(phase === 'removed' || phase === 'rejected' || phase === 'refused') && (
              <button type="button" className="btn" onClick={join}>
                Join again
              </button>
            )}
            {back}
          </div>
        </div>
      </section>
    );
  }
  if (phase === 'lobby' || phase === 'connecting' || !room?.you.admitted) {
    const waiting = phase === 'connecting' && room && !room.you.admitted;
    return (
      <section className="card mt-gate">
        <div className="card-body stack-sm">
          <h1>{info.title}</h1>
          <p className="muted">
            With {info.host} ·{' '}
            {new Date(info.startsAt).toLocaleString('en-GB', {
              dateStyle: 'medium',
              timeStyle: 'short',
            })}
          </p>
          {info.description && <p>{info.description}</p>}
          {waiting ? (
            <p className="status warn">Waiting for the teacher to let you in…</p>
          ) : (
            <>
              {info.video ? (
                <div className="row">
                  <label className="mt-check">
                    <input
                      className="switch"
                      type="checkbox"
                      checked={wantMic}
                      onChange={(e) => setWantMic(e.target.checked)}
                    />{' '}
                    Microphone on
                  </label>
                  <label className="mt-check">
                    <input
                      className="switch"
                      type="checkbox"
                      checked={wantCam}
                      onChange={(e) => setWantCam(e.target.checked)}
                    />{' '}
                    Camera on
                  </label>
                </div>
              ) : (
                <p className="muted">{OWN.MEETING_VIDEO_NOT_CONFIGURED}</p>
              )}
              <div className="row">
                <button
                  type="button"
                  className="btn"
                  disabled={phase === 'connecting'}
                  onClick={join}
                >
                  {phase === 'connecting'
                    ? 'Joining…'
                    : host
                      ? 'Enter the meeting'
                      : 'Join the meeting'}
                </button>
                {back}
              </div>
            </>
          )}
        </div>
      </section>
    );
  }

  // ── The room ──────────────────────────────────────────────────────────
  const me = room.you.userId;
  const r = rtc.current;
  const streamOf = (p: Person, kind: MediaKind) =>
    p.userId === me
      ? kind === 'video'
        ? (local.current ?? undefined)
        : undefined
      : p.tracks[kind]
        ? r?.streams.get(`${p.userId}:${p.tracks[kind]}`)
        : undefined;
  const sharer = room.people.find((p) => p.userId === room.sharer);
  const sending = (k: MediaKind) => r?.isSending(k) ?? false;
  const canShare = host || room.shareAllowed === me;
  const people = [...room.people].sort((a, b) => Number(b.host) - Number(a.host));
  const startedAt = info.startedAt ? Date.parse(info.startedAt) : null;

  const tiles = (big: boolean) =>
    people.map((p) => (
      <VideoTile
        key={p.userId}
        stream={streamOf(p, 'video')}
        muted={p.userId === me}
        big={big && p.host}
        label={`${p.name}${p.host ? ' (teacher)' : ''}${p.userId === me ? ' (you)' : ''}${p.tracks.audio ? '' : ' · muted'}`}
      />
    ));

  return (
    <div className="mt-room" ref={rootRef}>
      <header className="mt-top">
        <div className="mt-title">
          <strong>{info.title}</strong>
          <span className="muted">
            {startedAt ? hhmmss(now - startedAt) : ''} · {room.people.length} in the room
          </span>
        </div>
        <span className={`mt-conn ${conn}`} role="status">
          {conn === 'live'
            ? r && r.state !== 'off'
              ? `Connected${r.state === 'connected' ? '' : ` (${r.state})`}`
              : 'Connected'
            : 'Reconnecting…'}
        </span>
        {room.recording && (
          <span className="mt-rec" role="status">
            ● Recording
          </span>
        )}
        {(room.settings.boardOpen || room.sharer) && (
          <div className="mt-stage-pick" role="tablist" aria-label="What to show">
            {room.settings.boardOpen && (
              <button
                type="button"
                role="tab"
                aria-selected={stageNow === 'board'}
                onClick={() => setStage('board')}
              >
                Whiteboard
              </button>
            )}
            {room.sharer && (
              <button
                type="button"
                role="tab"
                aria-selected={stageNow === 'screen'}
                onClick={() => setStage('screen')}
              >
                Screen
              </button>
            )}
            <button
              type="button"
              role="tab"
              aria-selected={stageNow === 'grid'}
              onClick={() => setStage('grid')}
            >
              People
            </button>
          </div>
        )}
        {host && (
          <button
            type="button"
            className="wb-btn"
            title="Copy the meeting link"
            onClick={() =>
              void navigator.clipboard
                ?.writeText(`${location.origin}/meet/${code}`)
                .then(() => toast('Link copied. Only invited students can use it.'))
            }
          >
            <LuCopy /> Link
          </button>
        )}
        <button
          type="button"
          className="wb-btn"
          title="Full screen"
          aria-label="Full screen"
          onClick={() =>
            void (document.fullscreenElement
              ? document.exitFullscreen()
              : rootRef.current?.requestFullscreen())
          }
        >
          <LuMaximize />
        </button>
      </header>

      <div className={`mt-body${panel ? ' with-panel' : ''}`}>
        <div className="mt-stage">
          {stageNow === 'board' ? (
            <>
              <Whiteboard
                meetingId={info.id}
                title={info.title}
                me={me}
                host={host}
                canEdit={host || room.settings.boardEdit}
                subscribe={subscribe}
              />
              <div className="mt-strip">{tiles(false)}</div>
            </>
          ) : stageNow === 'screen' && sharer ? (
            <>
              <VideoTile
                big
                stream={streamOf(sharer, 'screen')}
                label={`${sharer.name} is sharing`}
                muted
              />
              <div className="mt-strip">{tiles(false)}</div>
            </>
          ) : (
            <div className="mt-grid">{tiles(true)}</div>
          )}
        </div>

        {panel && (
          <aside className="mt-panel" aria-label={panel === 'chat' ? 'Chat' : 'People'}>
            <header className="mt-panel-head">
              <strong>{panel === 'chat' ? 'Chat' : `People (${room.people.length})`}</strong>
              <button
                type="button"
                className="wb-btn"
                aria-label="Close"
                onClick={() => setPanel(null)}
              >
                <LuX />
              </button>
            </header>
            {panel === 'chat' ? (
              <Chat
                meetingId={info.id}
                msgs={msgs}
                me={me}
                closed={!host && !room.settings.chatOpen}
              />
            ) : (
              <div className="mt-people">
                {host && (
                  <div className="mt-settings">
                    {(
                      [
                        ['lock', 'locked', 'Lock the meeting'],
                        ['waiting_room', 'waitingRoom', 'Waiting room'],
                        ['chat', 'chatOpen', 'Students may chat'],
                        ['board_edit', 'boardEdit', 'Students may draw'],
                      ] as const
                    ).map(([action, key, label]) => (
                      <label key={action} className="mt-check">
                        <input
                          className="switch"
                          type="checkbox"
                          checked={room.settings[key]}
                          onChange={(e) => void act({ action, on: e.target.checked })}
                        />{' '}
                        {label}
                      </label>
                    ))}
                  </div>
                )}
                {host && !!room.waiting?.length && (
                  <section>
                    <h3>Waiting to join</h3>
                    {room.waiting.map((w) => (
                      <div key={w.userId} className="mt-person">
                        <span>{w.name}</span>
                        <button
                          type="button"
                          className="btn small"
                          onClick={() => void act({ action: 'admit', userId: w.userId })}
                        >
                          Let in
                        </button>
                        <button
                          type="button"
                          className="btn small ghost"
                          onClick={() => void act({ action: 'reject', userId: w.userId })}
                        >
                          Refuse
                        </button>
                      </div>
                    ))}
                  </section>
                )}
                {host && !!room.requests?.length && (
                  <section>
                    <h3>Asking to share their screen</h3>
                    {room.requests.map((w) => (
                      <div key={w.userId} className="mt-person">
                        <span>{w.name}</span>
                        <button
                          type="button"
                          className="btn small"
                          onClick={() => void act({ action: 'share_allow', userId: w.userId })}
                        >
                          Allow
                        </button>
                        <button
                          type="button"
                          className="btn small ghost"
                          onClick={() => void act({ action: 'share_deny', userId: w.userId })}
                        >
                          Refuse
                        </button>
                      </div>
                    ))}
                  </section>
                )}
                <section>
                  <h3>In the meeting</h3>
                  {host && (
                    <button
                      type="button"
                      className="btn small secondary"
                      onClick={() => void act({ action: 'mute_all' })}
                    >
                      Mute all students
                    </button>
                  )}
                  {people.map((p) => (
                    <div key={p.userId} className="mt-person">
                      <span>
                        {p.tracks.audio ? (
                          <LuMic aria-label="microphone on" />
                        ) : (
                          <LuMicOff aria-label="muted" />
                        )}{' '}
                        {p.name}
                        {p.host ? ' (teacher)' : ''}
                        {p.tracks.screen ? ' · sharing' : ''}
                      </span>
                      {host && !p.host && (
                        <>
                          {p.tracks.audio && (
                            <button
                              type="button"
                              className="btn small ghost"
                              onClick={() => void act({ action: 'mute', userId: p.userId })}
                            >
                              Mute
                            </button>
                          )}
                          {p.tracks.screen && (
                            <button
                              type="button"
                              className="btn small ghost"
                              onClick={() => void act({ action: 'share_stop' })}
                            >
                              Stop share
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn small ghost"
                            onClick={() => void act({ action: 'remove', userId: p.userId })}
                          >
                            Remove
                          </button>
                          <button
                            type="button"
                            className="btn small ghost danger"
                            onClick={() => {
                              if (
                                window.confirm(
                                  `Ban ${p.name}? They cannot rejoin this meeting until you unban them.`,
                                )
                              )
                                void act({ action: 'ban', userId: p.userId });
                            }}
                          >
                            Ban
                          </button>
                        </>
                      )}
                    </div>
                  ))}
                </section>
                {host && !!room.banned?.length && (
                  <section>
                    <h3>Banned</h3>
                    {room.banned.map((b) => (
                      <div key={b.userId} className="mt-person">
                        <span>{b.name}</span>
                        <button
                          type="button"
                          className="btn small ghost"
                          onClick={() => void act({ action: 'unban', userId: b.userId })}
                        >
                          Unban
                        </button>
                      </div>
                    ))}
                  </section>
                )}
              </div>
            )}
          </aside>
        )}
      </div>

      {/* Other people's sound. */}
      {room.people
        .filter((p) => p.userId !== me && p.tracks.audio)
        .map((p) => {
          const s = streamOf(p, 'audio');
          return s ? <Audio key={`${p.userId}:${p.tracks.audio}`} stream={s} /> : null;
        })}

      {mediaErr && (
        <p role="alert" className="alert mt-alert">
          {mediaErr}{' '}
          <button type="button" className="btn small ghost" onClick={() => setMediaErr(null)}>
            Dismiss
          </button>
        </p>
      )}
      <div className="mt-toasts" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className="mt-toast">
            {t.text}
          </div>
        ))}
      </div>

      {room.recording && (showCc || !canSpeak) && (
        <div className="mt-cc" aria-live="polite">
          {!canSpeak && (
            <p className="muted">
              This browser can't subtitle your own speech. You still see everyone else's subtitles.
            </p>
          )}
          {showCc &&
            lines.map((l) => (
              <p key={l.key}>
                <b>{l.name}:</b> {l.text}
              </p>
            ))}
        </div>
      )}

      <nav className="mt-bar" aria-label="Meeting controls">
        <button
          type="button"
          className={`mt-btn${sending('audio') ? '' : ' off'}`}
          disabled={!r}
          title={info.video ? '' : OWN.MEETING_VIDEO_NOT_CONFIGURED}
          onClick={() => void media('audio', !sending('audio'))}
        >
          {sending('audio') ? <LuMic /> : <LuMicOff />}
          <span>{sending('audio') ? 'Mute' : 'Unmute'}</span>
        </button>
        <button
          type="button"
          className={`mt-btn${sending('video') ? '' : ' off'}`}
          disabled={!r}
          onClick={() => void media('video', !sending('video'))}
        >
          {sending('video') ? <LuVideo /> : <LuVideoOff />}
          <span>Camera</span>
        </button>
        {canShare ? (
          <button
            type="button"
            className={`mt-btn${sending('screen') ? ' on' : ''}`}
            disabled={!r}
            onClick={() => void media('screen', !sending('screen'))}
          >
            <LuMonitorUp />
            <span>{sending('screen') ? 'Stop sharing' : 'Share screen'}</span>
          </button>
        ) : (
          <button
            type="button"
            className={`mt-btn${room.requested ? ' on' : ''}`}
            onClick={() =>
              void send('POST', `/meetings/${info.id}/share-request`, { on: !room.requested })
            }
          >
            <LuHand />
            <span>{room.requested ? 'Cancel request' : 'Ask to share'}</span>
          </button>
        )}
        {host && (
          <button
            type="button"
            className={`mt-btn${room.settings.boardOpen ? ' on' : ''}`}
            onClick={() => {
              void act({ action: 'board', on: !room.settings.boardOpen });
              if (!room.settings.boardOpen) setStage('board');
            }}
          >
            <LuPresentation />
            <span>{room.settings.boardOpen ? 'Close board' : 'Whiteboard'}</span>
          </button>
        )}
        {host && (
          <button
            type="button"
            className={`mt-btn${room.recording ? ' rec' : ''}`}
            disabled={recBusy || (!room.recording && recordHint !== null)}
            title={recordHint ?? ''}
            onClick={() => void toggleRecord()}
          >
            <LuCircleDot />
            <span>{recBusy ? 'Saving…' : room.recording ? 'Stop recording' : 'Record'}</span>
          </button>
        )}
        {room.recording && (
          <button
            type="button"
            className={`mt-btn${showCc ? ' on' : ''}`}
            onClick={() => {
              localStorage.setItem('edura.cc', showCc ? 'off' : 'on');
              setShowCc(!showCc);
            }}
          >
            {showCc ? <LuCaptions /> : <LuCaptionsOff />}
            <span>CC</span>
          </button>
        )}
        {room.recording && canSpeak && (
          <select
            className="mt-lang"
            aria-label="Language you speak"
            value={lang}
            onChange={(e) => {
              saveLang(e.target.value);
              setLang(e.target.value);
            }}
          >
            {LANGS.map((l) => (
              <option key={l.code} value={l.code}>
                {l.label}
              </option>
            ))}
          </select>
        )}
        <button
          type="button"
          className={`mt-btn${panel === 'people' ? ' on' : ''}`}
          onClick={() => setPanel(panel === 'people' ? null : 'people')}
        >
          <LuUsers />
          <span>
            People
            {host && (room.waiting?.length || room.requests?.length)
              ? ` (${(room.waiting?.length ?? 0) + (room.requests?.length ?? 0)})`
              : ''}
          </span>
        </button>
        <button
          type="button"
          className={`mt-btn${panel === 'chat' ? ' on' : ''}`}
          onClick={() => {
            setPanel(panel === 'chat' ? null : 'chat');
            setUnread(0);
          }}
        >
          <LuMessageSquare />
          <span>Chat{unread ? ` (${unread})` : ''}</span>
        </button>
        <button
          type="button"
          className="mt-btn leave"
          onClick={() => {
            leaveRoom('lobby');
            router.push('/meetings');
          }}
        >
          <LuPhoneOff />
          <span>Leave</span>
        </button>
        {host && (
          <button
            type="button"
            className="mt-btn end"
            onClick={() => {
              if (window.confirm('End the meeting for everyone?')) void act({ action: 'end' });
            }}
          >
            <span>End for all</span>
          </button>
        )}
      </nav>
    </div>
  );
}

function Chat({
  meetingId,
  msgs,
  me,
  closed,
}: {
  meetingId: string;
  msgs: Msg[];
  me: string;
  closed: boolean;
}) {
  const [text, setText] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => {
    if (msgs.length) list.current?.lastElementChild?.scrollIntoView({ block: 'end' });
  }, [msgs]);
  return (
    <div className="mt-chat">
      <ol className="mt-msgs" ref={list}>
        {msgs.map((m) => (
          <li key={m.id} className={m.userId === me ? 'mine' : ''}>
            <span className="muted">
              {m.name} · {time(m.at)}
            </span>
            <p>{m.body}</p>
          </li>
        ))}
      </ol>
      {closed ? (
        <p className="muted mt-chat-closed">The teacher has turned off student messages.</p>
      ) : (
        <form
          className="mt-chat-form"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!text.trim()) return;
            const { ok, data } = await send('POST', `/meetings/${meetingId}/chat`, { body: text });
            if (ok) {
              setText('');
              setErr(null);
            } else setErr(messageFor(data.code as string | undefined));
          }}
        >
          <input
            value={text}
            maxLength={1000}
            onChange={(e) => setText(e.target.value)}
            aria-label="Message"
            placeholder="Message everyone"
          />
          <button type="submit" className="btn small">
            Send
          </button>
          {err && (
            <p role="alert" className="alert">
              {err}
            </p>
          )}
        </form>
      )}
    </div>
  );
}
