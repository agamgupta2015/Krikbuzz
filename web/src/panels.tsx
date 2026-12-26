import { memo, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { api, ApiError, type Ball, type Bucket, type InningsSummary, type Scorecard } from './api.ts';
import type { Mine } from './MatchPage.tsx';
import { useSession } from './session.tsx';
import { Failure, Icon, Mark, Skeleton } from './ui.tsx';
import type { LiveMatch } from './useMatch.ts';

const shortName = (full: string) => {
  const parts = full.trim().split(/\s+/);
  return parts.length > 1 ? `${parts[0][0]}. ${parts.slice(1).join(' ')}` : full;
};

/* ---------- Ball by ball (Screens 1 & 2) ---------- */

type BallFilter = 'all' | 'boundary' | 'wicket';

const BallCard = memo(({ ball }: { ball: Ball }) => {
  const metaParts = [
    ball.delivery,
    ball.shot,
    ball.zone ? `to ${ball.zone}` : null,
    ball.extraType ? ball.extraType : null,
  ].filter(Boolean);

  return (
    <article className={`ball-card ${ball.wicket ? 'is-wicket' : ''}`}>
      <div className="ball-badge-col">
        <Mark symbol={ball.symbol} />
        <span className="ball-label">{ball.label}</span>
      </div>
      <div className="ball-body">
        <div className="ball-head">
          <span className={`ball-matchup ${ball.wicket ? 'is-out' : ''}`}>
            {shortName(ball.bowler)} to {shortName(ball.batter)}
            {ball.wicket ? ` · OUT (${ball.wicket.howOut})` : ''}
          </span>
          <span
            className={`ball-seq ${ball.commentarySource === 'ai' ? 'is-ai' : ''}`}
            title={ball.commentarySource === 'ai' ? "Written by AI from this ball's data" : 'Recorded delivery sequence'}
          >
            {ball.commentarySource === 'ai' && <Icon name="auto_awesome" className="seq-icon" />}
            #{ball.seq}
          </span>
        </div>
        <p className="ball-text">
          {ball.commentary ?? <span className="writing">Commentary on its way…</span>}
        </p>
        {metaParts.length > 0 && (
          <span className="ball-meta">{metaParts.join(' · ')}</span>
        )}
      </div>
    </article>
  );
});

const SummaryDetails = ({ summary, defaultOpen }: { summary: InningsSummary; defaultOpen?: boolean }) => (
  <details className="summary-details" open={defaultOpen}>
    <summary>
      <span className="summary-title">
        <Icon name="auto_awesome" className="summary-icon" />
        <span>
          {summary.innings === 1 ? '1st' : '2nd'} Innings {summary.source === 'ai' ? 'AI ' : ''}Summary ({summary.team})
        </span>
      </span>
      <Icon name="expand_more" className="summary-chevron" />
    </summary>
    <div className="summary-content">
      <p className="summary-lead">{summary.summary}</p>
      <ul>
        {summary.highlights.map((h) => <li key={h}>• {h}</li>)}
      </ul>
    </div>
  </details>
);

export function FeedPanel({
  id, balls, summaries, loading, compact = false, onOpenFull, title = 'Ball-by-Ball Feed', limit = 6,
}: {
  id: string; balls: Ball[]; summaries: InningsSummary[]; loading: boolean; compact?: boolean; onOpenFull?: () => void;
  title?: string; limit?: number;
}) {
  const { user } = useSession();
  const [filter, setFilter] = useState<BallFilter>('all');
  const [simBusy, setSimBusy] = useState(false);

  const bowlNext = () => {
    setSimBusy(true);
    api(`/matches/${id}/simulate`, { balls: 1 }).catch(() => {}).finally(() => setSimBusy(false));
  };

  if (loading) return <Skeleton label="Loading the ball-by-ball feed" rows={compact ? 4 : 6} />;

  const reversed = [...balls].reverse();
  const filtered = reversed.filter((b) => {
    if (compact || filter === 'all') return true;
    if (filter === 'boundary') return b.batRuns === 4 || b.batRuns === 6;
    return Boolean(b.wicket);
  });
  const visible = compact ? filtered.slice(0, limit) : filtered;

  return (
    <div className="section-stack">
      {compact ? (
        <div className="section-head">
          <h2>{title}</h2>
          {onOpenFull && (
            <button type="button" className="full-view-link" onClick={onOpenFull}>
              Full view →
            </button>
          )}
        </div>
      ) : (
        <div className="filter-bar">
          <div className="chip-row" role="group" aria-label="Filter deliveries">
            {([
              ['all', 'All'],
              ['boundary', '4s & 6s'],
              ['wicket', 'Wickets'],
            ] as [BallFilter, string][]).map(([key, label]) => (
              <button
                key={key}
                type="button"
                className={`filter-chip ${filter === key ? 'is-active' : ''}`}
                aria-pressed={filter === key}
                onClick={() => setFilter(key)}
              >
                {label}
              </button>
            ))}
          </div>
          {user?.role === 'admin' && (
            <button type="button" className="next-ball-btn" disabled={simBusy} onClick={bowlNext}>
              <Icon name="bolt" className="bolt-icon" />
              <span>{simBusy ? 'Bowling…' : 'Next ball'}</span>
            </button>
          )}
        </div>
      )}

      {summaries.map((s, idx) => (
        <SummaryDetails key={`${s.game}.${s.innings}`} summary={s} defaultOpen={!compact && idx === 0} />
      ))}

      {!balls.length ? (
        <p className="empty-card">No ball has been bowled yet. Commentary starts with the first delivery.</p>
      ) : !visible.length ? (
        <p className="empty-card">No deliveries match this filter yet.</p>
      ) : (
        <div className="ball-list" aria-live="polite">
          {visible.map((ball, idx) => {
            const nextOlder = visible[idx + 1];
            const showOverDivider =
              !compact &&
              filter === 'all' &&
              nextOlder &&
              (nextOlder.over !== ball.over || nextOlder.innings !== ball.innings || nextOlder.game !== ball.game) &&
              nextOlder.overComplete;
            return (
              <div key={ball.seq} className="ball-entry">
                <BallCard ball={ball} />
                {showOverDivider && (
                  <div className="over-divider">
                    <div className="over-divider-top">
                      <span>End of Over {nextOlder.over + 1} · {nextOlder.overRuns} {nextOlder.overRuns === 1 ? 'run' : 'runs'}</span>
                      <span className="mono">{nextOlder.battingTeam} {nextOlder.score.runs}/{nextOlder.score.wickets}</span>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* ---------- Predictions & Leaderboard (Screens 1 & 4) ---------- */

const BUCKET_OPTIONS: Bucket[] = ['0-5', '6-10', '11+'];

export function QuickPredictStrip({ id, data, mine }: { id: string; data: LiveMatch; mine: Mine }) {
  const { user, openLogin } = useSession();
  const [sending, setSending] = useState<Bucket | null>(null);
  const [error, setError] = useState('');
  const next = data.board?.nextOver;
  const key = next && `${next.game}.${next.innings}.${next.over}`;
  useEffect(() => setError(''), [key]);

  if (!data.board || !next) return null;
  const finished = data.board.status === 'complete' && !data.match?.live;
  if (finished) return null;

  const placed = mine.predictions.find((p) => `${p.game}.${p.innings}.${p.over}` === key);

  async function pick(bucket: Bucket) {
    if (!user) return openLogin();
    if (!next) return;
    setSending(bucket);
    setError('');
    try {
      await api(`/matches/${id}/predictions`, { ...next, bucket });
      void data.loadLeaders();
    } catch (e) {
      setError((e as Error).message);
    }
    setSending(null);
    mine.reload();
  }

  return (
    <section aria-label="Next over quick prediction" className="quick-predict">
      <div className="quick-predict-head">
        <div className="quick-predict-title">
          <Icon name="insights" className="primary-icon" />
          <span>Predict Over {next.over + 1} runs</span>
        </div>
        <span className={`quick-predict-status ${placed ? 'is-locked' : ''}`}>
          {placed ? `Locked: ${placed.bucket}` : 'Open · +10 pts'}
        </span>
      </div>
      <div className="bucket-grid" role="group" aria-label={`Over ${next.over + 1} runs bucket`}>
        {BUCKET_OPTIONS.map((bucket) => {
          const active = placed?.bucket === bucket || sending === bucket;
          return (
            <button
              key={bucket}
              type="button"
              className={`bucket-pill ${active ? 'is-selected' : ''}`}
              aria-pressed={active}
              disabled={Boolean(placed || sending)}
              onClick={() => void pick(bucket)}
            >
              {bucket}
            </button>
          );
        })}
      </div>
      {error && <p className="inline-error" role="alert">{error}</p>}
    </section>
  );
}

export function PredictPanel({
  id, data, mine, compact = false, onOpenFull,
}: {
  id: string; data: LiveMatch; mine: Mine; compact?: boolean; onOpenFull?: () => void;
}) {
  const { user, openLogin } = useSession();
  const [error, setError] = useState('');
  const [sending, setSending] = useState<Bucket | null>(null);
  const next = data.board?.nextOver;
  const key = next && `${next.game}.${next.innings}.${next.over}`;
  useEffect(() => setError(''), [key]);

  if (!data.board || !next) return <Skeleton label="Loading predictions" />;
  const finished = data.board.status === 'complete' && !data.match?.live;
  const placed = mine.predictions.find((p) => `${p.game}.${p.innings}.${p.over}` === key);

  const lastBall = data.balls.at(-1);
  const currentOverNo = lastBall && !lastBall.overComplete && !lastBall.inningsComplete ? lastBall.over : null;
  const currentOverRuns = currentOverNo !== null ? lastBall?.overRuns ?? 0 : null;
  const currentOverPick = currentOverNo !== null
    ? mine.predictions.find((p) => p.game === data.board!.game && p.innings === data.board!.innings && p.over === currentOverNo)
    : undefined;

  async function predict(bucket: Bucket) {
    if (!user) return openLogin();
    if (!next) return;
    setSending(bucket);
    setError('');
    try {
      await api(`/matches/${id}/predictions`, { ...next, bucket });
      void data.loadLeaders();
    } catch (e) {
      setError((e as Error).message);
    }
    setSending(null);
    mine.reload();
  }

  return (
    <div className="section-stack">
      {compact && (
        <div className="section-head">
          <h2>Predictions &amp; Leaderboard</h2>
          {onOpenFull && (
            <button type="button" className="full-view-link" onClick={onOpenFull}>
              Full view →
            </button>
          )}
        </div>
      )}

      {!compact && !finished && (
        <article className="elevated-card">
          <header className="card-head">
            <div>
              <h2>Predict Over {next.over + 1} Runs</h2>
              <p className="muted-sm">
                {next.innings === data.board.innings && next.game === data.board.game
                  ? 'One prediction per over · Locks when over starts'
                  : next.game === data.board.game
                    ? 'Second innings · Locks when over starts'
                    : 'Next match, 1st innings · Locks when over starts'}
              </p>
            </div>
            <span className={`status-pill ${placed ? 'is-locked' : 'is-open'}`}>
              {placed ? `Locked: ${placed.bucket}` : 'Open'}
            </span>
          </header>

          <div className="points-key">
            <span>Exact bucket: +10 pts</span>
            <span>Adjacent bucket: +3 pts</span>
          </div>

          <div className="bucket-grid" role="group" aria-label={`Runs in over ${next.over + 1}`}>
            {BUCKET_OPTIONS.map((bucket) => {
              const active = placed?.bucket === bucket || sending === bucket;
              return (
                <button
                  key={bucket}
                  type="button"
                  className={`bucket-pill tall ${active ? 'is-selected' : ''}`}
                  aria-pressed={active}
                  disabled={Boolean(placed || sending)}
                  onClick={() => void predict(bucket)}
                >
                  {bucket}
                </button>
              );
            })}
          </div>

          {!user && <p className="muted-sm">Sign in when prompted to lock your pick on the leaderboard.</p>}
          {error && <p className="inline-error" role="alert">{error}</p>}
        </article>
      )}

      {finished && <p className="empty-card">This match has finished, so predictions are closed.</p>}

      {currentOverNo !== null && (
        <article className="subtle-card row-between">
          <div>
            <h3>Over {currentOverNo + 1} (In progress)</h3>
            <p className="muted-sm">
              {currentOverPick
                ? `Your pick: ${currentOverPick.bucket} · Locked at start of over`
                : 'Predictions locked once the first ball was bowled'}
            </p>
          </div>
          <span className="neutral-pill mono">{currentOverRuns} {currentOverRuns === 1 ? 'run' : 'runs'} so far</span>
        </article>
      )}

      {user && mine.predictions.length > 0 && (
        <section className="subtle-card" aria-label="Your recent predictions">
          <div className="card-head">
            <h3>Your Picks</h3>
            <span className="teal-text mono">{mine.points} pts total</span>
          </div>
          <ul className="divide-list">
            {mine.predictions.slice(0, compact ? 3 : 6).map((p) => (
              <li key={`${p.game}.${p.innings}.${p.over}`}>
                <span>
                  Inn {p.innings}, Over {p.over + 1}
                  {p.status === 'scored' && p.overRuns !== null ? ` (${p.overRuns} runs)` : ''}
                </span>
                <span className={`mono ${p.points > 0 ? 'teal-text' : 'muted-sm'}`}>
                  Pick: {p.bucket} · {p.status === 'pending' ? 'Locked' : p.status === 'void' ? 'Void' : `+${p.points} pts`}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <article className="elevated-card">
        <header className="card-head">
          <h2>Live Leaderboard</h2>
          <span className="teal-label">Updated every over</span>
        </header>
        {!data.leaders ? (
          data.leadersError ? <Failure message={data.leadersError} retry={data.loadLeaders} /> : <Skeleton label="Loading the leaderboard" rows={3} />
        ) : !data.leaders.length ? (
          <p className="empty-inline">Nobody has predicted yet. Lock in the first pick above.</p>
        ) : (
          <div className="leader-list">
            {data.leaders.slice(0, compact ? 5 : 20).map((r) => {
              const isMe = r.userId === user?.id;
              return (
                <div key={r.userId} className={`leader-row ${isMe ? 'is-me' : ''}`}>
                  <div className="leader-who">
                    <span className={`leader-rank ${r.rank === 1 ? 'is-top' : isMe ? 'is-me' : ''}`}>{r.rank}</span>
                    <span className="leader-name">
                      {r.name}{isMe ? ' (You)' : ''}
                    </span>
                    <span className="leader-hits">{r.correct}/{r.predictions} exact</span>
                  </div>
                  <span className={`leader-pts ${isMe ? 'is-me' : ''}`}>{r.points} pts</span>
                </div>
              );
            })}
          </div>
        )}
      </article>
    </div>
  );
}

/* ---------- Fan Chat (Screens 1 & 3) ---------- */

const CHEER_CHIPS = ['What a shot!', 'Big over incoming!', 'Bowling heat right now!', 'Wicket coming this over!'];

export function ChatPanel({
  id, data, compact = false, dock = false, onOpenFull,
}: {
  id: string; data: LiveMatch; compact?: boolean; dock?: boolean; onOpenFull?: () => void;
}) {
  const { user, openLogin } = useSession();
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [sentAt, setSentAt] = useState<number[]>([]);
  const [, forceTick] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const dockRef = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = '42px';
    el.style.height = `${Math.min(120, el.scrollHeight)}px`;
  }, [text, user]);

  useLayoutEffect(() => {
    if (!dock || !dockRef.current) return;
    const el = dockRef.current;
    const sync = () => {
      document.documentElement.style.setProperty('--chat-dock-h', `${Math.ceil(el.getBoundingClientRect().height)}px`);
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => {
      ro.disconnect();
      document.documentElement.style.removeProperty('--chat-dock-h');
    };
  }, [dock, user]);

  useLayoutEffect(() => {
    if (atEnd.current && list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [data.chat]);

  useEffect(() => {
    if (!sentAt.length) return;
    const timer = setInterval(() => {
      setSentAt((prev) => prev.filter((t) => Date.now() - t < 10_000));
      forceTick((n) => n + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, [sentAt.length]);

  const slotsLeft = Math.max(0, 5 - sentAt.filter((t) => Date.now() - t < 10_000).length);
  const leaderByUser = new Map((data.leaders ?? []).map((l) => [l.userId, l]));

  async function postMessage(raw: string) {
    const clean = raw.trim();
    if (!clean || busy) return;
    if (!user) return openLogin();
    setBusy(true);
    setError('');
    atEnd.current = true;
    // Server counts blocked messages against rate limit too, so record attempt locally.
    setSentAt((prev) => [...prev.filter((t) => Date.now() - t < 10_000), Date.now()]);
    try {
      await api(`/matches/${id}/chat`, { text: clean });
      if (raw === text) setText('');
    } catch (err) {
      setError((err as Error).message);
    }
    setBusy(false);
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    void postMessage(text);
  }

  const messages = compact ? (data.chat ?? []).slice(-4) : data.chat;

  return (
    <div className={`section-stack ${dock ? 'is-docked' : ''}`}>
      {compact && (
        <div className="section-head">
          <h2>Fan Chat</h2>
          {onOpenFull && (
            <button type="button" className="full-view-link" onClick={onOpenFull}>
              Full view →
            </button>
          )}
        </div>
      )}

      <div className="meta-bar">
        <span>AI-moderated room · {Math.max(1, data.watching).toLocaleString('en-IN')} watching</span>
        <span className="teal-text mono">{slotsLeft}/5 left (10s)</span>
      </div>

      {!data.chat ? (
        data.chatError ? <Failure message={data.chatError} retry={data.loadChat} /> : <Skeleton label="Loading chat" rows={3} />
      ) : !messages?.length ? (
        <p className="empty-card">It is quiet in here. Start the match chatter below.</p>
      ) : (
        <div
          ref={list}
          className={`chat-stream ${compact ? 'is-compact' : ''}`}
          tabIndex={0}
          role="log"
          aria-label="Chat messages"
          onScroll={(e) => {
            const el = e.currentTarget;
            atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
          }}
        >
          {messages.map((m) => {
            const isMine = m.userId === user?.id;
            const standing = leaderByUser.get(m.userId);
            return (
              <article key={m.id} className={`chat-card ${isMine ? 'is-mine' : ''}`}>
                <div className="chat-card-head">
                  <div className="chat-author-wrap">
                    <span className={`chat-author ${isMine ? 'is-mine' : ''}`}>
                      {m.name}{isMine ? ' (You)' : ''}
                    </span>
                    {standing && (
                      <span className="chat-pts-tag">
                        {standing.rank === 1 ? '#1' : `${standing.points} pts`}
                      </span>
                    )}
                  </div>
                  <time className="chat-time" dateTime={m.at}>
                    {new Date(m.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </time>
                </div>
                <p className="chat-body">{m.text}</p>
              </article>
            );
          })}
        </div>
      )}

      {error && (
        <div className="alert-banner" role="alert">
          <Icon name="gavel" />
          <span>{error}</span>
        </div>
      )}

      <div className={dock ? 'chat-dock' : undefined} ref={dock ? dockRef : undefined}>
        {!compact && (
          <div className="cheer-row" role="group" aria-label="Quick cheer messages">
            {CHEER_CHIPS.map((cheer) => (
              <button key={cheer} type="button" className="cheer-chip" disabled={busy} onClick={() => void postMessage(cheer)}>
                {cheer}
              </button>
            ))}
          </div>
        )}

        <div className="chat-composer-bar">
          {user ? (
            <form className="pill-form" onSubmit={onSubmit}>
              <label className="sr" htmlFor={compact ? 'chat-input-compact' : 'chat-input'}>Send fan chat message</label>
              <textarea
                ref={box}
                id={compact ? 'chat-input-compact' : 'chat-input'}
                className="chat-input"
                rows={1}
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void postMessage(text);
                  }
                }}
                maxLength={300}
                placeholder="Cheer on the chase…"
                autoComplete="off"
                enterKeyHint="send"
              />
              <button type="submit" className="send-circle" disabled={busy || !text.trim()} aria-label="Send message">
                <Icon name="send" />
              </button>
            </form>
          ) : (
            <button type="button" className="pill-btn primary wide" onClick={openLogin}>
              Sign in to join Fan Chat
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/* ---------- Ask the Match (Screens 1 & 5) ---------- */

interface Exchange {
  question: string;
  answer?: string;
  seqLabel?: string;
  source?: 'rules' | 'ai' | null;
  refused?: boolean;
  error?: string;
}

const SUGGESTIONS = [
  ['Who is the top scorer?', 'Who is the top scorer?'],
  ['What is the current run rate?', 'Current run rate?'],
  ['Who has the most wickets?', 'Most wickets?'],
  ['How did the last wicket fall?', 'Last wicket?'],
  ['Who will win the World Cup?', 'Who wins World Cup?'],
] as const;

/** Owned by the match page so overview and full view share one conversation. */
export function useAskLog(id: string) {
  const [log, setLog] = useState<Exchange[]>([]);
  const [busy, setBusy] = useState(false);

  async function askIt(question: string) {
    const clean = question.trim();
    if (!clean || busy) return;
    setBusy(true);
    setLog((l) => [{ question: clean }, ...l].slice(0, 20));
    let result: Partial<Exchange>;
    try {
      const r = await api<{
        answer: string;
        answerable: boolean;
        understoodBy: 'rules' | 'ai' | null;
        asOf: { seq: number; overs: string; innings: number } | null;
      }>(`/matches/${id}/ask`, { question: clean });
      result = {
        answer: r.answer,
        refused: !r.answerable,
        source: r.understoodBy,
        seqLabel: r.answerable && r.asOf ? `seq 1–${r.asOf.seq} · ${r.asOf.overs} ov` : undefined,
      };
    } catch (e) {
      result = { error: (e as ApiError).message };
    }
    setLog(([first, ...rest]) => [{ ...first, ...result }, ...rest]);
    setBusy(false);
  }

  return { log, busy, askIt };
}
export type AskLog = ReturnType<typeof useAskLog>;

export function AskPanel({
  ask, compact = false, onOpenFull,
}: {
  ask: AskLog; compact?: boolean; onOpenFull?: () => void;
}) {
  const { log, busy } = ask;
  const [text, setText] = useState('');
  const [listening, setListening] = useState(false);
  const askIt = (q: string) => { setText(''); void ask.askIt(q); };
  const speech = typeof window !== 'undefined'
    && ((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);
  const listen = () => {
    if (!speech || busy) return;
    const rec = new speech();
    rec.lang = 'en-IN';
    rec.interimResults = false;
    rec.onresult = (event: any) => {
      const said = String(event.results?.[0]?.[0]?.transcript ?? '').trim();
      if (said) askIt(said);
    };
    rec.onend = () => setListening(false);
    rec.onerror = () => setListening(false);
    setListening(true);
    rec.start();
  };
  const visibleLog = compact ? log.slice(0, 1) : log;

  return (
    <div className="section-stack">
      {compact ? (
        <div className="section-head">
          <h2>Ask the Match</h2>
          {onOpenFull && (
            <button type="button" className="full-view-link" onClick={onOpenFull}>
              Full view →
            </button>
          )}
        </div>
      ) : (
        <span className="muted-label">Tap a question to test data grounding — never invents stats</span>
      )}

      <div className="chip-wrap">
        {(compact ? [SUGGESTIONS[0], SUGGESTIONS[1], SUGGESTIONS[4]] : SUGGESTIONS).map(([query, label]) => (
          <button key={query} type="button" className="ask-chip" disabled={busy} onClick={() => askIt(query)}>
            {label}
          </button>
        ))}
      </div>

      <form className="pill-form" onSubmit={(e) => { e.preventDefault(); askIt(text); }}>
        <label className="sr" htmlFor={compact ? 'ask-input-compact' : 'ask-input'}>Ask the match a question</label>
        <input
          id={compact ? 'ask-input-compact' : 'ask-input'}
          className="teal-focus"
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={300}
          placeholder="Ask from stored ball data…"
          autoComplete="off"
          enterKeyHint="send"
        />
        {speech && (
          <button
            type="button"
            className={`voice-btn ${listening ? 'is-listening' : ''}`}
            onClick={listen}
            disabled={busy || listening}
            aria-label={listening ? 'Listening' : 'Ask by voice'}
            title="Ask by voice"
          >
            <Icon name="mic" />
          </button>
        )}
        <button type="submit" className="pill-btn teal" disabled={busy || !text.trim()}>
          {busy ? '…' : 'Ask'}
        </button>
      </form>

      {visibleLog.length === 0 ? (
        <article className="subtle-card">
          <div className="ask-badge-row">
            <span className="grounded-tag">
              <Icon name="verified" />
              Grounded in stored balls
            </span>
            <span className="mono muted-sm">Zero hallucination</span>
          </div>
          <p className="muted-sm">
            Ask about batters, bowlers, run rate, wickets, overs or the chase. Out-of-scope questions are cleanly refused.
          </p>
        </article>
      ) : (
        <div className="ask-history" aria-live="polite">
          {visibleLog.map((x, i) => (
            <article key={log.length - i} className={`ask-card ${x.refused ? 'is-refused' : ''}`}>
              <div className="ask-badge-row">
                {x.error ? (
                  <span className="refused-tag">
                    <Icon name="error" />
                    Request error
                  </span>
                ) : x.refused ? (
                  <span className="refused-tag">
                    <Icon name="block" />
                    Out of scope · Refused
                  </span>
                ) : (
                  <span className="grounded-tag">
                    <Icon name="verified" />
                    Grounded in stored balls{x.source === 'ai' ? ' · AI plan' : ''}
                  </span>
                )}
                <span className="mono muted-sm">
                  {x.refused ? 'No hallucination' : x.seqLabel ?? 'Checking…'}
                </span>
              </div>
              <h3 className="ask-q">{x.question}</h3>
              {x.error ? (
                <p className="inline-error">{x.error}</p>
              ) : x.answer ? (
                <p className="ask-a">{x.answer}</p>
              ) : (
                <p className="writing">Checking recorded deliveries…</p>
              )}
            </article>
          ))}
        </div>
      )}
    </div>
  );
}

/* ---------- Full Scorecard ---------- */

export function CardPanel({ id, seq }: { id: string; seq: number }) {
  const [card, setCard] = useState<Scorecard | null>(null);
  const [error, setError] = useState('');
  const loadedAt = useRef(0);
  const [offline, setOffline] = useState(false);
  const load = () => {
    loadedAt.current = Date.now();
    api<{ scorecard: Scorecard }>(`/matches/${id}/scorecard`)
      .then((r) => {
        setCard(r.scorecard);
        setError('');
        setOffline(!navigator.onLine);
        try { localStorage.setItem(`krikbuzz.card.${id}`, JSON.stringify(r.scorecard)); } catch { /* private mode */ }
      })
      .catch((e) => {
        try {
          const saved = localStorage.getItem(`krikbuzz.card.${id}`);
          if (saved) {
            setCard(JSON.parse(saved) as Scorecard);
            setOffline(true);
            setError('');
            return;
          }
        } catch { /* ignore bad cache */ }
        setError(e.message);
      });
  };
  useEffect(() => {
    const timer = setTimeout(load, Math.max(0, loadedAt.current + 4000 - Date.now()));
    return () => clearTimeout(timer);
  }, [seq]);

  if (!card) return error ? <Failure message={error} retry={load} /> : <Skeleton label="Loading the scorecard" rows={6} />;
  if (!card.innings.length) return <p className="empty-card">The scorecard populates once the first ball is bowled.</p>;

  return (
    <div className="section-stack">
      {offline && <p className="muted-sm" role="status">Offline · showing the last saved scorecard</p>}
      {[...card.innings].reverse().map((inn) => (
        <article key={inn.innings} className="elevated-card">
          <header className="card-head">
            <h2>{inn.team}</h2>
            <span className="mono">{inn.runs}/{inn.wickets} ({inn.overs} ov · CRR {inn.runRate.toFixed(2)})</span>
          </header>
          <div className="scroll-x" tabIndex={0} role="region" aria-label={`${inn.team} batting`}>
            <table className="score-table">
              <thead>
                <tr>
                  <th scope="col">Batter</th>
                  <th scope="col"><abbr title="Runs">R</abbr></th>
                  <th scope="col"><abbr title="Balls">B</abbr></th>
                  <th scope="col">4s</th>
                  <th scope="col">6s</th>
                  <th scope="col"><abbr title="Strike rate">SR</abbr></th>
                </tr>
              </thead>
              <tbody>
                {inn.batters.map((b) => (
                  <tr key={b.name}>
                    <th scope="row">
                      <span>{b.name}</span>
                      <small>{b.howOut ?? 'not out'}</small>
                    </th>
                    <td><b>{b.runs}</b></td>
                    <td>{b.balls}</td>
                    <td>{b.fours}</td>
                    <td>{b.sixes}</td>
                    <td>{b.strikeRate.toFixed(1)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="extras-line">
            Extras {inn.extras.total} (wd {inn.extras.wide}, nb {inn.extras.noball}, b {inn.extras.bye}, lb {inn.extras.legbye})
          </p>
          <div className="scroll-x" tabIndex={0} role="region" aria-label={`${inn.bowlingTeam} bowling`}>
            <table className="score-table">
              <thead>
                <tr>
                  <th scope="col">Bowler</th>
                  <th scope="col"><abbr title="Overs">O</abbr></th>
                  <th scope="col"><abbr title="Runs">R</abbr></th>
                  <th scope="col"><abbr title="Wickets">W</abbr></th>
                  <th scope="col"><abbr title="Economy rate">Econ</abbr></th>
                </tr>
              </thead>
              <tbody>
                {inn.bowlers.map((b) => (
                  <tr key={b.name}>
                    <th scope="row">{b.name}</th>
                    <td>{b.overs}</td>
                    <td>{b.runs}</td>
                    <td><b>{b.wickets}</b></td>
                    <td>{b.economy.toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </article>
      ))}
    </div>
  );
}
