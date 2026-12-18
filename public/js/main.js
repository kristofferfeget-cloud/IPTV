// App-skallet: innlogging, lasting av spilleliste, navigasjon, spiller og hurtigtaster
import { api, setUnauthorizedHandler } from './api.js';
import { store, sameProvider } from './store.js';
import { loadLibrary, xtream, setHideAdult } from './source.js';
import { Epg } from './epg.js';
import { Player } from './player.js';
import { $, $$, esc, icon, brandMark, hm, debounce, logo, left, pct, dayLabel, matchParts, until, cleanTitle, LANG_NAMES } from './util.js';
import * as home from './views/home.js';
import * as live from './views/live.js';
import * as guide from './views/guide.js';
import * as search from './views/search.js';
import * as vod from './views/vod.js';
import * as watch from './views/watch.js';
import * as settings from './views/settings.js';
import * as favorites from './views/favorites.js';
import * as admin from './views/admin.js';
import { startPresence } from './presence.js';
import { setupNextUp } from './nextup.js';
import { setupIntro } from './intro.js';
import { sportOf, crestHtml, markHtml, matchColors, hydrate, patch, onCrests } from './crests.js';
import { renderLogin, renderProfiles } from './views/profiles.js';
import { isTvDevice, initTv, tvAfterRoute, tvOnPlaying, tvOnStopped, tvOnFailed } from './tv.js';

const root = $('#app');

export const app = {
  config: null,
  user: null,
  lib: null,
  epg: null,
  player: null,
  playing: null,
  zap: null,
  bus: new EventTarget(),
  on(type, fn) {
    const h = (e) => fn(e.detail);
    this.bus.addEventListener(type, h);
    return () => this.bus.removeEventListener(type, h);
  },
  emit(type, detail) { this.bus.dispatchEvent(new CustomEvent(type, { detail })); },
  go(hash) { if (location.hash !== hash) location.hash = hash; else route(); },
};
window.sendetid = app;

setUnauthorizedHandler(() => { if (app.user) location.reload(); });

// ---------- oppstart ----------
const TV = isTvDevice();
app.tv = TV;
if (TV) initTv(app);

async function boot() {
  try {
    app.config = await api.config();
  } catch (err) {
    root.innerHTML = `<div class="fatal">${brandMark()}<h1>KJ TV svarer ikke</h1><p>${esc(err.message)}</p><button class="btn btn-primary" onclick="location.reload()">Last inn på nytt</button></div>`;
    return;
  }
  if (app.config.multi && !app.config.user) return renderLogin(root, app, boot);
  app.user = app.config.user;
  watchForUpdates();
  try {
    const { data, rev } = await api.getData();
    store.init(data, rev);
    startSync();
  } catch (err) {
    root.innerHTML = `<div class="fatal">${brandMark()}<h1>Fikk ikke hentet dine innstillinger</h1><p>${esc(err.message)}</p><button class="btn btn-primary" onclick="location.reload()">Prøv igjen</button></div>`;
    return;
  }
  if (!app.player) {
    app.player = new Player({ canTranscode: app.config.transcode });
    wirePlayer();
    startPresence(app);
  }
  startActive();
}

export function startActive() {
  const p = store.active;
  if (!p) return renderProfiles(root, app, { first: !store.profiles.length });
  connect(p);
}
app.startActive = startActive;

function teardown() {
  app.epg?.stop();
  app.epg = null;
  app.player?.stop();
  app.playing = null;
  current?.cleanup?.();
  current = null;
}

async function connect(profile) {
  teardown();
  root.innerHTML = `
    <div class="connecting">
      ${brandMark()}
      <h1>${esc(profile.name || 'Spilleliste')}</h1>
      <p class="connecting-step" id="step">Kobler til …</p>
      <div class="connecting-bar"><i></i></div>
    </div>`;
  let lib;
  try {
    setHideAdult(store.settings.hideAdult !== false);
    lib = await loadLibrary(profile, (s) => { const el = $('#step'); if (el) el.textContent = `${s} …`; });
  } catch (err) {
    root.innerHTML = `
      <div class="connecting is-error">
        ${brandMark()}
        <h1>Fikk ikke koblet til ${esc(profile.name || 'spillelisten')}</h1>
        <p>${esc(err.message)}</p>
        <div class="row-actions">
          <button class="btn btn-primary" id="again">${icon('refresh')}Prøv igjen</button>
          <button class="btn" id="edit">Endre spilleliste</button>
        </div>
      </div>`;
    $('#again').onclick = () => connect(profile);
    $('#edit').onclick = () => renderProfiles(root, app, { edit: profile.id });
    return;
  }
  app.lib = lib;
  app.epg = new Epg(lib, store.settings.epgOffset);
  app.epg.addEventListener('status', () => { renderEpgPill(); app.emit('epg-status'); });
  app.epg.addEventListener('update', () => { app.emit('epg'); refreshPlayerInfo(); });
  renderShell();
  app.epg.start();
  if (!location.hash || location.hash === '#') history.replaceState(null, '', '#/home');
  route();
}
app.connect = connect;

