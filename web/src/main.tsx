import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/barlow/latin-400.css';
import '@fontsource/barlow/latin-600.css';
import '@fontsource/barlow-condensed/latin-600.css';
import '@fontsource/barlow-condensed/latin-700.css';
import './styles.css';
import { Home } from './Home.tsx';
import { MatchPage } from './MatchPage.tsx';
import { registerPwa } from './pwa.ts';
import { SessionProvider } from './session.tsx';

registerPwa();

function App() {
  const [path, setPath] = useState(location.pathname);
  useEffect(() => {
    const update = () => setPath(location.pathname);
    window.addEventListener('popstate', update);
    return () => window.removeEventListener('popstate', update);
  }, []);
  const go = (to: string) => {
    if (to === location.pathname) return;
    history.pushState(null, '', to);
    setPath(to);
    window.scrollTo(0, 0);
  };
  if (path === '/matches') return <Home go={go} />;
  const matchId = /^\/match\/([^/]+)\/?$/.exec(path)?.[1];
  const id = matchId ? decodeURIComponent(matchId) : 'demo';
  return <MatchPage key={id} id={id} go={go} />;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode><SessionProvider><App /></SessionProvider></StrictMode>,
);
