// Kinomodus for filmer og episoder
import { esc, icon } from '../util.js';

export function mount(el, r, app) {
  const draw = () => {
    const pl = app.playing;
    if (!pl || pl.kind === 'live') {
      el.innerHTML = `<div class="watch-empty">${icon('film')}<p>Ingenting spilles nå.</p><a class="btn" href="#/movies">Til filmer</a></div>`;
      return;
    }
    const back = pl.kind === 'episode' ? `#/show/${encodeURIComponent(pl.show.id)}` : `#/movies/${encodeURIComponent(pl.item.cat)}`;
    const ep = pl.kind === 'episode' ? pl.item : null;
    const nextEp = ep ? pl.show.episodes[pl.show.episodes.indexOf(ep) + 1] : null;
    el.innerHTML = `
      <div class="watch">
        <a class="back" href="${back}">${icon('back')}${pl.kind === 'episode' ? esc(pl.show.name) : 'Filmer'}</a>
        <div class="watch-stage" data-player-slot></div>
        <div class="watch-info">
          <h1>${esc(pl.kind === 'episode' ? pl.show.name : pl.item.name)}</h1>
          ${ep ? `<p class="watch-ep">Sesong ${ep.season}, episode ${ep.num}: ${esc(ep.title)}</p>` : ''}
          ${(ep?.plot || pl.item.info?.plot) ? `<p class="md-plot">${esc(ep?.plot || pl.item.info.plot)}</p>` : ''}
          ${nextEp ? `<button class="btn" id="nextEp">${icon('next')}Neste episode: ${nextEp.num}</button>` : ''}
        </div>
      </div>`;
    el.querySelector('#nextEp')?.addEventListener('click', () => app.playEpisode(pl.show, nextEp));
    app.placePlayer();
  };
  draw();
  const off = app.on('playing', draw);
  return { cleanup: off };
}
