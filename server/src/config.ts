import 'dotenv/config';
import { randomBytes, randomUUID } from 'node:crypto';

const env = process.env;
const num = (key: string, fallback: number) => {
  const raw = env[key];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value)) throw new Error(`${key} must be a number, got "${raw}"`);
  return value;
};

export const isProduction = env.NODE_ENV === 'production';

function jwtSecret() {
  if (env.JWT_SECRET) return env.JWT_SECRET;
  if (isProduction) throw new Error('JWT_SECRET is required in production');
  console.warn('[config] JWT_SECRET not set: using a random one, so sessions end on restart');
  return randomBytes(32).toString('hex');
}

/** Every provider here speaks the OpenAI chat-completions format. */
const PROVIDERS = {
  gemini: {
    key: env.GEMINI_API_KEY,
    url: 'https://generativelanguage.googleapis.com/v1beta/openai',
    model: 'gemini-3.5-flash-lite',
  },
  groq: { key: env.GROQ_API_KEY, url: 'https://api.groq.com/openai/v1', model: 'openai/gpt-oss-20b' },
  openrouter: {
    key: env.OPENROUTER_API_KEY,
    url: 'https://openrouter.ai/api/v1',
    model: 'google/gemini-3.5-flash-lite',
  },
} as const;

function llmConfig() {
  const wanted = env.LLM_PROVIDER as keyof typeof PROVIDERS | undefined;
  if (wanted && !(wanted in PROVIDERS)) throw new Error(`Unknown LLM_PROVIDER "${wanted}"`);
  const name = wanted ?? (Object.keys(PROVIDERS) as (keyof typeof PROVIDERS)[]).find((p) => PROVIDERS[p].key);
  if (!name || !PROVIDERS[name].key) return null;
  const p = PROVIDERS[name];
  return { name, key: p.key!, url: env.LLM_BASE_URL || p.url, model: env.LLM_MODEL || p.model };
}

export const config = {
  port: num('PORT', 4000),
  instanceId: randomUUID().slice(0, 8),
  databaseUrl: env.DATABASE_URL || null,
  databaseSsl: env.DATABASE_SSL === 'true',
  pgliteDir: env.PGLITE_DIR || './data/pg',
  redisUrl: env.REDIS_URL || null,
  jwtSecret: jwtSecret(),
  trustProxy: num('TRUST_PROXY', 0),
  adminEmail: env.ADMIN_EMAIL?.trim().toLowerCase() || null,
  adminPassword: env.ADMIN_PASSWORD || null,
  /** The contract promises a ball at least every 3s; 2.5s leaves room for jitter. */
  ballIntervalMs: Math.min(num('BALL_INTERVAL_MS', 2500), 2800),
  /** Looping demo games kept in the balls table. 0 keeps every game forever. */
  retainGames: num('RETAIN_GAMES', 50),
  commentaryRpm: Math.max(1, num('COMMENTARY_RPM', 10)),
  commentaryDeadlineMs: num('COMMENTARY_DEADLINE_MS', 10_000),
  llm: llmConfig(),
};
