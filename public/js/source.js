// Laster en spilleliste (Xtream Codes eller M3U) til ett felles format
import { api } from './api.js';
import { norm, directUrl } from './util.js';
import { store } from './store.js';

export function normalizeServer(raw) {
  let s = String(raw || '').trim();
  if (!s) return '';
  if (!/^https?:\/\//i.test(s)) s = `http://${s}`;
  try {
    const u = new URL(s);
    u.pathname = u.pathname.replace(/\/(player_api|get|xmltv)\.php$/i, '').replace(/\/+$/, '');
    u.search = '';
    u.hash = '';
    return u.href.replace(/\/+$/, '');
  } catch { return s; }
}

// http://host/get.php?username=a&password=b&type=m3u_plus → Xtream-innlogging
export function xtreamFromM3U(url) {
  try {
    const u = new URL(url.trim());
    const user = u.searchParams.get('username'), pass = u.searchParams.get('password');
    if (/\/get\.php$/i.test(u.pathname) && user && pass) return { server: `${u.protocol}//${u.host}`, username: user, password: pass };
  } catch { /* ikke en adresse */ }
  return null;
}

// Xtream-API hentes helst direkte av nettleseren, så leverandøren ser samme IP for
// innlogging og strøm (som med en TV-app). Serveren brukes hvis det ikke går.
let directApi = true;
export async function xtream(p, action, params) {
  if (directApi && store.settings.source !== 'server') {
    try {
      const u = new URL(`${directUrl(normalizeServer(p.server))}/player_api.php`);
      u.searchParams.set('username', p.username);
      u.searchParams.set('password', p.password);
      if (action) u.searchParams.set('action', action);
      for (const [k, v] of Object.entries(params || {})) u.searchParams.set(k, String(v));
      const r = await fetch(u, { credentials: 'omit', cache: 'no-store' });
      if (r.ok) {
        const text = await r.text();
        const t = text.trimStart();
        if (t.startsWith('{') || t.startsWith('[')) return JSON.parse(text);
      }
      if (!action) api.diag({ kind: 'api', test: 'direct-api', status: r.status });
    } catch (err) {
      directApi = false; // CORS eller blokkert: bruk serveren resten av økten
      if (!action) api.diag({ kind: 'api', test: 'direct-api', status: 'neterr', error: err.name });
    }
  }
  return api.xtream(p, action, params);
}

const STATUS = { Expired: 'utløpt', Banned: 'sperret', Disabled: 'deaktivert' };
const ext = (url) => (url.split('?')[0].match(/\.([a-z0-9]{2,5})$/i)?.[1] || '').toLowerCase();

// ---------- voksent innhold (XXX) ----------
// Skjules når innstillingen «Skjul voksent innhold» er på. Ser på kategorinavnet, leverandørens
// is_adult-merke og noen tydelige ord i selve navnet.
const ADULT_CAT = /(^|[^a-z0-9])(xxx|porno?|porn\w*|adults?|for\s+adults|voksen\w*|erotic\w*|erotik\w*|hentai|18\s*\+|\+\s*18)([^a-z0-9]|$)/i;
const NOT_ADULT = /adult\s*swim|young\s*adults?/i;
const ADULT_NAME = /(^|[^a-z0-9])(xxx|porn\w*|hentai|brazzers|dorcel|playboy\s*tv|hustler\s*tv|blue\s*hustler|penthouse\s*(tv|gold|passion|black)|redlight|private\s*tv|babestation|venus\s*tv)([^a-z0-9]|$)/i;
let hideAdult = true;
export const setHideAdult = (v) => { hideAdult = !!v; };
export function isAdult(name, catName, flag) {
  if (String(flag) === '1') return true;
  if (catName && ADULT_CAT.test(catName) && !NOT_ADULT.test(catName)) return true;
  return !!name && ADULT_NAME.test(name) && !NOT_ADULT.test(name);
}

export class Library {
  constructor(kind, profile) {
    this.kind = kind;
    this.profile = profile;
    this.channels = [];
    this.byId = new Map();
    this.liveCats = [];
    this.movies = null;
    this.movieCats = [];
    this.series = null;
    this.seriesCats = [];
    this.account = null;
    this.epgUrl = '';
  }

  setLive(cats, channels) {
    const catMap = new Map(cats.map((c) => [c.id, c]));
    if (hideAdult) channels = channels.filter((ch) => !isAdult(ch.name, catMap.get(ch.cat)?.name, ch.adult));
    const counts = new Map();
    channels.forEach((ch, i) => {
      if (!catMap.has(ch.cat)) {
        if (!catMap.has('_')) catMap.set('_', { id: '_', name: 'Uten kategori' });
        ch.cat = '_';
      }
      ch.catName = catMap.get(ch.cat).name;
      ch.nameN = norm(ch.name);
      ch.idx = i;
      counts.set(ch.cat, (counts.get(ch.cat) || 0) + 1);
      this.byId.set(ch.id, ch);
    });
    this.channels = channels;
    this.liveCats = [...catMap.values()].filter((c) => counts.get(c.id)).map((c) => ({ ...c, count: counts.get(c.id) }));
  }

  channelsIn(catId, favs = [], recents = []) {
    if (catId === 'all') return this.channels;
    if (catId === 'fav') return favs.map((id) => this.byId.get(id)).filter(Boolean);
    if (catId === 'recent') return recents.map((id) => this.byId.get(id)).filter(Boolean);
    return this.channels.filter((c) => c.cat === catId);
  }

  // kandidater for avspilling, i rekkefølge; spilleren prøver neste ved feil
  liveCandidates(ch, settings, profile = this.profile) {
    if (this.kind === 'xtream') {
      const p = profile;
      const base = normalizeServer(p.server);
      const allowed = this.account?.formats?.length ? this.account.formats : ['ts', 'm3u8'];
      let order = settings.format === 'hls' ? ['m3u8', 'ts'] : ['ts', 'm3u8'];
      order = order.filter((f) => allowed.includes(f));
      if (!order.length) order = ['ts'];
      return order.map((f) => ({
        url: `${base}/live/${encodeURIComponent(p.username)}/${encodeURIComponent(p.password)}/${ch.streamId}.${f}`,
        engine: f === 'm3u8' ? 'hls' : 'mpegts',
        live: true,
        label: f === 'm3u8' ? 'HLS' : 'MPEG-TS',
        line: profile === this.profile ? '' : profile.name,
      }));
    }
    return urlCandidates(ch.url, true, settings);
  }

  // ---------- filmer og serier ----------
  async loadMovies() {
    if (this.movies) return;
    if (this.kind !== 'xtream') return;
    const p = this.profile;
    const [cats, list] = await Promise.all([xtream(p, 'get_vod_categories'), xtream(p, 'get_vod_streams')]);
    const catMap = new Map((Array.isArray(cats) ? cats : []).map((c) => [String(c.category_id), String(c.category_name)]));
    const counts = new Map();
    this.movies = (Array.isArray(list) ? list : []).filter((m) => !hideAdult || !isAdult(m.name, catMap.get(String(m.category_id)), m.is_adult)).map((m) => {
      const cat = catMap.has(String(m.category_id)) ? String(m.category_id) : '_';
      counts.set(cat, (counts.get(cat) || 0) + 1);
      return {
        id: `m${m.stream_id}`, streamId: m.stream_id, name: m.name, poster: m.stream_icon, cat,
        rating: Number(m.rating) || Number(m.rating_5based) * 2 || 0, ext: m.container_extension || 'mp4',
        added: Number(m.added) || 0, nameN: norm(m.name),
      };
    });
    if (counts.has('_')) catMap.set('_', 'Uten kategori');
    this.movieCats = [...catMap].filter(([id]) => counts.get(id)).map(([id, name]) => ({ id, name, count: counts.get(id) }));
  }

  async loadSeries() {
    if (this.series) return;
    if (this.kind !== 'xtream') return;
    const p = this.profile;
    const [cats, list] = await Promise.all([xtream(p, 'get_series_categories'), xtream(p, 'get_series')]);
    const catMap = new Map((Array.isArray(cats) ? cats : []).map((c) => [String(c.category_id), String(c.category_name)]));
    const counts = new Map();
    this.series = (Array.isArray(list) ? list : []).filter((s) => !hideAdult || !isAdult(s.name, catMap.get(String(s.category_id)), s.is_adult)).map((s) => {
      const cat = catMap.has(String(s.category_id)) ? String(s.category_id) : '_';
      counts.set(cat, (counts.get(cat) || 0) + 1);
      return {
        id: `s${s.series_id}`, seriesId: s.series_id, name: s.name, poster: s.cover, cat, plot: s.plot || '',
        genre: s.genre || '', year: (s.releaseDate || s.release_date || '').slice(0, 4),
        rating: Number(s.rating) || Number(s.rating_5based) * 2 || 0, nameN: norm(s.name),
        added: Number(s.last_modified) || 0,
      };
    });
    if (counts.has('_')) catMap.set('_', 'Uten kategori');
    this.seriesCats = [...catMap].filter(([id]) => counts.get(id)).map(([id, name]) => ({ id, name, count: counts.get(id) }));
  }

  async movieInfo(m) {
    if (this.kind !== 'xtream' || m.info) return m.info || {};
    try {
      const r = await xtream(this.profile, 'get_vod_info', { vod_id: m.streamId });
      m.info = r?.info || {};
      if (r?.movie_data?.container_extension) m.ext = r.movie_data.container_extension;
    } catch { m.info = {}; }
    return m.info;
  }

  async seriesInfo(s) {
    if (s.episodes) return s;
    if (this.kind !== 'xtream') return s;
    const r = await xtream(this.profile, 'get_series_info', { series_id: s.seriesId });
    const eps = r?.episodes || {};
    const seasons = Object.keys(eps).sort((a, b) => Number(a) - Number(b));
    s.info = r?.info || {};
    s.seasons = seasons.map((n) => ({
      n: Number(n),
      episodes: (eps[n] || []).map((e) => ({
        id: `e${e.id}`, epId: e.id, num: Number(e.episode_num) || 0, season: Number(n), title: e.title || `Episode ${e.episode_num}`,
        ext: e.container_extension || 'mp4', plot: e.info?.plot || '', duration: e.info?.duration || '',
        image: e.info?.movie_image || '',
      })).sort((a, b) => a.num - b.num),
    }));
    s.episodes = s.seasons.flatMap((x) => x.episodes);
    return s;
  }

  movieCandidates(m, settings) {
    if (m.url) return urlCandidates(m.url, false, settings);
    const p = this.profile;
    const base = normalizeServer(p.server);
    return urlCandidates(`${base}/movie/${encodeURIComponent(p.username)}/${encodeURIComponent(p.password)}/${m.streamId}.${m.ext}`, false, settings);
  }

  episodeCandidates(e, settings) {
    if (e.url) return urlCandidates(e.url, false, settings);
    const p = this.profile;
    const base = normalizeServer(p.server);
    return urlCandidates(`${base}/series/${encodeURIComponent(p.username)}/${encodeURIComponent(p.password)}/${e.epId}.${e.ext}`, false, settings);
  }
}

function urlCandidates(url, live, settings) {
  const e = ext(url);
  if (e === 'm3u8' || e === 'm3u') return [{ url, engine: 'hls', live, label: 'HLS' }];
  if (['mp4', 'm4v', 'webm', 'mkv', 'mov'].includes(e)) return [{ url, engine: 'native', live: false, label: e.toUpperCase() }];
  const ts = { url, engine: 'mpegts', live, label: 'MPEG-TS' };
  const hls = { url, engine: 'hls', live, label: 'HLS' };
  return settings.format === 'hls' ? [hls, ts] : [ts, hls];
}

// ---------- Xtream ----------
async function loadXtream(p, step) {
  step('Logger inn');
  const info = await xtream(p);
  const ui = info?.user_info;
  if (!ui || Number(ui.auth) !== 1) throw new Error('Leverandøren godtok ikke brukernavnet eller passordet.');
  if (ui.status && ui.status !== 'Active') throw new Error(`Abonnementet er ${STATUS[ui.status] || ui.status.toLowerCase()}.`);
  step('Henter kanaler');
  const [cats, streams] = await Promise.all([xtream(p, 'get_live_categories'), xtream(p, 'get_live_streams')]);
  const lib = new Library('xtream', p);
  lib.account = {
    status: ui.status,
    expires: Number(ui.exp_date) ? Number(ui.exp_date) * 1000 : null,
    maxConnections: Number(ui.max_connections) || null,
    activeCons: Number(ui.active_cons) || 0,
    trial: ui.is_trial === '1',
    formats: (ui.allowed_output_formats || []).map((f) => String(f).toLowerCase()),
  };
  const catList = (Array.isArray(cats) ? cats : []).map((c) => ({ id: String(c.category_id), name: String(c.category_name || 'Uten navn') }));
  const chans = (Array.isArray(streams) ? streams : []).filter((s) => !s.stream_type || s.stream_type === 'live' || s.stream_type === 'created_live').map((s) => ({
    id: `x${s.stream_id}`, streamId: s.stream_id, num: Number(s.num) || 0, name: String(s.name || '').trim(),
    logo: s.stream_icon, cat: String(s.category_id ?? '_'), epgId: s.epg_channel_id || '', adult: s.is_adult,
  }));
  lib.setLive(catList, chans);
  const base = normalizeServer(p.server);
  lib.epgUrl = p.epgUrl || `${base}/xmltv.php?username=${encodeURIComponent(p.username)}&password=${encodeURIComponent(p.password)}`;
  return lib;
}

// ---------- M3U ----------
function parseExtinf(line) {
  const attrs = {};
  let comma = -1, inQ = false;
  for (let i = 8; i < line.length; i++) {
    const c = line[i];
    if (c === '"') inQ = !inQ;
    else if (c === ',' && !inQ) { comma = i; break; }
  }
  const head = comma >= 0 ? line.slice(0, comma) : line;
  const re = /([\w-]+)="([^"]*)"/g;
  let m;
  while ((m = re.exec(head))) attrs[m[1].toLowerCase()] = m[2];
  return { attrs, name: comma >= 0 ? line.slice(comma + 1).trim() : '' };
}

