// Søk i hele TV-guiden (kamper, programmer), kanaler, filmer og serier
import { esc, hm, logo, pct, left, until, tokens, highlight, matchParts, isSport, dayLabel, imgUrl, posterUrl, icon, normName } from '../util.js';
import { sortChannelsNo } from '../sportrank.js';
import { sportOf, crestHtml, hydrate, patch, onCrests } from '../crests.js';

const FILTERS = [['all', 'Alt'], ['live', 'Direkte nå'], ['sport', 'Sport']];

function hitRow(h, toks, i) {
  const p = h.prog;
  const now = Date.now();
  const isLive = p.s <= now;
  const mp = matchParts(p.t, p.cat);
  const sport = mp ? sportOf(p, mp.comp) : '';
  const title = mp
    ? `<span class="t-home">${crestHtml(mp.home, sport, 'crest-sm')}${highlight(mp.home, toks)}</span><span class="t-vs">mot</span><span class="t-away">${crestHtml(mp.away, sport, 'crest-sm')}${highlight(mp.away, toks)}</span>`
    : highlight(p.t, toks);
  const extra = h.channels.length - 1;
  return `
    <article class="hit ${isLive ? 'is-live' : ''}" data-i="${i}">
      <div class="hit-time">
        ${isLive ? `<span class="live-tag"><i></i>Direkte</span><small data-left="${p.e}">${esc(left(p.e))}</small>` : `<b>${hm(p.s)}</b>${p.s - now < 12 * 3600e3 ? `<small>${esc(until(p.s))}</small>` : ''}`}
      </div>
      <button class="hit-main" data-detail="${i}" data-comp="${esc(mp?.comp || '')}">
        ${mp?.comp ? `<span class="hit-comp">${highlight(mp.comp, toks)}</span>` : ''}
        <span class="hit-title ${mp ? 'is-match' : ''}">${title}</span>
        <span class="hit-sub">${esc(mp?.comp && p.sub ? p.sub : (p.sub || p.cat))}</span>
        ${isLive ? `<span class="bar bar-live"><i data-s="${p.s}" data-e="${p.e}" style="width:${pct(p.s, p.e)}%"></i></span>` : ''}
      </button>
      <div class="hit-ch">
        <button class="ch-btn" data-play="${esc(h.channels[0].id)}" title="${isLive ? 'Se nå' : 'Gå til kanalen'}">${logo(h.channels[0], 'logo-sm')}<span>${esc(h.channels[0].name)}</span>${isLive ? icon('play') : ''}</button>
        ${extra > 0 ? `<button class="ch-more" data-detail="${i}">+${extra} kilde${extra > 1 ? 'r' : ''}</button>` : ''}
      </div>
    </article>`;
}

