// Lagslogoer og lagsfarger til kampkortene.
// Logoene hentes via vår egen server (/crest/…), så fargene kan leses ut av bildet når klubbfargene mangler eller er svart/hvitt.
import { api } from './api.js';
import { esc, norm } from './util.js';

const info = new Map();      // `${sport}|${navn}` → { logo, c, a } | null
const pending = new Map();
const derived = new Map();   // logo → { p: [r,g,b], s: [r,g,b] | null } | 'loading'
const listeners = new Set();
let timer = 0;
let notifyTimer = 0;

// ---------- hvilken idrett (logoregisteret har bare fotball; andre idretter får skjold med forbokstaver) ----------
export function sportOf(prog, comp = '') {
  const t = `${prog?.cat || ''} ${comp} ${prog?.t || ''}`;
  if (/håndball|handball|volleyball|bandy|rugby|cricket|futsal|innebandy|floorball/i.test(t)) return 'x';
  if (/ishockey|hockey|\bnhl\b|\bshl\b|\bkhl\b|fjordkraft/i.test(t)) return 'hockey';
  if (/basket|\bnba\b|euroleague/i.test(t)) return 'basketball';
  if (/\bnfl\b|amerikansk fotball|american football|super bowl/i.test(t)) return 'football';
  if (/fotball|football|soccer|premier|champions|europa|conference|liga|serie a|bundesliga|eliteserien|obos|allsvenskan|eredivisie|ligue|\bcup\b|cupen|\bvm\b|\bem\b|euro|nations|landskamp|privatlandskamp/i.test(t)) return 'soccer';
  return '';
}

const keyOf = (name, sport) => `${sport}|${name}`;

export function onCrests(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function notify() {
  clearTimeout(notifyTimer);
  notifyTimer = setTimeout(() => listeners.forEach((fn) => { try { fn(); } catch { /* visningen er borte */ } }), 40);
}

export function want(name, sport, comp) {
  if (!name || (sport && sport !== 'soccer')) return;
  const k = keyOf(name, sport);
  if (info.has(k) || pending.has(k)) return;
  pending.set(k, { name, sport, comp });
  clearTimeout(timer);
  timer = setTimeout(flush, 30);
}

async function flush() {
  const batch = [...pending.values()];
  pending.clear();
  const groups = new Map();
  for (const b of batch) {
    const g = `${b.sport}|${b.comp}`;
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(b);
  }
  for (const list of groups.values()) {
    for (let i = 0; i < list.length; i += 30) {
      const part = list.slice(i, i + 30);
      try {
        const r = await api.crests(part.map((b) => b.name), part[0].sport, part[0].comp);
        if (!r.ready) { setTimeout(() => { part.forEach((b) => want(b.name, b.sport, b.comp)); }, 20_000); continue; }
        for (const b of part) {
          const t = r.teams?.[b.name] || null;
          info.set(keyOf(b.name, b.sport), t && t.logo ? t : null);
          if (t?.logo) derive(t.logo);
        }
      } catch { /* prøver igjen neste gang kortene tegnes */ }
    }
  }
  notify();
}

// ---------- farger ----------
const hexRgb = (h) => (/^[0-9a-f]{6}$/i.test(h || '') ? [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) : null);
function hsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2;
  if (mx === mn) return [0, 0, l];
  const d = mx - mn;
  const s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
  const h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}
