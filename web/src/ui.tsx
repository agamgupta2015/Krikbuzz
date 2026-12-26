import { useEffect, useState, type MouseEvent, type ReactNode } from 'react';
import { useSession } from './session.tsx';

export type Go = (to: string) => void;

const PATHS: Record<string, string> = {
  sports_cricket: 'M15.05 12.81 6.56 4.32a1 1 0 0 0-1.41 0L3.32 6.15a1 1 0 0 0 0 1.41l8.49 8.49a1 1 0 0 0 1.41 0l1.83-1.83a1 1 0 0 0 0-1.41ZM14.34 17.76l3.54 3.54 1.41-1.41-3.54-3.54-1.41 1.41ZM18.5 3.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Z',
  arrow_back: 'M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20v-2Z',
  light_mode: 'M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10ZM11 1h2v3h-2V1Zm0 19h2v3h-2v-3ZM3.51 4.93l1.42-1.42 2.12 2.12-1.42 1.42-2.12-2.12Zm14.85 14.85 1.42-1.42 2.12 2.12-1.42 1.42-2.12-2.12ZM1 11h3v2H1v-2Zm19 0h3v2h-3v-2ZM4.93 20.49l-1.42-1.42 2.12-2.12 1.42 1.42-2.12 2.12ZM18.36 7.05l-1.42-1.42 2.12-2.12 1.42 1.42-2.12 2.12Z',
  dark_mode: 'M12.3 4.9c.4-.2.6-.7.5-1.1-.1-.5-.6-.8-1.1-.8C6.8 3.3 3 7.3 3 12.2 3 17.1 7 21 11.8 21c4.4 0 8.1-3.2 8.8-7.5.1-.5-.1-.9-.6-1.1-.4-.2-.9-.1-1.2.3-1 1.2-2.5 1.9-4.2 1.9-3.1 0-5.6-2.5-5.6-5.6 0-1.7.8-3.2 2-4.1h1.3Z',
  person: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm0 2c-3.33 0-8 1.67-8 5v1h16v-1c0-3.33-4.67-5-8-5Z',
  shield_person: 'M12 2 4 5v6.09c0 5.05 3.41 9.76 8 10.91 4.59-1.15 8-5.86 8-10.91V5l-8-3Zm0 5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5Zm5 9.65c-1.35 1.52-3.1 2.58-5 3.13-1.9-.55-3.65-1.61-5-3.13.42-1.57 2.86-2.65 5-2.65s4.58 1.08 5 2.65Z',
  logout: 'M17 7l-1.41 1.41L18.17 11H8v2h10.17l-2.58 2.58L17 17l5-5-5-5ZM4 5h8V3H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h8v-2H4V5Z',
  error: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm1 15h-2v-2h2v2Zm0-4h-2V7h2v6Z',
  auto_awesome: 'm19 9 1.25-2.75L23 5l-2.75-1.25L19 1l-1.25 2.75L15 5l2.75 1.25L19 9Zm-7.5.5L9 4 6.5 9.5 1 12l5.5 2.5L9 20l2.5-5.5L17 12l-5.5-2.5ZM19 15l-1.25 2.75L15 19l2.75 1.25L19 23l1.25-2.75L23 19l-2.75-1.25L19 15Z',
  expand_more: 'M16.59 8.59 12 13.17 7.41 8.59 6 10l6 6 6-6-1.41-1.41Z',
  bolt: 'M11 21h-1l1-7H7.5c-.58 0-.57-.32-.38-.66l.07-.12L13 3h1l-1 7h3.5c.49 0 .56.33.47.51l-.07.15L11 21Z',
  insights: 'M21 8c-1.45 0-2.26 1.44-1.93 2.51l-3.55 3.56a1.99 1.99 0 0 0-1.04 0l-2.55-2.55a1.995 1.995 0 0 0-2.86-.01l-4.56 4.55A1.99 1.99 0 0 0 3 16c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2c0-.18-.03-.35-.07-.51l4.55-4.56c.32.09.68.09 1 0l2.55 2.55c-.18.54-.07 1.17.36 1.62a2.003 2.003 0 0 0 3.25-.61c.15-.33.19-.7.11-1.01l3.56-3.55c.16.04.33.07.51.07 1.1 0 2-.9 2-2s-.9-2-2-2Z',
  gavel: 'M1 21h12v2H1v-2ZM5.24 8.07l2.83-2.83 14.14 14.14-2.83 2.83L5.24 8.07ZM12.32 1l5.66 5.66-2.83 2.83-5.66-5.66L12.32 1ZM3.83 9.48l5.66 5.66-2.83 2.83-5.66-5.66 2.83-2.83Z',
  send: 'M2.01 21 23 12 2.01 3 2 10l15 2-15 2 .01 7Z',
  verified: 'm23 12-2.44-2.79.34-3.69-3.61-.82-1.89-3.2L12 2.96 8.6 1.5 6.71 4.69 3.1 5.5l.34 3.7L1 12l2.44 2.79-.34 3.7 3.61.82L8.6 22.5l3.4-1.47 3.4 1.46 1.89-3.19 3.61-.82-.34-3.69L23 12Zm-12.91 4.72-3.8-3.81 1.48-1.48 2.32 2.33 5.85-5.87 1.48 1.48-7.33 7.35Z',
  block: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20ZM4 12c0-4.42 3.58-8 8-8 1.85 0 3.55.63 4.9 1.69L5.69 16.9A7.902 7.902 0 0 1 4 12Zm8 8c-1.85 0-3.55-.63-4.9-1.69L18.31 7.1A7.902 7.902 0 0 1 20 12c0 4.42-3.58 8-8 8Z',
  scoreboard: 'M19 3h-2V1h-2v2H9V1H7v2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2Zm0 16H5V8h14v11ZM7 10h4v5H7v-5Zm6 0h4v5h-4v-5Z',
  format_list_bulleted: 'M4 10.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3Zm0-6a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3Zm0 12a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3ZM7 19h14v-2H7v2Zm0-6h14v-2H7v2Zm0-8v2h14V5H7Z',
  forum: 'M21 6h-2v9H6v2c0 .55.45 1 1 1h11l4 4V7c0-.55-.45-1-1-1Zm-4 6V3c0-.55-.45-1-1-1H3c-.55 0-1 .45-1 1v14l4-4h10c.55 0 1-.45 1-1Z',
  table_chart: 'M10 10.02h5V21h-5V10.02ZM17 21h3c1.1 0 2-.9 2-2v-9h-5v11ZM20 3H5c-1.1 0-2 .9-2 2v3h19V5c0-1.1-.9-2-2-2ZM3 19c0 1.1.9 2 2 2h3V10H3v9Z',
  notifications: 'M12 22a2.5 2.5 0 0 0 2.45-2h-4.9A2.5 2.5 0 0 0 12 22Zm6-6V11a6 6 0 0 0-5-5.91V4a1 1 0 1 0-2 0v1.09A6 6 0 0 0 6 11v5l-2 2v1h16v-1l-2-2Z',
  mic: 'M12 14a3 3 0 0 0 3-3V6a3 3 0 1 0-6 0v5a3 3 0 0 0 3 3Zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.92V21h2v-3.08A7 7 0 0 0 19 11h-2Z',
  sync: 'M12 4V1L8 5l4 4V6c3.31 0 6 2.69 6 6 0 1.01-.25 1.97-.7 2.8l1.46 1.46A7.93 7.93 0 0 0 20 12c0-4.42-3.58-8-8-8Zm0 14c-3.31 0-6-2.69-6-6 0-1.01.25-1.97.7-2.8L5.24 7.74A7.93 7.93 0 0 0 4 12c0 4.42 3.58 8 8 8v3l4-4-4-4v3Z',
};

