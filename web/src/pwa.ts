/** Registers the service worker that caches the scorecard and shows wicket notifications. */
export function registerPwa() {
  if (!('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js').catch((err) => console.warn('[pwa]', err));
  });
}

const MODE = 'krikbuzz.push.mode';

function urlBase64ToUint8Array(base64: string) {
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = atob(padded.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

async function showAlert(title: string, body: string, tag: string, url: string) {
  const options = { body, tag, renotify: true, icon: '/icon-192.png', badge: '/icon-192.png', data: { url } };
  try {
    const reg = await navigator.serviceWorker.ready;
    await reg.showNotification(title, options);
  } catch {
    try { new Notification(title, { body, tag }); } catch { /* OS blocked the banner */ }
  }
}

export async function enableWicketPush(matchId: string) {
  if (!('serviceWorker' in navigator) || !('Notification' in window)) {
    throw new Error('This browser cannot show notifications.');
  }
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new Error('Notifications are blocked. Allow them in the browser settings.');
  if ('PushManager' in window) {
    try {
      const reg = await navigator.serviceWorker.ready;
      const { key } = await fetch('/api/push/key').then((r) => r.json()) as { key: string };
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(key) });
      const json = sub.toJSON();
      const res = await fetch('/api/push/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ matchId, endpoint: json.endpoint, keys: json.keys }),
      });
      if (!res.ok) throw new Error('Could not save the wicket alert.');
      localStorage.setItem('krikbuzz.push', matchId);
      localStorage.setItem(MODE, 'push');
    } catch {
      localStorage.setItem('krikbuzz.push', matchId);
      localStorage.setItem(MODE, 'local');
    }
  } else {
    localStorage.setItem('krikbuzz.push', matchId);
    localStorage.setItem(MODE, 'local');
  }
  const url = matchId === 'demo' ? '/' : `/match/${matchId}`;
  await showAlert('Wicket alerts on', 'The next wicket in this match will show here and on the page.', `wicket-on-${matchId}`, url);
}

export async function disableWicketPush() {
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = 'PushManager' in window ? await reg.pushManager.getSubscription() : null;
    if (sub) {
      await fetch('/api/push/unsubscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ endpoint: sub.endpoint }),
      }).catch(() => {});
      await sub.unsubscribe();
    }
  } catch { /* already gone */ }
  localStorage.removeItem('krikbuzz.push');
  localStorage.removeItem(MODE);
}

export function wicketPushOn(matchId: string) {
  try { return localStorage.getItem('krikbuzz.push') === matchId; } catch { return false; }
}

/** Raises the wicket alert on this page. Server push covers a closed tab. */
export async function announceLocalWicket(matchId: string, ball: {
  seq: number;
  wicket: { playerOut: string; howOut: string } | null;
  battingTeam: string;
  score: { runs: number; wickets: number };
  label: string;
}) {
  if (!ball.wicket || !wicketPushOn(matchId)) return;
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  // Background tabs still get the system toast; the page toast covers the open match.
  const title = `Wicket · ${ball.battingTeam} ${ball.score.runs}/${ball.score.wickets}`;
  const body = `${ball.wicket.playerOut} ${ball.wicket.howOut}. ${ball.label} ov.`;
  const url = matchId === 'demo' ? '/' : `/match/${matchId}`;
  await showAlert(title, body, `wicket-${matchId}-${ball.seq}`, url);
}
