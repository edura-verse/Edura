import { randomUUID } from 'node:crypto';
import {
  Inject,
  Injectable,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { type SQL, sql } from 'drizzle-orm';
import { recordAudit } from '../../../platform/audit/audit.js';
import { type Actor, tenantCtx } from '../../../platform/authz/actor.js';
import { ALL_CAMPUSES, Db, type TenantContext, type Tx } from '../../../platform/db/db.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { type R2Store, RECORDING_STORE } from '../../../platform/storage/storage.js';
import type { Who } from './meetings.service.js';
import { MeetingsService } from './meetings.service.js';
import { type Cue, contentDisposition, cues, fileName, toSrt, toVtt } from './recording-files.js';

/** R2 needs every part but the last to be the same size, at least 5 MiB. */
export const PART_BYTES = 5 * 1024 * 1024;
/** Signed links (part uploads, playback, downloads) last this long. */
export const LINK_S = 300;
/** Each person's subtitle sentences per minute (speech gives one every few seconds). */
const CAPTIONS_PER_MIN = 30;

export type RecRow = {
  id: string;
  institution_id: string;
  meeting_id: string;
  status: 'recording' | 'ready' | 'deleted' | 'failed';
  object_key: string;
  upload_id: string;
  parts: number;
  started_at: string;
  stopped_at: string | null;
  expires_at: string | null;
  /** bigint: node-postgres returns it as a string. */
  bytes: string | null;
  last_part_at: string | null;
};

/**
 * Meeting recordings (spec 2026-12-09). The host's browser records and uploads straight to R2 in
 * parts through links signed here; Edura never handles the video. Kept 72 hours after the meeting
 * (or the recording) ends, then deleted by the hourly sweep.
 */
@Injectable()
export class RecordingsService implements OnApplicationBootstrap, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  /** Meetings whose recording is being started (between the two awaits in start()). */
  private readonly starting = new Set<string>();
  // ponytail: in-process window per (meeting, person), like the rooms; cleared when the recording stops.
  private readonly said = new Map<string, { at: number; n: number }>();

  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(RECORDING_STORE) private readonly store: R2Store | null,
    @Inject(MeetingsService) private readonly meetings: MeetingsService,
  ) {}

  onApplicationBootstrap() {
    void this.sweep().catch(() => undefined);
    this.timer = setInterval(() => void this.sweep().catch(() => undefined), 3600_000);
    this.timer.unref();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  get enabled(): boolean {
    return this.store !== null;
  }

  private get r2(): R2Store {
    if (!this.store) throw new AppError('RECORDING_NOT_CONFIGURED');
    return this.store;
  }

  private tenant<T>(a: Actor, fn: (tx: Tx) => Promise<T>) {
    return this.db.withTenant(tenantCtx(a), fn);
  }

  /** The recording, if it belongs to this meeting and the signed-in person hosts the meeting. */
  private async hostRecording(tx: Tx, a: Actor, id: string, rid: string): Promise<RecRow> {
    const [r] = (
      await tx.execute<RecRow>(sql`
        select r.* from meeting_recordings r join meetings m on m.id = r.meeting_id
        where r.id = ${rid} and r.meeting_id = ${id} and m.host_user_id = ${a.userId}`)
    ).rows;
    if (!r) throw new AppError('RESOURCE_NOT_FOUND');
    return r;
  }

  /** The host presses Record: one recording at a time per meeting. */
  async start(a: Actor, id: string) {
    const { room, p } = this.meetings.present(id, a.userId);
    if (!p.host) throw new AppError('AUTHZ_PERMISSION_DENIED');
    const store = this.r2;
    if (room.recording || this.starting.has(id)) throw new AppError('RECORDING_BUSY');
    const rid = randomUUID();
    this.starting.add(id);
    try {
      const key = `${room.institutionId}/${rid}`;
      // If the insert below fails, this upload is left open; the bucket aborts it after a day.
      const uploadId = await store.startUpload(key, 'video/mp4');
      const startedAt = new Date();
      await this.tenant(a, async (tx) => {
        await tx.execute(sql`
          insert into meeting_recordings (institution_id, campus_id, id, meeting_id, started_at, object_key, upload_id)
          values (${room.institutionId}, ${room.campusId}, ${rid}, ${id}, ${startedAt.toISOString()}, ${key}, ${uploadId})`);
        await recordAudit(tx, {
          institutionId: a.institutionId,
          actorUserId: a.userId,
          action: 'meeting.recording_started',
          entityType: 'meeting',
          entityId: id,
          meta: { recordingId: rid },
        });
      });
      room.recording = { id: rid, startedAt: startedAt.getTime() };
    } finally {
      this.starting.delete(id);
    }
    this.meetings.rooms.changed(room);
    return { id: rid, partBytes: PART_BYTES };
  }

  /** A signed link for part n. Parts go in order; asking again for the current one is a retry. */
  async part(a: Actor, id: string, rid: string, n: number) {
    const store = this.r2;
    const rec = await this.tenant(a, async (tx) => {
      const r = await this.hostRecording(tx, a, id, rid);
      if (r.status !== 'recording') throw new AppError('RECORDING_NOT_RUNNING');
      if (n > r.parts + 1) throw new AppError('VALIDATION_FAILED');
      await tx.execute(sql`
        update meeting_recordings set parts = greatest(parts, ${n}), last_part_at = now() where id = ${rid}`);
      return r;
    });
    return { url: store.partUrl(rec.object_key, rec.upload_id, n, LINK_S) };
  }

  /** Stop: joins the parts R2 has. Works after the meeting ended, and for a tab that closed. */
  async complete(a: Actor, id: string, rid: string) {
    const rec = await this.tenant(a, (tx) => this.hostRecording(tx, a, id, rid));
    if (rec.status === 'recording') {
      const status = await this.finish(tenantCtx(a), rec, sql`now()`);
      await this.tenant(a, (tx) =>
        recordAudit(tx, {
          institutionId: a.institutionId,
          actorUserId: a.userId,
          action: 'meeting.recording_stopped',
          entityType: 'meeting',
          entityId: id,
          meta: { recordingId: rid, ok: status === 'ready' },
        }),
      );
    }
    this.cleared(id, rid);
    return { ok: true as const };
  }

  /**
   * Turns the uploaded parts into the video, or gives up when there are none. Expires 72 hours
   * after the later of the stop and the meeting's end (the meeting may still be live: then
   * MeetingsService.end moves it to 72 hours after the end).
   */
  private async finish(ctx: TenantContext, rec: RecRow, stopped: SQL): Promise<'ready' | 'failed'> {
    const store = this.r2;
    const parts = await store.listParts(rec.object_key, rec.upload_id);
    if (parts.length) await store.finishUpload(rec.object_key, rec.upload_id, parts);
    else await store.abortUpload(rec.object_key, rec.upload_id);
    const status = parts.length ? 'ready' : 'failed';
    await this.db.withTenant(ctx, async (tx) => {
      await tx.execute(sql`
        update meeting_recordings r set status = ${status}, stopped_at = ${stopped},
          bytes = ${parts.reduce((s, p) => s + p.size, 0)},
          expires_at = case when ${status}::text = 'ready'
            then greatest(${stopped}, m.ended_at) + interval '72 hours' end
        from meetings m where m.id = r.meeting_id and r.id = ${rec.id} and r.status = 'recording'`);
      if (status === 'failed')
        await tx.execute(sql`delete from meeting_captions where recording_id = ${rec.id}`);
    });
    return status;
  }

  /**
   * One finished sentence from a participant's speech recognition. The name comes from the
   * session (the room), the time from the server clock; the text is shown to everyone at once.
   */
  async caption(a: Actor, id: string, text: string) {
    const { room, p } = this.meetings.present(id, a.userId);
    const rec = room.recording;
    if (!rec) throw new AppError('RECORDING_NOT_RUNNING');
    if (!p.tracks.audio) throw new AppError('AUTHZ_PERMISSION_DENIED');
    const k = `${id}:${a.userId}`;
    const now = Date.now();
    const w = this.said.get(k);
    if (w && now - w.at < 60_000) {
      if (++w.n > CAPTIONS_PER_MIN) throw new AppError('RATE_LIMITED');
    } else this.said.set(k, { at: now, n: 1 });
    await this.tenant(a, (tx) =>
      tx.execute(sql`
        insert into meeting_captions (institution_id, campus_id, recording_id, at_ms, user_id, name, text)
        values (${room.institutionId}, ${room.campusId}, ${rec.id}, ${Math.max(0, now - rec.startedAt)},
          ${a.userId}, ${p.name}, ${text})`),
    );
    this.meetings.rooms.broadcast(room, { type: 'caption', userId: a.userId, name: p.name, text });
  }

  /** Who may watch: the host, invited students (not banned), staff who see every meeting. */
  private async viewable(tx: Tx, a: Actor, w: Who, id: string) {
    const [m] = (
      await tx.execute<{ host_user_id: string; title: string }>(
        sql`select host_user_id, title from meetings where id = ${id}`,
      )
    ).rows;
    if (!m) throw new AppError('RESOURCE_NOT_FOUND');
    if (m.host_user_id !== a.userId && !w.all) await this.meetings.assertInvited(tx, id, a.userId);
    return m;
  }

  /** A finished recording within its 72 hours (checked on every call; links last 5 minutes more). */
  private async available(tx: Tx, id: string, rid: string): Promise<RecRow> {
    const [r] = (
      await tx.execute<RecRow & { expired: boolean }>(sql`
        select *, coalesce(expires_at <= now(), false) as expired from meeting_recordings
        where id = ${rid} and meeting_id = ${id}`)
    ).rows;
    if (!r || r.status === 'failed') throw new AppError('RESOURCE_NOT_FOUND');
    if (r.status === 'recording') throw new AppError('RECORDING_NOT_READY');
    if (r.status === 'deleted' || r.expired) throw new AppError('RECORDING_EXPIRED');
    return r;
  }

  list(a: Actor, w: Who, id: string) {
    return this.tenant(a, async (tx) => {
      const m = await this.viewable(tx, a, w, id);
      const rows = (
        await tx.execute<RecRow & { expired: boolean }>(sql`
          select *, coalesce(expires_at <= now(), false) as expired from meeting_recordings
          where meeting_id = ${id} and status <> 'failed' order by started_at`)
      ).rows;
      return {
        title: m.title,
        recordings: rows.map((r) => ({
          id: r.id,
          startedAt: new Date(r.started_at).toISOString(),
          stoppedAt: r.stopped_at && new Date(r.stopped_at).toISOString(),
          expiresAt: r.expires_at && new Date(r.expires_at).toISOString(),
          bytes: r.bytes === null ? null : Number(r.bytes),
          state:
            r.status === 'recording'
              ? ('recording' as const)
              : r.status === 'deleted' || r.expired
                ? ('expired' as const)
                : ('ready' as const),
        })),
      };
    });
  }

  /** A 5-minute link straight to R2 (range requests for jumping around work there). */
  async video(a: Actor, w: Who, id: string, rid: string, download: boolean) {
    const store = this.r2;
    const { rec, title } = await this.tenant(a, async (tx) => {
      const m = await this.viewable(tx, a, w, id);
      return { rec: await this.available(tx, id, rid), title: m.title };
    });
    const name = fileName(title, new Date(rec.started_at), 'mp4');
    return {
      url: store.presign(
        'GET',
        rec.object_key,
        LINK_S,
        download ? { 'response-content-disposition': contentDisposition(name) } : {},
      ),
    };
  }

  /** The subtitles as cues (for burning in), WebVTT (for the player) or SRT (to download). */
  captions(a: Actor, w: Who, id: string, rid: string, format: 'json' | 'vtt' | 'srt') {
    return this.tenant(a, async (tx) => {
      const m = await this.viewable(tx, a, w, id);
      const rec = await this.available(tx, id, rid);
      const rows = (
        await tx.execute<{ at_ms: number; name: string; text: string }>(sql`
          select at_ms, name, text from meeting_captions where recording_id = ${rid} order by at_ms, id`)
      ).rows;
      const list = cues(rows.map((r) => ({ atMs: r.at_ms, name: r.name, text: r.text })));
      const body: Cue[] | string =
        format === 'json' ? list : format === 'vtt' ? toVtt(list) : toSrt(list);
      return { body, name: fileName(m.title, new Date(rec.started_at), 'srt') };
    });
  }

  private sweeping?: Promise<{ deleted: number; finished: number }>;

  /**
   * At start-up and hourly: deletes recordings past their 72 hours (R2 object and subtitles; the
   * row stays as a record), and finishes uploads with no new part for 10 minutes whose host is not
   * in the room (their tab closed). R2's lifecycle rule (4 days) covers a server that was off.
   */
  sweep(): Promise<{ deleted: number; finished: number }> {
    this.sweeping ??= this.sweepOnce().finally(() => {
      this.sweeping = undefined;
    });
    return this.sweeping;
  }

  private async sweepOnce() {
    const done = { deleted: 0, finished: 0 };
    const store = this.store;
    if (!store) return done;
    const due = (
      await this.db.global((tx) =>
        tx.execute<{ o_institution_id: string }>(sql`select * from recording_due_institutions()`),
      )
    ).rows;
    for (const { o_institution_id: tenantId } of due) {
      const ctx: TenantContext = { tenantId, campus: ALL_CAMPUSES };
      const rows = (
        await this.db.withTenant(ctx, (tx) =>
          tx.execute<RecRow & { expired: boolean }>(sql`
            select *, status = 'ready' as expired from meeting_recordings
            where (status = 'ready' and expires_at <= now())
               or (status = 'recording' and coalesce(last_part_at, started_at) < now() - interval '10 minutes')`),
        )
      ).rows;
      for (const r of rows) {
        try {
          if (r.expired) {
            await store.delete(r.object_key);
            await this.db.withTenant(ctx, async (tx) => {
              await tx.execute(sql`delete from meeting_captions where recording_id = ${r.id}`);
              await tx.execute(
                sql`update meeting_recordings set status = 'deleted' where id = ${r.id}`,
              );
            });
            done.deleted++;
            continue;
          }
          const room = this.meetings.rooms.all.get(r.meeting_id);
          if (room?.recording?.id === r.id && room.people.get(room.hostId)?.streams.size) continue;
          await this.finish(ctx, r, sql`coalesce(r.last_part_at, r.started_at)`);
          this.cleared(r.meeting_id, r.id);
          done.finished++;
        } catch {
          // R2 or the database failed for this one: the next hour tries again.
        }
      }
    }
    return done;
  }

  /** The room stops showing "Recording" (if it is still showing this one). */
  private cleared(id: string, rid: string) {
    const room = this.meetings.rooms.all.get(id);
    if (room?.recording?.id !== rid) return;
    room.recording = null;
    for (const k of this.said.keys()) if (k.startsWith(`${id}:`)) this.said.delete(k);
    this.meetings.rooms.changed(room);
  }
}
