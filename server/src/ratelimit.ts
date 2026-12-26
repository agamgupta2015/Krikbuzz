import type { Db } from './db.ts';
import { HttpError } from './errors.ts';

/**
 * Sliding window kept in the database so it holds across instances.
 * One atomic statement: parallel requests cannot slip past the limit.
 */
export async function takeSlot(db: Db, key: string, limit: number, windowMs: number, message: string) {
  const window = `${windowMs} milliseconds`;
  const taken = await db.query(
    `INSERT INTO rate_limits AS r (key, hits) VALUES ($1, ARRAY[clock_timestamp()])
     ON CONFLICT (key) DO UPDATE SET touched_at = now(),
       hits = ARRAY(SELECT h FROM unnest(r.hits) h WHERE h > clock_timestamp() - $2::interval) || clock_timestamp()
     WHERE (SELECT count(*) FROM unnest(r.hits) h WHERE h > clock_timestamp() - $2::interval) < $3
     RETURNING 1 AS ok`,
    [key, window, limit],
  );
  if (taken.length) return;
  const [row] = await db.query<{ wait: number }>(
    `SELECT ceil(extract(epoch FROM (SELECT min(h) FROM unnest(hits) h WHERE h > clock_timestamp() - $2::interval)
       + $2::interval - clock_timestamp()))::int AS wait FROM rate_limits WHERE key = $1`,
    [key, window],
  );
  const wait = Math.max(1, row?.wait ?? 1);
  throw new HttpError(429, 'rate_limited', `${message} Try again in ${wait}s.`, { 'Retry-After': String(wait) });
}

export async function recentHits(db: Db, key: string, windowMs: number) {
  const [row] = await db.query<{ n: number }>(
    `SELECT (SELECT count(*) FROM unnest(hits) h WHERE h > clock_timestamp() - $2::interval)::int AS n
     FROM rate_limits WHERE key = $1`,
    [key, `${windowMs} milliseconds`],
  );
  return row?.n ?? 0;
}
