# Architecture

Krikbuzz Live is one Node process that serves the built React app, the JSON API and the WebSocket.
Locally the database is embedded Postgres. A second instance needs a shared Postgres and Redis.

## Diagram

```mermaid
flowchart LR
  Browser["Browser\nReact, service worker"]
  subgraph Instance["One app instance"]
    HTTP["Express\n/api and static dist"]
    Hub["Hub\nWebSocket /ws"]
    Matches["Matches\nball lock and seq"]
    Comm["Commentator"]
    Push["Web Push"]
  end
  DB[("Postgres or PGlite")]
  Redis[("Redis pub/sub")]
  LLM["LLM\nGemini, Groq or OpenRouter"]
  PushSvc["Browser push service"]

  Browser -->|"HTTP"| HTTP
  Browser -->|"WS matchId, since"| Hub
  HTTP --> Matches
  Matches -->|"row lock, insert ball"| DB
  Matches -->|"ball event"| Hub
  Matches -->|"publish"| Redis
  Redis -->|"other instances"| Hub
  Hub -->|"replay missing seq"| DB
  Hub --> Browser
  Matches --> Comm
  Comm --> LLM
  Comm -->|"commentary"| Hub
  Matches -->|"wicket"| Push
  Push --> PushSvc
  PushSvc --> Browser
  HTTP --> DB
```

A ball is committed before anyone is told about it. Commentary is written afterwards, so a slow model never delays the ball.
If Redis drops a message, the hub sees a jump in `seq` and reads the missing balls from Postgres.

Two instances:

```mermaid
flowchart TB
  FanA["Fan on instance A"]
  FanB["Fan on instance B"]
  A["Instance A"]
  B["Instance B"]
  PG[("Shared Postgres")]
  R[("Redis")]
  FanA --> A
  FanB --> B
  A --> PG
  B --> PG
  A <--> R
  B <--> R
```

Every instance ticks. The match row lock decides which one bowls, so there is no elected leader.
If one instance dies, the others keep bowling. If Redis dies, each instance polls the latest stored `seq`.

## Data model

Schema is created on boot in `server/src/db.ts`. Ball facts and the live match state are JSON; everything that must be queried or locked is a column.

```mermaid
erDiagram
  users ||--o{ predictions : places
  users ||--o{ chat_messages : writes
  matches ||--o{ balls : bowls
  matches ||--o{ predictions : has
  matches ||--o{ chat_messages : has
  matches ||--o{ innings_summaries : has
  matches ||--o{ push_subscriptions : alerts

  users {
    uuid id PK
    text email UK
    text name
    text password_hash
    text role
  }
  matches {
    text id PK
    int seq
    jsonb state
    bool auto
    bool loops
    timestamptz next_ball_at
  }
  balls {
    text match_id PK
    int seq PK
    int game
    int innings
    int over_no
    jsonb data
    text commentary
    text commentary_source
  }
  predictions {
    bigint id PK
    text match_id
    uuid user_id
    int game
    int innings
    int over_no
    text bucket
    text status
    int points
  }
  chat_messages {
    bigint id PK
    text match_id
    uuid user_id
    text text
  }
  innings_summaries {
    text match_id PK
    int game PK
    int innings PK
    jsonb data
  }
  push_subscriptions {
    text endpoint PK
    text match_id
    text p256dh
    text auth
  }
  app_kv {
    text key PK
    text value
  }
  rate_limits {
    text key PK
    timestamptz[] hits
  }
```

| Table | Role |
|---|---|
| `users` | Fan or admin. Password is a hash. The admin row is reset from env on boot |
| `matches` | One row per match. `seq` is the last ball. `state` is the live game. `next_ball_at` schedules the next demo ball |
| `balls` | Append-only. Primary key `(match_id, seq)` makes order and catch-up exact. `data` is the ball; commentary is filled in later |
| `predictions` | One pick per user, game, innings and over. Status is `pending`, `scored` or `void` |
| `chat_messages` | Stored messages. The socket delivers new ones |
| `innings_summaries` | One summary per finished innings |
| `push_subscriptions` | Browser push endpoints for one match |
| `app_kv` | VAPID key pair, so every restart and every instance share one pair |
| `rate_limits` | Sliding window of hit times for chat, ask and login |

`demo` loops forever. After a game ends, balls older than `RETAIN_GAMES` are deleted so the table does not grow without bound.
`del-kol` does not loop and is not deleted.

## How a ball moves

1. A tick, or an admin simulate, asks `Matches` to bowl.
2. The transaction locks the match row. If `next_ball_at` is still in the future, this instance does nothing.
3. The engine steps the state, `seq` becomes `seq + 1`, and the ball is inserted in the same transaction.
4. If the over ended, pending predictions for that over are scored in the same transaction.
5. After commit, the ball is published locally and to Redis, then sent on the WebSocket.
6. The commentator may later write a line. The hub sends that as a separate `commentary` message.
7. A wicket also sends a web push to browsers subscribed to that match.

A prediction takes a share lock on the same match row. It is accepted only while that over has not started.
So a prediction and the first ball of the over cannot both win.

## Trade-offs

**Embedded Postgres locally, real Postgres for more than one instance.**
PGlite means `npm start` needs no database install. It is one process and one data directory, so two instances cannot share it.
`REDIS_URL` without `DATABASE_URL` is refused at boot.

**The database is the source of order, not the socket.**
Clients reconnect with the last `seq` they saw. The server replays every later ball from `balls`, then marks the socket live
in the same turn that finds nothing missing. That costs a read on reconnect and buys no gap and no duplicate.

**Redis is a hint, not the record.**
Pub/sub is fast and can drop a message. The hub treats a jump in `seq` as a miss and reads the database.
Chat is not repaired that way: a missed chat message appears after the client reloads the chat history.

**No leader election.**
Every instance runs the same tick. The row lock makes one of them the bowler for that ball.
A dead instance does not need a failover protocol. The cost is that every instance wakes up for every match.

**AI is optional and never authoritative.**
The model writes commentary and summaries, chooses an Ask query, and judges chat the word list did not already block.
Numbers in commentary must already exist in the ball facts. Ask answers are computed from stored balls.
When the model is missing, slow, over quota or wrong, the feed still gets a factual line.
The cost is plainer text, and a free-tier budget that cannot comment every ball of an all-day demo.

**Predictions are not limited to the next over.**
Any over that has not started can be predicted. That is simpler to explain than a moving window, and the lock still stops a late pick.

**Push is best-effort.**
A wicket notifies subscribed browsers. Dead endpoints are deleted. If the browser has no push service, the open page still shows a toast
from the live ball stream. A closed tab then gets no alert.

**One process serves the UI.**
`npm start` serves `dist` and the API together, which is enough for the demo and for Docker.
The Vite dev server is only for development.
