// Filmer og serier (Xtream VOD, eller /movie/ og /series/ fra M3U)
import { store } from '../store.js';
import { $, esc, icon, imgUrl, posterUrl, tokens, debounce, normName } from '../util.js';
import { imdbMatches, imdbOf } from '../imdb.js';

const rating1 = (r) => Number(r).toFixed(1).replace('.', ',');

const PAGE = 90;
const clock = (sec) => {
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60);
  return h ? `${h} t ${m} min` : `${m} min`;
};

const reEsc = (x) => x.replace(/[.*+?^$()|[\]\\{}]/g, '\\$&');
// «Okkupert S01E02 - Tittel» → «Tittel»
const epTitle = (title, show) => title.replace(new RegExp(`^${reEsc(show)}\\s*[-–:]?\\s*`, 'i'), '').replace(/^S\d+\s*E\d+\s*[-–:]?\s*/i, '') || title;

export const favMetaOf = (it, kind) => ({ kind: kind === 'movies' || kind === 'movie' ? 'movie' : 'series', name: it.name, poster: it.poster, cat: it.cat });

// lazy: bildet hentes først når plakaten nærmer seg skjermen
// top: oppføringen på IMDb topp 250 (viser IMDb-karakteren, og plassen når rank er sann)
// versions: flere utgaver av samme tittel (IMDb-listen) – plakaten åpner da en velger
export function posterHtml(it, kind, { lazy = false, top = null, rank = false, title = '', versions = 1 } = {}) {
  const resume = kind === 'movies' ? store.resumeAt(it.id) : 0;
  const fav = store.isFav(it.id);
  const src = it.poster ? esc(imgUrl(posterUrl(it.poster))) : '';
  const name = title || it.name;
  const open = versions > 1 && top ? `data-group="${top.n}"` : `data-open="${esc(it.id)}"`;
  return `
    <div class="poster" data-id="${esc(it.id)}">
      <button class="poster-open" ${open}>
        <span class="poster-img">${src ? `<img ${lazy ? `data-src="${src}"` : `src="${src}"`} alt="" loading="lazy" decoding="async" onerror="this.remove()">` : ''}<b class="poster-fallback">${esc(name)}</b>${top && rank ? `<b class="poster-rank" aria-label="Nummer ${top.n} på IMDb topp 250">${top.n}</b>` : ''}${versions > 1 ? `<span class="poster-versions">${versions} utgaver</span>` : ''}</span>
        <span class="poster-name">${esc(name)}</span>
      </button>
      ${top ? `<span class="poster-rating is-imdb" title="IMDb-karakter"><i>IMDb</i>${rating1(top.r)}</span>` : it.rating ? `<span class="poster-rating">${it.rating.toFixed(1)}</span>` : ''}
      ${resume ? '<span class="poster-resume" title="Påbegynt"></span>' : ''}
      <button class="poster-fav ${fav ? 'on' : ''}" data-fav="${esc(it.id)}" aria-pressed="${fav}" aria-label="${fav ? 'Fjern fra favoritter' : 'Legg til i favoritter'}" title="${fav ? 'Fjern fra favoritter' : 'Legg til i favoritter'}">${icon('star')}</button>
    </div>`;
}

