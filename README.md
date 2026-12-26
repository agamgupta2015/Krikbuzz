# Krikbuzz Live

A real-time cricket match centre: live scoreboard, ball-by-ball commentary, over predictions with a leaderboard, fan chat
and "Ask the match". A built-in simulator keeps the match `demo` live forever, one ball every 2.5 seconds.
Teams and players are fictional.

Architecture, the data model and the trade-offs are in [ARCHITECTURE.md](ARCHITECTURE.md).

## Setup

Needs Node 20.11 or later. Local runs use embedded Postgres, so there is nothing else to install.

```bash
npm install
cp .env.example .env
npm run build
npm start                 # http://localhost:4000
```

Edit `.env` before the first start: set `JWT_SECRET`, `ADMIN_PASSWORD`, and one AI key if you want AI text.
Without an AI key the match still runs, using the non-AI fallbacks.

While developing, run `npm run dev:server` and `npm run dev:web` (http://localhost:5173) side by side.

`docker compose up --build` runs two instances with Postgres and Redis, on http://localhost:4001 and http://localhost:4002.

To deploy, run the Dockerfile on a host that allows WebSockets and long-running processes (not serverless functions).
Set `DATABASE_URL`, `JWT_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, an AI key, and `TRUST_PROXY=1` behind a proxy.

`GET /api/health` returns `{ "status": "ok" }` when the database answers.

## `.env.example`

Copy [`.env.example`](.env.example) to `.env`. `.env` is gitignored. Push keys are created on first start and stored in the database, so they need no env var.

| Variable | Default | What it does |
|---|---|---|
| `PORT` | `4000` | HTTP and WebSocket port |
| `JWT_SECRET` | random in development | Signs login tokens. Required when `NODE_ENV=production` |
| `ADMIN_EMAIL` | empty | Admin account, created or reset on every start |
| `ADMIN_PASSWORD` | empty | Admin password. Empty means no admin account |
| `DATABASE_URL` | empty | Postgres URL. Empty uses embedded Postgres in `./data/pg` (one instance only) |
| `DATABASE_SSL` | `false` | `true` to require TLS to Postgres |
| `REDIS_URL` | empty | Redis pub/sub between instances. Needs `DATABASE_URL` |
| `GEMINI_API_KEY` | empty | Gemini, OpenAI-compatible endpoint |
| `GROQ_API_KEY` | empty | Groq |
| `OPENROUTER_API_KEY` | empty | OpenRouter |
| `LLM_PROVIDER` | first key that is set | `gemini`, `groq` or `openrouter` |
| `LLM_MODEL` | provider default | Groq default is `openai/gpt-oss-20b` |
| `LLM_BASE_URL` | provider URL | Override for a compatible gateway |
| `COMMENTARY_RPM` | `10` | Max AI commentary calls per minute |
| `BALL_INTERVAL_MS` | `2500` | Gap between demo balls. Capped at 2800 so a ball still lands inside 3 seconds |
| `RETAIN_GAMES` | `50` | Demo games of balls kept. `0` keeps every ball |
| `TRUST_PROXY` | `0` | Set to `1` behind one reverse proxy |
| `PGLITE_DIR` | `./data/pg` | Embedded database directory. Tests use `memory://` |

## Test logins

The admin is recreated from `.env` every time the server starts. Signup always creates a fan; a role in the request is ignored.

| Role | Email | Password | How to use it |
|---|---|---|---|
| Admin | `admin@krikbuzz.test` | the `ADMIN_PASSWORD` in your `.env` | Log in, open `del-kol`, bowl balls with the admin controls, or `POST /api/matches/del-kol/simulate` |
| Fan | any email you sign up with | at least 8 characters | Predict, chat. Ask works without login |
| Test admin | `admin@test.test` | `admin-test-pass` | Only inside `npm test`. Not created on the normal server |

`demo` bowls itself. `del-kol` stays at its seeded score until an admin bowls it.

## Feature status

| Item | Status | Where |
|---|---|---|
| M1 auth, fan and admin roles | Done | JWT login, signup always fan |
| M2 balls stored in order, scoreboard matches the balls | Done | match row lock, gapless `seq` |
| M3 live fan-out, reconnect with no gap and no repeat | Done | `WS /ws?matchId=&since=` |
| M4 predictions lock before the over, unique, scored | Done | buckets `0-5`, `6-10`, `11+` |
| M5 chat, rate limit, moderation | Done | 5 messages / 10 seconds |
| M6 commentary on every ball, Ask grounded in stored balls | Done | AI optional |
| M7 health, tests | Done | `GET /api/health`, `npm test` |
| G1 two instances, Redis, survive Redis loss and instance loss | Done | needs `TEST_DATABASE_URL` and `TEST_REDIS_URL`; skipped otherwise |
| G2 innings summary with 3 highlights | Done | written when an innings ends |
| Bonus: wicket push | Done | header bell. Localhost or HTTPS. Background tab gets a system notification; the page also shows a toast |
| Bonus: PWA, scorecard offline | Done | service worker plus last scorecard in the browser |
| Bonus: voice Ask | Done | mic on Ask. Chrome and Edge, microphone permission |

Known limits: chat from another instance is not repaired until reconnect; a Groq daily quota returns the fallback text; voice and push need a browser that supports them.

## AI usage log

There is no separate usage table. What the server did is visible in three places.

**Startup.** One line names the provider and model, or says AI is off:

```text
[krikbuzz] <instance> on http://localhost:4000 | db: embedded | redis: off | ai: groq (openai/gpt-oss-20b)
```

**Failures.** A bad key, a missing model, a rate limit or a timeout is printed and the caller uses its fallback:

```text
[llm] groq answered 404: ... model_not_found
[llm] groq answered 429: ... Rate limit reached
```

After repeated failures the provider is paused, from 10 seconds up to 10 minutes. A 429 with `retry-after` pauses for that long, capped at one hour.

**Stored result.** Each ball keeps `commentary` and `commentary_source` (`ai` or `auto`). The feed shows an "AI" tag only for `ai`.
Ask returns `understoodBy`: `rules` when the rule parser matched, `ai` when the model chose the query, or `null` on a refusal.
The answer text itself is always filled from stored balls, never written by the model.

| Feature | AI call | Guard | Fallback | Budget |
|---|---|---|---|---|
| Commentary | One JSON call for a batch of balls, only while someone is watching | Any number not present in that ball's facts discards the line | Factual line from the ball | At most `COMMENTARY_RPM` calls a minute |
| Ask | Picks one of the known queries when the rule parser does not match | Server runs the query on the scorecard | Rule parser first; refusal if neither can answer | 20 questions a minute per user or address |
| Moderation | Judges a message the word list already allowed | Word list always runs first; 3 second limit | Word list only | Blocked messages still count toward the chat rate limit |
| Innings summary | Summary plus 3 highlights | Same number check as commentary | Factual summary | Once per finished innings |

A full day of the demo is about 34,000 balls, which is more than a free tier. Balls the budget skips still get the factual line.

## API

`over` counts from 0, as in the ball label: `12.3` is `over: 12`. Errors are `{ "error": "...", "code": "..." }`.

| Endpoint | Notes |
|---|---|
| `GET /api/health` | `{ "status": "ok" }` |
| `POST /api/auth/signup`, `/login` | `{ token, user }`. Signup always creates a fan |
| `GET /api/matches`, `/api/matches/:id` | Includes `nextOver`, the next over open for predictions |
| `GET /api/matches/:id/balls?since=` | `{ balls }`, every ball after `since` |
| `GET /api/matches/:id/scorecard`, `/summaries`, `/chat`, `/predictions/me` | Used by the web client |
| `POST /api/matches/:id/predictions` | `{ innings, over, bucket }`. 409 if the over has started or you already predicted it |
| `GET /api/matches/:id/leaderboard` | `{ leaderboard }`, totals over all games of the match |
| `POST /api/matches/:id/chat` | `{ text }`. 422 if blocked, 429 over 5 per 10 seconds (blocked messages count) |
| `POST /api/matches/:id/ask` | `{ question }` → `{ answer, answerable, asOf, understoodBy }`. Login optional |
| `POST /api/matches/:id/simulate` | Admin only. `{ balls: 1-120 }` bowls immediately |
| `GET /api/push/key` | VAPID public key for wicket push |
| `POST /api/push/subscribe` | `{ matchId, endpoint, keys }`. Browser push subscription |
| `POST /api/push/unsubscribe` | `{ endpoint }` |
| `WS /ws?matchId=&since=` | Balls are `type: "ball"`. Also `snapshot`, `live`, `state`, `commentary`, `chat`, `over_result`, `innings_summary`, `watching` |

Choices the brief left open: any over that has not started can be predicted, not only the next one; an over cut short by the end
of an innings is scored on the runs made; an over that is never bowled does not count.

## Tests

```bash
npm test
```

Covers the laws of the game over 600 simulated matches, the API contract, reconnection during a burst, and a fake AI that invents
numbers or hangs. The two-instance test also needs `TEST_DATABASE_URL` (an empty Postgres database) and `TEST_REDIS_URL`.
