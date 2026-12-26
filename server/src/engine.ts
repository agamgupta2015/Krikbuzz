/**
 * T20 rules and ball simulator. Pure: a state goes in, a ball and the next state come out.
 * `over` is zero-based like the scorecard ("12.3" is over 12, ball 3).
 */
import { TEAMS, type Player, type Style } from './teams.ts';

export const OVERS = 20;
export const MAX_BALLS = OVERS * 6;
export const BUCKETS = ['0-5', '6-10', '11+'] as const;
export type Bucket = (typeof BUCKETS)[number];
export type ExtraType = 'wide' | 'noball' | 'bye' | 'legbye';
export type WicketKind = 'bowled' | 'caught' | 'lbw' | 'run out' | 'stumped';

export interface BallData {
  game: number; innings: number; over: number; ball: number; label: string;
  battingTeam: string; bowlingTeam: string;
  batter: string; nonStriker: string; bowler: string;
  runs: number; batRuns: number; extras: number; extraType: ExtraType | null;
  legal: boolean; freeHit: boolean;
  wicket: { kind: WicketKind; playerOut: string; fielder: string | null; howOut: string } | null;
  delivery: string; shot: string | null; zone: string | null;
  symbol: string;
  batterRuns: number; batterBalls: number;
  score: { runs: number; wickets: number; overs: string; legalBalls: number; runRate: number };
  overRuns: number; overComplete: boolean; inningsComplete: boolean; matchComplete: boolean;
  result: string | null;
}

export interface BatterState { name: string; runs: number; balls: number; fours: number; sixes: number; out: string | null }
export interface BowlerState { name: string; balls: number; runs: number; wickets: number }
export interface InningsState {
  batting: string; bowling: string;
  runs: number; wickets: number; legal: number; extras: number;
  batters: BatterState[]; striker: number; nonStriker: number;
  bowlers: BowlerState[]; bowler: string | null; lastBowler: string | null;
  freeHit: boolean; over: string[]; overRuns: number;
  partnership: { runs: number; balls: number }; closed: boolean;
}
export interface GameState {
  game: number; teams: [string, string]; toss: { winner: string; decision: 'bat' | 'bowl' };
  innings: InningsState[]; status: 'upcoming' | 'live' | 'complete'; result: string | null;
}

export type Rng = () => number;

export const formatOvers = (legal: number) => `${Math.floor(legal / 6)}.${legal % 6}`;
export const runRate = (runs: number, legal: number) => (legal ? Math.round((runs * 600) / legal) / 100 : 0);
export const bucketFor = (runs: number): Bucket => (runs <= 5 ? '0-5' : runs <= 10 ? '6-10' : '11+');
export function pointsFor(guess: Bucket, runs: number) {
  const distance = Math.abs(BUCKETS.indexOf(guess) - BUCKETS.indexOf(bucketFor(runs)));
  return distance === 0 ? 10 : distance === 1 ? 3 : 0;
}

const pick = <T>(rng: Rng, items: readonly T[]) => items[Math.floor(rng() * items.length)];
function weighted<T>(rng: Rng, options: [T, number][]): T {
  let roll = rng() * options.reduce((sum, [, w]) => sum + w, 0);
  for (const [value, weight] of options) if ((roll -= weight) < 0) return value;
  return options[options.length - 1][0];
}

const newBatter = (name: string): BatterState => ({ name, runs: 0, balls: 0, fours: 0, sixes: 0, out: null });
function openInnings(batting: string, bowling: string): InningsState {
  const [a, b] = TEAMS[batting].players;
  return {
    batting, bowling, runs: 0, wickets: 0, legal: 0, extras: 0,
    batters: [newBatter(a.name), newBatter(b.name)], striker: 0, nonStriker: 1,
    bowlers: [], bowler: null, lastBowler: null, freeHit: false, over: [], overRuns: 0,
    partnership: { runs: 0, balls: 0 }, closed: false,
  };
}

export function newGame(game: number, teams: [string, string], rng: Rng = Math.random): GameState {
  const winner = pick(rng, teams);
  const loser = teams[0] === winner ? teams[1] : teams[0];
  const decision = rng() < 0.5 ? 'bat' : 'bowl';
  const first = decision === 'bat' ? winner : loser;
  return {
    game, teams, toss: { winner, decision }, status: 'upcoming', result: null,
    innings: [openInnings(first, first === winner ? loser : winner)],
  };
}

export const target = (state: GameState) => (state.innings.length === 2 ? state.innings[0].runs + 1 : null);

