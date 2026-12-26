/** Needs real services: DATABASE_URL (an empty database) and REDIS_URL. Skipped without them. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sleep, startServer } from './helpers.ts';

const { TEST_DATABASE_URL: DATABASE_URL, TEST_REDIS_URL: REDIS_URL } = process.env;

test('G1 two instances act as one, survive losing Redis and losing an instance', { skip: !DATABASE_URL || !REDIS_URL }, async () => {
  const [a, b, noRedis] = await Promise.all([
    startServer(4111, { DATABASE_URL: DATABASE_URL!, REDIS_URL: REDIS_URL! }),
    startServer(4112, { DATABASE_URL: DATABASE_URL!, REDIS_URL: REDIS_URL! }),
    startServer(4113, { DATABASE_URL: DATABASE_URL!, REDIS_URL: 'redis://localhost:1' }),
  ]);
  try {
    const fans = await Promise.all([a.socket('demo'), b.socket('demo'), noRedis.socket('demo')]);
    const fan = await a.fan('Traveller');
    await sleep(10_000);
    const heard = fans.map((f) => f.messages.filter((x) => x.m.type === 'ball'));
    const seqs = heard[0].map((x) => x.m.seq);
    assert.ok(seqs.length >= 3 && seqs.length <= 5, `one simulator between them: ${seqs.length} balls in 10s`);
    for (const h of heard) {
      h.forEach((x, i) => { if (i) assert.equal(x.m.seq, h[i - 1].m.seq + 1); assert.ok(x.at - Date.parse(x.m.at) < 1000, `took ${x.at - Date.parse(x.m.at)}ms`); });
      assert.ok(Math.abs(h.length - seqs.length) <= 1);
    }

    const sent = await Promise.all(Array.from({ length: 8 }, (_, i) => (i % 2 ? a : b).call('/matches/demo/chat', { text: `hello ${i}` }, fan)));
    assert.equal(sent.filter((r) => r.status === 201).length, 5, 'one limit across instances');
    await sleep(500);
    for (const f of fans.slice(0, 2)) assert.equal(f.messages.filter((x) => x.m.type === 'chat').length, 5);

    // A burst through one instance reaches the fans of the others complete and in order.
    const burst = await a.call('/matches/demo/simulate', { balls: 60 }, await a.admin());
    const end = burst.body.balls.at(-1).seq;
    for (const f of fans) {
      await f.until((m) => m.type === 'ball' && m.seq >= end);
      f.balls().forEach((x, i, all) => i && assert.equal(x.seq, all[i - 1].seq + 1));
    }

    // Bowled where Redis is down, so no event reaches the others: they must find it in the database.
    const quiet = await noRedis.call('/matches/demo/simulate', { balls: 2 }, await a.admin());
    for (const f of fans) {
      await f.until((m) => m.type === 'ball' && m.seq >= quiet.body.balls[1].seq, 3000);
      f.balls().forEach((x, i, all) => i && assert.equal(x.seq, all[i - 1].seq + 1));
    }

    const last = fans[0].balls().at(-1).seq;
    a.kill();
    noRedis.kill();
    await sleep(6000);
    const moved = await b.socket('demo', last);
    await moved.until((m) => m.type === 'live');
    await sleep(3000);
    const after = moved.balls();
    assert.ok(after.length >= 3, 'the match carried on');
    after.forEach((x, i) => assert.equal(x.seq, last + 1 + i));
  } finally { a.stop(); b.stop(); noRedis.stop(); }
});