function mountGrid(el, r, app, kind) {
  const lib = app.lib;
  const isMovies = kind === 'movies';
  let cat = r.args[0] || 'all';
  let filter = '';
  let sort = 'added';
  let list = [];
  let shown = 0;
  let io = null;
  let imgIo = null;
  let imdbMap;            // undefined: ikke sjekket ennå, null: listen er ikke klar, Map: funnet
  let imdbWait = null;
  let imdbGroups = new Map(); // plass på listen → { top, rep, versions }
  let alive = true;

  el.innerHTML = `<div class="vod-loading"><span class="loader-line"><i></i></span><p>Henter ${isMovies ? 'filmer' : 'serier'} …</p></div>`;

  const items = () => (isMovies ? lib.movies : lib.series) || [];
  const cats = () => (isMovies ? lib.movieCats : lib.seriesCats) || [];

  // favoritter og påbegynte telles fra de små listene i store, ikke ved å slå opp hver film
  const countIn = (set) => { if (!set.size) return 0; let n = 0; for (const m of items()) if (set.has(m.id)) n++; return n; };
  // IMDb topp 250: finnes i bakgrunnen (i biter, så TV-en ikke fryser) og huskes til neste gang
  function ensureImdb() {
    if (!imdbWait) {
      imdbWait = imdbMatches(kind, items()).then((m) => { imdbMap = m; }, () => { imdbMap = null; })
        .then(() => { imdbWait = null; if (alive && $('#vCats', el)) drawCats(); });
    }
    return imdbWait;
  }
  const imdbCount = () => (imdbMap ? new Set(imdbMap.values()).size : '');

  function specials() {
    const out = [{ id: 'all', name: isMovies ? 'Alle filmer' : 'Alle serier', count: items().length }];
    out.push({ id: 'imdb', name: 'IMDb topp 250', count: imdbCount() });
    const favCount = countIn(store.favSet());
    if (favCount) out.push({ id: 'fav', name: 'Favoritter', count: favCount });
    if (isMovies) {
      const cont = countIn(store.resumeIds());
      if (cont) out.push({ id: 'continue', name: 'Fortsett å se', count: cont });
    }
    return out;
  }
  // sorteringen av hele katalogen huskes, så et kategoribytte bare er en filtrering
  const sorted = {};
  function sortedItems() {
    const all = items();
    if (sorted.src !== all) { for (const k of Object.keys(sorted)) delete sorted[k]; sorted.src = all; }
    if (!sorted[sort]) {
      const l = all.slice();
      if (sort === 'name') { const coll = new Intl.Collator('nb'); l.sort((a, b) => coll.compare(a.name, b.name)); }
      else if (sort === 'rating') l.sort((a, b) => b.rating - a.rating);
      else l.sort((a, b) => b.added - a.added);
      sorted[sort] = l;
    }
    return sorted[sort];
  }

  function shell() {
    el.innerHTML = `
      <div class="vod">
        <aside class="cats" aria-label="Kategorier">
          <label class="mini-search">${icon('search')}<input id="vCatFilter" placeholder="Finn kategori" autocomplete="off"></label>
          <ul class="cat-list" id="vCats"></ul>
          <select class="cat-select" id="vCatSelect" aria-label="Kategori"></select>
        </aside>
        <section class="vod-main">
          <header class="vod-head">
            <h1 id="vTitle"></h1>
            <label class="mini-search">${icon('search')}<input id="vFilter" placeholder="Finn ${isMovies ? 'film' : 'serie'}" autocomplete="off"></label>
            <select id="vSort" aria-label="Sortering">
              <option value="added">Nyeste først</option>
              <option value="name">A til Å</option>
              <option value="rating">Best vurdert</option>
            </select>
          </header>
          <div class="vod-scroll" id="vScroll"><div class="posters" id="vGrid"></div><div class="sentinel" id="vMore"></div></div>
        </section>
      </div>`;
    $('#vCatFilter', el).addEventListener('input', drawCats);
    $('#vCatSelect', el).addEventListener('change', (e) => app.go(`#/${kind}/${encodeURIComponent(e.target.value)}`));
    $('#vFilter', el).addEventListener('input', debounce((e) => { filter = e.target.value; drawGrid(); }, 150));
    $('#vSort', el).addEventListener('change', (e) => { sort = e.target.value; drawGrid(); });
    el.addEventListener('click', (e) => {
      const fb = e.target.closest('[data-fav]');
      if (fb) {
        const it = items().find((x) => x.id === fb.dataset.fav);
        if (!it) return;
        const on = store.toggleFav(it.id, favMetaOf(it, kind));
        fb.classList.toggle('on', on);
        fb.setAttribute('aria-pressed', String(on));
        app.toast(on ? `${it.name} er lagt til i favoritter` : `${it.name} er fjernet fra favoritter`);
        drawCats();
        return;
      }
      const g = e.target.closest('[data-group]');
      if (g) { const grp = imdbGroups.get(Number(g.dataset.group)); if (grp) chooseVersion(grp); return; }
      const p = e.target.closest('[data-open]');
      if (!p) return;
      const it = items().find((x) => x.id === p.dataset.open);
      if (!it) return;
      if (isMovies) openMovie(it, app); else app.go(`#/show/${encodeURIComponent(it.id)}`);
    });
    io = new IntersectionObserver((ents) => { if (ents.some((x) => x.isIntersecting)) more(); }, { root: $('#vScroll', el), rootMargin: '600px' });
    // plakatbilder: hent bare de som er på eller like ved skjermen
    imgIo = new IntersectionObserver((ents) => {
      for (const x of ents) {
        if (!x.isIntersecting) continue;
        const img = x.target;
        imgIo.unobserve(img);
        if (img.dataset.src) { img.src = img.dataset.src; img.removeAttribute('data-src'); }
      }
    }, { root: $('#vScroll', el), rootMargin: '400px 0px' });
    io.observe($('#vMore', el));
  }

  function drawCats() {
    const f = tokens($('#vCatFilter', el)?.value || '');
    const all = cats().filter((c) => !f.length || f.every((t) => norm(c.name).includes(t)));
    const row = (c, sp) => `<li><a href="#/${kind}/${encodeURIComponent(c.id)}" class="${c.id === cat ? 'active' : ''} ${sp ? 'special' : ''}"><span>${esc(c.name)}</span><em>${c.count}</em></a></li>`;
    $('#vCats', el).innerHTML = specials().map((c) => row(c, true)).join('') + '<li class="sep" role="separator"></li>' + all.map((c) => row(c)).join('');
    $('#vCatSelect', el).innerHTML = [...specials(), ...cats()].map((c) => `<option value="${esc(c.id)}" ${c.id === cat ? 'selected' : ''}>${esc(c.name)} (${c.count})</option>`).join('');
  }

  function drawGrid() {
    const grid = $('#vGrid', el);
    $('#vSort', el).disabled = cat === 'imdb';
    let l = sortedItems();
    if (cat === 'imdb') {
      if (imdbMap === undefined) {
        $('#vTitle', el).innerHTML = 'IMDb topp 250';
        grid.innerHTML = `<div class="list-empty">Leter etter IMDb topp 250 i ${isMovies ? 'filmene' : 'seriene'} …</div>`;
        ensureImdb().then(() => { if (alive && cat === 'imdb') drawGrid(); });
        return;
      }
      if (!imdbMap) {
        $('#vTitle', el).innerHTML = 'IMDb topp 250';
        grid.innerHTML = '<div class="list-empty">IMDb-listen lages på serveren nå. Den er klar om noen minutter.</div>';
        imdbMap = undefined;
        return;
      }
      // én plakat per tittel; alle utgavene ligger bak den
      const map = imdbMap;
      imdbGroups = new Map();
      for (const m of items()) {
        const top = map.get(m.id);
        if (!top) continue;
        if (!imdbGroups.has(top.n)) imdbGroups.set(top.n, { top, versions: [] });
        imdbGroups.get(top.n).versions.push(m);
      }
      const f = tokens(filter);
      l = [...imdbGroups.values()].sort((a, b) => a.top.n - b.top.n).map((g) => {
        // plakaten: en utgave med bilde og kortest navn (minst pynt som «EN -» og «4K»)
        g.rep = g.versions.slice().sort((a, b) => (b.poster ? 1 : 0) - (a.poster ? 1 : 0) || a.name.length - b.name.length)[0];
        g.title = `${g.top.t}${g.top.y ? ` (${g.top.y})` : ''}`;
        return g;
      }).filter((g) => !f.length || f.every((t) => normName({ name: g.title }).includes(t) || g.versions.some((m) => normName(m).includes(t))));
      list = l;
      shown = 0;
      $('#vTitle', el).innerHTML = `IMDb topp 250 <em>${l.length.toLocaleString('nb-NO')}</em>`;
      grid.innerHTML = l.length ? '' : `<div class="list-empty">${filter ? 'Ingen treff.' : `Fant ingen av ${isMovies ? 'filmene' : 'seriene'} på IMDb topp 250 hos leverandøren.`}</div>`;
      $('#vScroll', el).scrollTop = 0;
      more();
      return;
    } else if (cat === 'continue') { const s = store.resumeIds(); l = l.filter((m) => s.has(m.id)); }
    else if (cat === 'fav') { const s = store.favSet(); l = l.filter((m) => s.has(m.id)); }
    else if (cat !== 'all') l = l.filter((m) => m.cat === cat);
    const f = tokens(filter);
    if (f.length) l = l.filter((m) => f.every((t) => normName(m).includes(t)));
    list = l;
    shown = 0;
    const c = [...specials(), ...cats()].find((x) => x.id === cat);
    $('#vTitle', el).innerHTML = `${esc(c?.name || '')} <em>${l.length.toLocaleString('nb-NO')}</em>`;
    grid.innerHTML = l.length ? '' : `<div class="list-empty">${filter ? 'Ingen treff.' : 'Ingenting her.'}</div>`;
    $('#vScroll', el).scrollTop = 0;
    more();
  }

  // flere utgaver av samme tittel: velg hvilken
  const QUALITY = [[/\b(4k|uhd|2160p?)\b/i, '4K'], [/\b(fhd|1080p?)\b/i, 'Full HD'], [/\bhd\b|\b720p?\b/i, 'HD'], [/\bhdr|dolby vision|\bdv\b/i, 'HDR'],
    [/norsk tale|\bno[\s-]?dub|\(no\)|\bnorsk\b/i, 'Norsk tale'], [/multi[\s-]?sub/i, 'Flere undertekster'], [/extended|director'?s cut|uncut/i, 'Lengre versjon']];
  function chooseVersion(g) {
    const catName = new Map(cats().map((c) => [c.id, c.name]));
    const vs = g.versions.slice().sort((a, b) => (isMovies ? (store.resumeAt(b.id) ? 1 : 0) - (store.resumeAt(a.id) ? 1 : 0) : 0) || a.name.localeCompare(b.name, 'nb'));
    const poster = g.rep.poster ? `<img src="${esc(imgUrl(posterUrl(g.rep.poster)))}" alt="" decoding="async">` : '';
    const rows = vs.map((m) => {
      const tags = QUALITY.filter(([re]) => re.test(m.name)).map(([, t]) => t);
      const res = isMovies ? store.resumeAt(m.id) : 0;
      const meta = [catName.get(m.cat), ...tags, res ? `Påbegynt, ${clock(res)} inn` : ''].filter(Boolean);
      return `<li><button class="vs-item" data-pick="${esc(m.id)}">
        <span class="vs-text"><span class="vs-name">${esc(m.name)}</span><span class="vs-meta">${meta.map(esc).join('<span class="dot-sep"></span>')}</span></span>
        ${icon('play')}
      </button></li>`;
    }).join('');
    app.modal(`
      <div class="vs-head">
        <div class="vs-poster">${poster}</div>
        <div class="vs-intro">
          <p class="md-imdb"><b>Nr. ${g.top.n}</b> på IMDb topp 250<span class="dot-sep"></span>IMDb ${rating1(g.top.r)} / 10</p>
          <h2>${esc(g.top.t)}${g.top.y ? ` <span class="vs-year">${g.top.y}</span>` : ''}</h2>
          <p class="vs-lead">${vs.length} utgaver hos leverandøren. Velg den du vil se.</p>
        </div>
      </div>
      <ul class="vs-list">${rows}</ul>`, {
      className: 'modal-versions',
      onMount: (box, close) => {
        box.addEventListener('click', (e) => {
          const b = e.target.closest('[data-pick]');
          if (!b) return;
          const it = items().find((x) => x.id === b.dataset.pick);
          if (!it) return;
          close();
          if (isMovies) openMovie(it, app); else app.go(`#/show/${encodeURIComponent(it.id)}`);
        });
      },
    });
  }

  function more() {
    if (shown >= list.length) return;
    const next = list.slice(shown, shown + PAGE);
    shown += next.length;
    const grid = $('#vGrid', el);
    grid.insertAdjacentHTML('beforeend', next.map((it) => (it.versions
      ? posterHtml(it.rep, kind, { lazy: true, top: it.top, rank: true, title: it.title, versions: it.versions.length })
      : posterHtml(it, kind, { lazy: true, top: imdbMap?.get(it.id) || null }))).join(''));
    grid.querySelectorAll('img[data-src]:not([data-lazy])').forEach((img) => { img.dataset.lazy = '1'; imgIo.observe(img); });
  }

  (async () => {
    try {
      if (isMovies) await lib.loadMovies(); else await lib.loadSeries();
    } catch (err) {
      if (alive) el.innerHTML = `<div class="vod-loading is-error"><h2>Fikk ikke hentet ${isMovies ? 'filmer' : 'serier'}</h2><p>${esc(err.message)}</p></div>`;
      return;
    }
    if (!alive) return;
    if (!items().length) {
      el.innerHTML = `<div class="vod-loading"><h2>Ingen ${isMovies ? 'filmer' : 'serier'} i spillelisten</h2></div>`;
      return;
    }
    shell();
    drawCats();
    drawGrid();
    setTimeout(() => { if (alive) ensureImdb(); }, 1200);
    const open = r.q.get('open');
    if (open && isMovies) { const m = items().find((x) => x.id === open); if (m) openMovie(m, app); }
  })();

  return {
    update(nr) {
      const nc = nr.args[0] || 'all';
      if (nc !== cat && $('#vGrid', el)) { cat = nc; drawCats(); drawGrid(); }
      const open = nr.q.get('open');
      if (open && isMovies) { const m = items().find((x) => x.id === open); if (m) openMovie(m, app); }
    },
    cleanup() { alive = false; io?.disconnect(); imgIo?.disconnect(); },
  };
}

export async function openMovie(m, app) {
  const resume = store.resumeAt(m.id);
  const top = imdbOf('movies', m.id);
  const favBtn = () => { const on = store.isFav(m.id); return `<button class="btn ${on ? 'is-on' : ''}" data-act="fav" aria-pressed="${on}">${icon('star')}${on ? 'Favoritt' : 'Legg til favoritt'}</button>`; };
  const draw = (info = {}) => `
    <div class="movie-detail">
      <div class="md-poster">${m.poster || info.movie_image ? `<img src="${esc(imgUrl(posterUrl(info.movie_image || m.poster, 500)))}" alt="" decoding="async">` : ''}</div>
      <div class="md-body">
        <h2>${esc(info.name || m.name)}</h2>
        <p class="md-meta">${[info.releasedate?.slice(0, 4), info.genre, info.duration?.replace(/^0?(\d+):(\d+):\d+$/, (_, h, mm) => `${Number(h)} t ${Number(mm)} min`), top ? '' : m.rating ? `${m.rating.toFixed(1)} / 10` : ''].filter(Boolean).map(esc).join('<span class="dot-sep"></span>')}</p>
        ${top ? `<p class="md-imdb"><b>Nr. ${top.n}</b> på IMDb topp 250<span class="dot-sep"></span>IMDb ${rating1(top.r)} / 10</p>` : ''}
        <p class="md-plot">${esc(info.plot || info.description || (app.lib.kind === 'xtream' ? 'Henter beskrivelse …' : ''))}</p>
        ${info.cast ? `<p class="md-cast"><b>Medvirkende</b> ${esc(info.cast)}</p>` : ''}
        ${info.director ? `<p class="md-cast"><b>Regi</b> ${esc(info.director)}</p>` : ''}
        <div class="row-actions">
          <button class="btn btn-primary" data-act="play">${icon('play')}${resume ? `Fortsett fra ${clock(resume)}` : 'Spill av'}</button>
          ${resume ? '<button class="btn" data-act="restart">Spill fra start</button>' : ''}
          ${favBtn()}
        </div>
      </div>
    </div>`;
  app.modal(draw(m.info || {}), {
    className: 'modal-movie',
    onMount: async (box, close) => {
      box.addEventListener('click', (e) => {
        const b = e.target.closest('[data-act]');
        if (!b) return;
        if (b.dataset.act === 'fav') {
          const on = store.toggleFav(m.id, favMetaOf(m, 'movie'));
          b.outerHTML = favBtn();
          app.toast(on ? `${m.name} er lagt til i favoritter` : `${m.name} er fjernet fra favoritter`);
          return;
        }
        if (b.dataset.act === 'restart') store.setResume(m.id, 0);
        close();
        app.playMovie(m);
      });
      if (!m.info && app.lib.kind === 'xtream') {
        const info = await app.lib.movieInfo(m);
        if (box.isConnected) {
          box.querySelector('.movie-detail').outerHTML = draw(info);
          if (!info.plot && !info.description) box.querySelector('.md-plot').textContent = '';
        }
      }
    },
  });
}

function mountShow(el, r, app) {
  const lib = app.lib;
  let alive = true;
  let season = null;
  el.innerHTML = '<div class="vod-loading"><span class="loader-line"><i></i></span><p>Henter serien …</p></div>';

  (async () => {
    let s;
    try {
      await lib.loadSeries();
      s = lib.series?.find((x) => x.id === r.args[0]);
      if (!s) throw new Error('Fant ikke serien');
      await lib.seriesInfo(s);
    } catch (err) {
      if (alive) el.innerHTML = `<div class="vod-loading is-error"><h2>Fikk ikke åpnet serien</h2><p>${esc(err.message)}</p><a class="btn" href="#/series">Til serier</a></div>`;
      return;
    }
    if (!alive) return;
    const info = s.info || {};
    // «Fortsett»: siste episode som ble spilt (ikke den siste i rekkefølgen med en lagret posisjon).
    // Ble den sett ferdig, foreslår vi neste episode.
    const firstEp = s.episodes[0];
    const secs = (str) => { const m = /^(\d+):(\d+):(\d+)$/.exec(str || ''); return m ? (+m[1]) * 3600 + (+m[2]) * 60 + (+m[3]) : 0; };
    const started = (e) => {
      const t = store.resumeAt(e.id), d = secs(e.duration);
      return t > 0 && !(d && d - t < Math.max(120, d * 0.07));
    };
    let target = firstEp, label = 'Spill første episode';
    const prog = store.showProgress(s.id);
    const pi = prog ? s.episodes.findIndex((e) => e.id === prog.ep) : -1;
    if (pi >= 0 && !prog.fin) {
      target = s.episodes[pi];
      label = `Fortsett sesong ${target.season}, episode ${target.num}`;
    } else if (pi >= 0 && s.episodes[pi + 1]) {
      target = s.episodes[pi + 1];
      label = `Neste: sesong ${target.season}, episode ${target.num}`;
    } else if (pi >= 0) {
      label = 'Se serien fra starten';
    } else {
      // sett før denne endringen: bruk den siste påbegynte episoden
      const old = s.episodes.filter(started);
      if (old.length) { target = old[old.length - 1]; label = `Fortsett sesong ${target.season}, episode ${target.num}`; }
    }
    season = target?.season ?? s.seasons[0]?.n;

    const drawEpisodes = () => {
      const se = s.seasons.find((x) => x.n === season) || s.seasons[0];
      $('#eps', el).innerHTML = (se?.episodes || []).map((e) => {
        const playing = app.playing?.id === e.id;
        const res = started(e);
        const isNext = target && e.id === target.id && firstEp && target.id !== firstEp.id;
        return `
          <li>
            <button class="ep ${playing ? 'playing' : ''} ${isNext ? 'is-next' : ''}" data-ep="${esc(e.id)}">
              <span class="ep-num">${e.num}</span>
              <span class="ep-main"><b>${esc(epTitle(e.title, s.name))}</b>${e.plot ? `<span>${esc(e.plot)}</span>` : ''}</span>
              <span class="ep-dur">${isNext ? esc(label.split(':')[0].startsWith('Neste') ? 'Neste' : 'Fortsett her') : res ? 'Påbegynt' : esc(e.duration?.replace(/^00:(\d+):\d+$/, (_, m) => `${Number(m)} min`) || '')}</span>
              ${icon('play')}
            </button>
          </li>`;
      }).join('');
      el.querySelectorAll('[data-season]').forEach((b) => b.setAttribute('aria-selected', String(Number(b.dataset.season) === season)));
    };

    const top = imdbOf('series', s.id);
    el.innerHTML = `
      <div class="show">
        <a class="back" href="#/series">${icon('back')}Serier</a>
        <header class="show-hero">
          <div class="show-poster">${s.poster ? `<img src="${esc(imgUrl(posterUrl(s.poster, 500)))}" alt="" decoding="async">` : ''}</div>
          <div class="show-body">
            <h1>${esc(s.name)}</h1>
            <p class="md-meta">${[s.year || info.releaseDate?.slice(0, 4), s.genre || info.genre, `${s.seasons.length} sesong${s.seasons.length === 1 ? '' : 'er'}`, top ? '' : s.rating ? `${s.rating.toFixed(1)} / 10` : ''].filter(Boolean).map(esc).join('<span class="dot-sep"></span>')}</p>
            ${top ? `<p class="md-imdb"><b>Nr. ${top.n}</b> på IMDb topp 250<span class="dot-sep"></span>IMDb ${rating1(top.r)} / 10</p>` : ''}
            <p class="md-plot">${esc(s.plot || info.plot || '')}</p>
            <div class="row-actions">
              ${firstEp ? `<button class="btn btn-primary" data-ep="${esc(target.id)}">${icon('play')}${esc(label)}</button>` : ''}
              <button class="btn ${store.isFav(s.id) ? 'is-on' : ''}" data-showfav aria-pressed="${store.isFav(s.id)}">${icon('star')}<span>${store.isFav(s.id) ? 'Favoritt' : 'Legg til favoritt'}</span></button>
            </div>
          </div>
        </header>
        <div class="seasons" role="tablist" aria-label="Sesonger">
          ${s.seasons.map((x) => `<button role="tab" data-season="${x.n}" aria-selected="${x.n === season}">Sesong ${x.n}</button>`).join('')}
        </div>
        <ol class="eps" id="eps"></ol>
      </div>`;
    drawEpisodes();
    el.addEventListener('click', (e) => {
      const fb = e.target.closest('[data-showfav]');
      if (fb) {
        const on = store.toggleFav(s.id, favMetaOf(s, 'series'));
        fb.classList.toggle('is-on', on);
        fb.setAttribute('aria-pressed', String(on));
        fb.querySelector('span').textContent = on ? 'Favoritt' : 'Legg til favoritt';
        app.toast(on ? `${s.name} er lagt til i favoritter` : `${s.name} er fjernet fra favoritter`);
        return;
      }
      const sb = e.target.closest('[data-season]');
      if (sb) { season = Number(sb.dataset.season); drawEpisodes(); return; }
      const eb = e.target.closest('[data-ep]');
      if (eb) { const ep = s.episodes.find((x) => x.id === eb.dataset.ep); if (ep) app.playEpisode(s, ep); }
    });
  })();

  return { cleanup() { alive = false; } };
}

export const movies = { mount: (el, r, app) => mountGrid(el, r, app, 'movies') };
export const series = { mount: (el, r, app) => mountGrid(el, r, app, 'series') };
export const show = { mount: mountShow };
