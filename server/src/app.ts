import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import compression from 'compression';
import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import { z } from 'zod';
import { answerQuestion } from './ask.ts';
import { authenticate, login, requireAdmin, requireUser, signup } from './auth.ts';
import type { Bus } from './bus.ts';
import { config } from './config.ts';
import type { Db } from './db.ts';
import { BUCKETS } from './engine.ts';
import { HttpError } from './errors.ts';
import type { Hub } from './hub.ts';
import { matchView, type Matches } from './matches.ts';
import { isAllowed } from './moderation.ts';
import { takeSlot } from './ratelimit.ts';
import { dropSubscription, saveSubscription } from './push.ts';
import { scorecard } from './stats.ts';
import { recentSummaries } from './summary.ts';

const email = z.string('Enter your email.').trim().toLowerCase().max(254).pipe(z.email('Enter a valid email address.'));
const credentials = z.object({ email, password: z.string('Enter your password.').min(1, 'Enter your password.').max(200) });
const registration = z.object({
  email, password: z.string('Choose a password.').min(8, 'Use at least 8 characters for the password.').max(200),
  name: z.string('Enter your name.').trim().min(1, 'Enter your name.').max(40, 'Keep the name under 40 characters.'),
});
const prediction = z.object({
  innings: z.number('innings must be 1 or 2.').int().min(1).max(2), over: z.number('over must be a whole number.').int().min(0),
  bucket: z.enum(BUCKETS, 'bucket must be 0-5, 6-10 or 11+.'), game: z.number().int().optional(),
});
const chat = z.object({ text: z.string('Write a message first.').trim().min(1, 'Write a message first.').max(300, 'Keep messages under 300 characters.') });
const ask = z.object({ question: z.string('Ask a question first.').trim().min(1, 'Ask a question first.').max(300, 'Keep questions under 300 characters.') });
const simulate = z.object({ balls: z.number().int().min(1).max(120).default(1) });
const pushSub = z.object({
  matchId: z.string('matchId is required.').trim().min(1).max(40),
  endpoint: z.string('endpoint is required.').url('endpoint must be a URL.').max(500),
  keys: z.object({
    p256dh: z.string().min(1).max(200),
    auth: z.string().min(1).max(100),
  }),
});
const pushDrop = z.object({ endpoint: z.string().url().max(500) });

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body ?? {});
  if (result.success) return result.data;
  throw new HttpError(400, 'invalid_input', result.error.issues[0].message);
}

