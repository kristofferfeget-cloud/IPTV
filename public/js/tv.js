// TV-modus: styring med fjernkontroll og visning for TV-skjerm (10 fot unna).
// Slås på automatisk på Samsung Tizen, LG webOS og lignende, eller med ?tv=1.
import { $ } from './util.js';
import { initSaver, showSaverNow } from './saver.js';

// Tastekoder fra fjernkontroller (Tizen/webOS) og vanlige tastaturer
const K = {
  LEFT: 37, UP: 38, RIGHT: 39, DOWN: 40, ENTER: 13,
  BACK: [10009, 461, 27, 8], // Tizen tilbake, webOS tilbake, Escape, Backspace
  CH_UP: [427, 33], CH_DOWN: [428, 34], // kanal +/- og Page Up/Down
  PLAY: 415, PAUSE: 19, PLAYPAUSE: 10252, STOP: 413, FF: 417, RW: 412,
  RED: 403, GREEN: 404, YELLOW: 405, BLUE: 406, INFO: 457,
  IME_DONE: 65376, IME_CANCEL: 65385,
};
const TEXT_INPUT = 'input:not([type]), input[type="text"], input[type="search"], input[type="password"], input[type="email"], input[type="number"], input[type="url"], textarea';
const is = (code, k) => (Array.isArray(k) ? k.includes(code) : code === k);

const CANVAS = 1280; // logisk bredde; skaleres opp til skjermens bredde

export function isTvDevice() {
  let forced = null;
  try { forced = localStorage.getItem('sendetid:tv'); } catch { /* ok */ }
  if (/[?&]tv=1\b/.test(location.search)) {
    try { localStorage.setItem('sendetid:tv', '1'); } catch { /* ok */ }
    return true;
  }
  if (forced === '1') return true;
  if (forced === '0') return false;
  return /Tizen|SMART-TV|SmartTV|Web0S|webOS|NetCast|HbbTV|BRAVIA|VIDAA|AFT[A-Z]/i.test(navigator.userAgent);
}

export function setTvMode(mode) {
  try {
    if (mode === 'auto') localStorage.removeItem('sendetid:tv');
    else localStorage.setItem('sendetid:tv', mode === 'on' ? '1' : '0');
  } catch { /* ok */ }
  location.href = location.pathname + location.hash;
}
export function tvModeSetting() {
  try { const v = localStorage.getItem('sendetid:tv'); return v === '1' ? 'on' : v === '0' ? 'off' : 'auto'; } catch { return 'auto'; }
}

// ---------- skalering ----------
function fit() {
  const el = document.getElementById('app');
  const s = window.innerWidth / CANVAS;
  const h = Math.round(window.innerHeight / s);
  el.style.cssText = `position:fixed;left:0;top:0;width:${CANVAS}px;height:${h}px;transform:scale(${s});transform-origin:0 0;overflow:hidden`;
  document.documentElement.style.setProperty('--appH', `${h}px`);
}

// ---------- romlig navigering ----------
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([type="hidden"]):not([type="file"]):not([disabled]), select:not([disabled]), [tabindex="0"]';