export function mount(el, r, app) {
  const lib = app.lib;
  let q = '';
  let filter = 'all';
  let hits = [];
  let token = 0;

  const draw = (state) => {
    const toks = tokens(q);
    const now = Date.now();
    const chans = toks.length ? lib.channels.filter((c) => toks.every((t) => c.nameN.includes(t))).slice(0, 24) : [];
    const movies = toks.length && lib.movies ? lib.movies.filter((m) => toks.every((t) => normName(m).includes(t))).slice(0, 12) : [];
    const series = toks.length && lib.series ? lib.series.filter((m) => toks.every((t) => normName(m).includes(t))).slice(0, 12) : [];

    let list = hits;
    if (filter === 'live') list = list.filter((h) => h.prog.s <= now);
    if (filter === 'sport') list = list.filter((h) => isSport(h.prog, h.channels[0]));
    const liveHits = list.filter((h) => h.prog.s <= now);
    const later = list.filter((h) => h.prog.s > now);
    const groups = [];
    for (const h of later) {
      const label = dayLabel(h.prog.s);
      let g = groups[groups.length - 1];
      if (!g || g.label !== label) groups.push((g = { label, items: [] }));
      g.items.push(h);
    }

    const epgState = app.epg?.status;
    let epgNote = '';
    if (!lib.epgUrl) epgNote = '<p class="note">Søk i programmer krever en TV-guide. Legg den inn i innstillingene.</p>';
    else if (epgState === 'loading') epgNote = '<p class="note">TV-guiden lastes fortsatt. Treff i programmer dukker opp når den er klar.</p>';
    else if (epgState === 'error') epgNote = '<p class="note">TV-guiden kunne ikke lastes, så bare kanaler vises.</p>';

    const nothing = state !== 'loading' && !list.length && !chans.length && !movies.length && !series.length;

    el.innerHTML = `
      <div class="search-page">
        <header class="search-head">
          <h1>${q ? `Treff for «${esc(q)}»` : 'Søk'}</h1>
          <div class="chips" role="tablist" aria-label="Filter">
            ${FILTERS.map(([k, n]) => `<button class="chip ${filter === k ? 'on' : ''}" role="tab" aria-selected="${filter === k}" data-filter="${k}">${n}</button>`).join('')}
          </div>
        </header>
        ${epgNote}
        ${!q ? `<div class="search-empty"><h2>Finn kampen</h2><p>Skriv et lag, en turnering eller et program i søkefeltet. Søket går gjennom hele TV-guiden, både det som går nå og de neste dagene.</p>
          <div class="chips">${['Premier League', 'Champions League', 'Eliteserien', 'Formel 1', 'NHL', 'Skiskyting'].map((s) => `<a class="chip" href="#/search?q=${encodeURIComponent(s)}">${s}</a>`).join('')}</div></div>` : ''}
        ${state === 'loading' && !hits.length ? '<div class="loader-line wide"><i></i></div>' : ''}
        ${nothing && q ? `<div class="search-empty"><h2>Ingen treff</h2><p>Prøv et kortere ord, for eksempel bare lagnavnet. ${filter !== 'all' ? 'Eller fjern filteret.' : ''}</p></div>` : ''}
        ${liveHits.length ? `<section class="hit-group"><h2 class="hit-day live">Direkte nå</h2>${liveHits.map((h) => hitRow(h, toks, hits.indexOf(h))).join('')}</section>` : ''}
        ${groups.map((g) => `<section class="hit-group"><h2 class="hit-day">${esc(g.label)}</h2>${g.items.map((h) => hitRow(h, toks, hits.indexOf(h))).join('')}</section>`).join('')}
        ${filter === 'all' && chans.length ? `
          <section class="hit-group"><h2 class="hit-day">Kanaler</h2>
            <div class="tiles">${chans.map((c) => {
              const { now: n } = app.epg?.nowNext(c) || {};
              return `<button class="tile" data-play="${esc(c.id)}">${logo(c, 'logo-lg')}<span class="tile-name">${highlight(c.name, toks)}</span><span class="tile-now">${n ? esc(n.t) : esc(c.catName)}</span></button>`;
            }).join('')}</div>
          </section>` : ''}
        ${filter === 'all' && (movies.length || series.length) ? `
          <section class="hit-group"><h2 class="hit-day">Filmer og serier</h2>
            <div class="posters small">
              ${movies.map((m) => `<a class="poster" href="#/movies/${encodeURIComponent(m.cat)}?open=${encodeURIComponent(m.id)}"><span class="poster-img">${m.poster ? `<img src="${esc(imgUrl(posterUrl(m.poster)))}" alt="" loading="lazy" decoding="async" onerror="this.remove()">` : ''}</span><span class="poster-name">${highlight(m.name, toks)}</span></a>`).join('')}
              ${series.map((s) => `<a class="poster" href="#/show/${encodeURIComponent(s.id)}"><span class="poster-img">${s.poster ? `<img src="${esc(imgUrl(posterUrl(s.poster)))}" alt="" loading="lazy" decoding="async" onerror="this.remove()">` : ''}</span><span class="poster-name">${highlight(s.name, toks)}</span><span class="poster-tag">Serie</span></a>`).join('')}
            </div>
          </section>` : ''}
        ${filter === 'all' && q && lib.kind === 'xtream' && (!lib.movies || !lib.series) ? `<button class="btn-link" id="loadVod">Søk også i filmer og serier</button>` : ''}
      </div>`;
    hydrate(el);
  };

  async function run() {
    const my = ++token;
    hits = [];
    if (!q) return draw('idle');
    draw('loading');
    try {
      const res = app.epg?.status === 'ready' ? await app.epg.search(q) : [];
      if (my !== token) return;
      // samme sending på norsk kanal spilles først
      hits = res.map((h) => ({ ...h, channels: sortChannelsNo(h.channels) }));
    } catch { hits = []; }
    draw('done');
  }

  el.addEventListener('click', async (e) => {
    const f = e.target.closest('[data-filter]');
    if (f) { filter = f.dataset.filter; draw('done'); return; }
    const p = e.target.closest('[data-play]');
    if (p) return app.playChannel(lib.byId.get(p.dataset.play));
    const d = e.target.closest('[data-detail]');
    if (d) return app.showProgram(hits[Number(d.dataset.detail)]);
    if (e.target.closest('#loadVod')) {
      e.target.textContent = 'Henter filmer og serier …';
      try { await Promise.all([lib.loadMovies(), lib.loadSeries()]); } catch (err) { app.toast(err.message, 'error'); }
      draw('done');
    }
  });

  const apply = (nr) => {
    const nq = (nr.q.get('q') || '').trim();
    if (nq === q) return;
    q = nq;
    run();
  };
  apply(r);
  const offs = [app.on('epg-status', () => { if (app.epg?.status === 'ready') run(); else draw('done'); }), onCrests(() => patch(el))];
  return { update: apply, cleanup: () => offs.forEach((f) => f()) };
}
