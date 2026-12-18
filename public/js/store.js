// Brukerens data lagres på serveren (følger brukeren på alle enheter).
// Volum og demping lagres lokalt per enhet.
import { api } from './api.js';
import { debounce } from './util.js';

const DEFAULT_SETTINGS = {
  format: 'auto',     // auto | ts | hls
  compat: 'fallback', // off | fallback | always
  source: 'auto',     // auto: via serveren, ellers direkte | server | direct
  epgOffset: 0,       // timer
  autoLine: true,     // bytt til en annen innlogging hos samme leverandør når linjen er opptatt
  subLangs: ['no', 'en'], // foretrukne språk for undertekster, i rekkefølge
  subAuto: false,     // hent tekst automatisk når en film/episode starter
  subSize: 'm',       // s | m | l
  hideAdult: true,
  autoNext: true,     // spill neste episode automatisk (etter 5 sekunders nedtelling)
  autoSkipIntro: false, // hopp over introen i serier av seg selv    // skjul XXX og voksent innhold i kanaler, filmer og serier
};
const empty = () => ({ profiles: [], activeId: null, settings: { ...DEFAULT_SETTINGS }, fav: {}, favMeta: {}, recent: {}, resume: {}, subs: {}, shows: {} });

let state = empty();
let device = {};
try { device = JSON.parse(localStorage.getItem('sendetid:device') || '{}'); } catch { device = {}; }
device = { volume: 1, muted: false, ...device };

