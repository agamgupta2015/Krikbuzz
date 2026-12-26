import { createRequire } from 'node:module';

const webpush = createRequire(import.meta.url)('web-push') as typeof import('web-push');
import type { Db } from './db.ts';
import type { StoredBall } from './matches.ts';
import { TEAMS } from './teams.ts';

interface Keys { publicKey: string; privateKey: string }

/** VAPID keys live in the database so every instance and every restart share one pair. */
export async function readyPush(db: Db) {
  const [row] = await db.query<{ value: string }>(`SELECT value FROM app_kv WHERE key = 'vapid'`);
  let keys: Keys;
  if (row) keys = JSON.parse(row.value);
  else {
    keys = webpush.generateVAPIDKeys();
    await db.query(
      `INSERT INTO app_kv (key, value) VALUES ('vapid', $1) ON CONFLICT (key) DO NOTHING`,
      [JSON.stringify(keys)],
    );
    const [saved] = await db.query<{ value: string }>(`SELECT value FROM app_kv WHERE key = 'vapid'`);
    keys = JSON.parse(saved.value);
  }
  webpush.setVapidDetails('mailto:admin@krikbuzz.test', keys.publicKey, keys.privateKey);
  return keys.publicKey;
}

export async function saveSubscription(db: Db, matchId: string, sub: { endpoint: string; keys: { p256dh: string; auth: string } }) {
  await db.query(
    `INSERT INTO push_subscriptions (endpoint, match_id, p256dh, auth) VALUES ($1,$2,$3,$4)
     ON CONFLICT (endpoint) DO UPDATE SET match_id = $2, p256dh = $3, auth = $4`,
    [sub.endpoint, matchId, sub.keys.p256dh, sub.keys.auth],
  );
}

export async function dropSubscription(db: Db, endpoint: string) {
  await db.query('DELETE FROM push_subscriptions WHERE endpoint = $1', [endpoint]);
}

/** Sends a wicket alert to every browser subscribed to this match. Dead endpoints are removed. */
export async function notifyWicket(db: Db, ball: StoredBall) {
  if (!ball.wicket) return;
  const team = TEAMS[ball.battingTeam]?.short ?? ball.battingTeam;
  const payload = JSON.stringify({
    title: `Wicket · ${team} ${ball.score.runs}/${ball.score.wickets}`,
    body: `${ball.wicket.playerOut} ${ball.wicket.howOut}. ${ball.label} ov.`,
    url: ball.matchId === 'demo' ? '/' : `/match/${ball.matchId}`,
    tag: `wicket-${ball.matchId}-${ball.seq}`,
  });
  const rows = await db.query<{ endpoint: string; p256dh: string; auth: string }>(
    'SELECT endpoint, p256dh, auth FROM push_subscriptions WHERE match_id = $1', [ball.matchId]);
  await Promise.all(rows.map(async (row) => {
    try {
      await webpush.sendNotification({ endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } }, payload);
      console.log('[push] wicket sent', ball.matchId, ball.seq);
    } catch (err) {
      const status = (err as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410) await dropSubscription(db, row.endpoint);
      else console.warn('[push]', status ?? '', (err as Error).message);
    }
  }));
}
