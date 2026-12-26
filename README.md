# Krikbuzz Live

A real-time cricket match centre: live scoreboard, ball-by-ball commentary, over predictions with a leaderboard, fan chat
and "Ask the match". A built-in simulator keeps the match `demo` live forever, one ball every 2.5 seconds.
Teams and players are fictional.

**Live link: https://krikbuzz-live-bftd.onrender.com**

The live link runs on a free instance that sleeps after 15 minutes without visitors. The first request after a sleep
can take up to a minute; after that every ball arrives live.

![Match centre: scoreboard, prediction buttons, ball-by-ball feed, leaderboard and fan chat on one screen](docs/screenshots/match-centre.jpg)

Architecture, the data model and the trade-offs are in [ARCHITECTURE.md](ARCHITECTURE.md).

## What is built

| # | Feature | What it does |
|---|---|---|
| 1 | **Accounts and roles** | Sign up and log in with email and password. Passwords are stored as salted scrypt hashes and sessions are signed tokens that last 7 days. Signup always creates a fan; the admin comes only from the server's environment. Every protected route checks the role on the server. |
| 2 | **Live match engine** | A simulator bowls a full T20 with wides, no-balls, byes, wickets, free hits and a chase. `demo` bowls itself and starts a new game when one ends. `del-kol` moves only when an admin bowls it. |
| 3 | **Ordered ball store** | Every ball gets the next sequence number in the same database transaction that saves it, so the order has no gaps. The scorecard is rebuilt from the stored balls and always matches the scoreboard. |
| 4 | **Realtime feed** | One WebSocket per fan. Every ball, score change, commentary line, chat message, over result and viewer count is pushed as it happens. |
| 5 | **Reconnect with no gap and no repeat** | The browser remembers the last sequence number it saw and reconnects with it. The server replays every later ball from the database, then switches the fan to live. |
| 6 | **Over predictions** | Pick the runs for an over that has not started: `0-5`, `6-10` or `11+`. One pick per fan per over. The pick locks when the first ball of the over is bowled. The exact bucket scores 10 points and the bucket next to it scores 3. |
| 7 | **Leaderboard** | Totals for every fan across all games of the match, refreshed at the end of each over. |
| 8 | **Fan chat** | Realtime chat per match, limited to 5 messages every 10 seconds per fan. A word list blocks abuse in English and Hinglish; with an AI key, the model also judges what the list cannot catch. |
| 9 | **Commentary on every ball** | Each ball gets one line. With an AI key the model writes it from that ball's facts only, and a line containing any number that is not in those facts is thrown away. Otherwise the server writes a factual line. |
| 10 | **Ask the match** | Questions such as "Who is the top scorer?" are answered from the stored balls. The AI may only choose which query to run; the server computes the answer and writes the sentence. Anything outside the match data is refused. Works by typing or by voice. |
| 11 | **Innings summary** | A two-sentence summary and three highlights when an innings ends, checked against the scorecard the same way as commentary. |
| 12 | **Several instances** | With a shared Postgres and Redis, any number of instances act as one. The match row lock decides which instance bowls, and a lost Redis message is repaired from the database. |
| 13 | **Wicket alerts and offline** | Browser push for wickets, an installable app, and the last scorecard kept for offline viewing. |
| 14 | **Interface** | One screen for the match, with full views for the feed, predictions, chat, Ask and the scorecard. Light and dark themes, and a phone layout with a bottom bar. |
| 15 | **Tests** | 18 tests (the two-instance test runs only when a Postgres and a Redis are provided): the laws of the game over 600 simulated matches, the API contract, reconnection during a burst of balls, and a fake AI that invents numbers or hangs. |

AI text is optional everywhere. It appears only when an AI key is set in the server's environment; without one, the same
screens show the non-AI versions and the match runs exactly the same.

## Screenshots

Taken from the live link.

| Ball-by-ball feed | Predictions and leaderboard |
|---|---|
| ![Feed with the first innings summary, three highlights, and one commentary line per ball](docs/screenshots/feed.jpg) | ![Prediction buckets for the next over, the over in progress, a scored pick worth 10 points and the leaderboard](docs/screenshots/predictions.jpg) |
| Filters for boundaries and wickets, and the innings summary with its three highlights. | The next over is open; the over in progress is locked. A pick of 6-10 on an over of 9 runs scored 10 points. |