// ---------- skall ----------
function renderShell() {
  const lib = app.lib;
  const hasMovies = lib.kind === 'xtream' || lib.movies?.length;
  const hasSeries = lib.kind === 'xtream' || lib.series?.length;
  const name = app.user?.name || '';
  root.innerHTML = `
    <div class="shell">
      <nav class="rail" aria-label="Hovedmeny">
        <a class="brand" href="#/home" aria-label="KJ TV, til forsiden">${brandMark()}</a>
        <a class="nav" href="#/home" data-nav="home">${icon('home')}<span>Hjem</span></a>
        <a class="nav" href="#/live" data-nav="live">${icon('live')}<span>Direkte</span></a>
        <a class="nav" href="#/guide" data-nav="guide">${icon('guide')}<span>TV-guide</span></a>
        ${hasMovies ? `<a class="nav" href="#/movies" data-nav="movies">${icon('film')}<span>Filmer</span></a>` : ''}
        ${hasSeries ? `<a class="nav" href="#/series" data-nav="series show">${icon('series')}<span>Serier</span></a>` : ''}
        <a class="nav" href="#/favorites" data-nav="favorites">${icon('star')}<span>Favoritter</span></a>
        <span class="rail-flex"></span>
        ${app.config.admin ? `<a class="nav" href="#/admin" data-nav="admin">${icon('pulse')}<span>Admin</span></a>` : ''}
        <a class="nav" href="#/settings" data-nav="settings">${icon('settings')}<span>Innstillinger</span></a>
      </nav>
      <header class="topbar">
        <label class="search">
          ${icon('search')}
          <input type="search" id="q" placeholder="${matchMedia('(max-width: 760px)').matches ? 'Søk etter kamper og kanaler' : 'Søk etter kamper, programmer og kanaler'}" autocomplete="off" spellcheck="false" enterkeyhint="search">
          <kbd>/</kbd>
        </label>
        <button class="epg-pill" id="epgPill" hidden></button>
        <a class="who" href="#/settings" title="Innstillinger for ${esc(name || 'deg')}">
          <span class="who-av">${esc((name || '?').charAt(0))}</span>
          <span class="who-text"><b>${esc(name || 'Meg')}</b><small>${esc(store.active?.name || '')}</small></span>
        </a>
        <time class="clock" id="clock"></time>
      </header>
      <main class="view" id="view" tabindex="-1"></main>
      <div class="dock" id="dock"></div>
      <div class="toasts" id="toasts" aria-live="polite"></div>
    </div>`;
  const q = $('#q');
  const runSearch = debounce(() => {
    const v = q.value.trim();
    if (v.length < 2) return;
    const hash = `#/search?q=${encodeURIComponent(v)}`;
    if (current?.name === 'search') { history.replaceState(null, '', hash); route(); } else location.hash = hash;
  }, 220);
  q.addEventListener('input', runSearch);
  // Ferdig på TV-ens skjermtastatur: søk med en gang
  q.addEventListener('tvdone', () => { runSearch(); });
  q.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); runSearch(); }
    if (e.key === 'ArrowDown' && current?.name === 'search') { e.preventDefault(); $('#view .hit button, #view [data-play]')?.focus(); }
  });
  $('#epgPill').onclick = () => app.go('#/settings');
  tickClock();
  renderEpgPill();
}

