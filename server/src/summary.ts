import type { Bus } from './bus.ts';
import type { Db } from './db.ts';
import { askLlm, numbersAreGrounded } from './llm.ts';
import type { Matches, StoredBall } from './matches.ts';
import { scorecard, type InningsCard } from './stats.ts';

export interface InningsSummary {
  game: number; innings: number; team: string; summary: string; highlights: string[]; source: 'ai' | 'auto';
}

function facts(inn: InningsCard, target: number | null, result: string | null) {
  const batters = [...inn.batters].sort((a, b) => b.runs - a.runs || a.balls - b.balls).slice(0, 3);
  const bowlers = [...inn.bowlers].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs).slice(0, 3);
  const bigOver = [...inn.overSummaries].sort((a, b) => b.runs - a.runs)[0];
  return {
    battingTeam: inn.team, bowlingTeam: inn.bowlingTeam, total: `${inn.runs}/${inn.wickets}`, overs: inn.overs,
    runRate: inn.runRate, target: inn.innings === 2 ? target : null, result,
    topBatters: batters.map(({ name, runs, balls, fours, sixes }) => ({ name, runs, balls, fours, sixes })),
    topBowlers: bowlers.map(({ name, overs, runs, wickets }) => ({ name, overs, runsConceded: runs, wickets })),
    biggestOver: { overNumber: bigOver.over + 1, runs: bigOver.runs, bowler: bigOver.bowler },
    extras: inn.extras.total,
  };
}

const PROMPT = `Write a cricket innings summary from the JSON facts. Use only those facts; never add a number, name or event.
Return {"summary":"two sentences","highlights":["...","...","..."]} with exactly 3 highlights of at most 18 words.`;

export async function summariseInnings(db: Db, bus: Bus, matches: Matches, ball: StoredBall) {
  const card = scorecard(await matches.gameBalls(ball.matchId, ball.game));
  const inn = card.innings.find((i) => i.innings === ball.innings)!;
  const f = facts(inn, card.target, card.result);
  const [bat] = f.topBatters, [bowl] = f.topBowlers;
  let out: Omit<InningsSummary, 'game' | 'innings' | 'team'> = {
    source: 'auto',
    summary: `${f.battingTeam} made ${f.total} in ${f.overs} overs at ${f.runRate} an over.${card.complete ? ` ${card.result}.` : ` ${f.bowlingTeam} need ${inn.runs + 1} to win.`}`,
    highlights: [
      `${bat.name} top scored with ${bat.runs} off ${bat.balls} balls.`,
      `${bowl.name} finished with ${bowl.wickets}/${bowl.runsConceded} from ${bowl.overs} overs.`,
      `The biggest over was number ${f.biggestOver.overNumber}, worth ${f.biggestOver.runs} runs off ${f.biggestOver.bowler}.`,
    ],
  };
  try {
    const ai = await askLlm(PROMPT, f, 12_000);
    const lines = [ai.summary, ...(Array.isArray(ai.highlights) ? ai.highlights : [])];
    if (lines.length === 4 && lines.every((l) => typeof l === 'string' && l.trim() && l.length < 500 && numbersAreGrounded(l, f))) {
      out = { source: 'ai', summary: ai.summary, highlights: ai.highlights };
    }
  } catch { /* keep the factual version */ }
  const data: InningsSummary = { game: ball.game, innings: ball.innings, team: inn.team, ...out };
  const saved = await db.query(
    `INSERT INTO innings_summaries (match_id, game, innings, data) VALUES ($1,$2,$3,$4)
     ON CONFLICT DO NOTHING RETURNING innings`, [ball.matchId, ball.game, ball.innings, JSON.stringify(data)]);
  if (saved.length) bus.publish({ kind: 'message', matchId: ball.matchId, message: { type: 'innings_summary', summary: data } });
}

export const recentSummaries = async (db: Db, matchId: string) =>
  (await db.query<{ data: InningsSummary }>(
    'SELECT data FROM innings_summaries WHERE match_id = $1 ORDER BY game DESC, innings DESC LIMIT 2', [matchId])).map((r) => r.data);
