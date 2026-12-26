import { formatOvers, MAX_BALLS, runRate } from './engine.ts';
import type { StoredBall } from './matches.ts';
import { TEAMS } from './teams.ts';

/** Rebuilds the scorecard from stored balls only; nothing is read from the simulator's state. */
export function scorecard(balls: StoredBall[]) {
  const innings: InningsCard[] = [];
  for (const b of balls) {
    let inn = innings.find((i) => i.innings === b.innings);
    if (!inn) {
      innings.push((inn = {
        innings: b.innings, team: TEAMS[b.battingTeam].name, short: b.battingTeam, bowlingTeam: TEAMS[b.bowlingTeam].name,
        runs: 0, wickets: 0, legalBalls: 0, overs: '0.0', runRate: 0,
        extras: { total: 0, wide: 0, noball: 0, bye: 0, legbye: 0 },
        batters: [], bowlers: [], wicketsFallen: [], overSummaries: [], complete: false,
      }));
    }
    const batter = (name: string) => {
      let row = inn.batters.find((x) => x.name === name);
      if (!row) inn.batters.push((row = { name, runs: 0, balls: 0, fours: 0, sixes: 0, strikeRate: 0, howOut: null }));
      return row;
    };
    const striker = batter(b.batter);
    batter(b.nonStriker);
    let bowler = inn.bowlers.find((x) => x.name === b.bowler);
    if (!bowler) inn.bowlers.push((bowler = { name: b.bowler, balls: 0, overs: '0.0', runs: 0, wickets: 0, economy: 0 }));
    let over = inn.overSummaries.find((o) => o.over === b.over);
    if (!over) inn.overSummaries.push((over = { over: b.over, runs: 0, wickets: 0, bowler: b.bowler, symbols: [], complete: false }));

    inn.runs += b.runs;
    over.runs += b.runs;
    over.symbols.push(b.symbol);
    if (b.legal) { inn.legalBalls++; bowler.balls++; }
    if (b.extraType) { inn.extras.total += b.extras; inn.extras[b.extraType] += b.extras; }
    if (b.extraType !== 'wide') striker.balls++;
    striker.runs += b.batRuns;
    if (b.batRuns === 4) striker.fours++;
    if (b.batRuns === 6) striker.sixes++;
    if (b.extraType !== 'bye' && b.extraType !== 'legbye') bowler.runs += b.runs;
    if (b.wicket) {
      inn.wickets++;
      over.wickets++;
      if (b.wicket.kind !== 'run out') bowler.wickets++;
      batter(b.wicket.playerOut).howOut = b.wicket.howOut;
      inn.wicketsFallen.push({
        wicket: inn.wickets, score: inn.runs, over: formatOvers(inn.legalBalls), player: b.wicket.playerOut,
        howOut: b.wicket.howOut, playerRuns: batter(b.wicket.playerOut).runs, playerBalls: batter(b.wicket.playerOut).balls,
      });
    }
    over.complete = b.overComplete;
    inn.complete = b.inningsComplete;
    striker.strikeRate = striker.balls ? Math.round((striker.runs * 1000) / striker.balls) / 10 : 0;
    bowler.overs = formatOvers(bowler.balls);
    bowler.economy = runRate(bowler.runs, bowler.balls);
    inn.overs = formatOvers(inn.legalBalls);
    inn.runRate = runRate(inn.runs, inn.legalBalls);
  }
  const last = balls.at(-1);
  const goal = innings.length === 2 ? innings[0].runs + 1 : null;
  return {
    innings, target: goal, result: last?.result ?? null, complete: last?.matchComplete ?? false,
    need: goal === null ? null : Math.max(0, goal - innings[1].runs),
    ballsLeft: innings.length ? MAX_BALLS - innings.at(-1)!.legalBalls : MAX_BALLS,
    lastBall: last ?? null,
  };
}
export interface InningsCard {
  innings: number; team: string; short: string; bowlingTeam: string;
  runs: number; wickets: number; legalBalls: number; overs: string; runRate: number;
  extras: { total: number; wide: number; noball: number; bye: number; legbye: number };
  batters: { name: string; runs: number; balls: number; fours: number; sixes: number; strikeRate: number; howOut: string | null }[];
  bowlers: { name: string; balls: number; overs: string; runs: number; wickets: number; economy: number }[];
  wicketsFallen: { wicket: number; score: number; over: string; player: string; howOut: string; playerRuns: number; playerBalls: number }[];
  overSummaries: { over: number; runs: number; wickets: number; bowler: string; symbols: string[]; complete: boolean }[];
  complete: boolean;
}
export type Scorecard = ReturnType<typeof scorecard>;