| Fan chat | Ask the match |
|---|---|
| ![Fan chat with messages, the viewer count and the remaining message allowance](docs/screenshots/chat.jpg) | ![Ask the match: a grounded answer about the top scorer and a refused question about the World Cup](docs/screenshots/ask.jpg) |
| Viewer count on the left and the rate-limit allowance on the right. Seven messages were sent at once here and five were accepted. | The top-scorer answer names the balls it was computed from. The World Cup question is refused. |

| Full scorecard | Dark theme |
|---|---|
| ![Scorecard with batting and bowling tables for both innings](docs/screenshots/scorecard.jpg) | ![The match centre in the dark theme](docs/screenshots/dark-theme.jpg) |
| Batting, bowling and extras for both innings, rebuilt from the stored balls. | The same screen in the dark theme. |

<img src="docs/screenshots/mobile.jpg" alt="The match centre on a phone, with the bottom navigation bar" width="300" />

On a phone the sections move to a bottom bar.

## Checked on the live link

Measured on 27 December 2026 against the live link, from one laptop.

| Check | Result |
|---|---|
| 50 WebSocket clients at once | All 50 connected, none dropped |
| Every ball to every client | 0 of 750 deliveries missing over 15 balls, all in order |
| Time from the server's ball timestamp to the client | Median 64 ms, 95th percentile 206 ms, slowest 216 ms |
| Gap between balls | 2,497 to 2,503 ms |
| Reconnect after 12 seconds offline | Exactly the 6 missed balls replayed, in order, none repeated |
| Stored balls | 710 balls, no gap in the sequence |
| Scoreboard against the scorecard rebuilt from balls | Equal |
| Requests without a login to predict, chat or simulate | Refused with 401 |
| A fan calling the admin-only simulate route | Refused with 403 |
| Second prediction for the same over | Refused with 409 |
| Prediction for an over that has started | Refused with 409 |
| Prediction scoring | A 6-10 pick on an over of 9 runs scored 10 points and reached the leaderboard |
| Chat delivery to a second connection | About 380 ms |
| Chat rate limit | 7 messages sent at once: 5 accepted, 2 refused with 429 |
| Chat moderation | An insult was refused with 422 |
| Ask the match | Correct top scorer and run rate; World Cup and unknown-player questions refused |

The numbers depend on the network between the client and the host. The same checks run locally with `npm test`.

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

`GET /api/health` returns `{ "status": "ok" }` when the database answers.

## Deployment

The app needs a host that allows WebSockets and a long-running process. Serverless functions cannot run it.

The live link is one Render web service with a Render Postgres database:

| Setting | Value |
|---|---|
| Build command | `npm install --include=dev && npx vite build` |
| Start command | `npm start` |
| Health check | `/api/health` |
| `NODE_ENV` | `production` |
| `TRUST_PROXY` | `1` |
| `JWT_SECRET` | a long random value |
| `DATABASE_URL` | the Postgres connection string |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | the admin login; leave the password empty for no admin |
| `GROQ_API_KEY`, `GEMINI_API_KEY` or `OPENROUTER_API_KEY` | optional, turns on AI text |

Use a real Postgres on small instances. The embedded database is meant for a laptop and needs about 1 GB of memory to start.
The [Dockerfile](Dockerfile) builds the same app as an image, and [`render.yaml`](render.yaml) describes the service for Render.

The web app can also be hosted apart from the server, for example the web app on Netlify and the server on Render:

1. Server: deploy as above and set `CORS_ORIGIN` to the web app's address.
2. Web app: build with `VITE_API_URL` set to the server's address ([`netlify.toml`](netlify.toml) holds the build settings).

Without `VITE_API_URL` the web app calls the server it was loaded from.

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
| `CORS_ORIGIN` | empty | Addresses of web apps on other sites that may call the API, comma separated |
| `VITE_API_URL` | empty | Build time, web app only. Server address when the web app is hosted elsewhere |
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
