import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { pointsFor } from '../server/src/engine.ts';
import { sleep, startServer } from './helpers.ts';

let s: Awaited<ReturnType<typeof startServer>>;
before(async () => { s = await startServer(4101, { DATABASE_URL: process.env.CONTRACT_DATABASE_URL ?? '' }); });
after(() => s.stop());

test('health', async () => assert.deepEqual((await s.call('/health')).body, { status: 'ok' }));

test('M1 signup, login and roles', async () => {
  const input = { email: 'Asha@Test.test', password: 'password123', name: 'Asha', role: 'admin' };
  const up = await s.call('/auth/signup', input);
  assert.equal(up.status, 201);
  assert.ok(up.body.token);
  assert.equal(up.body.user.role, 'fan', 'a role in the request is ignored');
  assert.ok(!JSON.stringify(up.body).includes('hash'));
  assert.equal((await s.call('/auth/signup', input)).status, 409);
  assert.equal((await s.call('/auth/login', { email: 'asha@test.test', password: 'password123' })).status, 200);
  assert.equal((await s.call('/auth/login', { email: 'asha@test.test', password: 'wrong' })).status, 401);
  assert.equal((await s.call('/auth/login', { email: 'nobody@test.test', password: 'wrong' })).status, 401);
  assert.equal((await s.call('/auth/signup', { email: 'x', password: 'password123', name: 'X' })).status, 400);
  assert.equal((await s.call('/auth/me', undefined, 'garbage')).status, 401);
  assert.equal((await s.call('/matches/demo/simulate', {})).status, 401);
  assert.equal((await s.call('/matches/demo/simulate', {}, up.body.token)).status, 403);
  const bowled = await s.call('/matches/del-kol/simulate', { balls: 3 }, await s.admin());
  assert.equal(bowled.status, 200);
  assert.deepEqual(bowled.body.balls.map((b: any) => b.seq), [1, 2, 3]);
});

test('M2 every ball stored in order; scoreboard correct to the ball', async () => {
  await s.call('/matches/demo/simulate', { balls: 120 }, await s.admin());
  const { balls } = (await s.call('/matches/demo/balls?since=0')).body;
  assert.ok(balls.length >= 120);
  balls.forEach((b: any, i: number) => assert.equal(b.seq, i + 1));
  let runs = 0, wickets = 0, legal = 0, innings = 1;
  for (const b of balls) {
    if (b.innings !== innings) { runs = wickets = legal = 0; innings = b.innings; }
    runs += b.runs; if (b.wicket) wickets++; if (b.extraType !== 'wide' && b.extraType !== 'noball') legal++;
    assert.deepEqual(b.score, { runs, wickets, overs: `${Math.floor(legal / 6)}.${legal % 6}`, legalBalls: legal, runRate: legal ? Math.round(runs * 600 / legal) / 100 : 0 });
  }
  const tail = (await s.call(`/matches/demo/balls?since=${balls.length - 5}`)).body.balls;
  assert.deepEqual(tail.slice(0, 5).map((b: any) => [b.seq, b.runs]), balls.slice(-5).map((b: any) => [b.seq, b.runs]));
  assert.equal((await s.call('/matches/nope/balls')).status, 404);
  assert.equal((await s.call('/matches/demo/balls?since=abc')).status, 400);
});

test('M3 fan-out under a second, steady pace, gapless catch-up during live play', async () => {
  const fans = await Promise.all(Array.from({ length: 60 }, () => s.socket('demo')));
  await sleep(6500);
  const heard = fans.map((f) => f.messages.filter((x) => x.m.type === 'ball'));
  assert.ok(heard.every((h) => h.length >= 2 && h.length === heard[0].length));
  for (const h of heard) for (const x of h) assert.ok(x.at - Date.parse(x.m.at) < 1000, 'within a second');
  const seqs = heard[0].map((x) => x.m.seq);
  seqs.forEach((q, i) => i && assert.equal(q, seqs[i - 1] + 1));
  heard[0].forEach((x, i) => i && assert.ok(x.at - heard[0][i - 1].at <= 3000, 'at least one ball every 3s'));
  fans.forEach((f) => f.close());

  // Rejoin while an admin bowls flat out: missed balls first, then live ones, no gap or repeat.
  const admin = await s.admin();
  const burst = s.call('/matches/demo/simulate', { balls: 120 }, admin);
  const back = await Promise.all([0, 1, 50, seqs[0]].map((since) => s.socket('demo', since).then((c) => ({ c, since }))));
  const { balls } = (await burst).body;
  for (const { c, since } of back) {
    await c.until((m) => m.type === 'ball' && m.seq >= balls.at(-1).seq);
    c.balls().forEach((b, i) => assert.equal(b.seq, since + 1 + i));
    c.close();
  }
  await assert.rejects(s.socket('nope'));
  const ahead = await s.socket('demo', 9_999_999);
  assert.equal((await ahead.until((m) => m.type === 'snapshot')).reset, true);
  await ahead.until((m) => m.type === 'ball');
  ahead.close();
});

