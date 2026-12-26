import { createContext, useCallback, useContext, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { api, token, type User } from './api.ts';
import { Icon } from './ui.tsx';

interface Session { user: User | null; openLogin: () => void; logout: () => void }
const Context = createContext<Session>(null!);
export const useSession = () => useContext(Context);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [mode, setMode] = useState<'login' | 'signup'>('signup');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    if (token.get()) api<{ user: User }>('/auth/me').then((r) => setUser(r.user)).catch(() => {});
    const ended = () => setUser(null);
    window.addEventListener('session-ended', ended);
    return () => window.removeEventListener('session-ended', ended);
  }, []);

  const openLogin = useCallback(() => { setError(''); dialog.current?.showModal(); }, []);
  const logout = useCallback(() => { token.set(null); setUser(null); }, []);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const result = await api<{ token: string; user: User }>(`/auth/${mode}`, Object.fromEntries(new FormData(e.currentTarget)));
      token.set(result.token);
      setUser(result.user);
      dialog.current?.close();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const joining = mode === 'signup';
  return (
    <Context.Provider value={{ user, openLogin, logout }}>
      {children}
      <dialog ref={dialog} className="auth" aria-labelledby="auth-title" onClick={(e) => e.target === e.currentTarget && dialog.current?.close()}>
        <form onSubmit={submit}>
          <div className="auth-head">
            <div className="brand-mark"><Icon name="sports_cricket" /></div>
            <div>
              <h2 id="auth-title">{joining ? 'Join Krikbuzz Live' : 'Welcome back'}</h2>
              <p className="muted">Predict overs, climb the leaderboard and chat live.</p>
            </div>
          </div>
          {joining && (
            <label>
              <span>Display name</span>
              <input name="name" autoComplete="nickname" maxLength={40} placeholder="e.g. Aarav M." required />
            </label>
          )}
          <label>
            <span>Email</span>
            <input name="email" type="email" autoComplete="email" placeholder="you@example.com" required />
          </label>
          <label>
            <span>Password</span>
            <input
              name="password"
              type="password"
              minLength={joining ? 8 : 1}
              required
              placeholder={joining ? 'At least 8 characters' : 'Your password'}
              autoComplete={joining ? 'new-password' : 'current-password'}
              aria-describedby={joining ? 'pw-hint' : undefined}
            />
            {joining && <span id="pw-hint" className="hint">Minimum 8 characters · Fan role assigned automatically</span>}
          </label>
          {error && (
            <div className="alert-banner" role="alert">
              <Icon name="error" />
              <span>{error}</span>
            </div>
          )}
          <button className="pill-btn primary wide" disabled={busy}>
            {busy ? 'One moment…' : joining ? 'Create fan account' : 'Sign in'}
          </button>
          <div className="auth-foot">
            <button type="button" className="link" onClick={() => { setMode(joining ? 'login' : 'signup'); setError(''); }}>
              {joining ? 'Already have an account? Sign in' : 'New here? Create an account'}
            </button>
            <button type="button" className="link" onClick={() => dialog.current?.close()}>Cancel</button>
          </div>
        </form>
      </dialog>
    </Context.Provider>
  );
}
