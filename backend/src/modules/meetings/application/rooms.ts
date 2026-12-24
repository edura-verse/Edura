import type { Actor } from '../../../platform/authz/actor.js';
import type { Board } from './board.js';

export type Kind = 'audio' | 'video' | 'screen';
export type Send = (event: Record<string, unknown>) => void;

export interface Settings {
  locked: boolean;
  waitingRoom: boolean;
  chatOpen: boolean;
  boardOpen: boolean;
  boardEdit: boolean;
}

/** One person with at least one open stream in the room (or waiting to be let in). */
export interface Person {
  userId: string;
  name: string;
  host: boolean;
  actor: Actor;
  /** Open event streams (one per browser tab). */
  streams: Map<symbol, { send: Send; end: () => void }>;
  admitted: boolean;
  /** The person's Cloudflare session (never sent to browsers) and what flows through it. */
  rtc?: { sessionId: string; pushed: Map<string, Kind>; pulled: Set<string> };
  /** Published track names by kind; other browsers pull them by (userId, kind). */
  tracks: Partial<Record<Kind, string>>;
  /** Pending "leave" after the last stream closed: a reconnect within the grace cancels it. */
  leaving?: ReturnType<typeof setTimeout>;
}

export interface Room {
  id: string;
  institutionId: string;
  campusId: string;
  hostId: string;
  title: string;
  settings: Settings;
  people: Map<string, Person>;
  /** Students who asked to share their screen, and the one the host allowed. */
  requests: Set<string>;
  shareAllowed: string | null;
  /** Banned students (id -> name), for the host's list; the database is what enforces it. */
  banned: Map<string, string>;
  board?: { objects: Board; seq: number; sinceSnapshot: number };
  /** Serialises whiteboard writes so every client sees one order. */
  chain: Promise<unknown>;
  trackCounter: number;
  /** The recording running now (the host's browser makes it), shown to everyone as a banner. */
  recording: { id: string; startedAt: number } | null;
}

/**
 * Live state of the meetings running right now. Things that must survive (bans, the board, chat,
 * attendance) are in the database; this holds only who is connected and what they are sending.
 */
// ponytail: in-process, correct for the single API node (same as messages/live.ts). A second node
// needs sticky routing by meeting id or a shared channel (Postgres LISTEN/NOTIFY).
export class Rooms {
  readonly all = new Map<string, Room>();

  /** Room state as one person may see it: the waiting list and share requests are the host's. */
  view(room: Room, userId: string) {
    const me = room.people.get(userId);
    const host = me?.host ?? false;
    const inRoom = [...room.people.values()].filter((p) => p.admitted);
    const sharer = inRoom.find((p) => p.tracks.screen)?.userId ?? null;
    return {
      type: 'room',
      // `media`: the server holds this person's video session. It is gone after a long drop (the room
      // forgets someone away longer than the grace), and the browser then starts a new one.
      you: { userId, host, admitted: me?.admitted ?? false, media: !!me?.rtc },
      settings: room.settings,
      // Someone still in the waiting room does not see who is inside.
      people: (me?.admitted ? inRoom : []).map((p) => ({
        userId: p.userId,
        name: p.name,
        host: p.host,
        tracks: p.tracks,
      })),
      sharer,
      shareAllowed: room.shareAllowed,
      requested: room.requests.has(userId),
      recording: room.recording && {
        id: room.recording.id,
        startedAt: new Date(room.recording.startedAt).toISOString(),
      },
      ...(host
        ? {
            waiting: [...room.people.values()]
              .filter((p) => !p.admitted)
              .map((p) => ({ userId: p.userId, name: p.name })),
            requests: [...room.requests].map((u) => ({
              userId: u,
              name: room.people.get(u)?.name ?? '',
            })),
            banned: [...room.banned].map(([u, name]) => ({ userId: u, name })),
          }
        : {}),
    };
  }

  send(room: Room, userId: string, event: Record<string, unknown>): void {
    for (const s of room.people.get(userId)?.streams.values() ?? []) s.send(event);
  }

  /** Everyone admitted (or the given filter) gets the event. */
  broadcast(room: Room, event: Record<string, unknown>, to = (p: Person) => p.admitted): void {
    for (const p of room.people.values())
      if (to(p)) for (const s of p.streams.values()) s.send(event);
  }

  /** Each person gets the room as they may see it (after any change to who is here or what they send). */
  changed(room: Room): void {
    for (const p of room.people.values()) {
      const v = this.view(room, p.userId);
      for (const s of p.streams.values()) s.send(v);
    }
  }

  /** Closes every stream of one person (removed, rejected, or the meeting ended). */
  endStreams(room: Room, userId: string, event?: Record<string, unknown>): void {
    const p = room.people.get(userId);
    if (!p) return;
    for (const s of [...p.streams.values()]) {
      if (event) s.send(event);
      s.end();
    }
  }
}
