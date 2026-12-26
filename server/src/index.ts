import { createServer } from 'node:http';
import { buildApp } from './app.ts';
import { seedAdmin } from './auth.ts';
import { Bus } from './bus.ts';
import { Commentator } from './commentary.ts';
import { config } from './config.ts';
import { openDb } from './db.ts';
import { Hub } from './hub.ts';
import { Matches } from './matches.ts';
import { notifyWicket, readyPush } from './push.ts';
import { summariseInnings } from './summary.ts';

const db = await openDb();
const bus = new Bus(config.redisUrl);
const matches = new Matches(db, bus);
await seedAdmin(db);
await matches.seed();
const vapidPublicKey = await readyPush(db);

let hub: Hub;
const server = createServer(buildApp(db, matches, bus, () => hub, vapidPublicKey));
hub = new Hub(server, matches, bus);
const commentator = new Commentator(db, bus, hub);
matches.onBowled = (ball) => {
  commentator.add(ball);
  if (ball.wicket) void notifyWicket(db, ball).catch((e) => console.error('[push]', e));
  if (ball.inningsComplete) void summariseInnings(db, bus, matches, ball).catch((e) => console.error('[summary]', e));
};
matches.onSeq = (id, seq) => void hub.expect(id, seq).catch(() => {});
await matches.start();
server.listen(config.port, () => {
  console.log(`[krikbuzz] ${config.instanceId} on http://localhost:${config.port} | db: ${config.databaseUrl ? 'postgres' : 'embedded'} | redis: ${config.redisUrl ? 'on' : 'off'} | ai: ${config.llm ? `${config.llm.name} (${config.llm.model})` : 'off, using automatic text'}`);
});

let closing = false;
async function shutdown() {
  if (closing) return;
  closing = true;
  setTimeout(() => process.exit(1), 5000).unref();
  matches.stop();
  commentator.close();
  hub.close();
  server.close();
  server.closeIdleConnections();
  await new Promise((r) => setTimeout(r, 300)); // let a ball being bowled commit
  bus.close();
  await db.close();
  process.exit(0);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
