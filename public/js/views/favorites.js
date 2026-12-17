// Favoritter: kanaler, filmer og serier samlet
import { store } from '../store.js';
import { esc, icon, logo, pct, imgUrl, posterUrl } from '../util.js';
import { openMovie } from './vod.js';

export function mount(el, r, app) {
  const lib = app.lib;

  const draw = () => {
    const ids = store.favs();
    const chans = ids.map((id) => lib.byId.get(id)).filter(Boolean);
    const vod = (prefix) => ids.filter((id) => id.startsWith(prefix) && !lib.byId.has(id)).map((id) => {
      const meta = store.favMeta(id) || {};
      const known = (prefix === 'm' ? lib.movies : lib.series)?.find((x) => x.id === id);
      return { id, name: meta.name || known?.name || 'Ukjent', poster: meta.poster || known?.poster || '' };
    });
    const movies = vod('m');
    const series = vod('s');

    const poster = (it, kind) => `
      <div class="poster" data-id="${esc(it.id)}">
        <button class="poster-open" data-open="${esc(it.id)}" data-kind="${kind}">
          <span class="poster-img">${it.poster ? `<img src="${esc(imgUrl(posterUrl(it.poster)))}" alt="" loading="lazy" decoding="async" onerror="this.remove()">` : ''}<b class="poster-fallback">${esc(it.name)}</b></span>
          <span class="poster-name">${esc(it.name)}</span>
        </button>
        <button class="poster-fav on" data-unfav="${esc(it.id)}" aria-label="Fjern ${esc(it.name)} fra favoritter" title="Fjern fra favoritter">${icon('star')}</button>
      </div>`;

    el.innerHTML = `
      <div class="favs">
        <header class="sec-head"><h1>Favoritter</h1></header>
        ${!chans.length && !movies.length && !series.length ? `
          <div class="empty-hero"><h2>Ingen favoritter ennå</h2><p>Trykk på stjernen ved en kanal, på en film eller serie, eller i spilleren mens du ser. Da havner den her.</p></div>` : ''}
        ${chans.length ? `
          <section>
            <header class="sec-head"><h2>Kanaler</h2><span class="sec-count">${chans.length}</span><a class="sec-link" href="#/live/fav">Åpne i Direkte</a></header>
            <div class="tiles">${chans.map((ch) => {
              const { now } = app.epg?.nowNext(ch) || {};
              return `<div class="tile-wrap"><button class="tile" data-play="${esc(ch.id)}">${logo(ch, 'logo-lg')}<span class="tile-name">${esc(ch.name)}</span><span class="tile-now">${now ? esc(now.t) : '&nbsp;'}</span>${now ? `<span class="bar"><i data-s="${now.s}" data-e="${now.e}" style="width:${pct(now.s, now.e)}%"></i></span>` : ''}</button><button class="poster-fav on" data-unfav="${esc(ch.id)}" aria-label="Fjern ${esc(ch.name)} fra favoritter" title="Fjern fra favoritter">${icon('star')}</button></div>`;
            }).join('')}</div>
          </section>` : ''}
        ${movies.length ? `<section><header class="sec-head"><h2>Filmer</h2><span class="sec-count">${movies.length}</span></header><div class="posters">${movies.map((m) => poster(m, 'movie')).join('')}</div></section>` : ''}
        ${series.length ? `<section><header class="sec-head"><h2>Serier</h2><span class="sec-count">${series.length}</span></header><div class="posters">${series.map((s) => poster(s, 'series')).join('')}</div></section>` : ''}
      </div>`;
  };

  el.addEventListener('click', async (e) => {
    const un = e.target.closest('[data-unfav]');
    if (un) {
      const name = store.favMeta(un.dataset.unfav)?.name || lib.byId.get(un.dataset.unfav)?.name || 'Favoritten';
      store.toggleFav(un.dataset.unfav);
      app.toast(`${name} er fjernet fra favoritter`);
      return;
    }
    const play = e.target.closest('[data-play]');
    if (play) {
      const list = store.favs().map((id) => lib.byId.get(id)).filter(Boolean);
      return app.playChannel(lib.byId.get(play.dataset.play), list);
    }
    const open = e.target.closest('[data-open]');
    if (!open) return;
    if (open.dataset.kind === 'series') return app.go(`#/show/${encodeURIComponent(open.dataset.open)}`);
    try {
      await lib.loadMovies();
      const m = lib.movies?.find((x) => x.id === open.dataset.open);
      if (m) openMovie(m, app); else app.toast('Filmen finnes ikke lenger i spillelisten', 'error');
    } catch (err) { app.toast(err.message, 'error'); }
  });

  draw();
  const offs = [store.onChange((w) => { if (w === 'favs') draw(); }), app.on('epg', draw)];
  return { cleanup: () => offs.forEach((f) => f()) };
}
