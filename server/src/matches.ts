import type { Bus } from './bus.ts';
import { config } from './config.ts';
import type { Db, Queryable } from './db.ts';
import {
  board, bucketFor, newGame, openGameFor, OVERS, pointsFor, step,
  type BallData, type Bucket, type GameState,
} from './engine.ts';
import { HttpError } from './errors.ts';
import { TEAMS } from './teams.ts';

export type StoredBall = BallData & {
  type: 'ball'; matchId: string; seq: number; at: string;
  commentary: string | null; commentarySource: 'ai' | 'auto' | null;
};
interface MatchRow {
  id: string; title: string; venue: string; auto: boolean; loops: boolean;
  interval_ms: number; seq: number; state: GameState;
}
interface BallRow {
  match_id: string; seq: number; data: BallData; commentary: string | null;
  commentary_source: 'ai' | 'auto' | null; created_at: Date;
}

const toBall = (r: BallRow): StoredBall => ({
  type: 'ball', matchId: r.match_id, seq: r.seq, ...r.data,
  commentary: r.commentary, commentarySource: r.commentary_source, at: new Date(r.created_at).toISOString(),
});

export const matchView = (row: MatchRow) => ({
  id: row.id, title: row.title, venue: row.venue, live: row.auto, seq: row.seq,
  teams: row.state.teams.map((key) => ({ name: TEAMS[key].name, short: TEAMS[key].short })),
  ...board(row.state),
});

const SEED = [
  { id: 'demo', title: 'Mumbai Meteors v Chennai Chargers', venue: 'Marine Drive Oval, Mumbai', teams: ['MUM', 'CHN'], auto: true, loops: true },
  { id: 'del-kol', title: 'Delhi Dynamos v Kolkata Kings', venue: 'Yamuna Park, Delhi', teams: ['DEL', 'KOL'], auto: false, loops: false },
] as const;

export class Matches {
  /** Called on the instance that bowled the ball, after it is committed. */
  onBowled: (ball: StoredBall) => void = () => {};
  /** Called after every tick with the latest stored seq, whichever instance bowled it. */
  onSeq: (matchId: string, seq: number) => void = () => {};
  private timers = new Map<string, NodeJS.Timeout>();
  private stopped = false;

  constructor(private db: Db, private bus: Bus) {}

  async seed() {
    for (const [i, m] of SEED.entries()) {
      await this.db.query(
        `INSERT INTO matches (id, title, venue, position, auto, loops, interval_ms, state)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         ON CONFLICT (id) DO UPDATE SET interval_ms = excluded.interval_ms`,
        [m.id, m.title, m.venue, i, m.auto, m.loops, config.ballIntervalMs, JSON.stringify(newGame(1, [...m.teams]))],
      );
    }
  }

  async list() {
    return (await this.db.query<MatchRow>('SELECT * FROM matches ORDER BY position')).map(matchView);
  }
  async row(id: string) {
    const [row] = await this.db.query<MatchRow>('SELECT * FROM matches WHERE id = $1', [id]);
    if (!row) throw new HttpError(404, 'match_not_found', 'There is no match with that id.');
    return row;
  }
  async ballsAfter(id: string, seq: number, limit: number) {
    const rows = await this.db.query<BallRow>(
      'SELECT * FROM balls WHERE match_id = $1 AND seq > $2 ORDER BY seq LIMIT $3', [id, seq, limit]);
    return rows.map(toBall);
  }
  async gameBalls(id: string, game: number) {
    const rows = await this.db.query<BallRow>(
      'SELECT * FROM balls WHERE match_id = $1 AND game = $2 ORDER BY seq', [id, game]);
    return rows.map(toBall);
  }

