import { EventEmitter } from 'node:events';
import { Redis } from 'ioredis';
import { config } from './config.ts';
import type { GameState } from './engine.ts';
import type { StoredBall } from './matches.ts';

export type BusEvent =
  | { kind: 'ball'; matchId: string; ball: StoredBall; state: GameState }
  /** Sent to every fan of the match as is. */
  | { kind: 'message'; matchId: string; message: Record<string, unknown> & { type: string } }
  | { kind: 'presence'; instance: string; counts: Record<string, number> };

/**
 * Local delivery never waits for Redis; Redis only carries events to the other instances.
 * Pub/sub may drop messages, so the hub repairs gaps from the database by `seq`.
 */
export class Bus {
  private local = new EventEmitter();
  private pub?: Redis;
  private sub?: Redis;

  constructor(url: string | null) {
    if (!url) return;
    const channel = 'krikbuzz:events';
    this.pub = new Redis(url, { enableOfflineQueue: false, maxRetriesPerRequest: 1 });
    this.sub = new Redis(url);
    for (const client of [this.pub, this.sub]) client.on('error', (e) => console.error('[redis]', e.message));
    this.sub.subscribe(channel).catch((e) => console.error('[redis] subscribe:', e.message));
    this.sub.on('message', (_channel, raw) => {
      const { origin, event } = JSON.parse(raw) as { origin: string; event: BusEvent };
      if (origin !== config.instanceId) this.local.emit('event', event);
    });
    this.channel = channel;
  }
  private channel = '';

  /** False when events from other instances are not arriving. */
  get healthy() {
    return !this.sub || this.sub.status === 'ready';
  }
  publish(event: BusEvent) {
    this.local.emit('event', event);
    this.pub?.publish(this.channel, JSON.stringify({ origin: config.instanceId, event }))
      .catch((e) => console.error('[redis] publish:', e.message));
  }
  subscribe(handler: (event: BusEvent) => void) {
    this.local.on('event', handler);
  }
  close() {
    this.pub?.disconnect();
    this.sub?.disconnect();
  }
}
