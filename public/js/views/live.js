// Direkte: kategorier, kanalliste med nå/neste, og spilleren med programinfo
import { store } from '../store.js';
import { $, esc, hm, logo, pct, left, icon, VList, tokens, debounce, matchParts, dayLabel, norm } from '../util.js';

const ROW = 68;

export function mount(el, r, app) {
  const lib = app.lib;
  let cat = r.args[0] || (store.favs().length ? 'fav' : 'all');
  let filter = '';
  let items = [];

  el.innerHTML = `
    <div class="live">
      <aside class="cats" aria-label="Kategorier">
        <label class="mini-search">${icon('search')}<input id="catFilter" placeholder="Finn kategori" autocomplete="off"></label>
        <ul class="cat-list" id="catList"></ul>
        <select class="cat-select" id="catSelect" aria-label="Kategori"></select>
      </aside>
      <section class="chans" aria-label="Kanaler">
        <header class="chans-head">
          <h1 id="catTitle"></h1>
          <label class="mini-search">${icon('search')}<input id="chFilter" placeholder="Finn kanal" autocomplete="off"></label>
        </header>
        <div class="chan-scroll" id="chanList"></div>
      </section>
      <section class="stage">
        <div class="stage-slot" data-player-slot>
          <div class="stage-empty">${icon('live')}<p>Velg en kanal</p><small>Pil opp og ned bytter kanal mens du ser.</small></div>
        </div>
        <div class="stage-info" id="stageInfo"></div>
      </section>
    </div>`;

  const catList = $('#catList', el), catSelect = $('#catSelect', el);
  const specials = () => [
    { id: 'all', name: 'Alle kanaler', count: lib.channels.length },
    { id: 'fav', name: 'Favoritter', count: store.favs().length },
    { id: 'recent', name: 'Sist sett', count: store.recents().length },
  ];

  function drawCats() {
    const f = tokens($('#catFilter', el).value);
    const cats = lib.liveCats.filter((c) => !f.length || f.every((t) => norm(c.name).includes(t)));
    const row = (c, special) => `<li><a href="#/live/${encodeURIComponent(c.id)}" class="${c.id === cat ? 'active' : ''} ${special ? 'special' : ''}" ${c.id === cat ? 'aria-current="page"' : ''}><span>${esc(c.name)}</span><em>${c.count}</em></a></li>`;
    catList.innerHTML = specials().map((c) => row(c, true)).join('') + '<li class="sep" role="separator"></li>' + cats.map((c) => row(c)).join('');
    catSelect.innerHTML = [...specials(), ...lib.liveCats].map((c) => `<option value="${esc(c.id)}" ${c.id === cat ? 'selected' : ''}>${esc(c.name)} (${c.count})</option>`).join('');
  }

  const rowHtml = (ch) => {
    const { now } = app.epg?.nowNext(ch) || {};
    const playing = app.playing?.kind === 'live' && app.playing.id === ch.id;
    const fav = store.isFav(ch.id);
    return `
      <div class="ch-row ${playing ? 'playing' : ''}" data-id="${esc(ch.id)}" role="button" tabindex="0" aria-label="${esc(ch.name)}${now ? `, nå: ${esc(now.t)}` : ''}">
        <span class="ch-num">${ch.num || ''}</span>
        ${logo(ch)}
        <span class="ch-main">
          <span class="ch-name">${esc(ch.name)}</span>
          <span class="ch-now">${now ? esc(now.t) : '<span class="muted">Ingen programinfo</span>'}</span>
          ${now ? `<span class="bar"><i data-s="${now.s}" data-e="${now.e}" style="width:${pct(now.s, now.e)}%"></i></span>` : ''}
        </span>
        <button class="fav ${fav ? 'on' : ''}" data-fav="${esc(ch.id)}" aria-pressed="${fav}" aria-label="${fav ? 'Fjern fra favoritter' : 'Legg til i favoritter'}" title="${fav ? 'Fjern fra favoritter' : 'Legg til i favoritter'}">${icon('star')}</button>
      </div>`;
  };

  const vlist = new VList($('#chanList', el), { rowHeight: ROW, render: rowHtml });

  function drawChannels(scrollToPlaying = false) {
    let list = lib.channelsIn(cat, store.favs(), store.recents());
    const f = tokens(filter);
    if (f.length) list = list.filter((c) => f.every((t) => c.nameN.includes(t)));
    items = list;
    const c = specials().find((x) => x.id === cat) || lib.liveCats.find((x) => x.id === cat);
    $('#catTitle', el).innerHTML = `${esc(c?.name || 'Kanaler')} <em>${list.length.toLocaleString('nb-NO')}</em>`;
    vlist.setItems(list);
    if (!list.length) {
      vlist.inner.innerHTML = `<div class="list-empty">${cat === 'fav' && !filter ? 'Ingen favoritter ennå. Trykk på stjernen ved en kanal for å legge den til.' : cat === 'recent' && !filter ? 'Kanaler du ser på dukker opp her.' : 'Ingen kanaler passer søket.'}</div>`;
    }
    if (scrollToPlaying && app.playing?.kind === 'live') {
      const i = list.findIndex((x) => x.id === app.playing.id);
      if (i >= 0) vlist.scrollTo(i);
    }
  }

  // programinfo under spilleren
  let infoToken = 0;
  async function drawInfo() {
    const box = $('#stageInfo', el);
    const pl = app.playing;
    if (pl?.kind !== 'live') { box.innerHTML = ''; return; }
    const ch = pl.ch;
    const epg = app.epg;
    const { now } = epg?.nowNext(ch) || {};
    const fav = store.isFav(ch.id);
    const mp = now ? matchParts(now.t, now.cat) : null;
    box.innerHTML = `
      <div class="si-head">
        ${logo(ch, 'logo-lg')}
        <div class="si-ch"><h2>${esc(ch.name)}</h2><span>${esc(ch.catName)}</span></div>
        <button class="btn ${fav ? 'is-on' : ''}" data-fav="${esc(ch.id)}" aria-pressed="${fav}">${icon('star')}${fav ? 'Favoritt' : 'Legg til favoritt'}</button>
      </div>
      ${now ? `
        <div class="si-now">
          <div class="si-when"><span class="live-tag"><i></i>Nå</span><span>${hm(now.s)}–${hm(now.e)}</span><span data-left="${now.e}">${esc(left(now.e))}</span></div>
          <h3 class="${mp ? 'is-match' : ''}">${mp ? `<span>${esc(mp.home)}</span><span>${esc(mp.away)}</span>` : esc(now.t)}</h3>
          ${mp?.comp || now.sub ? `<p class="si-sub">${esc(mp?.comp || now.sub)}</p>` : ''}
          <div class="bar bar-live"><i data-s="${now.s}" data-e="${now.e}" style="width:${pct(now.s, now.e)}%"></i></div>
          <p class="si-desc" id="siDesc"></p>
        </div>
        <h4 class="si-later-h">Senere på ${esc(ch.name)}</h4>
        <ol class="si-later" id="siLater"><li class="muted">Henter …</li></ol>` : `<p class="muted si-none">${epg?.status === 'loading' ? 'TV-guiden lastes …' : 'Ingen programinfo for denne kanalen.'}</p>`}`;
    if (!now) return;
    const token = ++infoToken;
    try {
      const epgId = epg.epgId(ch);
      const sched = await epg.scheduleFor(epgId);
      if (token !== infoToken) return;
      const cur = sched.find((p) => p.s === now.s);
      if (cur?.d) $('#siDesc', el).textContent = cur.d;
      const later = sched.filter((p) => p.s >= now.e).slice(0, 8);
      $('#siLater', el).innerHTML = later.length ? later.map((p) => `
        <li><button class="later" data-s="${p.s}"><b>${hm(p.s)}</b><span>${esc(p.t)}</span>${dayLabel(p.s) !== 'I dag' ? `<em>${esc(dayLabel(p.s))}</em>` : ''}</button></li>`).join('') : '<li class="muted">Ingen flere programmer i guiden.</li>';
      $('#siLater', el).onclick = (e) => {
        const b = e.target.closest('[data-s]');
        if (!b) return;
        const p = later.find((x) => String(x.s) === b.dataset.s);
        if (p) app.showProgram({ prog: p, channels: epg.channelsFor(epgId), epgId });
      };
    } catch { /* uten plan */ }
  }

  // hendelser
  el.addEventListener('click', (e) => {
    const fb = e.target.closest('[data-fav]');
    if (fb) {
      e.stopPropagation();
      const on = store.toggleFav(fb.dataset.fav);
      app.toast(on ? 'Lagt til i favoritter' : 'Fjernet fra favoritter');
      return;
    }
    const row = e.target.closest('.ch-row');
    if (row) app.playChannel(lib.byId.get(row.dataset.id), items, { navigate: false });
  });
  el.addEventListener('keydown', (e) => {
    const row = e.target.closest?.('.ch-row');
    if (row && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); e.stopPropagation(); app.playChannel(lib.byId.get(row.dataset.id), items, { navigate: false }); }
  });
  catSelect.addEventListener('change', () => app.go(`#/live/${encodeURIComponent(catSelect.value)}`));
  $('#catFilter', el).addEventListener('input', drawCats);
  $('#chFilter', el).addEventListener('input', debounce((e) => { filter = e.target.value; drawChannels(); }, 120));

  drawCats();
  drawChannels(true);
  drawInfo();
  if (r.q.get('ch') && (!app.playing || app.playing.id !== r.q.get('ch'))) {
    const ch = lib.byId.get(r.q.get('ch'));
    if (ch) app.playChannel(ch, items, { navigate: false });
  }

  const offs = [
    app.on('playing', () => { vlist.draw(true); drawInfo(); }),
    app.on('epg', () => { vlist.draw(true); drawInfo(); }),
    app.on('epg-status', () => drawInfo()),
    app.on('tick', () => vlist.draw(true)),
    store.onChange((w) => {
      if (w === 'favs') { drawCats(); if (cat === 'fav') drawChannels(); else vlist.draw(true); drawInfo(); }
    }),
  ];

  return {
    update(nr) {
      const nc = nr.args[0] || 'all';
      if (nc !== cat) { cat = nc; drawCats(); drawChannels(true); }
      const id = nr.q.get('ch');
      if (id && app.playing?.id !== id) {
        const ch = lib.byId.get(id);
        if (ch) app.playChannel(ch, items, { navigate: false });
      } else if (id) {
        const i = items.findIndex((x) => x.id === id);
        if (i >= 0) vlist.scrollTo(i);
      }
    },
    cleanup() { offs.forEach((f) => f()); vlist.destroy(); },
  };
}
