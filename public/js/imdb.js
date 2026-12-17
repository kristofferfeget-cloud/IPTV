// IMDb topp 250: finner filmene og seriene på listene i leverandørens katalog.
// Leverandørene skriver navnene på mange måter («EN - The Godfather (1972)», «4K-NF - The Dark Knight»,
// «|NO| Schindler's List 1993», «Gudfaren del II»), så navnet renskes og sammenlignes med tittel, originaltittel
// og norsk tittel, og året må stemme (±1). Arbeidet deles opp så TV-en ikke fryser, og svaret huskes til neste gang.
import { api } from './api.js';
import { norm } from './util.js';
import { store } from './store.js';

let listPromise = null;
let list = null;
const results = { movies: null, series: null };   // { src, map: Map(id → oppføring) }
const pending = {};

export function imdbList() {
  if (list && list.movies.length) return Promise.resolve(list);
  if (!listPromise) {
    listPromise = api.imdbTop().then((l) => {
      list = l;
      // listen lages fortsatt på serveren: prøv igjen senere
      if (!l.movies.length) setTimeout(() => { listPromise = null; }, 60_000);
      return l;
    }).catch((err) => { listPromise = null; throw err; });
  }
  return listPromise;
}

// ---------- navn ----------
const PREFIX = /^\s*(?:\|[^|]{1,14}\||\[[^\]]{1,16}\]|[A-Z0-9+]{2,6}(?:[-_][A-Z0-9+]{2,6})*(?:\s+[-:|•»]|[:|•»]))\s+/;
const TAGS = /(^|\s)(4k|uhd|fhd|hd|sd|hdr10\+?|hdr|dv|hevc|x26[45]|h\.?26[45]|multi[\s-]?subs?|multi|subs?|dubbed|dub|norsk tale|nordic|extended(?: edition| cut)?|remastered|unrated|director'?s cut|imax|theatrical|vostfr)(?=\s|$)/gi;
const key = (s) => norm(s).replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim().replace(/^(the|a|an) /, '');

function variants(name) {
  const raw = String(name || '');
  let stripped = raw;
  for (let i = 0; i < 3; i++) { const m = stripped.match(PREFIX); if (!m) break; stripped = stripped.slice(m[0].length); }
  const out = [];
  for (const s0 of stripped !== raw ? [stripped, raw] : [raw]) {
    let s = s0, y = 0;
    const py = s.match(/\((19\d\d|20\d\d)\)/);
    if (py) { y = Number(py[1]); s = s.replace(py[0], ' '); }
    s = s.replace(/\[[^\]]*\]|\([^)]*\)|\{[^}]*\}/g, ' ').replace(TAGS, ' ').replace(/\s+/g, ' ').trim().replace(/[\s\-–:|]+$/, '');
    if (s) out.push({ k: key(s), y });
    if (!y) {
      // år til slutt uten parentes («Schindler's List 1993»), men ikke «Blade Runner 2049» alene
      const ty = s.match(/^(.+?)[\s\-–]+((?:19|20)\d\d)$/);
      if (ty) out.push({ k: key(ty[1]), y: Number(ty[2]) });
    }
  }
  return out;
}

function indexOf(top) {
  const idx = new Map();
  for (const e of top) {
    const names = [e.t, e.ot, ...(e.aka || [])].filter(Boolean);
    for (const k of new Set(names.map(key))) {
      if (!k) continue;
      if (!idx.has(k)) idx.set(k, []);
      idx.get(k).push(e);
    }
  }
  return idx;
}

function matchOne(idx, name) {
  for (const v of variants(name)) {
    const hits = idx.get(v.k);
    if (!hits) continue;
    if (v.y) { const e = hits.find((x) => !x.y || Math.abs(x.y - v.y) <= 1); if (e) return e; continue; }
    if (hits.length === 1) return hits[0];
  }
  return null;
}

// ---------- katalogen ----------
const cacheKey = (kind) => `kjtv:imdb:${kind}:${store.group}`;
function fromCache(kind, items, l) {
  try {
    const c = JSON.parse(localStorage.getItem(cacheKey(kind)) || 'null');
    if (!c || c.at !== l.at || c.n !== items.length || c.f !== (items[0]?.id || '')) return null;
    const byN = new Map((kind === 'movies' ? l.movies : l.series).map((e) => [e.n, e]));
    return new Map(c.m.map(([id, n]) => [id, byN.get(n)]).filter(([, e]) => e));
  } catch { return null; }
}
function toCache(kind, items, l, map) {
  try { localStorage.setItem(cacheKey(kind), JSON.stringify({ at: l.at, n: items.length, f: items[0]?.id || '', m: [...map].map(([id, e]) => [id, e.n]) })); } catch { /* fullt eller av */ }
}

const tick = () => new Promise((r) => setTimeout(r, 0));

// Map(katalog-id → IMDb-oppføring) for filmer eller serier. null hvis listen ikke er klar ennå.
export async function imdbMatches(kind, items) {
  const r = results[kind];
  if (r && r.src === items) return r.map;
  if (pending[kind]?.src === items) return pending[kind].p;
  const p = (async () => {
    const l = await imdbList();
    const top = kind === 'movies' ? l.movies : l.series;
    if (!top.length) return null;
    let map = fromCache(kind, items, l);
    if (!map) {
      const idx = indexOf(top);
      map = new Map();
      for (let i = 0; i < items.length; i += 800) {
        const end = Math.min(items.length, i + 800);
        for (let j = i; j < end; j++) { const e = matchOne(idx, items[j].name); if (e) map.set(items[j].id, e); }
        await tick(); // la skjermen puste mellom hver bit
      }
      toCache(kind, items, l, map);
    }
    results[kind] = { src: items, map };
    return map;
  })();
  pending[kind] = { src: items, p };
  try { return await p; } finally { if (pending[kind]?.p === p) delete pending[kind]; }
}

// allerede funnet (uten å vente): til filmvinduet og seriesiden
export function imdbOf(kind, id) { return results[kind]?.map.get(id) || null; }
export const imdbReady = (kind, items) => results[kind]?.src === items;