function renderEpgPill() {
  const el = $('#epgPill');
  if (!el || !app.epg) return;
  const e = app.epg;
  if (e.status === 'loading') {
    const i = e.info;
    const p = i?.total ? Math.min(99, Math.round((i.bytes / i.total) * 100)) : null;
    el.hidden = false;
    el.className = 'epg-pill is-loading';
    el.innerHTML = `<i></i>Laster TV-guiden${p != null ? ` ${p} %` : i?.parsed ? ` (${i.parsed.toLocaleString('nb-NO')} programmer)` : ''}`;
  } else if (e.status === 'error') {
    el.hidden = false;
    el.className = 'epg-pill is-error';
    el.innerHTML = `${icon('alert')}TV-guiden feilet`;
    el.title = e.error || '';
  } else el.hidden = true;
}

function tickClock() {
  const c = $('#clock');
  if (c) c.textContent = hm(Date.now());
}

// ---------- navigasjon ----------
const views = {
  home, live, guide, search, watch, settings, favorites, admin,
  movies: vod.movies, series: vod.series, show: vod.show,
};
let current = null;

function parseHash() {
  const h = location.hash.slice(1) || '/home';
  const [path, qs] = h.split('?');
  const parts = path.split('/').filter(Boolean);
  return { name: parts[0] || 'home', args: parts.slice(1).map(decodeURIComponent), q: new URLSearchParams(qs || '') };
}

function route() {
  if (!app.lib || !$('#view')) return;
  const r = parseHash();
  const view = views[r.name] ? r.name : 'home';
  closeModal();
  if (current?.name === view && current.update) {
    current.update(r);
  } else {
    current?.cleanup?.();
    const el = $('#view');
    el.innerHTML = '';
    el.scrollTop = 0;
    el.className = `view view-${view}`;
    const res = views[view].mount(el, r, app) || {};
    current = { name: view, ...res };
  }
  $$('.rail .nav').forEach((a) => a.classList.toggle('active', a.dataset.nav.split(' ').includes(view)));
  if (TV) tvAfterRoute();
  const q = $('#q');
  if (q && document.activeElement !== q) q.value = view === 'search' ? (r.q.get('q') || '') : '';
  placePlayer();
}
addEventListener('hashchange', route);
app.route = route;

export function placePlayer() {
  const p = app.player;
  const dock = $('#dock');
  if (!p || !dock) return;
  const slot = $('#view [data-player-slot]');
  if (slot) {
    if (p.el.parentNode !== slot) slot.append(p.el);
    p.el.classList.remove('docked');
    dock.classList.remove('show');
  } else if (p.active) {
    if (p.el.parentNode !== dock) dock.append(p.el);
    p.el.classList.add('docked');
    dock.classList.add('show');
  } else {
    dock.classList.remove('show');
  }
}
app.placePlayer = placePlayer;

// ---------- avspilling ----------
// «Linje 2» osv. for innlogginger hos samme leverandør (de har ofte samme navn)
function lineName(p) {
  const same = store.profiles.filter((x) => sameProvider(x, p));
  return same.length > 1 ? `Linje ${same.indexOf(same.find((x) => x.id === p.id)) + 1}` : p.name;
}
app.lineName = lineName;
app.playChannel = (ch, list, { navigate = true } = {}) => {
  if (!ch) return;
  const lib = app.lib;
  app.zap = { kind: 'live', list: list?.length ? list : (app.zap?.kind === 'live' && app.zap.list.includes(ch) ? app.zap.list : lib.channelsIn(ch.cat)) };
  const { now } = app.epg?.nowNext(ch) || {};
  // andre innlogginger hos samme leverandør brukes hvis linjen er opptatt
  const alternates = store.settings.autoLine === false ? [] : store.profiles
    .filter((p) => p.id !== lib.profile.id && sameProvider(p, lib.profile))
    .map((p) => ({ name: lineName(p), candidates: lib.liveCandidates(ch, store.settings, { ...p, name: lineName(p) }) }));
  app.player.play({
    kind: 'live', live: true, id: ch.id, title: ch.name, sub: now?.t || ch.catName,
    logoHtml: logo(ch), candidates: lib.liveCandidates(ch, store.settings), alternates,
  });
  app.player.setInfo({ now });
  app.playing = { kind: 'live', id: ch.id, ch };
  store.pushRecent(ch.id);
  afterPlay();
  app.emit('playing', app.playing);
  if (navigate && current?.name !== 'live') app.go(`#/live/${encodeURIComponent(ch.cat)}?ch=${encodeURIComponent(ch.id)}`);
  else placePlayer();
};

