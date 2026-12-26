import type { Bus } from './bus.ts';
import { config } from './config.ts';
import type { Db } from './db.ts';
import type { Hub } from './hub.ts';
import { askLlm, llmReady, numbersAreGrounded } from './llm.ts';
import type { StoredBall } from './matches.ts';
import { TEAMS } from './teams.ts';

const last = (name: string) => name.split(' ').at(-1)!;
const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** A factual line built from the ball alone. Used when the AI is off, slow or wrong. */
export function autoLine(b: StoredBall): string {
  const batter = last(b.batter), bowler = last(b.bowler);
  const choose = (...lines: string[]) => lines[b.seq % lines.length];
  if (b.wicket) {
    const out = last(b.wicket.playerOut), f = b.wicket.fielder && last(b.wicket.fielder);
    switch (b.wicket.kind) {
      case 'bowled': return choose(`Bowled him! ${bowler}'s ${b.delivery} crashes into the stumps and ${out} is gone.`, `Timber! ${out} misses the ${b.delivery} and ${bowler} hits the stumps.`);
      case 'lbw': return `Trapped in front! ${out} misses the ${b.delivery} and is lbw to ${bowler}.`;
      case 'caught': return choose(`Caught! ${out} goes for the ${b.shot} and ${f} holds on off ${bowler}.`, `In the air, and taken by ${f}! ${bowler} removes ${out}.`);
      case 'stumped': return `Stumped! ${out} is beaten by the ${b.delivery} and ${f} whips off the bails.`;
      case 'run out': return `Mix-up in the middle! ${f}'s throw beats ${out}, who is run out.`;
    }
  }
  if (b.extraType === 'wide') return `${bowler} strays with the ${b.delivery}: wide, ${count(b.runs, 'run')} added.`;
  if (b.extraType === 'noball') return `No-ball from ${bowler}, ${count(b.runs, 'run')} from it, and a free hit to follow.`;
  if (b.extraType === 'bye') return `Past everyone! ${count(b.runs, 'bye')} off the ${b.delivery}.`;
  if (b.extraType === 'legbye') return `Off the pads of ${batter}, and they take ${count(b.runs, 'leg bye')}.`;
  if (b.runs === 6) return choose(`Six! ${batter} sends the ${b.shot} sailing over ${b.zone}.`, `Into the crowd at ${b.zone}! ${batter} takes on ${bowler}'s ${b.delivery}.`);
  if (b.runs === 4) return choose(`Four! ${batter} finds the gap at ${b.zone} with the ${b.shot}.`, `Races away through ${b.zone}! Lovely ${b.shot} from ${batter}.`);
  if (b.runs === 0) return choose(`Dot ball. ${bowler}'s ${b.delivery} gives ${batter} nothing.`, `${batter} defends the ${b.delivery}.`, `No run. Tidy ${b.delivery} from ${bowler}.`);
  return choose(
    `${batter} plays the ${b.shot} towards ${b.zone} for ${count(b.runs, 'run')}.`,
    `${b.shot![0].toUpperCase()}${b.shot!.slice(1)} to ${b.zone}, ${count(b.runs, 'run')} to ${batter}.`);
}

/** Only what happened on this ball goes to the model. */
const facts = (b: StoredBall) => ({
  seq: b.seq, batter: b.batter, bowler: b.bowler, delivery: b.delivery, shot: b.shot, fieldZone: b.zone,
  runsOffBat: b.batRuns, extras: b.extras, extraType: b.extraType, wicket: b.wicket,
  batterScoreNow: `${b.batterRuns} off ${b.batterBalls}`,
  teamScoreNow: `${TEAMS[b.battingTeam].name} ${b.score.runs}/${b.score.wickets}`, freeHit: b.freeHit, result: b.result,
});

const PROMPT = `You are a lively cricket commentator. For each ball in "balls" write one line of commentary, at most 22 words.
Use only the facts given for that ball. Never state a number, name, milestone or event that is not in them.
Do not mention what might happen next. Return {"lines":[{"seq":<seq>,"text":"..."}]} with one entry per ball.`;

export class Commentator {
  private queue: StoredBall[] = [];
  private timer: NodeJS.Timeout;
  private nextCallAt = 0;
  private sweeper: NodeJS.Timeout;

  constructor(private db: Db, private bus: Bus, private hub: Hub) {
    this.timer = setInterval(() => void this.pump(), 400);
    // Lines lost to a crash are filled in by whichever instance is up.
    this.sweeper = setInterval(() => void this.sweep().catch((e) => console.error('[commentary] sweep', e)), 30_000);
  }

  /** Called after the ball is already on its way to fans, so nothing here can hold up the feed. */
  add(ball: StoredBall) {
    this.queue.push(ball);
  }

  private async pump() {
    if (!this.queue.length) return;
    const now = Date.now();
    const useAi = llmReady() && (await this.hub.hasAudience(this.queue[0]?.matchId ?? ''));
    if (!useAi) return void this.queue.splice(0).forEach((b) => void this.save(b, null));
    if (now < this.nextCallAt) return;
    this.nextCallAt = now + 60_000 / config.commentaryRpm;
    // Balls that arrive between calls share one call, which keeps us inside free-tier limits.
    const batch = this.queue.splice(0, 8);
    if (!batch.length) return;
    let lines = new Map<number, string>();
    try {
      const out = await askLlm(PROMPT, { balls: batch.map(facts) }, config.commentaryDeadlineMs);
      lines = new Map((Array.isArray(out.lines) ? out.lines : []).map((l: any) => [Number(l?.seq), l?.text]));
    } catch { /* the automatic line below covers it */ }
    await Promise.all(batch.map((b) => {
      const text = lines.get(b.seq);
      const clean = typeof text === 'string' ? text.replace(/\s+/g, ' ').trim() : '';
      const good = clean.length > 0 && clean.length <= 220 && numbersAreGrounded(clean, facts(b));
      return this.save(b, good ? clean : null);
    }));
  }

  private async save(ball: StoredBall, aiText: string | null) {
    const text = aiText ?? autoLine(ball);
    const source = aiText ? 'ai' : 'auto';
    try {
      const saved = await this.db.query(
        `UPDATE balls SET commentary = $3, commentary_source = $4
         WHERE match_id = $1 AND seq = $2 AND commentary IS NULL RETURNING seq`, [ball.matchId, ball.seq, text, source]);
      if (!saved.length) return;
      this.bus.publish({
        kind: 'message', matchId: ball.matchId,
        message: { type: 'commentary', ballSeq: ball.seq, text, source },
      });
    } catch (err) {
      console.error('[commentary] save', err);
    }
  }

  private async sweep() {
    const rows = await this.db.query<{ match_id: string; seq: number; data: StoredBall }>(
      `SELECT match_id, seq, data FROM balls WHERE commentary IS NULL AND created_at < now() - interval '30 seconds' LIMIT 200`);
    for (const r of rows) await this.save({ ...r.data, matchId: r.match_id, seq: r.seq }, null);
  }

  close() {
    clearInterval(this.timer);
    clearInterval(this.sweeper);
  }
}
