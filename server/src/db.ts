import { mkdirSync } from 'node:fs';
import pg from 'pg';
import { config } from './config.ts';

export interface Queryable {
  query<T = any>(sql: string, params?: unknown[]): Promise<T[]>;
}
export interface Db extends Queryable {
  tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

function postgres(url: string): Db {
  const pool = new pg.Pool({
    connectionString: url,
    max: 10,
    ssl: config.databaseSsl ? { rejectUnauthorized: true } : undefined,
  });
  // An idle connection dropping must not take the process down.
  pool.on('error', (err) => console.error('[db] idle client error:', err.message));
  return {
    query: async (sql, params) => (await pool.query(sql, params)).rows,
    async tx(fn) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const out = await fn({ query: async (sql, params) => (await client.query(sql, params)).rows });
        await client.query('COMMIT');
        return out;
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

/** Postgres compiled to WASM: same SQL, no install. For local use with a single instance. */
async function embedded(dir: string): Promise<Db> {
  const { PGlite } = await import('@electric-sql/pglite');
  if (dir !== 'memory://') mkdirSync(dir, { recursive: true });
  const lite = await PGlite.create(dir);
  return {
    query: async (sql, params) => (await lite.query(sql, params as any[])).rows as any[],
    tx: (fn) =>
      lite.transaction((t) =>
        fn({ query: async (sql, params) => (await t.query(sql, params as any[])).rows as any[] }),
      ) as Promise<any>,
    close: () => lite.close(),
  };
}

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS users (
    id uuid PRIMARY KEY, email text NOT NULL UNIQUE, name text NOT NULL,
    password_hash text NOT NULL, role text NOT NULL CHECK (role IN ('fan','admin')),
    created_at timestamptz NOT NULL DEFAULT now())`,
  `CREATE TABLE IF NOT EXISTS matches (
    id text PRIMARY KEY, title text NOT NULL, venue text NOT NULL, position int NOT NULL,
    auto boolean NOT NULL, loops boolean NOT NULL, interval_ms int NOT NULL,
    seq int NOT NULL DEFAULT 0, state jsonb NOT NULL,
    next_ball_at timestamptz NOT NULL DEFAULT now())`,
  `CREATE TABLE IF NOT EXISTS balls (
    match_id text NOT NULL REFERENCES matches(id), seq int NOT NULL,
    game int NOT NULL, innings int NOT NULL, over_no int NOT NULL,
    data jsonb NOT NULL, commentary text, commentary_source text,
    created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (match_id, seq))`,
  `CREATE INDEX IF NOT EXISTS balls_game ON balls (match_id, game, seq)`,
  `CREATE TABLE IF NOT EXISTS predictions (
    id bigserial PRIMARY KEY, match_id text NOT NULL REFERENCES matches(id),
    user_id uuid NOT NULL REFERENCES users(id), game int NOT NULL, innings int NOT NULL, over_no int NOT NULL,
    bucket text NOT NULL CHECK (bucket IN ('0-5','6-10','11+')),
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','scored','void')),
    points int NOT NULL DEFAULT 0, over_runs int, created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (match_id, user_id, game, innings, over_no))`,
  `CREATE INDEX IF NOT EXISTS predictions_over ON predictions (match_id, game, innings, over_no)`,
  `CREATE TABLE IF NOT EXISTS chat_messages (
    id bigserial PRIMARY KEY, match_id text NOT NULL REFERENCES matches(id),
    user_id uuid NOT NULL REFERENCES users(id), text text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now())`,
  `CREATE INDEX IF NOT EXISTS chat_match ON chat_messages (match_id, id)`,
  `CREATE TABLE IF NOT EXISTS innings_summaries (
    match_id text NOT NULL REFERENCES matches(id), game int NOT NULL, innings int NOT NULL,
    data jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (match_id, game, innings))`,
  `CREATE TABLE IF NOT EXISTS rate_limits (
    key text PRIMARY KEY, hits timestamptz[] NOT NULL, touched_at timestamptz NOT NULL DEFAULT now())`,
  `CREATE TABLE IF NOT EXISTS app_kv (
    key text PRIMARY KEY, value text NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS push_subscriptions (
    endpoint text PRIMARY KEY, match_id text NOT NULL REFERENCES matches(id),
    p256dh text NOT NULL, auth text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now())`,
  `CREATE INDEX IF NOT EXISTS push_match ON push_subscriptions (match_id)`,
];

export async function openDb(): Promise<Db> {
  if (!config.databaseUrl && config.redisUrl) {
    throw new Error('REDIS_URL means several instances, which need a shared DATABASE_URL');
  }
  const db = config.databaseUrl ? postgres(config.databaseUrl) : await embedded(config.pgliteDir);
  await db.tx(async (q) => {
    await q.query('SELECT pg_advisory_xact_lock(727001)'); // two instances may boot together
    for (const sql of SCHEMA) await q.query(sql);
  });
  return db;
}
