import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react';
import { announceLocalWicket, disableWicketPush, enableWicketPush, wicketPushOn } from './pwa.ts';
import { api, type Ball, type Board, type Match, type Prediction } from './api.ts';
import { AskPanel, CardPanel, ChatPanel, FeedPanel, PredictPanel, QuickPredictStrip, useAskLog } from './panels.tsx';
import { useSession } from './session.tsx';
import { Icon, LinkTo, Mark, Skeleton, TopBar, type Go } from './ui.tsx';
import { useMatch, type MatchData } from './useMatch.ts';

const NAV = [
  ['all', 'Match', 'scoreboard'],
  ['feed', 'Feed', 'format_list_bulleted'],
  ['predict', 'Predict', 'insights'],
  ['chat', 'Chat', 'forum'],
  ['ask', 'Ask AI', 'auto_awesome'],
] as const;

const DESKTOP_NAV = [...NAV, ['card', 'Scorecard', 'table_chart']] as const;

type Tab = 'all' | 'feed' | 'predict' | 'chat' | 'ask' | 'card';

const VIEW_TITLE: Record<Exclude<Tab, 'all'>, string> = {
  feed: 'Ball-by-Ball Feed',
  predict: 'Predictions & Leaderboard',
  chat: 'Real-Time Fan Chat',
  ask: 'Ask the Match',
  card: 'Full Scorecard',
};

const wide = window.matchMedia('(min-width: 1024px)');
const useWide = () =>
  useSyncExternalStore(
    (cb) => {
      wide.addEventListener('change', cb);
      return () => wide.removeEventListener('change', cb);
    },
    () => wide.matches,
  );

const shortName = (full: string) => {
  const parts = full.trim().split(/\s+/);
  return parts.length > 1 ? `${parts[0][0]}. ${parts.slice(1).join(' ')}` : full;
};

