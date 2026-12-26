import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fakeLlm, sleep, startServer } from './helpers.ts';

test('AI is used when it behaves, and overruled when it does not', async () => {
  const llm = await fakeLlm((system, input) => {
    if (system.includes('commentator')) {
      return { lines: input.balls.map((b: any) => ({ seq: b.seq, text: b.seq % 2 ? `${b.batter} faces up to ${b.bowler}.` : `${b.batter} brings up 9876 runs!` })) };
    }
    if (system.includes('moderate')) return { allow: !input.message.includes('sneaky') };
    if (system.includes('innings summary')) return { summary: 'They made 9999.', highlights: ['a', 'b', 'c'] };
    if (input.question.includes('run machine')) return { answerable: true, intent: 'top_scorer', player: null };
    if (input.question.includes('Virat')) return { answerable: true, intent: 'player_batting', player: 'Virat Kohli' };
    return { answerable: true, intent: 'made_up', answer: 'He scored 500' };
  });
  const s = await startServer(4102, llm.env);
  try {
    const live = await s.socket('demo');
    await sleep(6000);
    live.close();
    const balls = (await s.call('/matches/demo/balls?since=0')).body.balls.filter((b: any) => b.commentary);
    assert.ok(balls.some((b: any) => b.commentarySource === 'ai' && b.seq % 2));
    assert.ok(balls.filter((b: any) => b.seq % 2 === 0).every((b: any) => b.commentarySource === 'auto'), 'an invented number is thrown away');
    const fan = await s.fan();
    assert.equal((await s.call('/matches/demo/chat', { text: 'sneaky insult' }, fan)).status, 422, 'the AI catches what the list cannot');
    assert.equal((await s.call('/matches/demo/chat', { text: 'great over' }, fan)).status, 201);
    const ask = async (question: string) => (await s.call('/matches/demo/ask', { question })).body;
    const good = await ask('which bloke is the run machine today');
    assert.equal(good.understoodBy, 'ai');
    assert.match(good.answer, /top scorer|No batter/);
    assert.equal((await ask('how is Virat getting on')).answerable, false);
    assert.equal((await ask('tell us a story')).answerable, false);
  } finally { s.stop(); llm.close(); }
});

test('a hanging AI never holds up the feed, and lines still arrive', async () => {
  const llm = await fakeLlm(() => new Promise(() => {}));
  const s = await startServer(4103, { ...llm.env, COMMENTARY_DEADLINE_MS: '1500' });
  try {
    const live = await s.socket('demo');
    await sleep(8000);
    const balls = live.messages.filter((x) => x.m.type === 'ball');
    assert.ok(balls.length >= 3);
    balls.forEach((x) => assert.ok(x.at - Date.parse(x.m.at) < 200));
    assert.ok(live.messages.some((x) => x.m.type === 'commentary' && x.m.source === 'auto'));
    const started = Date.now();
    assert.equal((await s.call('/matches/demo/chat', { text: 'great over' }, await s.fan())).status, 201);
    assert.ok(Date.now() - started < 4000);
    live.close();
  } finally { s.stop(); llm.close(); }
});