export function buildApp(db: Db, matches: Matches, bus: Bus, hub: () => Hub, vapidPublicKey: string) {
  const app = express();
  app.set('trust proxy', config.trustProxy);
  app.use(helmet({
    contentSecurityPolicy: { directives: {
      connectSrc: ["'self'", 'ws:', 'wss:'],
      workerSrc: ["'self'"],
      upgradeInsecureRequests: null,
    } },
  }));
  app.use(compression());
  const api = express.Router();
  app.use('/api', api);

  api.get('/health', async (_req, res) => {
    await db.query('SELECT 1');
    res.json({ status: 'ok' });
  });
  api.use(express.json({ limit: '10kb' }));
  api.use(authenticate(db));

  api.post('/auth/signup', async (req, res) => { res.status(201).json(await signup(db, parse(registration, req.body))); });
  api.post('/auth/login', async (req, res) => { res.json(await login(db, parse(credentials, req.body), req.ip ?? '')); });
  api.get('/auth/me', requireUser, (req, res) => { res.json({ user: req.user }); });

  api.get('/matches', async (_req, res) => { res.json({ matches: await matches.list() }); });
  api.get('/matches/:id', async (req, res) => { res.json({ match: matchView(await matches.row(req.params.id)) }); });

  api.get('/matches/:id/balls', async (req, res) => {
    const { id } = req.params;
    const raw = String(req.query.since ?? '0');
    if (!/^\d{1,9}$/.test(raw)) throw new HttpError(400, 'bad_since', 'since must be a sequence number.');
    await matches.row(id);
    hub().touch(id);
    // Written page by page: "every ball after seq" can be a long list.
    let since = Number(raw);
    let first = true;
    let page = await matches.ballsAfter(id, since, 500);
    res.type('json').write('{"balls":[');
    while (page.length && !res.destroyed) {
      res.write((first ? '' : ',') + page.map((b) => JSON.stringify(b)).join(','));
      first = false;
      since = page.at(-1)!.seq;
      page = page.length < 500 ? [] : await matches.ballsAfter(id, since, 500);
    }
    res.end(']}');
  });

  api.get('/matches/:id/scorecard', async (req, res) => {
    const row = await matches.row(req.params.id);
    res.json({ scorecard: scorecard(await matches.gameBalls(row.id, row.state.game)) });
  });
  api.get('/matches/:id/summaries', async (req, res) => {
    await matches.row(req.params.id);
    res.json({ summaries: await recentSummaries(db, req.params.id) });
  });

  api.post('/matches/:id/predictions', requireUser, async (req, res) => {
    const id = req.params.id as string;
    const saved = await matches.predict(id, req.user!.id, parse(prediction, req.body));
    res.status(201).json({ prediction: saved });
  });
  api.get('/matches/:id/predictions/me', requireUser, async (req, res) => {
    res.json(await matches.myPredictions(req.params.id as string, req.user!.id));
  });
  api.get('/matches/:id/leaderboard', async (req, res) => {
    await matches.row(req.params.id);
    res.json({ leaderboard: await matches.leaderboard(req.params.id) });
  });

  const CHAT_FIELDS = `m.id::int AS id, m.text, m.created_at AS at, u.id AS "userId", u.name FROM chat_messages m JOIN users u ON u.id = m.user_id`;
  api.get('/matches/:id/chat', async (req, res) => {
    await matches.row(req.params.id);
    const rows = await db.query(`SELECT ${CHAT_FIELDS} WHERE m.match_id = $1 ORDER BY m.id DESC LIMIT 60`, [req.params.id]);
    res.json({ messages: rows.reverse() });
  });
  api.post('/matches/:id/chat', requireUser, async (req, res) => {
    const { text } = parse(chat, req.body);
    const { id } = await matches.row(req.params.id as string);
    const user = req.user!;
    // Blocked messages use up a slot too, so abuse cannot be used to burn AI quota.
    await takeSlot(db, `chat:${id}:${user.id}`, 5, 10_000, 'You can send 5 messages every 10 seconds.');
    if (!(await isAllowed(text))) {
      throw new HttpError(422, 'message_blocked', 'That message was blocked. Keep it friendly and try again.');
    }
    const [row] = await db.query<{ id: number; at: Date }>(
      'INSERT INTO chat_messages (match_id, user_id, text) VALUES ($1,$2,$3) RETURNING id::int AS id, created_at AS at', [id, user.id, text]);
    const message = { id: row.id, at: row.at, text, userId: user.id, name: user.name };
    bus.publish({ kind: 'message', matchId: id, message: { type: 'chat', message } });
    res.status(201).json({ message });
  });

  // Open to visitors, so it is limited by account or by address.
  api.post('/matches/:id/ask', async (req, res) => {
    const { question } = parse(ask, req.body);
    const row = await matches.row(req.params.id as string);
    await takeSlot(db, `ask:${req.user?.id ?? req.ip}`, 20, 60_000, 'That is a lot of questions.');
    const card = scorecard(await matches.gameBalls(row.id, row.state.game));
    const answer = await answerQuestion(question, card, row.state.teams, matchView(row).toss);
    res.json({ ...answer, asOf: card.lastBall && { seq: card.lastBall.seq, innings: card.lastBall.innings, overs: card.lastBall.score.overs } });
  });

  api.get('/push/key', (_req, res) => { res.json({ key: vapidPublicKey }); });
  api.post('/push/subscribe', async (req, res) => {
    const body = parse(pushSub, req.body);
    await matches.row(body.matchId);
    await saveSubscription(db, body.matchId, body);
    res.status(201).json({ ok: true });
  });
  api.post('/push/unsubscribe', async (req, res) => {
    const { endpoint } = parse(pushDrop, req.body);
    await dropSubscription(db, endpoint);
    res.json({ ok: true });
  });

  api.post('/matches/:id/simulate', requireAdmin, async (req, res) => {
    const { balls } = parse(simulate, req.body);
    res.json({ balls: await matches.simulate(req.params.id as string, balls) });
  });

  api.use(() => { throw new HttpError(404, 'not_found', 'There is nothing at this address.'); });

  const dist = resolve(import.meta.dirname, '../../dist');
  if (existsSync(dist)) {
    app.use('/assets', express.static(resolve(dist, 'assets'), { immutable: true, maxAge: '1y', fallthrough: false }));
    app.use(express.static(dist, { maxAge: 0 }));
    app.get('/{*path}', (_req, res) => { res.sendFile(resolve(dist, 'index.html')); });
  }

  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    if (res.headersSent) return void res.destroy();
    if (err instanceof HttpError) {
      return void res.status(err.status).set(err.headers).json({ error: err.message, code: err.code });
    }
    const status = typeof err?.status === 'number' && err.status < 500 ? err.status : 500; // body-parser, static
    if (status === 500) console.error('[api]', err);
    res.status(status).json({ error: status === 500 ? 'Something went wrong on our side. Try again.' : 'That request could not be read.', code: status === 500 ? 'server_error' : 'bad_request' });
  });
  return app;
}
