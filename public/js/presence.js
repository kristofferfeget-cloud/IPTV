// Forteller serveren hva denne skjermen spiller, så det vises på adminsiden.
// Sender aldri passord: bare brukernavnet på linjen, tittel, avspillingsmåte og feilmelding.
import { api } from './api.js';
import { store } from './store.js';

const LINE_RE = [
  /\/(?:live|movie|series|timeshift)\/([^/]+)\/[^/]+\//, // Xtream: /live/bruker/passord/123.ts
  /^https?:\/\/[^/]+\/([^/]+)\/[^/]+\/\d+(?:\.\w+)?(?:\?|$)/, // M3U fra Xtream: /bruker/passord/123
];

export function startPresence(app) {
  const p = app.player;
  if (!p) return;
  let id = store.device.id;
  if (!id) {
    id = (crypto.randomUUID?.() || `${Date.now()}-${Math.random()}`).replace(/[^\w-]/g, '').slice(0, 36);
    store.setDevice('id', id);
  }
  let last = '';

  const snapshot = () => {
    if (!p.item) return { device: id, state: 'stopped' };
    const a = p.attempt || (p.attempts && p.attempts[Math.max(0, p.idx)]) || null;
    const url = a?.url || '';
    let line = '';
    for (const re of LINE_RE) { const m = url.match(re); if (m) { try { line = decodeURIComponent(m[1]); } catch { line = m[1]; } break; } }
    let host = '';
    try { host = new URL(url).host; } catch { /* ikke en adresse */ }
    const cls = p.el.classList;
    const state = cls.contains('is-error') ? 'error' : cls.contains('is-loading') ? 'loading' : p.video.paused ? 'paused' : 'playing';
    const engine = a?.engine === 'mpegts' ? 'MPEG-TS' : a?.engine === 'hls' ? 'HLS' : a ? 'nettleseren' : '';
    const mode = a ? `${a.transcode ? 'Kompatibilitet via server' : a.direct ? 'Direkte' : 'Via server'}${engine ? `, ${engine}` : ''}` : '';
    return {
      device: id,
      kind: app.playing?.kind || (p.item.live ? 'live' : 'vod'),
      title: p.item.title || '',
      sub: p.r?.sub?.textContent || '',
      host,
      line,
      lineLabel: a?.line || '',
      mode,
      state,
      error: state === 'error' ? [p.lastReason, p.lastHint].filter(Boolean).join('. ') : '',
    };
  };

  const send = (force = false) => {
    const s = snapshot();
    const k = JSON.stringify(s);
    if (!force && k === last) return;
    if (s.state === 'stopped' && (last === '' || JSON.parse(last).state === 'stopped')) { last = k; return; }
    last = k;
    api.now(s);
  };
  const soon = () => setTimeout(() => send(), 400);

  for (const ev of ['playing', 'failed', 'stopped', 'close']) p.addEventListener(ev, soon);
  p.video.addEventListener('pause', soon);
  p.video.addEventListener('play', soon);
  app.on('playing', soon);
  // hold økten i live mens noe spiller
  setInterval(() => { if (p.item) send(true); }, 30_000);
  addEventListener('pagehide', () => {
    if (!p.item) return;
    try {
      fetch('/api/me/now', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ device: id, state: 'stopped' }) });
    } catch { /* ingenting */ }
  });
}
