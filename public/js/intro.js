// «Hopp over intro» i serier.
// Spilleren lytter på lyden de første 10 minuttene av en episode og lager et fingeravtrykk
// (én 32-bits verdi per 0,1 s). Serveren finner introen ved å sammenligne episoder i samme
// sesong. Når én intro er kjent, kjenner spilleren den igjen i nye episoder mens de spilles.
import { api } from './api.js';
import { store } from './store.js';
import { icon } from './util.js';

const SLOTS = 6000;       // 10 minutter
const HAM = 9;
const WIN = 60;           // 6 sekunder for å kjenne igjen introen underveis
const POP = new Uint8Array(65536);
for (let i = 1; i < 65536; i++) POP[i] = POP[i >> 1] + (i & 1);
const ham = (a, b) => { const x = (a ^ b) >>> 0; return POP[x & 0xffff] + POP[x >>> 16]; };

export function setupIntro(app) {
  const p = app.player;
  const v = p.video;
  const btn = document.createElement('button');
  btn.className = 'btn p-skip';
  btn.hidden = true;
  btn.innerHTML = `${icon('next')}<span>Hopp over intro</span>`;
  p.el.append(btn);

  // ---------- lyd ----------
  let ctx = null, analyser = null, stream = null, trackId = null, srcNode = null, bins = null, bands = null;
  const canCapture = () => !!v.captureStream && !/Firefox\//.test(navigator.userAgent) && !!(window.AudioContext || window.webkitAudioContext);
  const getCtx = () => {
    if (!ctx && canCapture()) {
      const AC = window.AudioContext || window.webkitAudioContext;
      ctx = new AC();
      analyser = ctx.createAnalyser();
      analyser.fftSize = 4096;
      analyser.smoothingTimeConstant = 0.5;
      const mute = ctx.createGain(); // holder analysen i gang uten å spille noe ekstra
      mute.gain.value = 0;
      analyser.connect(mute);
      mute.connect(ctx.destination);
      bins = new Float32Array(analyser.frequencyBinCount);
      const binHz = ctx.sampleRate / analyser.fftSize;
      bands = Array.from({ length: 34 }, (_, k) => Math.round((300 * (5000 / 300) ** (k / 33)) / binHz));
    }
    return ctx;
  };
  // nettlesere krever et klikk/tastetrykk før lyd kan analyseres
  const unlock = () => { const c = getCtx(); if (c && c.state === 'suspended') c.resume().catch(() => {}); };
  document.addEventListener('pointerdown', unlock, true);
  document.addEventListener('keydown', unlock, true);

  const hookAudio = () => {
    const c = getCtx();
    if (!c || c.state !== 'running') return false;
    try {
      if (!stream) stream = v.captureStream();
      const t = stream.getAudioTracks()[0];
      if (!t) return false;
      if (t.id !== trackId) {
        try { srcNode?.disconnect(); } catch { /* ok */ }
        srcNode = c.createMediaStreamSource(new MediaStream([t]));
        srcNode.connect(analyser);
        trackId = t.id;
      }
      return true;
    } catch { return false; }
  };

  // én verdi per 0,1 s: formen på spekteret (uten helning) + endring siden forrige øyeblikk
  let hist = [];
  const frameHash = () => {
    analyser.getFloatFrequencyData(bins);
    const E = new Float32Array(33);
    let max = -200;
    for (let k = 0; k < 33; k++) {
      let s = 0, n = 0;
      for (let i = bands[k]; i < Math.max(bands[k] + 1, bands[k + 1]); i++) { s += isFinite(bins[i]) ? bins[i] : -140; n++; }
      E[k] = s / n;
      if (E[k] > max) max = E[k];
    }
    if (max < -85) { hist = []; return null; } // stille
    // fjern helningen (tale og musikk faller mot de lyse tonene) med en rett linje
    let sx = 0, sy = 0, sxy = 0, sxx = 0;
    for (let k = 0; k < 33; k++) { sx += k; sy += E[k]; sxy += k * E[k]; sxx += k * k; }
    const slope = (33 * sxy - sx * sy) / (33 * sxx - sx * sx), icpt = (sy - slope * sx) / 33;
    const R = E.map((e, k) => e - (slope * k + icpt));
    let rv = 0;
    for (let k = 0; k < 33; k++) rv += R[k] * R[k];
    // nesten flatt spekter (sus, støy, romklang) sier ingenting om hva lyden er: hopp over
    if (Math.sqrt(rv / 33) < 3) { hist = []; return null; }
    let h = 0;
    for (let k = 0; k < 24; k++) if (R[k + 1] > R[k]) h |= 1 << k;
    // 8 grove bånd: sterkere eller svakere enn for 0,2 s siden
    const coarse = Array.from({ length: 8 }, (_, j) => { let s = 0; for (let k = j * 4; k < j * 4 + 4; k++) s += E[k]; return s / 4; });
    const prev = hist.length >= 2 ? hist[hist.length - 2] : null;
    if (prev) for (let j = 0; j < 8; j++) if (coarse[j] > prev[j]) h |= 1 << (24 + j);
    hist.push(coarse);
    if (hist.length > 3) hist.shift();
    return h >>> 0;
  };

  // ---------- tilstand per episode ----------
  let cur = null; // { key, g, s, season, ep, intro, ref, need, frames, sent, recent, lastSlot, skipped, found }
  const reset = () => {
    const sending = flush();
    cur = null;
    showBtn(false);
    return sending;
  };

  const flush = () => {
    if (!cur || !cur.need || cur.sent) return null;
    const n = cur.frames.reduce((a, x) => a + (x != null ? 1 : 0), 0);
    if (n < 300) return null;
    cur.sent = true;
    const c = cur;
    return api.introSend({ g: c.g, s: c.s, season: c.season, ep: c.ep, fp: c.frames }).then((r) => {
      if (cur === c && r?.intro && !c.intro) c.intro = r.intro;
    }).catch(() => {});
  };

  app.on('playing', async () => {
    const pl = app.playing;
    if (cur && pl?.id === cur.ep) return;
    const sending = reset();
    if (pl?.kind !== 'episode') return;
    // forrige episodes fingeravtrykk kan gi introen for denne: vent litt på det
    if (sending) await Promise.race([sending, new Promise((r) => setTimeout(r, 4000))]);
    if (app.playing?.id !== pl.id) return;
    const c = { g: store.group, s: String(pl.show.id), season: String(pl.item.season ?? ''), ep: String(pl.id), intro: null, ref: null, need: false, frames: [], sent: false, recent: [], lastSlot: -1, skipped: false, found: false };
    cur = c;
    try {
      const r = await api.introGet(c.g, c.s, c.season, c.ep);
      if (cur !== c) return;
      c.intro = r.intro || null;
      c.ref = Array.isArray(r.ref) && r.ref.length >= WIN + 10 ? r.ref.map((x) => x >>> 0) : null;
      c.need = !!r.need && canCapture();
    } catch { /* uten intro denne gangen */ }
  });
  p.addEventListener('stopped', reset);
  addEventListener('pagehide', flush);

  // ---------- lytting (hvert 0,1 s mens det spilles) ----------
  setInterval(() => {
    const c = cur;
    if (!c || (!c.need && !(c.ref && !c.intro)) || v.paused || v.seeking || v.playbackRate !== 1) return;
    const t = v.currentTime;
    if (!(t >= 0) || t >= SLOTS / 10) { if (c.need && t >= SLOTS / 10) flush(); return; }
    if (!hookAudio()) return;
    const slot = Math.round(t * 10);
    if (slot === c.lastSlot) return;
    const h = frameHash();
    if (c.need) c.frames[slot] = h;
    // kjenn igjen introen underveis
    if (c.ref && !c.intro) {
      if (slot !== c.lastSlot + 1) c.recent = [];
      c.recent.push(h);
      if (c.recent.length > WIN) c.recent.shift();
      if (c.recent.length === WIN && slot % 2 === 0) matchLive(c, slot);
    }
    c.lastSlot = slot;
  }, 100);

  function matchLive(c, slot) {
    const ref = c.ref, rec = c.recent;
    let nn = 0;
    for (const x of rec) if (x != null) nn++;
    if (nn < WIN * 0.8) return; // for lite lyd med innhold i vinduet
    const counts = new Int16Array(ref.length - WIN + 1);
    let bestR = -1, bestN = 0;
    for (let r = 0; r + WIN <= ref.length; r++) {
      let n = 0;
      for (let k = 0; k < WIN; k++) { const x = rec[k]; if (x != null && ham(x, ref[r + k]) <= HAM) n++; }
      counts[r] = n;
      if (n > bestN) { bestN = n; bestR = r; }
    }
    // tydelig best (musikk gjentar seg), og samme svar to ganger på rad
    let second = 0;
    for (let r = 0; r < counts.length; r++) if (Math.abs(r - bestR) > 15 && counts[r] > second) second = counts[r];
    if (bestN < nn * 0.6 || bestN - second < 6) { c.cand = null; return; }
    const start = (slot - WIN + 1 - bestR) / 10;
    if (c.cand == null || Math.abs(c.cand - start) > 0.3) { c.cand = start; return; }
    c.intro = { start: Math.max(0, start), end: start + ref.length / 10 };
    c.found = true;
    api.introSend({ g: c.g, s: c.s, season: c.season, ep: c.ep, found: c.intro }).catch(() => {});
  }

  // ---------- knappen ----------
  let shown = false;
  function showBtn(on) {
    if (on === shown) return;
    shown = on;
    btn.hidden = !on;
    p.el.classList.toggle('has-skip', on);
    if (on && document.documentElement.classList.contains('tv') && p.el.classList.contains('tvfull') && !p.el.contains(document.activeElement)) btn.focus();
    if (!on && document.activeElement === btn) btn.blur();
  }
  const skip = () => {
    if (!cur?.intro) return;
    cur.skipped = true;
    try { v.currentTime = cur.intro.end; } catch { /* ok */ }
    showBtn(false);
  };
  btn.addEventListener('click', (e) => { e.stopPropagation(); skip(); });

  v.addEventListener('timeupdate', () => {
    const c = cur;
    const it = c?.intro;
    if (!it || p.attempt?.transcode) { showBtn(false); return; }
    const t = v.currentTime;
    const inside = t >= it.start - 0.5 && t < it.end - 1.5;
    if (inside && !c.skipped && store.settings.autoSkipIntro) {
      skip();
      app.toast('Hoppet over introen');
      return;
    }
    if (!inside) c.skipped = false;
    showBtn(inside);
  });

  app.intro = { visible: () => shown, hide: () => showBtn(false) };
}