app.playMovie = (m) => {
  const resume = store.resumeAt(m.id);
  app.zap = null;
  app.player.play({
    kind: 'movie', live: false, id: m.id, title: m.name, sub: m.info?.genre || '', resume,
    logoHtml: '', candidates: app.lib.movieCandidates(m, store.settings),
  });
  app.playing = { kind: 'movie', id: m.id, item: m };
  afterPlay();
  app.emit('playing', app.playing);
  app.go('#/watch');
};

app.playEpisode = (show, ep) => {
  // går man videre fra en episode som nesten var ferdig (rulletekst), regnes den som sett
  const prev = app.playing;
  if (prev?.kind === 'episode' && prev.id !== ep.id) {
    const v = app.player.video;
    if (isFinite(v.duration) && v.duration > 0 && v.currentTime / v.duration > 0.8) store.setResume(prev.id, 0);
  }
  const resume = store.resumeAt(ep.id);
  app.zap = { kind: 'episode', show, list: show.episodes };
  store.markShow(show.id, ep.id, false);
  app.player.play({
    kind: 'episode', live: false, id: ep.id, showId: show.id, title: show.name, sub: `Sesong ${ep.season}, episode ${ep.num}: ${ep.title}`, resume,
    logoHtml: '', candidates: app.lib.episodeCandidates(ep, store.settings),
  });
  app.playing = { kind: 'episode', id: ep.id, item: ep, show };
  afterPlay();
  app.emit('playing', app.playing);
  app.go('#/watch');
};

// ---------- favoritt og tekst for det som spilles ----------
function favTarget(pl) {
  if (!pl) return null;
  if (pl.kind === 'live') return { id: pl.ch.id, meta: { kind: 'channel', name: pl.ch.name, logo: pl.ch.logo } };
  if (pl.kind === 'movie') return { id: pl.item.id, meta: { kind: 'movie', name: pl.item.name, poster: pl.item.poster, cat: pl.item.cat } };
  if (pl.kind === 'episode') return { id: pl.show.id, meta: { kind: 'series', name: pl.show.name, poster: pl.show.poster, cat: pl.show.cat } };
  return null;
}
app.favTarget = favTarget;

// hva vi vet om filmen/episoden: TMDB-ID er mest presist, ellers tittel (+ år / sesong og episode)
async function subsQuery(pl) {
  if (pl.kind === 'movie') {
    const m = pl.item;
    const info = await app.lib.movieInfo(m);
    const { title, year } = cleanTitle(info.o_name || info.name || m.name);
    const y2 = cleanTitle(m.name).year;
    return { title, year: year || y2 || Number(String(info.releasedate || '').slice(0, 4)) || 0, tmdbId: Number(info.tmdb_id || info.tmdb) || 0 };
  }
  const s = pl.show, ep = pl.item, info = s.info || {};
  return { title: cleanTitle(s.name).title, season: ep.season, episode: ep.num, parentTmdbId: Number(info.tmdb || info.tmdb_id) || 0 };
}
async function searchSubs(pl = app.playing) {
  if (!pl || pl.kind === 'live') return [];
  return api.subsSearch({ ...(await subsQuery(pl)), langs: store.settings.subLangs });
}

// husket tekst for akkurat denne filmen/episoden, ellers automatisk hvis det er slått på
async function autoSubs(pl) {
  const p = app.player, id = pl.id;
  if (!app.config.subtitles) return;
  const saved = store.subChoice(id);
  try {
    if (saved?.fileId) {
      const text = await api.subsDownload(saved.fileId);
      if (app.playing?.id === id) p.setSubtitles(text, saved);
      return;
    }
    if (!store.settings.subAuto) return;
    // vent til det faktisk er sett på i 5 sekunder, så det ikke brukes nedlastinger når man blar
    const watched = await new Promise((resolve) => {
      const v = p.video;
      const check = () => { if (app.playing?.id !== id) return resolve(false); if (v.currentTime >= 5 && !v.paused) return resolve(true); setTimeout(check, 1000); };
      setTimeout(check, 1000);
    });
    if (!watched || p.subs) return;
    const list = await searchSubs(pl);
    // en tekst som allerede er lagret på serveren koster ingenting
    const top = list[0]?.lang;
    const pick = list.find((r) => r.cached && r.lang === top) || list.find((r) => !r.machine) || list[0];
    if (!pick || app.playing?.id !== id) return;
    const text = await api.subsDownload(pick.fileId);
    if (app.playing?.id !== id) return;
    p.setSubtitles(text, { label: `${LANG_NAMES[pick.lang] || pick.lang} fra nettet`, fileId: pick.fileId, lang: pick.lang });
    store.setSubChoice(id, p.subChoice());
    app.toast(`Tekst: ${LANG_NAMES[pick.lang] || pick.lang}`);
  } catch (err) {
    if (store.settings.subAuto || saved) app.toast(err.message, 'error');
  }
}

