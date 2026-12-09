import { Inject, Injectable } from '@nestjs/common';
import type { Env } from '../../../platform/config/env.js';
import { ENV } from '../../../platform/config/tokens.js';
import { AppError } from '../../../platform/errors/app-error.js';

const BASE = 'https://rtc.live.cloudflare.com/v1';
const TIMEOUT_MS = 8000;
const STUN = [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.cloudflare.com:443'] }];

export interface Sdp {
  type: 'offer' | 'answer';
  sdp: string;
}
interface TracksResponse {
  sessionDescription?: Sdp;
  requiresImmediateRenegotiation?: boolean;
  tracks?: { mid?: string; trackName?: string; sessionId?: string; errorCode?: string }[];
  errorCode?: string;
}

/**
 * Cloudflare Realtime SFU (owner decision 2026-12-02). Only the backend talks to its API: the app
 * secret never leaves the server, and every track a browser sends or receives is added (and can be
 * cut) here, so mute, remove and ban are enforced at the media server, not just in the page.
 * Off until CF_REALTIME_APP_ID and CF_REALTIME_APP_SECRET are set: meetings then run without video.
 */
@Injectable()
export class Sfu {
  constructor(@Inject(ENV) private readonly env: Env) {}

  /** Overridden by tests; the real one is the platform fetch. */
  fetch: typeof fetch = (...a) => fetch(...a);

  get enabled(): boolean {
    return !!(this.env.CF_REALTIME_APP_ID && this.env.CF_REALTIME_APP_SECRET);
  }

  private async call<T>(method: string, path: string, body?: unknown, auth?: string): Promise<T> {
    if (!this.enabled) throw new AppError('MEETING_VIDEO_NOT_CONFIGURED');
    let res: Response;
    try {
      res = await this.fetch(
        path.startsWith('http') ? path : `${BASE}/apps/${this.env.CF_REALTIME_APP_ID}${path}`,
        {
          method,
          headers: {
            authorization: `Bearer ${auth ?? this.env.CF_REALTIME_APP_SECRET}`,
            'content-type': 'application/json',
          },
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        },
      );
    } catch {
      throw new AppError('SERVICE_UNAVAILABLE');
    }
    const json = (await res.json().catch(() => ({}))) as T & { errorCode?: string };
    if (!res.ok || json.errorCode) throw new AppError('SERVICE_UNAVAILABLE');
    return json;
  }

  async newSession(): Promise<string> {
    const r = await this.call<{ sessionId?: string }>('POST', '/sessions/new');
    if (!r.sessionId) throw new AppError('SERVICE_UNAVAILABLE');
    return r.sessionId;
  }

  /** Publishes the browser's local tracks; returns the SFU's answer. */
  async push(sessionId: string, offer: Sdp, tracks: { mid: string; trackName: string }[]) {
    const r = await this.call<TracksResponse>('POST', `/sessions/${sessionId}/tracks/new`, {
      sessionDescription: offer,
      tracks: tracks.map((t) => ({ location: 'local', ...t })),
    });
    if (!r.sessionDescription || r.tracks?.some((t) => t.errorCode))
      throw new AppError('SERVICE_UNAVAILABLE');
    return r.sessionDescription;
  }

  /** Subscribes this session to other people's tracks; returns the SFU's offer and the new mids. */
  async pull(sessionId: string, tracks: { sessionId: string; trackName: string }[]) {
    const r = await this.call<TracksResponse>('POST', `/sessions/${sessionId}/tracks/new`, {
      tracks: tracks.map((t) => ({ location: 'remote', ...t })),
    });
    if (!r.sessionDescription) throw new AppError('SERVICE_UNAVAILABLE');
    return {
      offer: r.sessionDescription,
      tracks: (r.tracks ?? []).map((t) => ({
        mid: t.errorCode ? null : (t.mid ?? null),
        trackName: t.trackName ?? '',
        sessionId: t.sessionId ?? '',
      })),
    };
  }

  async renegotiate(sessionId: string, answer: Sdp): Promise<void> {
    await this.call('PUT', `/sessions/${sessionId}/renegotiate`, { sessionDescription: answer });
  }

  /** Stops media on these transceivers at once, whatever the browser does (no SDP exchange). */
  async close(sessionId: string, mids: string[]): Promise<void> {
    if (!mids.length || !this.enabled) return;
    await this.call('PUT', `/sessions/${sessionId}/tracks/close`, {
      tracks: mids.map((mid) => ({ mid })),
      force: true,
    }).catch(() => undefined); // already closed or gone: nothing left to stop
  }

  /** STUN, plus short-lived TURN credentials when a TURN key is set (networks that block UDP). */
  async iceServers(): Promise<unknown[]> {
    const { CF_TURN_KEY_ID: id, CF_TURN_KEY_SECRET: secret } = this.env;
    if (!id || !secret) return STUN;
    const r = await this.call<{ iceServers?: unknown[] }>(
      'POST',
      `${BASE}/turn/keys/${id}/credentials/generate-ice-servers`,
      { ttl: 6 * 3600 },
      secret,
    ).catch(() => ({ iceServers: undefined }));
    return r.iceServers ?? STUN;
  }
}