test('M4 predictions lock, are unique, and are scored', async () => {
  const admin = await s.admin();
  const [a, b, c] = await Promise.all([s.fan('Tight'), s.fan('Steady'), s.fan('Big')]);
  const id = 'del-kol'; // admin-driven, so nothing moves on its own
  const next = async () => (await s.call(`/matches/${id}`)).body.match.nextOver;
  const { innings, over } = await next();
  const url = `/matches/${id}/predictions`;
  assert.equal((await s.call(url, { innings, over, bucket: '0-5' })).status, 401);
  assert.equal((await s.call(url, { innings, over, bucket: '7' }, a)).status, 400);
  assert.equal((await s.call(url, { innings, over: over - 1, bucket: '0-5' }, a)).status, 409, 'over in progress is locked');
  const same = await Promise.all(Array.from({ length: 5 }, () => s.call(url, { innings, over, bucket: '0-5' }, a)));
  assert.deepEqual(same.map((r) => r.status).sort(), [201, 409, 409, 409, 409], 'one per over even in parallel');
  await s.call(url, { innings, over, bucket: '6-10' }, b);
  await s.call(url, { innings, over, bucket: '11+' }, c);
  const live = await s.socket(id);
  while (true) {
    const [ball] = (await s.call(`/matches/${id}/simulate`, {}, admin)).body.balls;
    if (ball.over === over) { assert.equal((await s.call(url, { innings, over, bucket: '0-5' }, await s.fan())).status, 409); }
    if (ball.over === over && ball.overComplete) break;
  }
  const result = await live.until((m) => m.type === 'over_result' && m.over === over);
  live.close();
  const { leaderboard } = (await s.call(`/matches/${id}/leaderboard`)).body;
  for (const [name, bucket] of [['Tight', '0-5'], ['Steady', '6-10'], ['Big', '11+']] as const) {
    assert.equal(leaderboard.find((r: any) => r.name === name).points, pointsFor(bucket, result.runs));
  }
  assert.ok(leaderboard.every((r: any, i: number) => !i || r.points <= leaderboard[i - 1].points));
  assert.equal((await s.call(`/matches/${id}/predictions/me`, undefined, a)).body.predictions[0].overRuns, result.runs);
});

test('M4 an over that is never bowled is void', async () => {
  const admin = await s.admin();
  const fan = await s.fan();
  assert.equal((await s.call('/matches/del-kol/predictions', { innings: 2, over: 19, bucket: '11+' }, fan)).status, 201);
  for (let i = 0; i < 4; i++) await s.call('/matches/del-kol/simulate', { balls: 120 }, admin);
  const { match } = (await s.call('/matches/del-kol')).body;
  assert.equal(match.status, 'complete');
  const [p] = (await s.call('/matches/del-kol/predictions/me', undefined, fan)).body.predictions;
  assert.equal(p.status, match.score.legalBalls > 114 ? 'scored' : 'void');
  assert.equal((await s.call('/matches/del-kol/simulate', {}, admin)).status, 409);
  assert.equal((await s.call('/matches/del-kol/predictions', { innings: 1, over: 0, bucket: '11+' }, fan)).status, 409);
});

test('M5 chat: realtime, rate limited, moderated', async () => {
  const live = await s.socket('demo');
  const fan = await s.fan('Chatty');
  assert.equal((await s.call('/matches/demo/chat', { text: 'hi' })).status, 401);
  assert.equal((await s.call('/matches/demo/chat', { text: '  ' }, fan)).status, 400);
  assert.equal((await s.call('/matches/demo/chat', { text: 'you are a fucking idiot' }, await s.fan())).status, 422);
  const all = await Promise.all(Array.from({ length: 9 }, (_, i) => s.call('/matches/demo/chat', { text: `What an over ${i}` }, fan)));
  assert.equal(all.filter((r) => r.status === 201).length, 5, 'exactly five, even in parallel');
  const limited = all.find((r) => r.status === 429)!;
  assert.ok(Number(limited.headers.get('retry-after')) > 0);
  await live.until((m) => m.type === 'chat' && m.message.name === 'Chatty');
  live.close();
  const { messages } = (await s.call('/matches/demo/chat')).body;
  assert.equal(messages.filter((m: any) => m.name === 'Chatty').length, 5);
  assert.ok(!messages.some((m: any) => m.text.includes('idiot')));
});

test('M6 every ball gets a line; Ask agrees with the scorecard and refuses the rest', async () => {
  await sleep(1500);
  const { balls } = (await s.call('/matches/demo/balls?since=0')).body;
  assert.ok(balls.slice(0, -2).every((b: any) => b.commentary));
  // The demo moves on, so the finished match is the fixed point.
  const { scorecard } = (await s.call('/matches/del-kol/scorecard')).body;
  const top = scorecard.innings.flatMap((i: any) => i.batters).sort((a: any, b: any) => b.runs - a.runs)[0];
  const yes = await s.call('/matches/del-kol/ask', { question: 'who is the top scorer?' });
  assert.ok(yes.body.answer.includes(String(top.runs)), yes.body.answer);
  assert.equal((await s.call('/matches/demo/ask', { question: 'Who won the 2011 World Cup?' })).body.answerable, false);
  assert.equal((await s.call('/matches/demo/ask', {})).status, 400);
});

test('G2 innings summaries have three highlights', async () => {
  const { summaries } = (await s.call('/matches/del-kol/summaries')).body;
  assert.equal(summaries.length, 2);
  for (const x of summaries) assert.equal(x.highlights.length, 3);
});