function rgbOf([h, s, l]) {
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0), f(8), f(4)].map((v) => Math.round(v * 255));
}
const usable = (rgb) => { if (!rgb) return false; const [, s, l] = hsl(rgb); return s >= 0.22 && l >= 0.1 && l <= 0.86; };
// gjør fargen lys og mettet nok til å lyse mot den mørke bakgrunnen
function accent(rgb) {
  const [h, s, l] = hsl(rgb);
  return rgbOf([h, Math.max(s, 0.5), Math.min(0.66, Math.max(0.46, l))]);
}
function close(a, b) {
  const [h1, s1, l1] = hsl(a), [h2, s2, l2] = hsl(b);
  const dh = Math.min(Math.abs(h1 - h2), 360 - Math.abs(h1 - h2));
  if (s1 < 0.2 || s2 < 0.2) return Math.abs(l1 - l2) < 0.25 && s1 < 0.2 && s2 < 0.2;
  return dh < 26 && Math.abs(l1 - l2) < 0.3;
}
function hashRgb(name) {
  let h = 7;
  for (const c of norm(name)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return rgbOf([h % 360, 0.6, 0.56]);
}

// les de to vanligste fargene ut av logoen
function derive(logo) {
  if (derived.has(logo)) return;
  derived.set(logo, 'loading');
  const img = new Image();
  img.onload = () => {
    try {
      const N = 40;
      const cv = document.createElement('canvas');
      cv.width = N; cv.height = N;
      const cx = cv.getContext('2d');
      cx.drawImage(img, 0, 0, N, N);
      const px = cx.getImageData(0, 0, N, N).data;
      const buckets = new Map();
      for (let i = 0; i < px.length; i += 4) {
        if (px[i + 3] < 200) continue;
        const rgb = [px[i], px[i + 1], px[i + 2]];
        const [h, s, l] = hsl(rgb);
        if (s < 0.25 || l < 0.12 || l > 0.88) continue;
        const k = Math.round(h / 24) % 15;
        const b = buckets.get(k) || { n: 0, r: 0, g: 0, b: 0 };
        b.n++; b.r += rgb[0]; b.g += rgb[1]; b.b += rgb[2];
        buckets.set(k, b);
      }
      const top = [...buckets.values()].filter((b) => b.n >= 12).sort((a, b) => b.n - a.n).map((b) => [b.r / b.n, b.g / b.n, b.b / b.n].map(Math.round));
      derived.set(logo, { p: top[0] || null, s: top.find((c) => top[0] && !close(c, top[0])) || null });
    } catch { derived.set(logo, { p: null, s: null }); }
    notify();
  };
  img.onerror = () => { derived.set(logo, { p: null, s: null }); };
  img.src = logo;
}

function colorsOf(name, sport) {
  const t = info.get(keyOf(name, sport));
  const d = t && derived.get(t.logo);
  const dd = d && d !== 'loading' ? d : null;
  const list = [hexRgb(t?.c), dd?.p, hexRgb(t?.a), dd?.s].filter(usable);
  list.real = list.length > 0;
  if (!list.length) list.push(hashRgb(name));
  return list;
}

// hjemmelaget får sin farge; bortelaget bytter til reservefargen hvis de er for like (som draktene)
export function matchColors(home, away, sport) {
  const h = colorsOf(home, sport)[0];
  const aw = colorsOf(away, sport);
  const a = aw.find((c) => !close(c, h));
  if (a) return { h: accent(h).join(','), a: accent(a).join(',') };
  // like farger og ingen reservefarge: et ekte lag får «hvit bortedrakt», et ukjent lag en annen farge
  if (aw.real) return { h: accent(h).join(','), a: '226,218,200' };
  return { h: accent(h).join(','), a: accent(rgbOf([(hsl(h)[0] + 140) % 360, 0.6, 0.56])).join(',') };
}

// ---------- markup ----------
const STOPW = /^(fc|afc|cf|sc|ac|as|fk|sk|if|bk|il|the|de|club)$/i;
export function initials(name) {
  const w = String(name || '').replace(/[^\p{L}\p{N} ]+/gu, ' ').split(/\s+/).filter((x) => x && !STOPW.test(x));
  if (!w.length) return '?';
  if (w.length === 1) return w[0].slice(0, 3).toUpperCase();
  return w.slice(0, 3).map((x) => x[0]).join('').toUpperCase();
}

export function crestHtml(name, sport, cls = '') {
  const t = info.get(keyOf(name, sport));
  const attrs = `data-team="${esc(name)}" data-sport="${esc(sport)}"`;
  if (t?.logo) return `<span class="crest ${cls}" ${attrs}><img src="${esc(t.logo)}" alt="" draggable="false"></span>`;
  const [r, g, b] = accent(hashRgb(name));
  return `<span class="crest crest-mono ${cls}" ${attrs} style="--mono:${r},${g},${b}"><b>${esc(initials(name))}</b></span>`;
}
// vannmerket bak kortet (bare når logoen finnes)
export function markHtml(name, sport, side) {
  const t = info.get(keyOf(name, sport));
  return `<span class="mx-wm mx-wm-${side}" data-wm="${esc(name)}" data-sport="${esc(sport)}">${t?.logo ? `<img src="${esc(t.logo)}" alt="">` : ''}</span>`;
}

// ber om logoer for alt i et område, og fyller inn det som er kommet siden kortene ble tegnet
export function hydrate(root) {
  if (!root) return;
  root.querySelectorAll('[data-team]').forEach((el) => {
    const card = el.closest('[data-comp]');
    want(el.dataset.team, el.dataset.sport, card ? card.dataset.comp : '');
  });
  patch(root);
}

export function patch(root) {
  if (!root) return;
  root.querySelectorAll('.crest-mono[data-team]').forEach((el) => {
    const t = info.get(keyOf(el.dataset.team, el.dataset.sport));
    if (!t?.logo) return;
    el.classList.remove('crest-mono');
    el.classList.add('crest-in');
    el.removeAttribute('style');
    el.innerHTML = `<img src="${esc(t.logo)}" alt="" draggable="false">`;
  });
  root.querySelectorAll('[data-wm]').forEach((el) => {
    if (el.firstChild) return;
    const t = info.get(keyOf(el.dataset.wm, el.dataset.sport));
    if (t?.logo) { el.innerHTML = `<img src="${esc(t.logo)}" alt="">`; el.classList.add('crest-in'); }
  });
  root.querySelectorAll('[data-mx]').forEach((el) => {
    const { h, a } = matchColors(el.dataset.home, el.dataset.away, el.dataset.sport);
    el.style.setProperty('--h', h);
    el.style.setProperty('--a', a);
  });
}
