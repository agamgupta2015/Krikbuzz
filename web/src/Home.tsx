import { useCallback, useEffect, useState } from 'react';
import { api, type Match } from './api.ts';
import { Failure, LinkTo, Skeleton, TopBar, type Go } from './ui.tsx';

export function Home({ go }: { go: Go }) {
  const [matches, setMatches] = useState<Match[] | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(() => {
    api<{ matches: Match[] }>('/matches').then((r) => { setMatches(r.matches); setError(''); }).catch((e) => setError(e.message));
  }, []);
  useEffect(() => {
    document.title = 'Krikbuzz Live — All Matches';
    load();
    const timer = setInterval(() => document.visibilityState === 'visible' && load(), 5000);
    return () => clearInterval(timer);
  }, [load]);

  return (
    <div className="app-frame">
      <TopBar go={go} subtitle="Live Cricket Match Centre" />
      <main className="page-shell narrow">
        <div className="section-head">
          <h1>Matches</h1>
        </div>
        {error && !matches && <Failure message={error} retry={load} />}
        {!error && !matches && <Skeleton label="Loading matches" rows={2} />}
        {matches?.length === 0 && <p className="empty-card">No matches are scheduled. Check back soon.</p>}
        <div className="section-stack">
          {matches?.map((m) => {
            const isLive = m.status === 'live' || m.live;
            return (
              <LinkTo key={m.id} to={m.id === 'demo' ? '/' : `/match/${m.id}`} go={go} className="elevated-card home-match-link">
                <div className="card-head">
                  <span className={`match-strip-tag ${isLive ? 'is-live' : ''}`}>
                    {isLive ? `LIVE · ${m.id}` : m.status === 'complete' ? 'RESULT' : 'UPCOMING'}
                  </span>
                  <span className="muted-sm">{m.venue}</span>
                </div>
                {m.teams.map((t) => {
                  const score = m.status === 'upcoming'
                    ? null
                    : t.short === m.batting.short
                      ? m.score
                      : t.short === m.firstInnings?.team
                        ? m.firstInnings
                        : null;
                  return (
                    <div className="row-between" key={t.short}>
                      <span className="leader-name">{t.name}</span>
                      {score ? (
                        <strong className="mono">{score.runs}/{score.wickets} ({score.overs})</strong>
                      ) : (
                        <span className="muted-sm">{m.status === 'upcoming' ? '—' : 'Yet to bat'}</span>
                      )}
                    </div>
                  );
                })}
                <p className="muted-sm">
                  {m.result ?? (m.status === 'upcoming' ? 'Starts when admin bowls the first ball' : m.need ? `${m.batting.name} need ${m.need} from ${m.ballsLeft} balls` : m.toss)}
                </p>
              </LinkTo>
            );
          })}
        </div>
      </main>
    </div>
  );
}