function afterPlay() {
  const p = app.player, pl = app.playing;
  p.searchEnabled = !!app.config.subtitles;
  const t = favTarget(pl);
  p.setFav(t && store.isFav(t.id));
  if (pl && pl.kind !== 'live') autoSubs(pl);
}

function zap(dir) {
  const z = app.zap;
  if (!z || !app.playing) return;
  const list = z.list;
  const i = list.findIndex((x) => x.id === app.playing.id);
  if (i < 0 || list.length < 2) return;
  // episoder: ikke start på nytt fra første episode etter den siste
  if (z.kind === 'episode' && (i + dir < 0 || i + dir >= list.length)) return;
  const nx = list[(i + dir + list.length) % list.length];
  if (z.kind === 'live') app.playChannel(nx, list, { navigate: false });
  else if (z.kind === 'episode') app.playEpisode(z.show, nx);
}
app.zapBy = zap;

function refreshPlayerInfo() {
  const pl = app.playing;
  if (pl?.kind !== 'live' || !app.epg) return;
  const { now } = app.epg.nowNext(pl.ch);
  app.player.setInfo({ sub: now?.t || pl.ch.catName, now });
}

function wirePlayer() {
  const p = app.player;
  p.subtitleSearch = () => searchSubs();
  p.subtitleDownload = (fileId) => api.subsDownload(fileId);
  p.addEventListener('subchoice', (e) => { if (app.playing && app.playing.kind !== 'live') store.setSubChoice(app.playing.id, e.detail); });
  p.addEventListener('fav', () => {
    const t = favTarget(app.playing);
    if (!t) return;
    const on = store.toggleFav(t.id, t.meta);
    app.toast(on ? `${t.meta.name} er lagt til i favoritter` : `${t.meta.name} er fjernet fra favoritter`);
  });
  // linjen ble byttet fra en annen skjerm eller på adminsiden: bytt her også (men ikke midt i en avspilling)
  store.onChange((w, remote) => {
    if (w !== 'profiles' || !remote) return;
    const a = store.active, cur = app.lib?.profile;
    if (!a || !cur || (a.id === cur.id && a.username === cur.username && a.server === cur.server)) return;
    const swap = () => { if (!app.player?.active) startActive(); else setTimeout(swap, 30_000); };
    swap();
  });
  store.onChange((w) => {
    if (w !== 'favs') return;
    const t = favTarget(app.playing);
    p.setFav(t && store.isFav(t.id));
  });
  p.accountStatus = async () => {
    const lib = app.lib;
    if (lib?.kind !== 'xtream') return null;
    const ui = (await xtream(lib.profile))?.user_info;
    if (!ui || Number(ui.auth) !== 1) return null;
    return { active: Number(ui.active_cons) || 0, max: Number(ui.max_connections) || 1 };
  };
  p.addEventListener('zap', (e) => zap(e.detail));
  p.addEventListener('close', () => { p.stop(); app.playing = null; app.emit('playing', null); placePlayer(); });
  p.addEventListener('stopped', () => { placePlayer(); if (TV) tvOnStopped(); });
  if (TV) {
    app.on('playing', (pl) => { if (pl) tvOnPlaying(); else tvOnStopped(); });
    p.tvToggle = () => app.tvFull(!p.el.classList.contains('tvfull'));
    p.addEventListener('failed', tvOnFailed);
  }
  p.addEventListener('expand', () => {
    const pl = app.playing;
    if (!pl) return;
    if (pl.kind === 'live') app.go(`#/live/${encodeURIComponent(pl.ch.cat)}?ch=${encodeURIComponent(pl.id)}`);
    else app.go('#/watch');
  });
  setupNextUp(app); // neste episode: nedtelling når episoden er slutt
  setupIntro(app);  // «Hopp over intro» i serier
}

