import { useCallback, useEffect, useReducer, useRef } from 'react';
import type { Ball, Board, ChatMessage, InningsSummary, LeaderRow, Match } from './api.ts';
import { api } from './api.ts';

export interface OverResult { game: number; innings: number; over: number; runs: number; bucket: string }
export type Link = 'connecting' | 'live' | 'reconnecting' | 'missing';

export interface MatchData {
  match: Match | null; board: Board | null; balls: Ball[]; link: Link; watching: number;
  /** Balls recovered by the last reconnect. */
  recovered: number;
  chat: ChatMessage[] | null; chatError: string | null;
  leaders: LeaderRow[] | null; leadersError: string | null;
  summaries: InningsSummary[]; overResult: OverResult | null;
}
const KEEP = 160;
const initial: MatchData = {
  match: null, board: null, balls: [], link: 'connecting', watching: 0, recovered: 0,
  chat: null, chatError: null, leaders: null, leadersError: null, summaries: [], overResult: null,
};

type Action = { type: 'socket'; messages: any[] } | { type: 'set'; patch: Partial<MatchData> };

function mergeChat(current: ChatMessage[] | null, added: ChatMessage[]) {
  const byId = new Map([...(current ?? []), ...added].map((m) => [m.id, m]));
  return [...byId.values()].sort((a, b) => a.id - b.id).slice(-150);
}

function reduce(state: MatchData, action: Action): MatchData {
  if (action.type === 'set') return { ...state, ...action.patch };
  const next = { ...state };
  const balls = new Map(state.balls.map((b) => [b.seq, b]));
  for (const m of action.messages) {
    switch (m.type) {
      case 'snapshot':
        if (m.reset) balls.clear();
        next.match = m.match;
        next.watching = Math.max(1, m.watching);
        // On a reconnect the replay fills the feed in order; the snapshot only refreshes commentary.
        for (const b of m.recent as Ball[]) if (m.first || m.reset || balls.has(b.seq)) balls.set(b.seq, b);
        if (m.first || m.reset) next.board = m.match;
        break;
      case 'ball': balls.set(m.seq, m); break;
      case 'state': next.board = m.board; break;
      case 'live':
        next.recovered = m.recovered;
        next.link = 'live';
        break;
      case 'commentary': {
        const ball = balls.get(m.ballSeq);
        if (ball) balls.set(m.ballSeq, { ...ball, commentary: m.text, commentarySource: m.source });
        break;
      }
      case 'watching': next.watching = Math.max(1, m.count); break;
      case 'chat': next.chat = mergeChat(next.chat, [m.message]); break;
      case 'over_result': next.overResult = m; next.leaders = m.leaderboard; break;
      case 'innings_summary': next.summaries = [m.summary, ...next.summaries].slice(0, 2); break;
    }
  }
  next.balls = [...balls.values()].sort((a, b) => a.seq - b.seq).slice(-KEEP);
  return next;
}

/** Everything live about one match. `lastSeq` survives reconnects, so the server can send what was missed. */
export type LiveMatch = MatchData & { loadChat: () => Promise<void>; loadLeaders: () => Promise<void> };

export function useMatch(id: string): LiveMatch {
  const [state, dispatch] = useReducer(reduce, initial);
  const lastSeq = useRef<number | null>(null);

  const loadChat = useCallback(() =>
    api<{ messages: ChatMessage[] }>(`/matches/${id}/chat`)
      .then((r) => dispatch({ type: 'set', patch: { chat: r.messages, chatError: null } }))
      .catch((e) => dispatch({ type: 'set', patch: { chatError: e.message } })), [id]);
  const loadLeaders = useCallback(() =>
    api<{ leaderboard: LeaderRow[] }>(`/matches/${id}/leaderboard`)
      .then((r) => dispatch({ type: 'set', patch: { leaders: r.leaderboard, leadersError: null } }))
      .catch((e) => dispatch({ type: 'set', patch: { leadersError: e.message } })), [id]);
  const loadSummaries = useCallback(() =>
    api<{ summaries: InningsSummary[] }>(`/matches/${id}/summaries`)
      .then((r) => dispatch({ type: 'set', patch: { summaries: r.summaries } })).catch(() => {}), [id]);

  useEffect(() => {
    let socket: WebSocket | null = null;
    let closed = false;
    let attempts = 0;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let flush: ReturnType<typeof setTimeout> | undefined;
    let pending: any[] = [];
    let lastHeard = Date.now();

    // A long replay arrives as hundreds of messages; draw them together.
    const push = (message: any) => {
      pending.push(message);
      flush ??= setTimeout(() => { flush = undefined; dispatch({ type: 'socket', messages: pending.splice(0) }); }, 40);
    };

    function connect() {
      clearTimeout(retry);
      if (closed) return;
      const since = lastSeq.current;
      let recovered = 0;
      let live = false;
      const ws = new WebSocket(`${location.origin.replace(/^http/, 'ws')}/ws?matchId=${encodeURIComponent(id)}${since === null ? '' : `&since=${since}`}`);
      socket = ws;
      lastHeard = Date.now();
      ws.onmessage = (event) => {
        lastHeard = Date.now();
        const m = JSON.parse(event.data);
        if (m.type === 'snapshot') {
          m.first = since === null;
          if (since === null || m.reset) lastSeq.current = m.match.seq;
        } else if (m.type === 'ball') {
          if (m.seq <= (lastSeq.current ?? 0)) return;
          lastSeq.current = m.seq;
          if (!live && since !== null) recovered++;
        } else if (m.type === 'live') {
          live = true;
          attempts = 0;
          m.recovered = recovered;
          void loadChat(); void loadLeaders(); void loadSummaries();
        }
        push(m);
      };
      ws.onclose = () => {
        if (closed || socket !== ws) return;
        dispatch({ type: 'set', patch: { link: lastSeq.current === null ? 'connecting' : 'reconnecting' } });
        // Random spread, so a restart does not bring every fan back in the same instant.
        const wait = Math.min(10_000, 500 * 2 ** attempts++) * (0.5 + Math.random() / 2);
        retry = setTimeout(connect, wait);
        if (lastSeq.current === null) {
          api(`/matches/${id}`).catch((e) => {
            if (e.status === 404) { closed = true; clearTimeout(retry); dispatch({ type: 'set', patch: { link: 'missing' } }); }
          });
        }
      };
    }
    const drop = () => { const ws = socket; ws?.close(); if (ws) ws.onclose?.(new CloseEvent('close')); };
    const wake = () => {
      if (document.visibilityState === 'hidden') return;
      if (!socket || socket.readyState === WebSocket.CLOSED) { attempts = 0; connect(); }
    };
    // The server speaks at least every 4 seconds; silence means a dead connection the browser has not noticed.
    const watchdog = setInterval(() => {
      // Hidden tabs throttle timers, so silence there is not a dead socket.
      if (document.visibilityState === 'hidden') return;
      if (socket?.readyState === WebSocket.OPEN && Date.now() - lastHeard > 12_000) drop();
    }, 3000);
    window.addEventListener('online', wake);
    window.addEventListener('offline', drop);
    document.addEventListener('visibilitychange', wake);
    connect();
    return () => {
      closed = true;
      clearInterval(watchdog);
      clearTimeout(retry);
      clearTimeout(flush);
      window.removeEventListener('online', wake);
      window.removeEventListener('offline', drop);
      document.removeEventListener('visibilitychange', wake);
      socket?.close();
    };
  }, [id, loadChat, loadLeaders, loadSummaries]);

  return { ...state, loadChat, loadLeaders };
}