export function MatchPage({ id, go }: { id: string; go: Go }) {
  const data = useMatch(id);
  const { user } = useSession();
  const isWide = useWide();
  const [tab, setTab] = useState<Tab>('all');
  const { board, match } = data;
  const mine = useMyPredictions(id, user?.id, data);
  const ask = useAskLog(id);
  const matchesList = useMatchesList(id, board, match);

  const [wicketNote, setWicketNote] = useState('');
  const closeWicketNote = useCallback(() => setWicketNote(''), []);
  useEffect(() => {
    if (!board) return;
    const live = `${board.batting.short} ${board.score.runs}/${board.score.wickets} (${board.score.overs}) — Krikbuzz Live`;
    const paint = () => {
      document.title = wicketNote && document.visibilityState === 'hidden' ? `Wicket! ${live}` : live;
    };
    paint();
    document.addEventListener('visibilitychange', paint);
    return () => document.removeEventListener('visibilitychange', paint);
  }, [board, wicketNote]);
  const seenWicketSeq = useRef<number | null>(null);
  useEffect(() => { seenWicketSeq.current = null; }, [id]);
  useEffect(() => {
    const last = data.balls.at(-1);
    if (!last) return;
    if (seenWicketSeq.current === null) {
      seenWicketSeq.current = last.seq;
      return;
    }
    const fresh = data.balls.filter((ball) => ball.seq > seenWicketSeq.current!);
    if (!fresh.length) return;
    seenWicketSeq.current = last.seq;
    const hit = [...fresh].reverse().find((ball) => ball.wicket);
    if (hit?.wicket && wicketPushOn(id)) {
      setWicketNote(`Wicket · ${hit.battingTeam} ${hit.score.runs}/${hit.score.wickets}. ${hit.wicket.playerOut} ${hit.wicket.howOut}.`);
      void announceLocalWicket(id, hit);
    }
  }, [data.balls, id]);

  const selectTab = (next: Tab) => {
    setTab(next);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  if (data.link === 'missing') {
    return (
      <>
        <TopBar go={go} subtitle="Match unavailable" />
        <main className="page-shell narrow">
          <article className="elevated-card center-card">
            <Icon name="sports_cricket" className="hero-empty-icon" />
            <h1>Match not found</h1>
            <p className="muted-sm">This match does not exist or has been removed.</p>
            <LinkTo to="/" go={go} className="pill-btn primary">Back to Live Match Centre</LinkTo>
          </article>
        </main>
      </>
    );
  }

  const lastSeq = data.balls.at(-1)?.seq ?? match?.seq ?? 0;
  const gameBalls = board ? data.balls.filter((b) => b.game === board.game) : data.balls;
  const gameSummaries = board ? data.summaries.filter((s) => s.game === board.game) : data.summaries;
  const isAdmin = user?.role === 'admin';
  const overview = tab === 'all';
  const mobileSub = !isWide && !overview;

  const headerSub = overview || isWide
    ? `match: ${id} · ${board ? (board.status === 'upcoming' ? 'Upcoming T20' : `Game ${board.game} · Inn ${board.innings}`) : 'Connecting…'}`
    : {
        feed: `match: ${id} · AI Commentary`,
        predict: `match: ${id} · Over-by-over`,
        chat: `match: ${id} · ${Math.max(1, data.watching).toLocaleString('en-IN')} online`,
        ask: `match: ${id} · Data-grounded AI`,
        card: `match: ${id} · Batting & Bowling`,
      }[tab as Exclude<Tab, 'all'>];

  const hero = board && match
    ? <HeroScoreboard id={id} board={board} venue={match.venue} isAdmin={isAdmin} onScorecard={!isWide ? () => selectTab('card') : undefined} />
    : <Skeleton label="Loading the score" rows={3} />;

  const fullView = (view: Exclude<Tab, 'all'>) => (
    <>
      {view === 'feed' && <FeedPanel id={id} balls={gameBalls} summaries={gameSummaries} loading={!board} />}
      {view === 'predict' && <PredictPanel id={id} data={data} mine={mine} />}
      {view === 'chat' && <ChatPanel id={id} data={data} dock={!isWide} />}
      {view === 'ask' && <AskPanel ask={ask} />}
      {view === 'card' && <CardPanel id={id} seq={lastSeq} />}
    </>
  );

  return (
    <div className="app-frame">
      <TopBar
        go={go}
        title={mobileSub ? VIEW_TITLE[tab as Exclude<Tab, 'all'>] : 'Krikbuzz Live'}
        subtitle={headerSub}
        onBack={mobileSub ? () => selectTab('all') : undefined}
        centerSlot={isWide ? <DesktopNav tab={tab} onSelect={selectTab} /> : undefined}
        rightSlot={<><WicketBell id={id} /><WsBadge data={data} seq={lastSeq} /></>}
      />

      {data.link === 'reconnecting' && (
        <div className="reconnect-banner" role="status">
          <Icon name="sync" />
          <span>Connection lost — reconnecting and replaying every missed ball in order…</span>
        </div>
      )}

      <Announcer balls={data.balls} />
      <OverToast data={data} mine={mine.predictions} />
      {wicketNote && <WicketToast text={wicketNote} onClose={closeWicketNote} />}

      <main className={`page-shell ${isWide ? 'is-wide' : ''} ${!isWide && tab === 'chat' ? 'is-chat' : ''}`}>
        <h1 className="sr">{match?.title ?? 'Krikbuzz Live Match Centre'}</h1>

        {isWide ? (
          overview ? (
            <>
              <MatchesStrip matches={matchesList} activeId={id} go={go} />
              <div className="desktop-grid">
                <div className="desktop-main">
                  {hero}
                  <QuickPredictStrip id={id} data={data} mine={mine} />
                  <section aria-label="Ball-by-ball feed">
                    <FeedPanel
                      id={id}
                      balls={gameBalls}
                      summaries={gameSummaries}
                      loading={!board}
                      compact
                      limit={10}
                      title="Ball-by-Ball Feed & AI Commentary"
                      onOpenFull={() => selectTab('feed')}
                    />
                  </section>
                </div>
                <aside className="desktop-side" aria-label="Match centre workspace">
                  <section className="side-card" aria-label="Predictions and leaderboard">
                    <PredictPanel id={id} data={data} mine={mine} compact onOpenFull={() => selectTab('predict')} />
                  </section>
                  <section className="side-card" aria-label="Moderated fan chat">
                    <ChatPanel id={id} data={data} compact onOpenFull={() => selectTab('chat')} />
                  </section>
                  <section className="side-card" aria-label="Ask the match AI Q&A">
                    <AskPanel ask={ask} compact onOpenFull={() => selectTab('ask')} />
                  </section>
                </aside>
              </div>
            </>
          ) : (
            <div className="desktop-view">
              <div className="desktop-view-head">
                <button type="button" className="icon-circle" onClick={() => selectTab('all')} aria-label="Back to Live Match Centre">
                  <Icon name="arrow_back" />
                </button>
                <h2>{VIEW_TITLE[tab]}</h2>
              </div>
              {board && <CompactScoreStrip board={board} />}
              {fullView(tab)}
            </div>
          )
        ) : (
          <div className="mobile-stack">
            {overview && <MatchesStrip matches={matchesList} activeId={id} go={go} />}
            {overview ? hero : tab !== 'chat' && board && <CompactScoreStrip board={board} />}
            {overview && <QuickPredictStrip id={id} data={data} mine={mine} />}

            {overview ? (
              <div className="overview-sections">
                <section className="overview-block" aria-label="Ball-by-Ball Feed">
                  <FeedPanel id={id} balls={gameBalls} summaries={gameSummaries} loading={!board} compact onOpenFull={() => selectTab('feed')} />
                </section>
                <button type="button" className="chat-entry" onClick={() => selectTab('chat')}>
                  <Icon name="forum" />
                  <span className="chat-entry-copy">
                    <b>Fan Chat</b>
                    <small>{Math.max(1, data.watching).toLocaleString('en-IN')} watching · AI-moderated</small>
                  </span>
                  <span className="chat-entry-go">Open →</span>
                </button>
              </div>
            ) : (
              <div className="subview-body">
                {fullView(tab)}
              </div>
            )}
          </div>
        )}
      </main>

      {!isWide && (
        <nav
          aria-label="Primary sections"
          className="bottom-nav"
          style={{ '--nav-i': Math.max(0, NAV.findIndex(([key]) => key === tab)) } as CSSProperties}
        >
          <span className={`bottom-nav-glow ${NAV.some(([key]) => key === tab) ? '' : 'is-hidden'}`} aria-hidden="true" />
          {NAV.map(([key, label, icon]) => {
            const active = tab === key;
            return (
              <button
                key={key}
                type="button"
                aria-current={active ? 'page' : undefined}
                className={`bottom-nav-item ${active ? 'is-active' : ''}`}
                onClick={() => selectTab(key)}
              >
                <Icon name={icon} filled={active} />
                <span>{label}</span>
              </button>
            );
          })}
        </nav>
      )}
    </div>
  );
}

function DesktopNav({ tab, onSelect }: { tab: Tab; onSelect: (t: Tab) => void }) {
  return (
    <nav aria-label="Primary sections" className="desktop-nav">
      {DESKTOP_NAV.map(([key, label, icon]) => {
        const active = tab === key;
        return (
          <button
            key={key}
            type="button"
            aria-current={active ? 'page' : undefined}
            className={`desktop-nav-item ${active ? 'is-active' : ''}`}
            onClick={() => onSelect(key)}
          >
            <Icon name={icon} filled={active} />
            <span>{label}</span>
          </button>
        );
      })}
    </nav>
  );
}

function WicketBell({ id }: { id: string }) {
  const [on, setOn] = useState(() => wicketPushOn(id));
  const [busy, setBusy] = useState(false);
  const toggle = async () => {
    setBusy(true);
    try {
      if (on) {
        await disableWicketPush();
        setOn(false);
      } else {
        await enableWicketPush(id);
        setOn(true);
      }
    } catch (e) {
      window.alert((e as Error).message);
    }
    setBusy(false);
  };
  return (
    <button
      type="button"
      className={`theme-btn ${on ? 'is-on' : ''}`}
      onClick={() => void toggle()}
      disabled={busy}
      aria-pressed={on}
      aria-label={on ? 'Turn off wicket alerts' : 'Turn on wicket alerts'}
      title={on ? 'Wicket alerts on' : 'Wicket alerts'}
    >
      <Icon name="notifications" filled={on} />
    </button>
  );
}

function WsBadge({ data, seq }: { data: MatchData; seq: number }) {
  const live = data.link === 'live';
  return (
    <span
      className={`ws-badge ${live ? 'is-live' : 'is-syncing'}`}
      role="status"
      title={live ? `${Math.max(1, data.watching)} watching live` : 'Syncing WebSocket stream'}
    >
      <span className="ws-dot" aria-hidden="true" />
      <span>{live ? `LIVE · #${seq}` : data.link === 'connecting' ? 'CONNECTING' : 'CATCHING UP'}</span>
    </span>
  );
}

function useMatchesList(activeId: string, activeBoard: Board | null, activeMatch: Match | null) {
  const [list, setList] = useState<Match[]>([]);
  const load = useCallback(() => {
    api<{ matches: Match[] }>('/matches').then((r) => setList(r.matches)).catch(() => {});
  }, []);
  useEffect(() => {
    load();
    const timer = setInterval(() => document.visibilityState === 'visible' && load(), 6000);
    return () => clearInterval(timer);
  }, [load]);

  return list.map((m) =>
    m.id === activeId && activeBoard && activeMatch ? { ...m, ...activeMatch, ...activeBoard } : m,
  );
}

function MatchesStrip({ matches, activeId, go }: { matches: Match[]; activeId: string; go: Go }) {
  if (!matches.length) return null;
  const liveCount = matches.filter((m) => m.live || m.status === 'live').length;
  const otherCount = matches.length - liveCount;

  return (
    <section aria-label="Matches list" className="matches-strip-wrap">
      <div className="section-head">
        <h2>Matches</h2>
        <span className="mono muted-sm">
          {liveCount} live{otherCount > 0 ? ` · ${otherCount} other` : ''}
        </span>
      </div>
      <div className="matches-strip" role="listbox" aria-label="Select a match">
        {matches.map((m) => {
          const active = m.id === activeId;
          const isLive = m.live || m.status === 'live';
          const scoreLine = m.status === 'upcoming'
            ? `${m.teams[0].short} vs ${m.teams[1].short}`
            : `${m.batting.short} ${m.score.runs}/${m.score.wickets} (${m.score.overs})`;
          const subLine = m.result
            ? m.result
            : m.status === 'upcoming'
              ? 'Admin bowls first ball'
              : m.need !== null
                ? `Need ${m.need} off ${m.ballsLeft}`
                : `${m.innings === 1 ? '1st' : '2nd'} Inn · CRR ${m.score.runRate.toFixed(2)}`;

          return (
            <button
              key={m.id}
              type="button"
              role="option"
              aria-selected={active}
              className={`match-strip-card ${active ? 'is-active' : ''}`}
              onClick={() => go(m.id === 'demo' ? '/' : `/match/${m.id}`)}
            >
              <div className="match-strip-top">
                <span className={`match-strip-tag ${isLive ? 'is-live' : ''}`}>
                  {isLive ? `LIVE · ${m.id}` : m.status === 'complete' ? 'RESULT' : 'UPCOMING'}
                </span>
                <span className="mono muted-sm">T20</span>
              </div>
              <p className="match-strip-score">{scoreLine}</p>
              <p className="match-strip-sub">{subLine}</p>
            </button>
          );
        })}
      </div>
    </section>
  );
}

const Tile = ({ value }: { value: string | number }) => <span className="score-flip" key={value}>{value}</span>;

function statusSummary(board: Board) {
  if (board.result) return board.result;
  if (board.status === 'upcoming') return 'Waiting for 1st ball';
  if (board.need !== null) return `Need ${board.need} off ${board.ballsLeft}`;
  if (board.inningsComplete) return `${board.bowling.short} need ${board.score.runs + 1}`;
  return `${board.innings === 1 ? '1st' : '2nd'} Innings`;
}

function HeroScoreboard({
  id, board, venue, isAdmin, onScorecard,
}: {
  id: string; board: Board; venue: string; isAdmin?: boolean; onScorecard?: () => void;
}) {
  const { score, striker, nonStriker, bowler } = board;
  const [busy, setBusy] = useState(false);
  const [simError, setSimError] = useState('');

  const bowl = (balls: number) => {
    setBusy(true);
    setSimError('');
    api(`/matches/${id}/simulate`, { balls }).catch((e) => setSimError(e.message)).finally(() => setBusy(false));
  };

  const subHeader = board.target !== null
    ? `vs ${board.bowling.short} · Chasing ${board.target}`
    : `vs ${board.bowling.short} · ${venue}`;

  return (
    <section aria-label="Live scoreboard">
      <article className="hero-board">
        <header className="hero-board-top">
          <div className="hero-team-line">
            <span className="team-code-badge">{board.batting.short}</span>
            <span className="hero-vs">{subHeader}</span>
          </div>
          <span className="crr-badge">
            CRR {score.runRate.toFixed(2)}
            {board.requiredRate !== null ? ` · RRR ${board.requiredRate.toFixed(2)}` : ''}
          </span>
        </header>

        <div className="hero-score-row">
          <div className="hero-score-main">
            <span className="hero-runs">
              <Tile value={score.runs} />/<Tile value={score.wickets} />
            </span>
            <span className="hero-overs">({score.overs} ov)</span>
          </div>
          <span className="hero-status">{statusSummary(board)}</span>
        </div>
        {onScorecard && (
          <button type="button" className="full-view-link hero-card-link" onClick={onScorecard}>
            Full scorecard →
          </button>
        )}

        {board.firstInnings && (
          <p className="first-inn-note">
            1st Innings: <b>{board.firstInnings.team} {board.firstInnings.runs}/{board.firstInnings.wickets}</b> ({board.firstInnings.overs} ov) · {board.toss}
          </p>
        )}

        <div className="crease-grid">
          <div className="crease-batters">
            {striker ? (
              <span className="batter-striker">
                {shortName(striker.name)}* <b>{striker.runs}</b> ({striker.balls})
              </span>
            ) : (
              <span className="muted-sm">{board.toss}</span>
            )}
            {nonStriker && (
              <span className="batter-nonstriker">
                {shortName(nonStriker.name)} {nonStriker.runs} ({nonStriker.balls})
              </span>
            )}
          </div>
          {bowler && (
            <div className="crease-bowler">
              <span className="bowler-name">{shortName(bowler.name)}</span>
              <span className="bowler-figs">{bowler.overs} ov · {bowler.wickets}/{bowler.runs}</span>
            </div>
          )}

          <div className="this-over-row">
            <span className="this-over-label">This over</span>
            <div className="this-over-balls" aria-label="Current over deliveries">
              {board.thisOver.length ? (
                board.thisOver.map((s, i) => <Mark key={i} symbol={s} size="sm" />)
              ) : (
                <span className="muted-sm">{board.status === 'upcoming' ? venue : 'New over starting'}</span>
              )}
              {board.freeHit && <b className="free-hit-pill">FREE HIT</b>}
            </div>
          </div>
        </div>

        {isAdmin && (
          <div className="admin-sim-bar" role="group" aria-label="Admin simulator controls">
            <div className="admin-sim-text">
              <span className="admin-sim-label">Admin simulator</span>
              <span className="admin-sim-sub">Ball-by-ball WebSocket broadcast</span>
            </div>
            <div className="admin-sim-actions">
              <button type="button" className="sim-btn" disabled={busy} onClick={() => bowl(1)}>
                <Icon name="bolt" />
                <span>Simulate ball</span>
              </button>
              <button type="button" className="sim-btn ghost" disabled={busy} onClick={() => bowl(6)}>
                <span>+6 balls</span>
              </button>
            </div>
            {simError && <p className="inline-error" role="alert">{simError}</p>}
          </div>
        )}
      </article>
    </section>
  );
}

function CompactScoreStrip({ board }: { board: Board }) {
  return (
    <section aria-label="Compact match score" className="compact-score-strip">
      <div className="compact-score-left">
        <span className="team-code-badge">{board.batting.short}</span>
        <span className="compact-runs">{board.score.runs}/{board.score.wickets}</span>
        <span className="mono muted-sm">({board.score.overs})</span>
      </div>
      <div className="compact-score-right">
        <span className="crr-badge">CRR {board.score.runRate.toFixed(2)}</span>
        <span className="hero-status">{statusSummary(board)}</span>
      </div>
    </section>
  );
}

/** Speaks wickets, boundaries and the end of an over for screen readers. */
function Announcer({ balls }: { balls: Ball[] }) {
  const last = balls.at(-1);
  const [text, setText] = useState('');
  useEffect(() => {
    if (!last) return;
    const score = `${last.score.runs} for ${last.score.wickets}`;
    if (last.wicket) setText(`Wicket. ${last.wicket.playerOut} ${last.wicket.howOut}. ${score}.`);
    else if (last.batRuns === 6 || last.batRuns === 4) setText(`${last.batRuns === 6 ? 'Six' : 'Four'} by ${last.batter}. ${score}.`);
    else if (last.overComplete) setText(`End of over ${last.over + 1}. ${score}.`);
  }, [last?.seq]);
  return <p className="sr" aria-live="polite">{text}</p>;
}

export function useMyPredictions(id: string, userId: string | undefined, data: MatchData) {
  const [state, setState] = useState<{ predictions: Prediction[]; points: number }>({ predictions: [], points: 0 });
  const load = useCallback(() => {
    if (!userId) return setState({ predictions: [], points: 0 });
    api<{ predictions: Prediction[]; points: number }>(`/matches/${id}/predictions/me`).then(setState).catch(() => {});
  }, [id, userId]);
  useEffect(load, [load]);
  const pending = state.predictions.some((p) => p.status === 'pending');
  useEffect(() => {
    if (!data.overResult || !pending) return;
    const timer = setTimeout(load, Math.random() * 1200);
    return () => clearTimeout(timer);
  }, [data.overResult]);
  return { ...state, reload: load };
}
export type Mine = ReturnType<typeof useMyPredictions>;

function WicketToast({ text, onClose }: { text: string; onClose: () => void }) {
  useEffect(() => {
    let timer = 0;
    const arm = () => {
      window.clearTimeout(timer);
      if (document.visibilityState === 'hidden') return;
      timer = window.setTimeout(onClose, 8000);
    };
    arm();
    document.addEventListener('visibilitychange', arm);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', arm);
    };
  }, [text, onClose]);
  return (
    <div className="toast-area wicket-toast-area" role="status">
      <p className="toast wicket-toast">
        <Icon name="notifications" filled />
        <span>{text}</span>
        <button type="button" onClick={onClose} aria-label="Dismiss wicket alert">Close</button>
      </p>
    </div>
  );
}

function OverToast({ data, mine }: { data: MatchData; mine: Prediction[] }) {
  const [toast, setToast] = useState('');
  const seen = useRef(new Set<string>());
  useEffect(() => {
    for (const p of mine) {
      const key = `${p.game}.${p.innings}.${p.over}`;
      if (p.status === 'pending') { seen.current.add(key); continue; }
      if (!seen.current.delete(key)) continue;
      setToast(
        p.status === 'void'
          ? `Over ${p.over + 1} was not bowled, so your prediction is void.`
          : `Over ${p.over + 1} went for ${p.overRuns} runs. ${p.points ? `You earned +${p.points} pts!` : 'No points this over.'}`,
      );
    }
  }, [mine]);
  useEffect(() => {
    if (data.recovered) {
      setToast(`Back online · ${data.recovered} missed ${data.recovered === 1 ? 'ball' : 'balls'} replayed in order.`);
    }
  }, [data.recovered]);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(''), 5000);
    return () => clearTimeout(timer);
  }, [toast]);
  return <div className="toast-area" role="status">{toast && <p className="toast">{toast}</p>}</div>;
}
