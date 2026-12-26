import type { Board, Bucket } from '../../server/src/engine.ts';
import type { StoredBall } from '../../server/src/matches.ts';
import type { Scorecard } from '../../server/src/stats.ts';
import type { InningsSummary } from '../../server/src/summary.ts';

export type { Board, Bucket, InningsSummary, Scorecard };
export type Ball = StoredBall;
export type Match = Board & {
  id: string; title: string; venue: string; live: boolean; seq: number; teams: { name: string; short: string }[];
};
export interface User { id: string; name: string; email: string; role: 'fan' | 'admin' }
export interface ChatMessage { id: number; text: string; at: string; userId: string; name: string }
export interface LeaderRow { rank: number; userId: string; name: string; points: number; predictions: number; correct: number }
export interface Prediction {
  game: number; innings: number; over: number; bucket: Bucket;
  status: 'pending' | 'scored' | 'void'; points: number; overRuns: number | null;
}

export class ApiError extends Error {
  constructor(message: string, public status: number, public code: string) { super(message); }
}

const KEY = 'krikbuzz.token';
export const token = {
  get: () => { try { return localStorage.getItem(KEY); } catch { return null; } },
  set: (value: string | null) => {
    try { value ? localStorage.setItem(KEY, value) : localStorage.removeItem(KEY); } catch { /* private mode */ }
  },
};

export async function api<T>(path: string, body?: unknown): Promise<T> {
  const auth = token.get();
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(auth ? { Authorization: `Bearer ${auth}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError('No connection. Check your network and try again.', 0, 'offline');
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    if (data?.code === 'bad_token') { token.set(null); window.dispatchEvent(new Event('session-ended')); }
    throw new ApiError(data?.error ?? 'The server is not responding. Try again.', res.status, data?.code ?? 'error');
  }
  return data as T;
}