// ---------- felles: programdetaljer ----------
app.showProgram = async ({ prog, channels = [], epgId }) => {
  const now = Date.now();
  const isLive = prog.s <= now && prog.e > now;
  const mp = matchParts(prog.t, prog.cat);
  const comp = mp?.comp || prog.sub || '';
  const sport = mp ? sportOf(prog, comp) : '';
  const mc = mp && matchColors(mp.home, mp.away, sport);
  const title = mp ? `<span class="mx-team mx-home">${crestHtml(mp.home, sport, 'mx-crest')}<span class="mx-name">${esc(mp.home)}</span></span><span class="mx-vs">mot</span><span class="mx-team mx-away">${crestHtml(mp.away, sport, 'mx-crest')}<span class="mx-name">${esc(mp.away)}</span></span>` : esc(prog.t);
  const html = `
    <div class="prog-detail">
      <div class="pd-when">
        ${isLive ? `<span class="live-tag"><i></i>Direkte</span><span>${esc(left(prog.e))}</span>` : `<b>${esc(dayLabel(prog.s))} ${hm(prog.s)}</b><span>${esc(until(prog.s))}</span>`}
      </div>
      ${mp?.comp ? `<p class="pd-comp">${esc(mp.comp)}</p>` : ''}
      ${mp ? `<div class="pd-mx mx" data-mx data-home="${esc(mp.home)}" data-away="${esc(mp.away)}" data-sport="${sport}" data-comp="${esc(comp)}" style="--h:${mc.h};--a:${mc.a}">
        <span class="mx-bg" aria-hidden="true">${markHtml(mp.home, sport, 'h')}${markHtml(mp.away, sport, 'a')}<i class="mx-seam"></i></span>
        <h2 class="pd-title is-match mx-face">${title}</h2>
      </div>` : `<h2 class="pd-title">${title}</h2>`}
      <p class="pd-meta">${hm(prog.s)}–${hm(prog.e)}${prog.sub ? `  ${esc(prog.sub)}` : ''}${prog.cat ? `  <span class="pd-cat">${esc(prog.cat)}</span>` : ''}</p>
      ${isLive ? `<div class="bar bar-live"><i data-s="${prog.s}" data-e="${prog.e}" style="width:${pct(prog.s, prog.e)}%"></i></div>` : ''}
      <p class="pd-desc">${esc(prog.d || '')}</p>
      <div class="pd-chans">
        ${channels.map((ch, i) => `<button class="btn ${i === 0 ? 'btn-primary' : ''}" data-ch="${esc(ch.id)}">${logo(ch, 'logo-sm')}<span>${isLive ? 'Se på' : 'Gå til'} ${esc(ch.name)}</span></button>`).join('')}
      </div>
    </div>`;
  app.modal(html, {
    className: 'modal-prog',
    onMount: async (m, close) => {
      if (mp) {
        hydrate(m);
        const off = onCrests(() => { if (!m.isConnected) off(); else patch(m); });
      }
      m.addEventListener('click', (e) => {
        const b = e.target.closest('[data-ch]');
        if (!b) return;
        close();
        app.playChannel(app.lib.byId.get(b.dataset.ch));
      });
      if (!prog.d && epgId) {
        try {
          const list = await app.epg.scheduleFor(epgId);
          const full = list.find((p) => p.s === prog.s);
          if (full?.d) m.querySelector('.pd-desc').textContent = full.d;
        } catch { /* ingen beskrivelse */ }
      }
    },
  });
};

// ---------- modal og varsler ----------
let modalEl = null;
function closeModal() {
  if (!modalEl) return false;
  const back = modalEl._return;
  modalEl.remove();
  modalEl = null;
  back?.focus?.();
  return true;
}
app.closeModal = closeModal;
app.modal = (html, { className = '', onMount } = {}) => {
  closeModal();
  const wrap = document.createElement('div');
  wrap.className = 'modal-wrap';
  wrap._return = document.activeElement;
  wrap.innerHTML = `<div class="modal ${className}" role="dialog" aria-modal="true"><button class="icon-btn modal-x" data-close aria-label="Lukk">${icon('x')}</button>${html}</div>`;
  wrap.addEventListener('click', (e) => { if (e.target === wrap || e.target.closest('[data-close]')) closeModal(); });
  (document.getElementById('app') || document.body).append(wrap);
  modalEl = wrap;
  const m = wrap.querySelector('.modal');
  onMount?.(m, closeModal);
  (m.querySelector('.btn-primary') || m.querySelector('button:not(.modal-x)') || m.querySelector('.modal-x'))?.focus();
  return closeModal;
};