export function Icon({ name, filled, className = '' }: { name: string; filled?: boolean; className?: string }) {
  const d = PATHS[name] ?? PATHS.sports_cricket;
  return (
    <svg
      className={`ui-icon ${filled ? 'is-filled' : ''} ${className}`.trim()}
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
    >
      <path d={d} />
    </svg>
  );
}

export function LinkTo({ to, go, children, className, ariaLabel }: { to: string; go: Go; children: ReactNode; className?: string; ariaLabel?: string }) {
  const click = (e: MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;
    e.preventDefault();
    go(to);
  };
  return <a href={to} className={className} aria-label={ariaLabel} onClick={click}>{children}</a>;
}

const THEME_KEY = 'krikbuzz.theme';

export function TopBar({
  go, title = 'Krikbuzz Live', subtitle, onBack, rightSlot, centerSlot,
}: {
  go: Go; title?: string; subtitle?: string; onBack?: () => void; rightSlot?: ReactNode; centerSlot?: ReactNode;
}) {
  const { user, openLogin, logout } = useSession();
  const [dark, setDark] = useState(() => {
    try {
      const saved = localStorage.getItem(THEME_KEY);
      if (saved === 'dark' || saved === 'light') return saved === 'dark';
    } catch { /* ignore */ }
    return false;
  });

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    try { localStorage.setItem(THEME_KEY, dark ? 'dark' : 'light'); } catch { /* ignore */ }
  }, [dark]);

  return (
    <header className="topbar">
      <div className="topbar-inner">
        <div className="topbar-left">
          {onBack ? (
            <button type="button" className="icon-circle" onClick={onBack} aria-label="Back to Live Match Centre">
              <Icon name="arrow_back" />
            </button>
          ) : (
            <LinkTo to="/" go={go} className="brand-mark" ariaLabel="Krikbuzz Live home">
              <Icon name="sports_cricket" />
            </LinkTo>
          )}
          <div className="brand-copy">
            <span className="brand-title">{title}</span>
            {subtitle && <p className="brand-sub">{subtitle}</p>}
          </div>
        </div>

        {centerSlot}

        <div className="topbar-right">
          {rightSlot}
          <button
            type="button"
            className="theme-btn"
            onClick={() => setDark((d) => !d)}
            aria-label={dark ? 'Switch to light theme' : 'Switch to dark theme'}
            title={dark ? 'Light theme' : 'Dark theme'}
          >
            <Icon name={dark ? 'light_mode' : 'dark_mode'} />
          </button>
          {user ? (
            <div className="user-pill-wrap">
              <span className={`role-pill ${user.role === 'admin' ? 'is-admin' : ''}`} title={`Signed in as ${user.name} (${user.role})`}>
                <Icon name={user.role === 'admin' ? 'shield_person' : 'person'} />
                <span className="who-name">{user.name}</span>
                {user.role === 'admin' && <b className="role-chip">Admin</b>}
              </span>
              <button type="button" className="logout-btn" onClick={logout} aria-label="Log out" title="Log out">
                <Icon name="logout" />
              </button>
            </div>
          ) : (
            <button type="button" className="role-pill" onClick={openLogin} aria-label="Log in or sign up">
              <Icon name="person" />
              <span>Sign in</span>
            </button>
          )}
        </div>
      </div>
    </header>
  );
}

