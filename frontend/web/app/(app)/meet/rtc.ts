import { send } from '../../../lib/client';

export type MediaKind = 'audio' | 'video' | 'screen';
type Sdp = { type: 'offer' | 'answer'; sdp: string };

class RtcError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

async function post<T>(path: string, body?: unknown): Promise<T> {
  const { ok, data } = await send('POST', path, body);
  if (!ok) throw new RtcError(String(data.code ?? 'NETWORK'));
  return data as T;
}

/**
 * One browser's connection to the meeting's media server (Cloudflare Realtime). The browser never
 * talks to Cloudflare's API: every publish, subscribe and stop goes through Edura's API, which
 * checks it and holds the secret. Negotiations run one at a time.
 */
export class MeetingRtc {
  private pc: RTCPeerConnection | null = null;
  private chain: Promise<unknown> = Promise.resolve();
  private sending = new Map<MediaKind, RTCRtpTransceiver>();
  /** Pulled tracks: key `${userId}:${trackName}` -> mid. */
  private pulled = new Map<string, string>();
  readonly streams = new Map<string, MediaStream>();

  constructor(
    private readonly meetingId: string,
    private readonly onChange: () => void,
  ) {}

  private run<T>(fn: () => Promise<T>): Promise<T> {
    const p = this.chain.then(fn);
    this.chain = p.catch(() => undefined);
    return p;
  }

  private path(p: string) {
    return `/meetings/${this.meetingId}/rtc/${p}`;
  }

  /** A fresh session (a reconnect replaces the old one; the server cuts it). */
  start(): Promise<void> {
    return this.run(async () => {
      this.closePc();
      const { iceServers } = await post<{ iceServers: RTCIceServer[] }>(this.path('session'));
      const pc = new RTCPeerConnection({ iceServers, bundlePolicy: 'max-bundle' });
      pc.onconnectionstatechange = () => this.onChange();
      this.pc = pc;
    });
  }

  get state(): RTCPeerConnectionState | 'off' {
    return this.pc?.connectionState ?? 'off';
  }

  /** What this browser is sending of a kind (the recorder mixes the host's own microphone). */
  localTrack(kind: MediaKind): MediaStreamTrack | null {
    return this.sending.get(kind)?.sender.track ?? null;
  }

  publish(kind: MediaKind, track: MediaStreamTrack): Promise<void> {
    return this.run(async () => {
      const pc = this.pc;
      if (!pc) return;
      const old = this.sending.get(kind);
      if (old) this.stopTransceiver(old);
      const t = pc.addTransceiver(track, { direction: 'sendonly' });
      this.sending.set(kind, t);
      try {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        const { answer } = await post<{ answer: Sdp }>(this.path('push'), {
          offer: { type: 'offer', sdp: offer.sdp },
          tracks: [{ mid: t.mid, kind }],
        });
        await pc.setRemoteDescription(answer);
      } catch (e) {
        // Nothing reached the server. Forget it, so the button, the camera light and the next
        // negotiation (which cannot start while this offer is still open) tell the truth.
        if (this.sending.get(kind) === t) this.sending.delete(kind);
        if (pc.signalingState === 'have-local-offer')
          await pc.setLocalDescription({ type: 'rollback' }).catch(() => undefined);
        this.stopTransceiver(t);
        throw e;
      }
    });
  }

  /** Stops sending (mic or camera off, sharing stopped); `local` = the server already cut it. */
  unpublish(kind: MediaKind, local = false): Promise<void> {
    return this.run(async () => {
      const t = this.sending.get(kind);
      if (!t) return;
      this.sending.delete(kind);
      const mid = t.mid;
      this.stopTransceiver(t);
      if (!local && mid) await post(this.path('close'), { mids: [mid] }).catch(() => undefined);
    });
  }

  isSending(kind: MediaKind) {
    return this.sending.has(kind);
  }

  private stopTransceiver(t: RTCRtpTransceiver) {
    t.sender.track?.stop();
    try {
      t.stop();
    } catch {
      // already stopped
    }
  }

  /**
   * Makes the subscriptions match `want` (everyone's published tracks): pulls new ones, stops the
   * ones that are gone. Keys are `${userId}:${trackName}`, so a re-published camera is pulled again.
   */
  sync(want: { userId: string; kind: MediaKind; trackName: string }[]): Promise<void> {
    return this.run(async () => {
      const pc = this.pc;
      if (!pc) return;
      const keys = new Set(want.map((w) => `${w.userId}:${w.trackName}`));
      const gone = [...this.pulled].filter(([k]) => !keys.has(k));
      for (const [k] of gone) {
        this.pulled.delete(k);
        this.streams.delete(k);
      }
      if (gone.length)
        await post(this.path('close'), { mids: gone.map(([, m]) => m) }).catch(() => undefined);
      const add = want.filter((w) => !this.pulled.has(`${w.userId}:${w.trackName}`));
      if (add.length) {
        const r = await post<{
          offer: Sdp | null;
          tracks: { userId: string; kind: MediaKind; trackName: string; mid: string }[];
        }>(this.path('pull'), { tracks: add.map((w) => ({ userId: w.userId, kind: w.kind })) });
        if (r.offer) {
          try {
            await pc.setRemoteDescription(r.offer);
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            await post(this.path('renegotiate'), { answer: { type: 'answer', sdp: answer.sdp } });
          } catch (e) {
            // Leave the connection able to negotiate again (the page retries).
            if (pc.signalingState === 'have-remote-offer')
              await pc.setLocalDescription({ type: 'rollback' }).catch(() => undefined);
            throw e;
          }
          for (const t of r.tracks) {
            const key = `${t.userId}:${t.trackName}`;
            this.pulled.set(key, t.mid);
            const tr = pc.getTransceivers().find((x) => x.mid === t.mid);
            if (tr) this.streams.set(key, new MediaStream([tr.receiver.track]));
          }
        }
      }
      if (gone.length || add.length) this.onChange();
    });
  }

  private closePc() {
    for (const t of this.sending.values()) t.sender.track?.stop();
    this.sending.clear();
    this.pulled.clear();
    this.streams.clear();
    this.pc?.close();
    this.pc = null;
  }

  close() {
    this.closePc();
  }
}

export const rtcErrorCode = (e: unknown) => (e instanceof RtcError ? e.code : 'NETWORK');