app.toast = (msg, kind = '') => {
  const box = $('#toasts');
  if (!box) return;
  const t = document.createElement('div');
  t.className = `toast ${kind}`;
  t.textContent = msg;
  box.append(t);
  setTimeout(() => t.classList.add('out'), 2600);
  setTimeout(() => t.remove(), 3000);
};

// ---------- klokke og fremdriftslinjer ----------
export function updateBars(scope = document) {
  const now = Date.now();
  for (const el of scope.querySelectorAll('[data-s][data-e]')) {
    const s = Number(el.dataset.s), e = Number(el.dataset.e);
    if (el.tagName === 'I') el.style.width = `${pct(s, e, now)}%`;
  }
  for (const el of scope.querySelectorAll('[data-left]')) el.textContent = left(Number(el.dataset.left), now);
}
app.updateBars = updateBars;
setInterval(() => {
  tickClock();
  updateBars();
  refreshPlayerInfo();
  app.emit('tick');
}, 20_000);

// ---------- ny versjon ----------
// Når en ny utgave er lagt ut: last inn på nytt med en gang hvis ingenting spilles,
// ellers vis en knapp. Slik blir ingen sittende med gammel kode i en åpen fane.
let updateTimer = null;
// favoritter og innstillinger endret på en annen skjerm (telefonen, TV-en) dukker opp her også
let syncTimer = null;
function startSync() {
  if (syncTimer) return;
  syncTimer = setInterval(() => { if (!document.hidden) store.refresh(); }, 15000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) store.refresh(); });
  window.addEventListener('focus', () => store.refresh());
}

function watchForUpdates() {
  if (updateTimer) return;
  const mine = app.config?.version;
  const check = async () => {
    let cfg;
    try { cfg = await api.config(); } catch { return; }
    if (!cfg.version || !mine || cfg.version === mine) return;
    clearInterval(updateTimer);
    // last inn på nytt med en gang hvis det ikke faktisk spilles noe (tom spiller, feilskjerm eller pause)
    const p = app.player;
    const playing = p?.active && !p.video.paused && !p.el.classList.contains('is-error');
    if (!playing) { await store.flush(); location.reload(); return; }
    const bar = document.createElement('div');
    bar.className = 'update-bar';
    bar.innerHTML = `<span>KJ TV er oppdatert.</span><button class="btn btn-primary">Last inn på nytt</button>`;
    bar.querySelector('button').onclick = async () => { await store.flush(); location.reload(); };
    (document.getElementById('app') || document.body).append(bar);
  };
  updateTimer = setInterval(check, 60_000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
}

// ---------- hurtigtaster ----------
document.addEventListener('keydown', (e) => {
  const t = e.target;
  const typing = t.matches?.('input:not([type="range"]), textarea, select');
  if (((e.key === '/' && !typing) || (e.key.toLowerCase() === 'k' && (e.metaKey || e.ctrlKey))) && $('#q')) {
    e.preventDefault();
    $('#q').focus();
    $('#q').select();
    return;
  }
  if (e.key === 'Escape') {
    if (closeModal()) return;
    if (app.player && !app.player.r.panel.hidden) { app.player.closeSubsPanel(); return; }
    if (typing) { t.blur(); return; }
  }
  if (typing || modalEl || !app.player?.active || e.metaKey || e.ctrlKey || e.altKey) return;
  const p = app.player;
  const onPlayerView = current?.name === 'live' || current?.name === 'watch' || !!document.fullscreenElement;
  switch (e.key) {
    case ' ': if (t.closest?.('button, a')) return; e.preventDefault(); p.toggle(); break;
    case 'f': case 'F': p.fullscreen(); break;
    case 'm': case 'M': p.toggleMute(); break;
    case 't': case 'T': p.toggleSubsPanel(); break;
    case 'ArrowUp': if (onPlayerView && app.zap) { e.preventDefault(); zap(-1); } break;
    case 'ArrowDown': if (onPlayerView && app.zap) { e.preventDefault(); zap(1); } break;
    case 'PageUp': if (app.zap) { e.preventDefault(); zap(-1); } break;
    case 'PageDown': if (app.zap) { e.preventDefault(); zap(1); } break;
    case 'ArrowLeft': if (onPlayerView && !app.player.item?.live) { e.preventDefault(); p.seekBy(-10); } break;
    case 'ArrowRight': if (onPlayerView && !app.player.item?.live) { e.preventDefault(); p.seekBy(10); } break;
    default:
  }
});

boot();
