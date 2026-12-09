// TV-guide: rutenett med tid bortover og kanaler nedover
import { store } from '../store.js';
import { $, esc, hm, logo, icon, debounce, isSport, startOfDay, dayLabel, MIN, HOUR } from '../util.js';

const ROW = 64;
const PPM = 4.4; // piksler per minutt
const HEAD = 44;

export function mount(el, r, app) {
  const lib = app.lib;
  const epg = app.epg;
  let cat = r.q.get('cat') || (store.favs().length ? 'fav' : 'all');
  let day = Number(r.q.get('day')) || 0;
  let rows = [];
  let from = 0, to = 0;
  const cache = new Map();
  const pending = new Set();
  let range = [-1, -1];

  el.innerHTML = `
    <div class="guide">
      <header class="guide-bar">
        <h1>TV-guide</h1>
        <select id="gCat" aria-label="Kategori"></select>
        <div class="days" role="tablist" aria-label="Dag" id="gDays"></div>
        <button class="btn" id="gNow">${icon('clock')}Nå</button>
      </header>
      <div class="grid-scroll" id="gs">
        <div class="grid-inner" id="gi">
          <div class="grid-head" id="gh"></div>
          <div class="grid-body" id="gb"><div class="g-now" id="gNowLine"></div></div>
        </div>
      </div>
      <div class="guide-msg" id="gMsg" hidden></div>
    </div>`;
  const gs = $('#gs', el), gi = $('#gi', el), gb = $('#gb', el), gh = $('#gh', el);
  const chw = () => parseFloat(getComputedStyle(el.querySelector('.guide')).getPropertyValue('--chw')) || 200;

  function computeWindow() {
    const now = Date.now();
    if (day === 0) {
      from = Math.floor((now - HOUR) / (30 * MIN)) * 30 * MIN;
      const d = new Date(startOfDay(now)); d.setDate(d.getDate() + 1); d.setHours(4);
      to = d.getTime();
    } else {
      const d = new Date(startOfDay(now)); d.setDate(d.getDate() + day);
      from = d.getTime();
      const e = new Date(from); e.setDate(e.getDate() + 1); e.setHours(3);
      to = e.getTime();
    }
  }

  function drawControls() {
    const sel = $('#gCat', el);
    const opts = [{ id: 'fav', name: 'Favoritter' }, { id: 'all', name: 'Alle kanaler' }, ...lib.liveCats];
    sel.innerHTML = opts.map((c) => `<option value="${esc(c.id)}" ${c.id === cat ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
    const days = [0, 1, 2, 3].map((d) => {
      const t = new Date(startOfDay(Date.now())); t.setDate(t.getDate() + d);
      return `<button role="tab" aria-selected="${d === day}" data-day="${d}">${esc(dayLabel(t.getTime()))}</button>`;
    });
    $('#gDays', el).innerHTML = days.join('');
  }

  function buildRows() {
    // kanaler med guide, én rad per EPG-kanal (HD/FHD-varianter slås sammen)
    const seen = new Set();
    rows = [];
    for (const ch of lib.channelsIn(cat, store.favs(), store.recents())) {
      const id = epg?.epgId(ch);
      if (!id || seen.has(id)) continue;
      seen.add(id);
      rows.push({ ch, epgId: id });
    }
  }

  function layout() {
    const w = chw() + ((to - from) / MIN) * PPM;
    gi.style.width = `${w}px`;
    gb.style.height = `${rows.length * ROW}px`;
    // tidslinjal
    let marks = '';
    for (let t = from; t < to; t += 30 * MIN) {
      const x = ((t - from) / MIN) * PPM;
      const d = new Date(t);
      const midnight = d.getHours() === 0 && d.getMinutes() === 0;
      marks += `<span class="gh-mark ${d.getMinutes() === 0 ? 'hour' : ''} ${midnight ? 'midnight' : ''}" style="left:${x}px">${midnight ? esc(dayLabel(t)) : hm(t)}</span>`;
    }
    gh.innerHTML = `<div class="gh-corner">${rows.length} kanaler</div><div class="gh-times" style="width:${w - chw()}px">${marks}</div>`;
    range = [-1, -1];
    drawRows(true);
    drawNow();
  }

  function drawNow() {
    const now = Date.now();
    const line = $('#gNowLine', el);
    if (now < from || now > to) { line.hidden = true; return; }
    line.hidden = false;
    line.style.left = `${chw() + ((now - from) / MIN) * PPM}px`;
    line.dataset.t = hm(now);
  }

  const fetchMissing = debounce(async () => {
    const [a, b] = range;
    const ids = [];
    for (let i = a; i < b; i++) { const id = rows[i]?.epgId; if (id && !cache.has(id) && !pending.has(id)) ids.push(id); }
    if (!ids.length) return;
    ids.forEach((id) => pending.add(id));
    const f = from, t = to;
    try {
      const res = await epg.range(ids, f, t);
      if (f !== from) return;
      for (const id of ids) cache.set(id, res[id] || []);
    } catch { /* prøver ved neste rulling */ }
    ids.forEach((id) => pending.delete(id));
    drawRows(true);
  }, 60);

  function cellsFor(epgId) {
    const progs = cache.get(epgId);
    if (!progs) return '<div class="g-loading"></div>';
    if (!progs.length) return '<div class="g-empty">Ingen programmer i guiden</div>';
    const now = Date.now();
    const ch = rows.find((x) => x.epgId === epgId)?.ch;
    let html = '';
    for (const p of progs) {
      const s = Math.max(p.s, from), e = Math.min(p.e, to);
      if (e <= s) continue;
      const x = ((s - from) / MIN) * PPM;
      const w = ((e - s) / MIN) * PPM - 3;
      const cls = [p.e <= now ? 'past' : '', p.s <= now && p.e > now ? 'now' : '', isSport(p, ch) ? 'sport' : '', w < 70 ? 'tiny' : ''].join(' ');
      html += `<button class="g-cell ${cls}" style="left:${x}px;width:${w}px" data-s="${p.s}" title="${esc(`${hm(p.s)}–${hm(p.e)} ${p.t}`)}"><b>${esc(p.t)}</b><span>${hm(p.s)}–${hm(p.e)}</span></button>`;
    }
    return html;
  }

  function drawRows(force = false) {
    const top = Math.max(0, gs.scrollTop - HEAD), h = gs.clientHeight || 600;
    const a = Math.max(0, Math.floor(top / ROW) - 6);
    const b = Math.min(rows.length, Math.ceil((top + h) / ROW) + 6);
    if (!force && a === range[0] && b === range[1]) return;
    range = [a, b];
    let html = '';
    for (let i = a; i < b; i++) {
      const { ch, epgId } = rows[i];
      const playing = app.playing?.kind === 'live' && epg.epgId(app.playing.ch) === epgId;
      html += `<div class="g-row ${playing ? 'playing' : ''}" style="top:${i * ROW}px" data-epg="${esc(epgId)}">
        <button class="g-ch" data-ch="${esc(ch.id)}" title="Se ${esc(ch.name)}">${logo(ch)}<span>${esc(ch.name)}</span></button>
        <div class="g-progs">${cellsFor(epgId)}</div>
      </div>`;
    }
    const line = $('#gNowLine', el);
    gb.innerHTML = html;
    gb.append(line);
    pinTitles();
    fetchMissing();
  }

  function scrollToNow(smooth = false) {
    const now = Date.now();
    const x = now >= from && now <= to ? ((now - from) / MIN) * PPM - 90 : 0;
    gs.scrollTo({ left: Math.max(0, x), behavior: smooth ? 'smooth' : 'auto' });
  }

  function rebuild(resetScroll = true) {
    if (epg?.status !== 'ready') {
      const msg = $('#gMsg', el);
      msg.hidden = false;
      msg.innerHTML = !lib.epgUrl
        ? '<h2>Ingen TV-guide koblet til</h2><p>Legg inn en XMLTV-adresse i innstillingene.</p><a class="btn" href="#/settings">Åpne innstillinger</a>'
        : epg?.status === 'error' ? `<h2>TV-guiden kunne ikke lastes</h2><p>${esc(epg.error || '')}</p>` : '<h2>Henter TV-guiden</h2><p>Dette tar litt tid første gang.</p><span class="loader-line"><i></i></span>';
      gs.hidden = true;
      return;
    }
    $('#gMsg', el).hidden = true;
    gs.hidden = false;
    computeWindow();
    cache.clear();
    buildRows();
    if (!rows.length) {
      const msg = $('#gMsg', el);
      msg.hidden = false;
      msg.innerHTML = cat === 'fav' ? '<h2>Ingen favoritter med guide</h2><p>Velg en kategori over, eller legg til favoritter fra Direkte.</p>' : '<h2>Ingen kanaler med guide her</h2><p>Kanalene i denne kategorien har ikke programinformasjon.</p>';
      gs.hidden = true;
      return;
    }
    layout();
    if (resetScroll) { gs.scrollTop = 0; if (day === 0) scrollToNow(); else gs.scrollLeft = ((18 * HOUR) / MIN) * PPM - 40; }
  }

  // hendelser
  // titler på programmer som startet før venstre kant flyttes inn i synsfeltet
  function pinTitles() {
    const sl = gs.scrollLeft;
    for (const c of gb.querySelectorAll('.g-cell')) {
      const x = parseFloat(c.style.left), w = parseFloat(c.style.width);
      c.style.paddingLeft = x < sl && x + w > sl + 80 ? `${sl - x + 10}px` : '';
    }
  }
  gs.addEventListener('scroll', () => {
    if (!gs._raf) gs._raf = requestAnimationFrame(() => { gs._raf = 0; drawRows(); pinTitles(); });
  }, { passive: true });
  el.addEventListener('click', (e) => {
    const c = e.target.closest('[data-ch]');
    if (c) return app.playChannel(lib.byId.get(c.dataset.ch), rows.map((x) => x.ch));
    const cell = e.target.closest('.g-cell');
    if (cell) {
      const epgId = cell.closest('.g-row').dataset.epg;
      const p = cache.get(epgId)?.find((x) => String(x.s) === cell.dataset.s);
      if (p) app.showProgram({ prog: p, channels: epg.channelsFor(epgId), epgId });
      return;
    }
    const d = e.target.closest('[data-day]');
    if (d) { day = Number(d.dataset.day); drawControls(); rebuild(); }
  });
  $('#gCat', el).addEventListener('change', (e) => { cat = e.target.value; rebuild(); });
  $('#gNow', el).addEventListener('click', () => {
    if (day !== 0) { day = 0; drawControls(); rebuild(); } else scrollToNow(true);
  });
  const ro = new ResizeObserver(() => drawRows(true));
  ro.observe(gs);

  drawControls();
  rebuild();

  const offs = [
    app.on('epg-status', () => { if (epg?.status === 'ready' && gs.hidden) rebuild(); else if (epg?.status !== 'ready') rebuild(); }),
    app.on('epg', () => { cache.clear(); drawRows(true); }),
    app.on('tick', drawNow),
    app.on('playing', () => drawRows(true)),
  ];
  return { cleanup: () => { offs.forEach((f) => f()); ro.disconnect(); } };
}

