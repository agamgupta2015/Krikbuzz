import type { IncomingMessage, Server } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import type { Bus } from './bus.ts';
import { config } from './config.ts';
import { board, type GameState } from './engine.ts';
import { HttpError } from './errors.ts';
import { matchView, type Matches, type StoredBall } from './matches.ts';

const PAGE = 500;
const MAX_BUFFER = 1_000_000;
const RECENT = 30;

interface Fan { ws: WebSocket; sent: number; live: boolean; alive: boolean }
interface Room {
  fans: Set<Fan>;
  /** Highest seq broadcast by this instance. */
  last: number;
  healing: boolean;
  healAgain: boolean;
}

export class Hub {
  private wss = new WebSocketServer({ noServer: true, maxPayload: 1024, perMessageDeflate: false });
  private rooms = new Map<string, Promise<Room>>();
  private presence = new Map<string, { counts: Record<string, number>; at: number }>();
  private lastTouched = new Map<string, number>();
  private timers: NodeJS.Timeout[] = [];

  constructor(server: Server, private matches: Matches, private bus: Bus) {
    server.on('upgrade', (req, socket, head) => {
      socket.on('error', () => socket.destroy());
      this.upgrade(req).then(
        ({ matchId, since, room }) =>
          this.wss.handleUpgrade(req, socket, head, (ws) => void this.join(ws, matchId, since, room)),
        (err) => {
          const status = err instanceof HttpError ? err.status : 500;
          socket.end(`HTTP/1.1 ${status} Error\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
        },
      );
    });
    bus.subscribe((event) => {
      if (event.kind === 'ball') void this.onBall(event.matchId, event.ball, event.state);
      else if (event.kind === 'message') void this.broadcast(event.matchId, event.message);
      else this.presence.set(event.instance, { counts: event.counts, at: Date.now() });
    });
    this.timers.push(
      setInterval(() => void this.sharePresence(), 4000),
      setInterval(() => void this.heartbeat(), 25_000),
      // Without Redis messages from the other instances, the database is the source.
      setInterval(() => { if (!bus.healthy) void this.pollAll(); }, 700),
    );
  }

  private async upgrade(req: IncomingMessage) {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname !== '/ws') throw new HttpError(404, 'not_found', 'Not found');
    const matchId = url.searchParams.get('matchId') ?? '';
    const raw = url.searchParams.get('since');
    if (raw && !/^\d{1,9}$/.test(raw)) throw new HttpError(400, 'bad_since', 'since must be a sequence number');
    return { matchId, since: raw ? Number(raw) : null, room: await this.room(matchId) };
  }

  private room(matchId: string): Promise<Room> {
    let room = this.rooms.get(matchId);
    if (!room) {
      room = this.matches.row(matchId).then((row) => ({
        fans: new Set<Fan>(), last: row.seq, healing: false, healAgain: false,
      }));
      this.rooms.set(matchId, room);
      room.catch(() => this.rooms.delete(matchId));
    }
    return room;
  }

  /**
   * Snapshot, then every ball after `since` from the database, then live.
   * `live` flips in the same turn that finds nothing missing, so no ball falls between the two.
   */
  private async join(ws: WebSocket, matchId: string, since: number | null, room: Room) {
    const fan: Fan = { ws, sent: since ?? 0, live: false, alive: true };
    room.fans.add(fan);
    ws.on('close', () => room.fans.delete(fan));
    ws.on('error', () => ws.terminate());
    ws.on('pong', () => { fan.alive = true; });
    try {
      const row = await this.matches.row(matchId);
      const recent = await this.matches.ballsAfter(matchId, row.seq - RECENT, RECENT);
      // Ahead of the server means the server's data was reset; start the client over.
      const reset = since !== null && since > row.seq;
      if (since === null || reset) fan.sent = row.seq;
      this.send(ws, {
        type: 'snapshot', match: matchView(row), recent, reset, watching: this.watching(matchId),
        replayFrom: fan.sent,
      });
      while (ws.readyState === WebSocket.OPEN) {
        const page = await this.matches.ballsAfter(matchId, fan.sent, PAGE);
        for (const ball of page) { this.send(ws, ball); fan.sent = ball.seq; }
        if (page.length < PAGE && fan.sent >= room.last) break;
        if (page.length === 0) break;
        while (ws.bufferedAmount > MAX_BUFFER / 2 && ws.readyState === WebSocket.OPEN) {
          await new Promise((r) => setTimeout(r, 20));
        }
      }
      fan.live = true;
      this.send(ws, { type: 'live', seq: fan.sent });
      const now = await this.matches.row(matchId);
      this.send(ws, { type: 'state', seq: now.seq, board: board(now.state) });
    } catch (err) {
      console.error('[hub] join failed:', err);
      ws.close(1011, 'Try again');
    }
  }

  private send(ws: WebSocket, message: unknown) {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message));
  }

  private toFans(room: Room, message: unknown, filter?: (fan: Fan) => boolean) {
    const data = JSON.stringify(message); // serialised once for everyone
    for (const fan of room.fans) {
      if (fan.ws.readyState !== WebSocket.OPEN || (filter && !filter(fan))) continue;
      // Too slow to keep up: drop it, and it reconnects with its last seq.
      if (fan.ws.bufferedAmount > MAX_BUFFER) { fan.ws.terminate(); continue; }
      fan.ws.send(data);
    }
  }

  private deliver(room: Room, ball: StoredBall) {
    room.last = ball.seq;
    this.toFans(room, ball, (fan) => {
      if (!fan.live || fan.sent >= ball.seq) return false;
      fan.sent = ball.seq;
      return true;
    });
  }

  private async onBall(matchId: string, ball: StoredBall, state: GameState) {
    const existing = this.rooms.get(matchId);
    if (!existing) return; // nobody here is watching
    const room = await existing;
    if (ball.seq <= room.last) return;
    if (ball.seq !== room.last + 1 || room.healing) return this.heal(matchId, room);
    this.deliver(room, ball);
    this.toFans(room, { type: 'state', seq: ball.seq, board: board(state) }, (fan) => fan.live);
  }

  /** Fetches balls this instance never heard about, in order. */
  private async heal(matchId: string, room: Room) {
    if (room.healing) { room.healAgain = true; return; }
    room.healing = true;
    try {
      let delivered = false;
      do {
        room.healAgain = false;
        const balls = await this.matches.ballsAfter(matchId, room.last, PAGE);
        for (const ball of balls) this.deliver(room, ball);
        delivered ||= balls.length > 0;
        if (balls.length === PAGE) room.healAgain = true;
      } while (room.healAgain);
      if (delivered) {
        const row = await this.matches.row(matchId);
        this.toFans(room, { type: 'state', seq: row.seq, board: board(row.state) }, (fan) => fan.live);
      }
    } catch (err) {
      console.error('[hub] heal failed:', err);
    } finally {
      room.healing = false;
    }
    if (room.healAgain) void this.heal(matchId, room);
  }

  /**
   * The database holds `seq`. If the event for it has not arrived shortly, fetch it: the instance that
   * bowled may have lost Redis even though this one has not.
   */
  async expect(matchId: string, seq: number) {
    const room = await this.rooms.get(matchId);
    if (!room || room.last >= seq) return;
    setTimeout(() => { if (room.last < seq) void this.heal(matchId, room); }, 100);
  }

  private async pollAll() {
    for (const [id, room] of this.rooms) await room.then((r) => this.heal(id, r)).catch(() => {});
  }

  private async broadcast(matchId: string, message: unknown) {
    const room = await this.rooms.get(matchId);
    if (room) this.toFans(room, message);
  }

  watching(matchId: string) {
    let total = 0;
    for (const [id, p] of this.presence) {
      if (Date.now() - p.at > 12_000) this.presence.delete(id);
      else total += p.counts[matchId] ?? 0;
    }
    return total;
  }
  /** Someone is following over HTTP; counts as an audience for a minute. */
  touch(matchId: string) { this.lastTouched.set(matchId, Date.now()); }
  async hasAudience(matchId: string) {
    const room = await this.rooms.get(matchId);
    return !!room?.fans.size || this.watching(matchId) > 0 || Date.now() - (this.lastTouched.get(matchId) ?? 0) < 60_000;
  }

  private async sharePresence() {
    const counts: Record<string, number> = {};
    for (const [id, room] of this.rooms) counts[id] = (await room).fans.size;
    this.bus.publish({ kind: 'presence', instance: config.instanceId, counts });
    for (const id of this.rooms.keys()) void this.broadcast(id, { type: 'watching', count: this.watching(id) });
  }

  private async heartbeat() {
    for (const pending of this.rooms.values()) {
      for (const fan of (await pending).fans) {
        if (!fan.alive) { fan.ws.terminate(); continue; }
        fan.alive = false;
        fan.ws.ping();
      }
    }
  }

  close() {
    this.timers.forEach(clearInterval);
    for (const ws of this.wss.clients) ws.close(1001, 'Server restarting');
  }
}
