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
};
const empty = () => ({ profiles: [], activeId: null, settings: { ...DEFAULT_SETTINGS }, fav: {}, recent: {}, resume: {} });

let state = empty();
let device = {};
try { device = JSON.parse(localStorage.getItem('sendetid:device') || '{}'); } catch { device = {}; }
device = { volume: 1, muted: false, ...device };

// Alle Xtream-innlogginger hos samme leverandør deler favoritter, sist sett og «fortsett å se»
const hostOf = (s) => { try { return new URL(/^https?:\/\//i.test(s) ? s : `http://${s}`).host.toLowerCase(); } catch { return String(s || ''); } };
const groupKey = (p) => (p ? (p.kind === 'xtream' ? `x:${hostOf(p.server)}` : p.id) : 'none');
export const sameProvider = (a, b) => a && b && a.kind === 'xtream' && b.kind === 'xtream' && hostOf(a.server) === hostOf(b.server);

const listeners = new Set();
let saveError = null;
let ready = false;   // aldri lagre før brukerens data er hentet
let dirty = false;
const pushNow = async () => {
  if (!ready || !dirty) return;
  dirty = false;
  try { await api.putData(state); saveError = null; } catch (err) { saveError = err; dirty = true; }
};
const push = debounce(pushNow, 700);
const changed = (what) => { dirty = true; push(); listeners.forEach((fn) => fn(what)); };

// lagre med en gang hvis fanen lukkes midt i en endring
addEventListener('pagehide', () => {
  if (!ready || !dirty) return;
  try {
    fetch('/api/me/data', { method: 'PUT', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ data: state }) });
  } catch { /* ingenting */ }
});

export const store = {
  init(data) {
    const d = data || {};
    state = { ...empty(), ...d, settings: { ...DEFAULT_SETTINGS, ...(d.settings || {}) } };
    ready = true;
    dirty = false;
  },
  flush: pushNow,
  get saveError() { return saveError; },
  onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },

  get profiles() { return state.profiles; },
  // hver enhet husker sin egen spilleliste; nye enheter starter med den som sist ble valgt
  get active() {
    const id = state.profiles.some((p) => p.id === device.activeProfile) ? device.activeProfile : state.activeId;
    return state.profiles.find((p) => p.id === id) || null;
  },
  get group() { return groupKey(this.active); },
  addProfile(p) {
    const profile = { id: crypto.randomUUID?.() || String(Date.now()), createdAt: Date.now(), ...p };
    state.profiles.push(profile);
    state.activeId = profile.id;
    this.setDevice('activeProfile', profile.id);
    changed('profiles');
    return profile;
  },
  updateProfile(id, patch) {
    const p = state.profiles.find((x) => x.id === id);
    if (p) Object.assign(p, patch);
    changed('profiles');
  },
  removeProfile(id) {
    state.profiles = state.profiles.filter((p) => p.id !== id);
    delete state.fav[id];
    delete state.recent[id];
    if (state.activeId === id) state.activeId = null;
    changed('profiles');
  },
  setActive(id) { state.activeId = id; this.setDevice('activeProfile', id); changed('profiles'); },

  get settings() { return state.settings; },
  set(key, value) { state.settings[key] = value; changed('settings'); },

  get device() { return device; },
  setDevice(key, value) {
    device[key] = value;
    try { localStorage.setItem('sendetid:device', JSON.stringify(device)); } catch { /* full */ }
  },

  favs() { return state.fav[this.group] || state.fav[this.active?.id] || []; },
  isFav(id) { return this.favs().includes(id); },
  toggleFav(id) {
    const list = this.favs().slice();
    const i = list.indexOf(id);
    if (i >= 0) list.splice(i, 1); else list.unshift(id);
    state.fav[this.group] = list;
    changed('favs');
    return i < 0;
  },

  recents() { return state.recent[this.group] || state.recent[this.active?.id] || []; },
  pushRecent(id) {
    const list = this.recents().filter((x) => x !== id);
    list.unshift(id);
    state.recent[this.group] = list.slice(0, 16);
    changed('recent');
  },

  resumeAt(id) { return state.resume[`${this.group}:${id}`] || state.resume[`${this.active?.id}:${id}`] || 0; },
  setResume(id, t) {
    const k = `${this.group}:${id}`;
    if (t > 5) state.resume[k] = Math.floor(t); else delete state.resume[k];
    changed('resume');
  },
};