  /**
   * Bowls one ball. The match row lock orders everything: sequence numbers have no gaps, a prediction
   * is either in before the over's first ball or rejected, and of several instances ticking the same
   * match exactly one bowls.
   */
  private async bowl(id: string, onlyIfDue: boolean): Promise<StoredBall | null> {
    const done = await this.db.tx(async (q) => {
      const [row] = await q.query<MatchRow>(
        onlyIfDue
          ? `SELECT * FROM matches WHERE id = $1 AND auto AND next_ball_at <= clock_timestamp() FOR NO KEY UPDATE`
          : `SELECT * FROM matches WHERE id = $1 FOR NO KEY UPDATE`, [id]);
      if (!row) return null;
      let from = row.state;
      if (from.status === 'complete') {
        if (!row.loops) throw new HttpError(409, 'match_complete', 'This match has finished.');
        from = newGame(from.game + 1, from.teams);
      }
      const { ball, state } = step(from);
      const seq = row.seq + 1;
      const [saved] = await q.query<{ created_at: Date }>(
        `INSERT INTO balls (match_id, seq, game, innings, over_no, data, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,clock_timestamp()) RETURNING created_at`,
        [id, seq, ball.game, ball.innings, ball.over, JSON.stringify(ball)]);
      // Cadence is measured from the due time so delays do not add up; after downtime it restarts from now.
      await q.query(
        `UPDATE matches SET seq = $2, state = $3 ${onlyIfDue ? `, next_ball_at = greatest(
           next_ball_at + interval_ms * interval '1 millisecond',
           clock_timestamp() + interval_ms * interval '0.5 millisecond')` : ''} WHERE id = $1`,
        [id, seq, JSON.stringify(state)]);
      const settled = ball.overComplete || ball.inningsComplete ? await this.settle(q, id, ball) : false;
      const stored: StoredBall = {
        type: 'ball', matchId: id, seq, ...ball, commentary: null, commentarySource: null,
        at: new Date(saved.created_at).toISOString(),
      };
      return { stored, state, settled };
    });
    if (!done) return null;
    const { stored, state, settled } = done;
    this.bus.publish({ kind: 'ball', matchId: id, ball: stored, state });
    this.onBowled(stored);
    if (settled) void this.announceOver(stored).catch((e) => console.error('[over]', e));
    if (state.game > 1 && stored.matchComplete) void this.prune(id, state.game).catch((e) => console.error('[prune]', e));
    return stored;
  }

  private async settle(q: Queryable, id: string, ball: BallData) {
    for (const bucket of ['0-5', '6-10', '11+'] as Bucket[]) {
      await q.query(
        `UPDATE predictions SET status = 'scored', points = $6, over_runs = $7
         WHERE match_id = $1 AND game = $2 AND innings = $3 AND over_no = $4 AND bucket = $5 AND status = 'pending'`,
        [id, ball.game, ball.innings, ball.over, bucket, pointsFor(bucket, ball.overRuns), ball.overRuns]);
    }
    if (ball.inningsComplete) {
      // The innings ended early: overs that will never be bowled do not count.
      await q.query(
        `UPDATE predictions SET status = 'void'
         WHERE match_id = $1 AND game = $2 AND innings = $3 AND over_no > $4 AND status = 'pending'`,
        [id, ball.game, ball.innings, ball.over]);
    }
    return true;
  }

  private async announceOver(ball: StoredBall) {
    this.bus.publish({
      kind: 'message', matchId: ball.matchId,
      message: {
        type: 'over_result', game: ball.game, innings: ball.innings, over: ball.over, runs: ball.overRuns,
        bucket: bucketFor(ball.overRuns), leaderboard: await this.leaderboard(ball.matchId, 20),
      },
    });
  }

  private async prune(id: string, game: number) {
    if (config.retainGames <= 0) return;
    await this.db.query(
      `DELETE FROM balls WHERE match_id = $1 AND game <= $2
       AND EXISTS (SELECT 1 FROM matches WHERE id = $1 AND loops)`, [id, game - config.retainGames]);
    await this.db.query(`DELETE FROM rate_limits WHERE touched_at < now() - interval '1 hour'`);
  }