/** The next over fans can still predict: it has no delivery yet. */
export function nextOver(state: GameState): { game: number; innings: number; over: number } {
  const rollover = { game: state.game + 1, innings: 1, over: 0 };
  if (state.status === 'complete') return rollover;
  const number = state.innings.length;
  const inn = state.innings[number - 1];
  if (inn.closed) return { game: state.game, innings: 2, over: 0 };
  const over = Math.floor(inn.legal / 6) + (inn.over.length ? 1 : 0);
  if (over < OVERS) return { game: state.game, innings: number, over };
  return number === 1 ? { game: state.game, innings: 2, over: 0 } : rollover;
}

/** Which game a prediction belongs to, or null when that over has already started. */
export function openGameFor(state: GameState, innings: number, over: number): number | null {
  const next = nextOver(state);
  if (next.game !== state.game) return innings === 1 && over === 0 ? next.game : null;
  return innings > next.innings || (innings === next.innings && over >= next.over) ? state.game : null;
}

/** Six bowlers, four overs each. Taking whoever has most left can never strand the innings. */
function chooseBowler(inn: InningsState, rng: Rng): Player {
  const used = (name: string) => Math.ceil((inn.bowlers.find((b) => b.name === name)?.balls ?? 0) / 6);
  const options = TEAMS[inn.bowling].players.filter((p) => p.bowls && p.name !== inn.lastBowler && used(p.name) < 4);
  const fewest = Math.min(...options.map((p) => used(p.name)));
  return pick(rng, options.filter((p) => used(p.name) === fewest));
}

const DELIVERIES = {
  pace: ['good length ball', 'yorker', 'short ball', 'full ball', 'slower ball', 'back of a length ball'],
  spin: ['flighted ball', 'quicker one', 'googly', 'arm ball', 'turning ball', 'tossed-up ball'],
};
/** Where each shot can go, so commentary never sends a cut to long-on. */
const GROUND_SHOTS: Record<string, string[]> = {
  drive: ['cover', 'long-off', 'long-on'], flick: ['mid-wicket', 'square leg'], cut: ['point', 'third man'],
  pull: ['mid-wicket', 'square leg'], sweep: ['square leg', 'fine leg'], push: ['cover', 'mid-wicket'], punch: ['point', 'cover'],
};
const AERIAL_SHOTS: Record<string, string[]> = {
  'lofted drive': ['long-on', 'long-off'], slog: ['mid-wicket', 'long-on'], pull: ['mid-wicket', 'square leg'],
  'inside-out drive': ['cover', 'long-off'], scoop: ['fine leg', 'third man'],
};

type Outcome =
  | { kind: 'runs'; runs: number } | { kind: 'wide'; runs: number } | { kind: 'noball'; runs: number }
  | { kind: 'bye' | 'legbye'; runs: number } | { kind: 'wicket'; how: WicketKind; runs: number };

function simulate(inn: InningsState, skill: number, style: Style, rng: Rng, chase: number | null): Outcome {
  const over = Math.floor(inn.legal / 6);
  const death = over >= 15 ? 1 : 0;
  const powerplay = over < 6 ? 1 : 0;
  // Chasing sides swing harder as the asking rate climbs.
  const left = MAX_BALLS - inn.legal;
  const need = chase === null ? 8 : ((chase - inn.runs) * 6) / Math.max(1, left);
  const push = Math.min(1, Math.max(0, (need - 8) / 8)) * 0.6 + death * 0.4;
  const type = weighted<Outcome['kind']>(rng, [
    ['runs', 88], ['wide', 3.2], ['noball', 0.6], ['bye', 0.5], ['legbye', 1.2],
    ['wicket', 3.2 + (1 - skill) * 9 + push * 3],
  ]);
  switch (type) {
    case 'wide': return { kind: type, runs: weighted(rng, [[1, 90], [2, 5], [5, 5]]) };
    case 'noball': return { kind: type, runs: weighted(rng, [[0, 40], [1, 30], [4, 20], [6, 10]]) };
    case 'bye': return { kind: type, runs: weighted(rng, [[1, 70], [2, 15], [4, 15]]) };
    case 'legbye': return { kind: type, runs: weighted(rng, [[1, 85], [2, 8], [4, 7]]) };
    case 'wicket': {
      const how = weighted<WicketKind>(rng, [
        ['caught', 58], ['bowled', 20], ['lbw', 12], ['run out', 6], ['stumped', style === 'spin' ? 8 : 0],
      ]);
      return { kind: type, how, runs: how === 'run out' ? weighted(rng, [[0, 60], [1, 40]]) : 0 };
    }
    default: return {
      kind: 'runs', runs: weighted(rng, [
        [0, 34 - push * 10], [1, 38], [2, 7], [3, 0.6],
        [4, (9 + powerplay * 4 + push * 4) * (0.4 + skill * 0.7)],
        [6, (4 + push * 6) * (0.3 + skill * 0.8)],
      ]),
    };
  }
}