export function parseM3U(text) {
  const lines = text.split(/\r?\n/);
  let epgUrl = '';
  const items = [];
  let cur = null;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('#EXTM3U')) {
      const m = line.match(/(?:url-tvg|x-tvg-url)="([^"]+)"/i);
      if (m) epgUrl = m[1].split(',')[0].trim();
      continue;
    }
    if (line.startsWith('#EXTINF')) { cur = parseExtinf(line); continue; }
    if (line.startsWith('#EXTGRP:')) { if (cur && !cur.attrs['group-title']) cur.attrs['group-title'] = line.slice(8).trim(); continue; }
    if (line.startsWith('#')) continue;
    const it = cur || { attrs: {}, name: line };
    it.url = line;
    items.push(it);
    cur = null;
  }
  return { epgUrl, items };
}

async function loadM3U(p, step) {
  step('Henter spillelisten');
  const text = await api.m3u(p.url);
  step('Leser kanaler');
  const { epgUrl, items } = parseM3U(text);
  if (!items.length) throw new Error('Spillelisten inneholder ingen kanaler.');
  const lib = new Library('m3u', p);
  const cats = new Map(), movieCats = new Map(), seriesCats = new Map();
  const chans = [], movies = [], episodes = [];
  items.forEach((it, i) => {
    const group = it.attrs['group-title'] || 'Uten kategori';
    const name = it.name || it.attrs['tvg-name'] || `Kanal ${i + 1}`;
    const logo = it.attrs['tvg-logo'] || '';
    const path = it.url.split('?')[0];
    if (hideAdult && isAdult(name, group) && /\/(movie|series)\//i.test(path)) return;
    if (/\/movie\//i.test(path)) {
      movieCats.set(group, (movieCats.get(group) || 0) + 1);
      movies.push({ id: `m${i}`, name, poster: logo, cat: group, url: it.url, rating: 0, added: i, nameN: norm(name) });
    } else if (/\/series\//i.test(path)) {
      seriesCats.set(group, (seriesCats.get(group) || 0) + 1);
      episodes.push({ i, name, logo, group, url: it.url });
    } else {
      if (!cats.has(group)) cats.set(group, { id: group, name: group });
      chans.push({
        id: `u${i}`, num: Number(it.attrs['tvg-chno']) || chans.length + 1, name, logo, cat: group,
        epgId: it.attrs['tvg-id'] || '', tvgName: it.attrs['tvg-name'] || '', url: it.url,
      });
    }
  });
  lib.setLive([...cats.values()], chans);
  if (movies.length) {
    lib.movies = movies;
    lib.movieCats = [...movieCats].map(([id, count]) => ({ id, name: id, count }));
  }
  if (episodes.length) {
    // grupper «Serie S01 E02» til serier
    const shows = new Map();
    for (const e of episodes) {
      const m = e.name.match(/^(.*?)[\s._-]*S(\d{1,2})[\s._-]*E(\d{1,3})/i);
      const title = (m ? m[1] : e.name).trim() || e.name;
      const key = `${e.group}|${title}`;
      if (!shows.has(key)) shows.set(key, { id: `s${shows.size}`, name: title, poster: e.logo, cat: e.group, plot: '', genre: '', year: '', rating: 0, nameN: norm(title), eps: [] });
      shows.get(key).eps.push({ id: `e${e.i}`, num: m ? Number(m[3]) : shows.get(key).eps.length + 1, season: m ? Number(m[2]) : 1, title: e.name, url: e.url, plot: '', duration: '', image: e.logo });
    }
    lib.series = [...shows.values()].map((s) => {
      const bySeason = new Map();
      for (const e of s.eps) { if (!bySeason.has(e.season)) bySeason.set(e.season, []); bySeason.get(e.season).push(e); }
      s.seasons = [...bySeason].sort((a, b) => a[0] - b[0]).map(([n, eps]) => ({ n, episodes: eps.sort((a, b) => a.num - b.num) }));
      s.episodes = s.seasons.flatMap((x) => x.episodes);
      delete s.eps;
      return s;
    });
    const counts = new Map();
    for (const s of lib.series) counts.set(s.cat, (counts.get(s.cat) || 0) + 1);
    lib.seriesCats = [...counts].map(([id, count]) => ({ id, name: id, count }));
  }
  lib.epgUrl = p.epgUrl || epgUrl || '';
  return lib;
}

export function loadLibrary(profile, step = () => {}) {
  return profile.kind === 'xtream' ? loadXtream(profile, step) : loadM3U(profile, step);
}