export function Failure({ message, retry }: { message: string; retry: () => void }) {
  return (
    <div className="notice" role="alert">
      <Icon name="error" className="notice-icon" />
      <p>{message}</p>
      <button type="button" className="pill-btn secondary" onClick={retry}>Try again</button>
    </div>
  );
}

export const Skeleton = ({ rows = 4, label }: { rows?: number; label: string }) => (
  <div className="skeleton" role="status">
    <span className="sr">{label}</span>
    {Array.from({ length: rows }, (_, i) => <i key={i} />)}
  </div>
);

const kind = (symbol: string) =>
  symbol === 'W' ? 'wicket' : symbol === '4' ? 'four' : symbol === '6' ? 'six' : /[a-z]/.test(symbol) ? 'extra' : symbol === '•' ? 'dot' : 'run';

const spoken = (symbol: string) => {
  const extra = /^(\d+)(wd|nb|b|lb)$/.exec(symbol);
  if (extra) return `${{ wd: 'wide', nb: 'no-ball', b: 'bye', lb: 'leg bye' }[extra[2]]}, ${extra[1]}`;
  return symbol === 'W' ? 'wicket' : symbol === '•' ? 'no run' : symbol;
};

export const Mark = ({ symbol, size = 'md' }: { symbol: string; size?: 'sm' | 'md' }) => (
  <span className={`mark mark-${size} ${kind(symbol)}`}>
    <span aria-hidden="true">{symbol}</span>
    <span className="sr">{spoken(symbol)}</span>
  </span>
);