export function step(previous: GameState, rng: Rng = Math.random): { ball: BallData; state: GameState } {
  if (previous.status === 'complete') throw new Error('This game is over');
  const state = structuredClone(previous);
  state.status = 'live';
  if (state.innings[state.innings.length - 1].closed) {
    const first = state.innings[0];
    state.innings.push(openInnings(first.bowling, first.batting));
  }
  const number = state.innings.length;
  const inn = state.innings[number - 1];
  const chase = target(state);
  const over = Math.floor(inn.legal / 6);

  if (inn.over.length === 0) {
    const chosen = chooseBowler(inn, rng);
    inn.bowler = chosen.name;
    if (!inn.bowlers.some((b) => b.name === chosen.name)) {
      inn.bowlers.push({ name: chosen.name, balls: 0, runs: 0, wickets: 0 });
    }
  }
  const bowler = inn.bowlers.find((b) => b.name === inn.bowler)!;
  const squad = TEAMS[inn.batting].players;
  const fielding = TEAMS[inn.bowling].players;
  const style = fielding.find((p) => p.name === bowler.name)!.bowls!;
  const striker = inn.batters[inn.striker];
  const partner = inn.batters[inn.nonStriker];
  const freeHit = inn.freeHit;

  let outcome = simulate(inn, squad.find((p) => p.name === striker.name)!.bat, style, rng, chase);
  // On a free hit only a run out counts.
  if (freeHit && outcome.kind === 'wicket' && outcome.how !== 'run out') outcome = { kind: 'runs', runs: 0 };

  const legal = outcome.kind !== 'wide' && outcome.kind !== 'noball';
  let batRuns = 0, extras = 0, ran = 0, extraType: ExtraType | null = null;
  if (outcome.kind === 'wide') { extras = outcome.runs; ran = outcome.runs === 5 ? 0 : outcome.runs - 1; extraType = 'wide'; }
  else if (outcome.kind === 'noball') { batRuns = outcome.runs; extras = 1; ran = batRuns < 4 ? batRuns : 0; extraType = 'noball'; }
  else if (outcome.kind === 'bye' || outcome.kind === 'legbye') { extras = outcome.runs; ran = extras < 4 ? extras : 0; extraType = outcome.kind; }
  else { batRuns = outcome.runs; ran = batRuns < 4 ? batRuns : 0; }

  const runs = batRuns + extras;
  inn.runs += runs;
  inn.extras += extras;
  inn.overRuns += runs;
  inn.partnership.runs += runs;
  if (legal) { inn.legal++; bowler.balls++; }
  if (outcome.kind !== 'wide') { striker.balls++; inn.partnership.balls++; }
  striker.runs += batRuns;
  if (batRuns === 4) striker.fours++;
  if (batRuns === 6) striker.sixes++;
  if (outcome.kind !== 'bye' && outcome.kind !== 'legbye') bowler.runs += runs;
  inn.freeHit = outcome.kind === 'noball' || (freeHit && !legal);
  if (ran % 2) [inn.striker, inn.nonStriker] = [inn.nonStriker, inn.striker];

  let wicket: BallData['wicket'] = null;
  if (outcome.kind === 'wicket') {
    const { how } = outcome;
    const others = fielding.filter((p) => p.name !== bowler.name);
    const keeper = fielding[1].name;
    const outIndex = how === 'run out' && rng() < 0.4 ? inn.nonStriker : how === 'run out' ? inn.striker : inn.batters.indexOf(striker);
    const gone = inn.batters[outIndex];
    const fielder = how === 'caught' || how === 'run out' ? pick(rng, others).name : how === 'stumped' ? keeper : null;
    const howOut = {
      bowled: `b ${bowler.name}`, lbw: `lbw b ${bowler.name}`, caught: `c ${fielder} b ${bowler.name}`,
      stumped: `st ${fielder} b ${bowler.name}`, 'run out': `run out (${fielder})`,
    }[how];
    gone.out = howOut;
    inn.wickets++;
    if (how !== 'run out') bowler.wickets++;
    wicket = { kind: how, playerOut: gone.name, fielder, howOut };
    inn.partnership = { runs: 0, balls: 0 };
    if (inn.wickets < 10) {
      inn.batters.push(newBatter(squad[inn.batters.length].name));
      if (outIndex === inn.striker) inn.striker = inn.batters.length - 1;
      else inn.nonStriker = inn.batters.length - 1;
    }
  }

  const symbol = wicket ? 'W' : extraType
    ? `${runs}${{ wide: 'wd', noball: 'nb', bye: 'b', legbye: 'lb' }[extraType]}` : runs === 0 ? '•' : String(runs);
  inn.over.push(symbol);

  const overComplete = legal && inn.legal % 6 === 0;
  const inningsComplete = inn.wickets === 10 || inn.legal === MAX_BALLS || (chase !== null && inn.runs >= chase);
  const overRuns = inn.overRuns;
  if (overComplete) {
    [inn.striker, inn.nonStriker] = [inn.nonStriker, inn.striker];
    inn.lastBowler = bowler.name;
    inn.over = [];
    inn.overRuns = 0;
  }
  if (inningsComplete) {
    inn.closed = true;
    if (number === 2) {
      state.status = 'complete';
      const margin = state.innings[0].runs - inn.runs;
      const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
      state.result = margin < 0
        ? `${TEAMS[inn.batting].name} won by ${plural(10 - inn.wickets, 'wicket')}`
        : margin > 0 ? `${TEAMS[inn.bowling].name} won by ${plural(margin, 'run')}` : 'Match tied';
    }
  }

  const shots = batRuns === 6 || wicket?.kind === 'caught' ? AERIAL_SHOTS : GROUND_SHOTS;
  const contact = batRuns > 0 || wicket?.kind === 'caught';
  const shot = contact ? pick(rng, Object.keys(shots)) : null;
  const ballNumber = legal ? ((inn.legal - 1) % 6) + 1 : (inn.legal % 6) + 1;
  return {
    state,
    ball: {
      game: state.game, innings: number, over, ball: ballNumber, label: `${over}.${ballNumber}`,
      battingTeam: inn.batting, bowlingTeam: inn.bowling,
      batter: striker.name, nonStriker: partner.name, bowler: bowler.name,
      runs, batRuns, extras, extraType, legal, freeHit, wicket,
      delivery: pick(rng, DELIVERIES[style]),
      shot, zone: shot && pick(rng, shots[shot]),
      symbol, batterRuns: striker.runs, batterBalls: striker.balls,
      score: {
        runs: inn.runs, wickets: inn.wickets, overs: formatOvers(inn.legal),
        legalBalls: inn.legal, runRate: runRate(inn.runs, inn.legal),
      },
      overRuns, overComplete, inningsComplete, matchComplete: state.status === 'complete', result: state.result,
    },
  };
}

