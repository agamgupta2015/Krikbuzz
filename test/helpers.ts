import { spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { WebSocket } from 'ws';

export const ADMIN = { email: 'admin@test.test', password: 'admin-test-pass' };
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function startServer(port: number, env: Record<string, string> = {}) {
  const child: ChildProcess = spawn('npx', ['tsx', 'server/src/index.ts'], {
    detached: true,
    env: {
      ...process.env, PORT: String(port), PGLITE_DIR: 'memory://', JWT_SECRET: 'test-secret', ADMIN_EMAIL: ADMIN.email,
      ADMIN_PASSWORD: ADMIN.password, DATABASE_URL: '', REDIS_URL: '', GEMINI_API_KEY: '', GROQ_API_KEY: '', OPENROUTER_API_KEY: '',
      LLM_PROVIDER: '', LLM_BASE_URL: '', LLM_MODEL: '', ...env,
    },
  });
  let log = '';
  child.stdout!.on('data', (d) => (log += d));
  child.stderr!.on('data', (d) => (log += d));
  const base = `http://localhost:${port}`;
  for (let i = 0; ; i++) {
    if (await fetch(`${base}/api/health`).then((r) => r.ok, () => false)) break;
    if (i > 100) throw new Error(`Server did not start:\n${log}`);
    await sleep(150);
  }
  const call = async (path: string, body?: unknown, token?: string) => {
    const res = await fetch(`${base}/api${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, headers: res.headers, body: (await res.json()) as any };
  };
  let n = 0;
  return {
    port, base, call, log: () => log,
    async fan(name = `Fan ${++n}`) {
      const r = await call('/auth/signup', { email: `fan${n}-${Math.random().toString(36).slice(2)}@test.test`, password: 'password123', name });
      return r.body.token as string;
    },
    admin: async () => (await call('/auth/login', ADMIN)).body.token as string,
    socket: (matchId: string, since?: number) => listen(`ws://localhost:${port}/ws?matchId=${matchId}${since === undefined ? '' : `&since=${since}`}`),
    stop: () => { try { process.kill(-child.pid!, 'SIGTERM'); } catch { /* gone */ } },
    kill: () => { try { process.kill(-child.pid!, 'SIGKILL'); } catch { /* gone */ } },
  };
}

export async function listen(url: string) {
  const ws = new WebSocket(url);
  const messages: { at: number; m: any }[] = [];
  ws.on('message', (d) => messages.push({ at: Date.now(), m: JSON.parse(String(d)) }));
  await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
  return {
    ws, messages,
    balls: () => messages.filter((x) => x.m.type === 'ball').map((x) => x.m),
    async until(test: (m: any) => boolean, ms = 8000) {
      for (const end = Date.now() + ms; Date.now() < end; await sleep(15)) {
        const hit = messages.find((x) => test(x.m));
        if (hit) return hit.m;
      }
      throw new Error('Timed out waiting for a message');
    },
    close: () => ws.close(),
  };
}

/** Stands in for an OpenAI-style provider; `reply` decides the JSON it answers with. */
export async function fakeLlm(reply: (system: string, input: any) => unknown | Promise<unknown>) {
  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const { messages } = JSON.parse(raw);
    try {
      const out = await reply(messages[0].content, JSON.parse(messages[1].content));
      res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(out) } }] }));
    } catch {
      res.writeHead(500).end('broken');
    }
  });
  await new Promise<void>((r) => server.listen(0, r));
  const url = `http://localhost:${(server.address() as AddressInfo).port}`;
  return { env: { LLM_PROVIDER: 'groq', GROQ_API_KEY: 'fake', LLM_BASE_URL: url, COMMENTARY_RPM: '600' }, close: () => { server.closeAllConnections(); server.close(); } };
}
