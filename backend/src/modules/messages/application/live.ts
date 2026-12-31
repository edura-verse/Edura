import { EventEmitter } from 'node:events';
import { Injectable, type OnModuleDestroy } from '@nestjs/common';

/** Open live streams one person may hold at once (one per browser tab). */
export const MAX_STREAMS_PER_USER = 5;

/**
 * Tells open chat screens that a conversation changed (a message, or one of mine was delivered or
 * read), so they re-read it through the normal, permission-checked routes; or that the other person
 * is typing. Carries only the conversation id, never message text.
 */
export interface LiveEvent {
  threadId: string;
  typing?: true;
  /** The sender's own message, echoed to their other tabs (no "new message" sound there). */
  mine?: true;
}

// ponytail: in-process, correct for the single API node. A second node needs a shared channel:
// Postgres LISTEN/NOTIFY (pg_notify in deliver) is enough, no Redis.
@Injectable()
export class MessageEvents implements OnModuleDestroy {
  private readonly bus = new EventEmitter().setMaxListeners(0);
  private readonly streams = new Map<string, number>();
  private readonly enders = new Set<() => void>();

  /** Ends every open stream so shutdown (a deploy) is not held open by them. */
  onModuleDestroy(): void {
    for (const end of this.enders) end();
  }

  /** Call AFTER the transaction that wrote the messages has committed. */
  published(senderId: string, threads: { id: string; other: string }[]): void {
    for (const t of threads) this.tell(t.other, { threadId: t.id });
    // The sender's other tabs: once, however many people a group message reached.
    if (threads[0]) this.tell(senderId, { threadId: threads[0].id, mine: true });
  }

  /** One event to one person's open streams. */
  tell(userId: string, e: LiveEvent): void {
    this.bus.emit(userId, e);
  }

  /** Listens for one person's conversations; null when they already hold too many streams. */
  subscribe(
    userId: string,
    onThread: (e: LiveEvent) => void,
    end: () => void,
  ): (() => void) | null {
    const n = this.streams.get(userId) ?? 0;
    if (n >= MAX_STREAMS_PER_USER) return null;
    this.streams.set(userId, n + 1);
    this.bus.on(userId, onThread);
    this.enders.add(end);
    let done = false;
    return () => {
      if (done) return;
      done = true;
      this.bus.off(userId, onThread);
      this.enders.delete(end);
      const left = (this.streams.get(userId) ?? 1) - 1;
      if (left > 0) this.streams.set(userId, left);
      else this.streams.delete(userId);
    };
  }
}