/** What the scoreboard shows, derived from the state. */
export function board(state: GameState) {
  const number = state.innings.length;
  const inn = state.innings[number - 1];
  const goal = target(state);
  const left = MAX_BALLS - inn.legal;
  const bowler = inn.bowlers.find((b) => b.name === inn.bowler);
  const batter = (i: number) => {
    const { name, runs, balls, fours, sixes, out } = inn.batters[i];
    return out ? null : { name, runs, balls, fours, sixes };
  };
  const need = goal === null ? null : Math.max(0, goal - inn.runs);
  const first = state.innings[0];
  const { players: _a, ...batting } = TEAMS[inn.batting];
  const { players: _b, ...bowling } = TEAMS[inn.bowling];
  return {
    game: state.game, status: state.status, result: state.result, innings: number,
    toss: `${TEAMS[state.toss.winner].name} won the toss and chose to ${state.toss.decision}`,
    batting, bowling,
    score: { runs: inn.runs, wickets: inn.wickets, overs: formatOvers(inn.legal), legalBalls: inn.legal, runRate: runRate(inn.runs, inn.legal) },
    firstInnings: number === 2 ? { team: first.batting, runs: first.runs, wickets: first.wickets, overs: formatOvers(first.legal) } : null,
    target: goal, need, ballsLeft: left,
    requiredRate: need === null || left === 0 ? null : runRate(need, left),
    striker: batter(inn.striker), nonStriker: batter(inn.nonStriker),
    bowler: bowler ? { name: bowler.name, overs: formatOvers(bowler.balls), runs: bowler.runs, wickets: bowler.wickets } : null,
    partnership: inn.partnership, freeHit: inn.freeHit, inningsComplete: inn.closed,
    thisOver: inn.over, nextOver: nextOver(state),
  };
}
export type Board = ReturnType<typeof board>;