// En innstillingsrad med én bryter eller liste markeres som helhet (lettere å treffe med pilene)
const ROW_CTRL = 'select, input[type="checkbox"]';
function rowFor(el) {
  const row = el.closest('label.set-row');
  return row && row.querySelectorAll(ROW_CTRL).length === 1 ? row : null;
}
// alle elementer man kan stå på, med plassering (uten å sjekke stil – det er tregt i lange lister)
function candidates(scope) {
  const out = [];
  for (const el of scope.querySelectorAll(FOCUSABLE + ', label.set-row')) {
    if (el.matches('label.set-row')) {
      if (!rowFor(el)) continue;
      if (el.tabIndex < 0) el.tabIndex = 0;
    } else if (el.matches(ROW_CTRL) && rowFor(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    out.push({ el, r });
  }
  return out;
}
function visible(el) {
  if (el.closest('[hidden]')) return false;
  const cs = getComputedStyle(el);
  return cs.visibility !== 'hidden' && cs.display !== 'none';
}
function focusables(scope) { return candidates(scope).filter((c) => visible(c.el)).map((c) => c.el); }

function scope() {
  return document.querySelector('.tv-picker')
    || document.querySelector('.modal-wrap .modal')
    || document.querySelector('.player .p-panel:not([hidden])')
    || document.querySelector('.player.tvfull')
    || document.querySelector('.update-bar')
    || document.getElementById('app');
}

function gap(a1, a2, b1, b2) { return a2 < b1 ? b1 - a2 : b2 < a1 ? a1 - b2 : 0; }

function move(dir, from) {
  const sc = scope();
  const at = from || document.activeElement;
  const cur = at && at !== document.body && sc.contains(at) ? at : null;
  const list = candidates(sc);
  if (!cur) { const first = list.find((c) => visible(c.el)); if (first) focusEl(first.el); return; }
  const inRail = !!cur.closest('.rail');
  const a = cur.getBoundingClientRect();
  const ax = a.left + a.width / 2, ay = a.top + a.height / 2;
  const vertical = dir === 'up' || dir === 'down';
  const slack = 8 * (a.width / (cur.offsetWidth || a.width) || 1); // ca. 8 logiske px
  const scored = [];
  for (const { el, r: b } of list) {
    if (el === cur || el.contains(cur) || cur.contains(el)) continue;
    // i menyen: opp/ned holder seg i menyen
    if (inRail && (dir === 'up' || dir === 'down') && !el.closest('.rail')) continue;
    const bx = b.left + b.width / 2, by = b.top + b.height / 2;
    let main, cross;
    if (dir === 'down') { if (by <= ay + 1 || b.top < a.top + 2) continue; main = Math.max(0, b.top - a.bottom); cross = gap(a.left, a.right, b.left, b.right); }
    else if (dir === 'up') { if (by >= ay - 1 || b.bottom > a.bottom - 2) continue; main = Math.max(0, a.top - b.bottom); cross = gap(a.left, a.right, b.left, b.right); }
    else if (dir === 'right') { if (bx <= ax + 1 || b.left < a.left + 2) continue; main = Math.max(0, b.left - a.right); cross = gap(a.top, a.bottom, b.top, b.bottom); }
    else { if (bx >= ax - 1 || b.right > a.right - 2) continue; main = Math.max(0, a.left - b.right); cross = gap(a.top, a.bottom, b.top, b.bottom); }
    // opp/ned: bare elementer som ligger rett over/under (samme kolonne), ellers blir man stående
    if (vertical && cross > slack) continue;
    const align = vertical ? Math.abs(bx - ax) : Math.abs(by - ay);
    scored.push({ el, score: main + cross * 4 + align * 0.05 });
  }
  scored.sort((x, y) => x.score - y.score);
  let best = null;
  for (const c of scored) if (visible(c.el)) { best = c.el; break; }
  // til venstre inn i menyen: gå til siden man står på
  if (best && dir === 'left' && !inRail && best.closest('.rail')) best = document.querySelector('.rail .nav.active') || best;
  if (best) focusEl(best);
}

function focusEl(el) {
  // tekstfelt: bare markér dem, så tastaturet på skjermen ikke spretter opp mens man blar forbi
  if (el.matches(TEXT_INPUT) && !el.readOnly) { el.readOnly = true; el.dataset.tvro = '1'; }
  el.focus({ preventScroll: false });
  // TV-guiden: ikke la cellen havne under den faste kanalkolonnen
  const grid = el.closest('.grid-scroll');
  if (grid && el.classList.contains('g-cell')) {
    const chw = grid.querySelector('.g-ch')?.getBoundingClientRect().width || 0;
    const gr = grid.getBoundingClientRect(), r = el.getBoundingClientRect();
    const s = gr.width / grid.clientWidth || 1;
    if (r.left < gr.left + chw) grid.scrollLeft -= (gr.left + chw - r.left) / s + 8;
    else if (r.left > gr.right - 120) grid.scrollLeft += (r.left - (gr.right - 240)) / s;
  }
}

// Når en liste tegnes på nytt (ny programinfo, rulling) forsvinner elementet som hadde fokus.
// Vi husker hva det var og setter fokus på det tilsvarende nye elementet.
const ID_ATTRS = ['data-id', 'data-play', 'data-open', 'data-ch', 'data-s', 'data-fav', 'data-ep', 'data-season', 'data-day', 'data-filter', 'data-detail', 'data-res', 'data-sp', 'data-act', 'data-use', 'href', 'id'];
let lastFocus = null;
function identity(el) {
  for (const a of ID_ATTRS) {
    const v = el.getAttribute(a);
    if (v != null) return { tag: el.tagName, attr: a, val: v, cls: el.classList[0] || '', row: el.closest('[data-epg]')?.getAttribute('data-epg') || null };
  }
  return null;
}
function restoreFocus() {
  if (!lastFocus || lastFocus.el.isConnected || isFull()) return;
  if (document.activeElement && document.activeElement !== document.body) return;
  const { tag, attr, val, cls, row } = lastFocus.id || {};
  if (!attr) return;
  const cands = [...document.querySelectorAll(`${tag}[${attr}="${CSS.escape(val)}"]`)]
    .filter((c) => (!cls || c.classList.contains(cls)) && (row == null || c.closest('[data-epg]')?.getAttribute('data-epg') === row));
  if (cands[0]) cands[0].focus({ preventScroll: true });
}

// ---------- fullskjerm som på en TV ----------
let app = null;
function tvFull(on) {
  const p = app.player;
  if (!p) return;
  if (on && !p.active) return;
  p.el.classList.toggle('tvfull', on);
  document.documentElement.classList.toggle('tv-watching', on);
  if (on) {
    lastFocus = null;
    if (document.activeElement && p.el.contains(document.activeElement) === false) document.activeElement.blur();
    p.poke();
  } else {
    p.closeSubsPanel?.();
    setTimeout(focusPlaying, 50);
  }
}
const isFull = () => !!app?.player?.el.classList.contains('tvfull');

function focusPlaying() {
  const id = app.playing?.id;
  const row = id && document.querySelector(`.ch-row[data-id="${CSS.escape(id)}"]`);
  if (row) { row.focus(); return; }
  focusView();
}

const PREFERRED = ['.ch-row.playing', '.g-cell.now', '.bug', '.hit button', '.tile', '.poster-open', '.ch-row', '.set-sec button', '.btn-primary', '.ep'];
function focusView(tries = 0) {
  if (isFull()) return;
  const a = document.activeElement;
  if (a && a !== document.body && a.matches('input, select, textarea')) return;
  if (a && a !== document.body && document.getElementById('view')?.contains(a)) return;
  const view = document.getElementById('view') || document.getElementById('app');
  const list = focusables(view);
  if (!list.length) return;
  let first = null;
  for (const sel of PREFERRED) { first = list.find((el) => el.matches(sel)); if (first) break; }
  // innholdet kommer ofte litt etter (TV-guide, filmer): vent litt på det
  if (!first && tries < 4) { setTimeout(() => focusView(tries + 1), 350); return; }
  focusEl(first || list.find((el) => !el.matches(TEXT_INPUT)) || list[0]);
}

// tekstfelt: OK starter skriving (tastaturet åpnes), Ferdig/Tilbake avslutter
function startTyping(el) {
  el.readOnly = false;
  delete el.dataset.tvro;
  // blur/focus får TV-en til å åpne tastaturet. Den blur-en skal ikke låse feltet igjen (se focusout under):
  // det var derfor søkefeltet ikke tok imot tekst på TV-en.
  el.dataset.tvrefocus = '1';
  el.blur();
  delete el.dataset.tvrefocus;
  el.focus();
  try { el.setSelectionRange(el.value.length, el.value.length); } catch { /* ok */ }
}
document.addEventListener('focusout', (e) => {
  const el = e.target;
  if (el.dataset?.tvrefocus) return;
  if (el.matches?.(TEXT_INPUT) && el.dataset.tvedit) { delete el.dataset.tvedit; el.readOnly = true; el.dataset.tvro = '1'; }
}, true);

// nedtrekkslister: egen velger som fungerer med fjernkontroll
let pickerEl = null;
function closePicker() {
  if (!pickerEl) return false;
  const back = pickerEl._return;
  pickerEl.remove(); pickerEl = null;
  if (back?.isConnected) back.focus();
  return true;
}
function openPicker(sel) {
  closePicker();
  const wrap = document.createElement('div');
  wrap.className = 'modal-wrap tv-picker-wrap';
  wrap._return = document.activeElement;
  const label = sel.closest('label')?.querySelector('b')?.textContent || sel.getAttribute('aria-label') || 'Velg';
  const box = document.createElement('div');
  box.className = 'modal tv-picker';
  const h = document.createElement('h3'); h.textContent = label; box.append(h);
  const opts = document.createElement('div'); opts.className = 'tv-opts';
  [...sel.options].forEach((o, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'tv-opt' + (i === sel.selectedIndex ? ' on' : '');
    b.textContent = o.textContent;
    b.disabled = o.disabled;
    b.addEventListener('click', () => {
      closePicker();
      if (sel.selectedIndex !== i) { sel.selectedIndex = i; sel.dispatchEvent(new Event('change', { bubbles: true })); sel.dispatchEvent(new Event('input', { bubbles: true })); }
    });
    opts.append(b);
  });
  box.append(opts); wrap.append(box);
  wrap.addEventListener('click', (e) => { if (e.target === wrap) closePicker(); });
  document.getElementById('app').append(wrap);
  pickerEl = wrap;
  (opts.querySelector('.on') || opts.querySelector('button'))?.focus();
}

// ---------- kanalnummer med tallknapper ----------
let digits = '', digitTimer = null;
function digit(n) {
  digits = (digits + n).slice(-4);
  let box = document.querySelector('.tv-num');
  if (!box) { box = document.createElement('div'); box.className = 'tv-num'; document.getElementById('app').append(box); }
  box.textContent = digits;
  clearTimeout(digitTimer);
  digitTimer = setTimeout(goDigits, 1500);
}
function goDigits() {
  const n = Number(digits);
  digits = '';
  document.querySelector('.tv-num')?.remove();
  if (!n || !app.lib) return;
  const list = app.zap?.kind === 'live' ? app.zap.list : app.lib.channels;
  const ch = list.find((c) => c.num === n) || app.lib.channels.find((c) => c.num === n);
  if (ch) app.playChannel(ch, list.includes(ch) ? list : undefined, { navigate: true });
  else app.toast(`Fant ingen kanal med nummer ${n}`);
}

// ---------- tilbake ----------
function back() {
  const p = app.player;
  if (document.querySelector('.tv-num')) { digits = ''; document.querySelector('.tv-num').remove(); return; }
  if (closePicker()) return;
  if (app.nextUp?.counting()) { app.nextUp.cancel(); return; }
  if (app.intro?.visible() && document.activeElement?.classList.contains('p-skip')) { app.intro.hide(); return; }
  if (p && !p.r.panel.hidden) { p.closeSubsPanel(); p.r.cc.focus(); return; }
  if (app.closeModal()) return;
  if (isFull()) {
    // kontrollene har fokus: skjul dem først
    if (p.el.contains(document.activeElement)) { document.activeElement.blur(); p.el.classList.add('is-idle'); return; }
    tvFull(false);
    return;
  }
  const a = document.activeElement;
  if (a && a.matches('input, select')) { a.blur(); return; }
  const view = location.hash.replace(/^#\/?/, '').split(/[/?]/)[0] || 'home';
  if (view !== 'home') {
    if (history.length > 1) history.back(); else app.go('#/home');
    return;
  }
  // på forsiden: lukk appen på TV-en
  try { window.tizen?.application?.getCurrentApplication?.().exit(); } catch { /* ikke i Tizen-app */ }
}

// ---------- taster ----------
function onKey(e) {
  const code = e.keyCode;
  const t = e.target;
  const typing = t.matches?.('input:not([type="range"]):not([type="checkbox"]), textarea');
  const p = app.player;
  const live = p?.active && p.item?.live;
  const handled = () => { e.preventDefault(); e.stopImmediatePropagation(); };

  // skjermtastaturet: Ferdig går videre til innholdet under, Avbryt lukker
  if (code === K.IME_DONE) {
    handled();
    setTimeout(() => { t.dispatchEvent(new CustomEvent('tvdone')); t.blur?.(); move('down', t); }, 60);
    return;
  }
  if (code === K.IME_CANCEL) { handled(); t.blur?.(); return; }
  const editing = typing && !t.readOnly;

  // tilbake (Backspace bare når man ikke skriver)
  if (is(code, K.BACK) && !(code === 8 && editing)) { handled(); back(); return; }

  // OK på et tekstfelt: begynn å skrive
  if (code === K.ENTER && typing && t.readOnly && t.dataset.tvro) { handled(); t.dataset.tvedit = '1'; startTyping(t); return; }
  // OK på en innstillingsrad: bruk bryteren eller listen i raden
  if (code === K.ENTER && t.matches?.('label.set-row')) {
    handled();
    const c = t.querySelector(ROW_CTRL);
    if (c?.tagName === 'SELECT') openPicker(c); else c?.click();
    return;
  }
  // OK på en nedtrekksliste: åpne velgeren
  if (code === K.ENTER && t.tagName === 'SELECT') { handled(); openPicker(t); return; }
  // OK på avkrysningsboks
  if (code === K.ENTER && t.matches?.('input[type="checkbox"], input[type="radio"]')) { handled(); t.click(); return; }

  // tallknapper: kanalnummer
  if (!editing && code >= 48 && code <= 57 && app.lib && (live || /^#\/live/.test(location.hash) || isFull())) { handled(); digit(code - 48); return; }
  if (digits && code === K.ENTER) { handled(); clearTimeout(digitTimer); goDigits(); return; }

  // medietaster
  if (p?.active) {
    if (code === K.PLAYPAUSE || code === K.PLAY || code === K.PAUSE) { handled(); if (code === K.PLAY) p.video.play(); else if (code === K.PAUSE) p.video.pause(); else p.toggle(); p.poke(); return; }
    if (code === K.STOP) { handled(); tvFull(false); p.stop(); return; }
    if (code === K.FF || code === K.RW) {
      handled();
      if (p.seekable && isFull()) p.r.seek.focus();
      p.scrub(code === K.FF ? 1 : -1, 3);
      p.poke();
      return;
    }
    if (code === K.INFO) { handled(); p.poke(); return; }
    if (!editing && app.zap && (is(code, K.CH_UP) || is(code, K.CH_DOWN))) { handled(); app.zapBy(is(code, K.CH_UP) ? -1 : 1); p.poke(); return; }
  }

  // fargetaster (går ut av fullskjerm først)
  if (code >= K.RED && code <= K.BLUE && isFull()) tvFull(false);
  if (code === K.RED) { handled(); app.go('#/favorites'); return; }
  if (code === K.GREEN) { handled(); app.go('#/guide'); return; }
  if (code === K.YELLOW) { handled(); const q = $('#q'); if (q) { q.dataset.tvedit = '1'; startTyping(q); } return; }
  if (code === K.BLUE) { handled(); app.go('#/live'); return; }

  const dirs = { [K.LEFT]: 'left', [K.UP]: 'up', [K.RIGHT]: 'right', [K.DOWN]: 'down' };
  const dir = dirs[code];

  // tidslinjen: venstre/høyre spoler, OK hopper med en gang (eller pause/spill)
  if (p && t === p.r.seek) {
    if (dir === 'left' || dir === 'right') { handled(); p.scrub(dir === 'left' ? -1 : 1); return; }
    if (code === K.ENTER) { handled(); if (!p.commitScrub()) p.toggle(); p.poke(); return; }
    if (dir === 'up' || dir === 'down') p.commitScrub();
    if (dir === 'down') { handled(); p.r.pp.focus(); p.poke(); return; }
  }

  // fullskjerm uten kontroller: piler styrer avspillingen
  if (isFull() && p && p.r.panel.hidden && !p.el.contains(document.activeElement) && !p.el.classList.contains('is-error')) {
    if (dir === 'up' || dir === 'down') {
      handled();
      if (live && app.zap) app.zapBy(dir === 'up' ? -1 : 1);
      else showControls();
      p.poke();
      return;
    }
    if (dir === 'left' || dir === 'right') {
      handled();
      // film/serie: vis tidslinjen og spol
      if (!live && p.seekable) { p.r.seek.focus(); p.scrub(dir === 'left' ? -1 : 1); }
      p.poke();
      return;
    }
    if (code === K.ENTER) { handled(); showControls(); return; }
    return;
  }

  // vanlig navigering
  if (dir) {
    // mens man skriver: venstre/høyre flytter markøren
    if (editing && (dir === 'left' || dir === 'right')) return;
    handled();
    move(dir);
    if (p?.el.contains(document.activeElement)) p.poke();
    return;
  }

  // OK på kanalen som allerede spilles: gå til fullskjerm
  if (code === K.ENTER && t.classList?.contains('ch-row') && t.dataset.id === app.playing?.id) { handled(); tvFull(true); return; }
}

function showControls() {
  const p = app.player;
  p.poke();
  (p.el.querySelector('.p-pp') || p.el.querySelector('.p-bottom button'))?.focus();
}

// ---------- oppstart ----------
// Samsung-appen: be om fargetaster, medietaster, kanal og tall (ellers tar TV-en dem selv)
const TIZEN_KEYS = ['MediaPlayPause', 'MediaPlay', 'MediaPause', 'MediaStop', 'MediaFastForward', 'MediaRewind',
  'ChannelUp', 'ChannelDown', 'ColorF0Red', 'ColorF1Green', 'ColorF2Yellow', 'ColorF3Blue', 'Info',
  '0', '1', '2', '3', '4', '5', '6', '7', '8', '9'];
function registerTizenKeys() {
  try {
    const inp = window.tizen && window.tizen.tvinputdevice;
    if (!inp) return;
    for (const k of TIZEN_KEYS) { try { inp.registerKey(k); } catch { /* finnes ikke på denne modellen */ } }
  } catch { /* ikke Tizen */ }
}

export function initTv(theApp) {
  app = theApp;
  registerTizenKeys();
  initSaver(theApp);
  if (/[?&]skjermsparer=1/.test(location.search)) setTimeout(showSaverNow, 1500); // til testing
  document.documentElement.classList.add('tv');
  fit();
  window.addEventListener('resize', fit);
  document.addEventListener('keydown', onKey, true);
  document.addEventListener('focusin', (e) => {
    lastFocus = { el: e.target, id: identity(e.target) };
    // markeringen er på en knapp i spilleren: vis kontrollene så man ser hvor man er
    if (app.player?.el.contains(e.target)) app.player.poke();
  });
  new MutationObserver(() => restoreFocus()).observe(document.getElementById('app'), { childList: true, subtree: true });
  app.tvFull = tvFull;
}

// feil i fullskjerm: sett markeringen på «Prøv igjen» så fjernkontrollen kan brukes med en gang
export function tvOnFailed() {
  if (isFull()) setTimeout(() => app.player.el.querySelector('.p-err-actions button')?.focus(), 30);
}

// kalles av appen etter navigering og når avspilling starter
export function tvAfterRoute() { setTimeout(focusView, 80); }
export function tvOnPlaying() {
  if (!app?.player?.active) return;
  tvFull(true);
}
export function tvOnStopped() { if (isFull()) tvFull(false); }
