// presence.js – tells the server that this City tab is on screen (heartbeat), so the native app Agentic Notch (server/notch.js) knows
// when to show agent cards itself. POST /api/presence { visible, focus, tab }: while the tab is visible every 5 s (the server keeps 8 s),
// at once on visibilitychange / focus / blur, and visible:false on hide and on page close (sendBeacon). Works with the locked card too
// (the route is an exception to the city lock). DOM events only, no work in the render loop. Top level: declarations only.
const P = { id: Math.random().toString(36).slice(2, 10), timer: 0 };
const visible = () => document.visibilityState === 'visible';
const payload = (v) => JSON.stringify({ visible: v, focus: document.hasFocus(), tab: P.id });
function send(v) { fetch('/api/presence', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: payload(v), keepalive: true }).catch(() => {}); }
function sync() {
  clearInterval(P.timer); P.timer = 0;
  if (visible()) { send(true); P.timer = setInterval(() => { if (visible()) send(true); }, 5000); } else send(false);
}
export function initPresence() {
  sync();
  document.addEventListener('visibilitychange', sync);
  addEventListener('focus', () => visible() && send(true)); addEventListener('blur', () => visible() && send(true)); // focus is only informative, visibility decides
  addEventListener('pagehide', () => { try { navigator.sendBeacon('/api/presence', new Blob([payload(false)], { type: 'application/json' })); } catch {} });
}