// Alle Xtream-innlogginger hos samme leverandør deler favoritter, sist sett og «fortsett å se»
const hostOf = (s) => { try { return new URL(/^https?:\/\//i.test(s) ? s : `http://${s}`).host.toLowerCase(); } catch { return String(s || ''); } };
let gmemo = null, fmemo = null;
const groupKey = (p) => (p ? (p.kind === 'xtream' ? `x:${hostOf(p.server)}` : p.id) : 'none');
export const sameProvider = (a, b) => a && b && a.kind === 'xtream' && b.kind === 'xtream' && hostOf(a.server) === hostOf(b.server);

const listeners = new Set();
let saveError = null;
let ready = false;   // aldri lagre før brukerens data er hentet
let dirty = false;
let rev = null;      // serverens versjon av dataene denne skjermen har
// Endringer gjort på denne skjermen siden siste lagring. Har en annen skjerm (telefonen, TV-en)
// lagret i mellomtiden, henter vi de nyeste dataene og legger disse endringene oppå på nytt.
let ops = [];
let pushing = null;

const normalize = (d0) => {
  const d = d0 || {};
  const s = { ...empty(), ...d, settings: { ...DEFAULT_SETTINGS, ...(d.settings || {}) } };
  s.favMeta ||= {};
  s.subs ||= {};
  s.fav ||= {}; s.recent ||= {}; s.resume ||= {}; s.shows ||= {};
  return s;
};
const snapshot = () => ({
  favs: JSON.stringify([state.fav, state.favMeta]),
  recent: JSON.stringify(state.recent),
  resume: JSON.stringify(state.resume),
  shows: JSON.stringify(state.shows),
  subs: JSON.stringify(state.subs),
  settings: JSON.stringify(state.settings),
  profiles: JSON.stringify([state.profiles, state.activeId]),
});
// ta i bruk data fra serveren, legg våre ulagrede endringer oppå, og si fra om det som endret seg
function adopt(data, newRev) {
  const before = snapshot();
  state = normalize(data);
  rev = newRev;
  for (const fn of ops) { try { fn(); } catch { /* hopp over */ } }
  const after = snapshot();
  for (const k of Object.keys(after)) if (after[k] !== before[k]) listeners.forEach((fn) => fn(k, true)); // true: endret et annet sted
}

const pushNow = async () => {
  if (!ready) return;
  if (pushing) { await pushing; if (!dirty) return; }
  if (!dirty) return;
  pushing = (async () => {
    for (let attempt = 0; attempt < 4 && dirty; attempt++) {
      dirty = false;
      const sent = ops.length;
      try {
        const r = await api.putData(state, rev);
        if (r && r.rev != null) rev = r.rev;
        ops.splice(0, sent);
        saveError = null;
      } catch (err) {
        dirty = true;
        if (err.status === 409 && err.body?.data) { adopt(err.body.data, err.body.rev); continue; }
        saveError = err;
        break;
      }
    }
  })();
  try { await pushing; } finally { pushing = null; }
};
const push = debounce(pushNow, 700);
const changed = (what) => { dirty = true; push(); listeners.forEach((fn) => fn(what)); };
// gjør en endring og husk den, så den kan legges oppå nyere data fra en annen skjerm
const apply = (what, fn) => {
  fn();
  ops.push(fn);
  if (ops.length > 500) ops.splice(0, ops.length - 500);
  changed(what);
};

// lagre med en gang hvis fanen lukkes midt i en endring
addEventListener('pagehide', () => {
  if (!ready || !dirty) return;
  try {
    fetch('/api/me/data', { method: 'PUT', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ data: state, rev }) });
  } catch { /* ingenting */ }
});

export const store = {
  init(data, version) {
    state = normalize(data);
    rev = version ?? null;
    ops = [];
    ready = true;
    dirty = false;
  },
  flush: pushNow,
  // hent endringer gjort på andre skjermer (kalles jevnlig og når siden blir synlig igjen)
  async refresh() {
    if (!ready) return;
    if (dirty || ops.length || pushing) return pushNow();
    try {
      const r = await api.getData(rev);
      if (!r || r.same || !r.data) return;
      if (dirty || ops.length) return pushNow(); // noe ble endret her mens vi spurte
      adopt(r.data, r.rev);
    } catch { /* prøver igjen senere */ }
  },
  get saveError() { return saveError; },
  onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },

  get profiles() { return state.profiles; },
  // hver enhet husker sin egen spilleliste; nye enheter starter med den som sist ble valgt
  get active() {
    const id = state.profiles.some((p) => p.id === device.activeProfile) ? device.activeProfile : state.activeId;
    return state.profiles.find((p) => p.id === id) || null;
  },
  // husket: kalles for hver film når lister tegnes, og groupKey tolker leverandøradressen
  get group() {
    const p = this.active;
    if (!gmemo || gmemo.p !== p || gmemo.server !== p?.server || gmemo.kind !== p?.kind) gmemo = { p, server: p?.server, kind: p?.kind, key: groupKey(p) };
    return gmemo.key;
  },
  // id-ene som er favoritter / påbegynt i aktiv leverandør, som Set (raskt å slå opp i store lister)
  favSet() {
    const f = this.favs();
    if (!fmemo || fmemo.f !== f) fmemo = { f, set: new Set(f) };
    return fmemo.set;
  },
  resumeIds() {
    const out = new Set();
    const pre = [`${this.group}:`, `${this.active?.id}:`];
    for (const k of Object.keys(state.resume)) {
      if (!state.resume[k]) continue;
      for (const p of pre) if (k.startsWith(p)) out.add(k.slice(p.length));
    }
    return out;
  },
  addProfile(p) {
    const profile = { id: crypto.randomUUID?.() || String(Date.now()), createdAt: Date.now(), ...p };
    this.setDevice('activeProfile', profile.id);
    apply('profiles', () => {
      if (!state.profiles.some((x) => x.id === profile.id)) state.profiles.push({ ...profile });
      state.activeId = profile.id;
    });
    return state.profiles.find((x) => x.id === profile.id);
  },
  updateProfile(id, patch) {
    apply('profiles', () => {
      const p = state.profiles.find((x) => x.id === id);
      if (p) Object.assign(p, patch);
    });
  },
  removeProfile(id) {
    apply('profiles', () => {
      state.profiles = state.profiles.filter((p) => p.id !== id);
      delete state.fav[id];
      delete state.recent[id];
      if (state.activeId === id) state.activeId = null;
    });
  },
  setActive(id) { this.setDevice('activeProfile', id); apply('profiles', () => { state.activeId = id; }); },

  get settings() { return state.settings; },
  set(key, value) { apply('settings', () => { state.settings[key] = value; }); },

  get device() { return device; },
  setDevice(key, value) {
    device[key] = value;
    try { localStorage.setItem('sendetid:device', JSON.stringify(device)); } catch { /* full */ }
  },

  favs() { return state.fav[this.group] || state.fav[this.active?.id] || []; },
  isFav(id) { return this.favSet().has(id); },
  // id-er: x… kanal, m… film, s… serie. meta (navn, bilde, type) lagres så favorittsiden
  // kan vises uten å hente hele film- og seriekatalogen
  toggleFav(id, meta) {
    const on = !this.isFav(id);
    const g = this.group, aid = this.active?.id;
    apply('favs', () => {
      const list = (state.fav[g] || state.fav[aid] || []).filter((x) => x !== id);
      state.favMeta[g] ||= {};
      if (on) { list.unshift(id); if (meta) state.favMeta[g][id] = meta; } else delete state.favMeta[g][id];
      state.fav[g] = list;
    });
    return on;
  },
  favMeta(id) { return state.favMeta[this.group]?.[id] || null; },

  // husket tekstvalg per film/episode: { fileId, lang, label, offset }
  subChoice(id) { return state.subs[`${this.group}:${id}`] || null; },
  setSubChoice(id, choice) {
    const k = `${this.group}:${id}`;
    apply('subs', () => {
      if (choice) state.subs[k] = choice; else delete state.subs[k];
      const keys = Object.keys(state.subs);
      if (keys.length > 400) for (const old of keys.slice(0, keys.length - 400)) delete state.subs[old];
    });
  },

  recents() { return state.recent[this.group] || state.recent[this.active?.id] || []; },
  pushRecent(id) {
    const g = this.group, aid = this.active?.id;
    apply('recent', () => {
      const list = (state.recent[g] || state.recent[aid] || []).filter((x) => x !== id);
      list.unshift(id);
      state.recent[g] = list.slice(0, 16);
    });
  },

  resumeAt(id) { return state.resume[`${this.group}:${id}`] || state.resume[`${this.active?.id}:${id}`] || 0; },
  // siste episode som ble sett i en serie, og om den ble sett ferdig
  showProgress(showId) { return state.shows[`${this.group}:${showId}`] || null; },
  markShow(showId, epId, fin) {
    const k = `${this.group}:${showId}`;
    const cur = state.shows[k];
    if (cur && cur.ep === epId && !!cur.fin === !!fin) return;
    const at = Date.now();
    apply('shows', () => {
      state.shows[k] = { ep: epId, fin: !!fin, at };
      const keys = Object.keys(state.shows);
      if (keys.length > 300) keys.sort((a, b) => state.shows[a].at - state.shows[b].at).slice(0, keys.length - 300).forEach((x) => delete state.shows[x]);
    });
  },
  setResume(id, t) {
    const k = `${this.group}:${id}`;
    const v = Math.floor(t);
    apply('resume', () => { if (t > 5) state.resume[k] = v; else delete state.resume[k]; });
  },
};