  async simulate(id: string, balls: number) {
    await this.row(id);
    const bowled: StoredBall[] = [];
    for (let i = 0; i < balls; i++) {
      try {
        bowled.push((await this.bowl(id, false))!);
      } catch (err) {
        if (err instanceof HttpError && bowled.length) break; // finished part way through
        throw err;
      }
    }
    return bowled;
  }

  async start() {
    const rows = await this.db.query<{ id: string }>('SELECT id FROM matches WHERE auto');
    for (const { id } of rows) void this.tick(id);
  }
  private async tick(id: string) {
    let wait = 250;
    try {
      await this.bowl(id, true);
      const [row] = await this.db.query<{ wait: number; seq: number }>(
        `SELECT seq, (extract(epoch FROM next_ball_at - clock_timestamp()) * 1000)::int AS wait FROM matches WHERE id = $1`, [id]);
      // Cut off from Redis, this instance cannot tell the others about commentary, so it lets them bowl first.
      wait = Math.max(20, row.wait + (this.bus.healthy ? 5 : 300));
      this.onSeq(id, row.seq);
    } catch (err) {
      console.error('[simulator]', err);
    }
    if (!this.stopped) this.timers.set(id, setTimeout(() => void this.tick(id), wait));
  }
  stop() {
    this.stopped = true;
    for (const t of this.timers.values()) clearTimeout(t);
  }

  async predict(id: string, userId: string, input: { innings: number; over: number; bucket: Bucket; game?: number }) {
    return this.db.tx(async (q) => {
      // Shares the row with other fans but not with the bowler, so the over cannot start in between.
      const [row] = await q.query<MatchRow>('SELECT * FROM matches WHERE id = $1 FOR SHARE', [id]);
      if (!row) throw new HttpError(404, 'match_not_found', 'There is no match with that id.');
      const { state } = row;
      if (input.over >= OVERS) throw new HttpError(400, 'bad_over', `Overs run from 0 to ${OVERS - 1}.`);
      const game = openGameFor(state, input.innings, input.over);
      if (state.status === 'complete' && !row.loops) throw new HttpError(409, 'match_complete', 'This match has finished.');
      if (game === null || (input.game !== undefined && input.game !== game)) {
        throw new HttpError(409, 'over_locked', 'That over has already started, so predictions are locked.');
      }
      const [saved] = await q.query(
        `INSERT INTO predictions (match_id, user_id, game, innings, over_no, bucket) VALUES ($1,$2,$3,$4,$5,$6)
         ON CONFLICT DO NOTHING RETURNING game, innings, over_no AS over, bucket, status, points, over_runs AS "overRuns"`,
        [id, userId, game, input.innings, input.over, input.bucket]);
      if (!saved) throw new HttpError(409, 'already_predicted', 'You have already predicted this over.');
      return saved;
    });
  }

  async myPredictions(id: string, userId: string) {
    const [predictions, [total]] = await Promise.all([
      this.db.query(
        `SELECT game, innings, over_no AS over, bucket, status, points, over_runs AS "overRuns" FROM predictions
         WHERE match_id = $1 AND user_id = $2 ORDER BY id DESC LIMIT 30`, [id, userId]),
      this.db.query<{ points: number }>(
        `SELECT coalesce(sum(points),0)::int AS points FROM predictions WHERE match_id = $1 AND user_id = $2`, [id, userId]),
    ]);
    return { predictions, points: total.points };
  }

  leaderboard(id: string, limit = 50) {
    return this.db.query(
      `SELECT rank() OVER (ORDER BY sum(p.points) DESC)::int AS rank, u.id AS "userId", u.name,
         sum(p.points)::int AS points, count(*) FILTER (WHERE p.status = 'scored')::int AS predictions,
         count(*) FILTER (WHERE p.points = 10)::int AS correct
       FROM predictions p JOIN users u ON u.id = p.user_id WHERE p.match_id = $1
       GROUP BY u.id, u.name ORDER BY points DESC, predictions, min(p.id) LIMIT $2`, [id, limit]);
  }
}
