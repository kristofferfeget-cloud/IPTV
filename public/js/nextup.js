// Neste episode: «Neste episode»-knapp under rulleteksten, og «Starter snart …» med
// nedtelling på 5 sekunder når episoden er slutt. Starter neste episode av seg selv.
import { esc, icon } from './util.js';
import { store } from './store.js';

const COUNT = 5;
const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const epTitle = (title, show) => (title || '').replace(new RegExp(`^${reEsc(show)}\\s*[-–:]?\\s*`, 'i'), '').replace(/^S\d+\s*E\d+\s*[-–:]?\s*/i, '') || title || '';

export function setupNextUp(app) {
  const p = app.player;
  const box = document.createElement('div');
  box.className = 'p-next';
  box.hidden = true;
  p.el.append(box);
  let timer = null, mode = null, forId = null;

  const nextEp = () => {
    const pl = app.playing;
    if (pl?.kind !== 'episode') return null;
    const list = pl.show.episodes;
    const i = list.findIndex((e) => e.id === pl.id);
    return i >= 0 ? list[i + 1] || null : null;
  };

  const hide = () => {
    clearInterval(timer);
    timer = null;
    mode = null;
    box.hidden = true;
    box.innerHTML = '';
    p.el.classList.remove('has-next');
  };

  const go = () => {
    const pl = app.playing, n = nextEp();
    hide();
    if (pl && n) app.playEpisode(pl.show, n);
  };

  function show(kind) {
    const n = nextEp();
    if (!n) return;
    clearInterval(timer);
    mode = kind;
    forId = app.playing.id;
    const what = `Sesong ${n.season}, episode ${n.num}`;
    const name = epTitle(n.title, app.playing.show.name);
    if (kind === 'soon') {
      box.innerHTML = `
        <div class="pn-card" role="alertdialog" aria-label="Neste episode starter snart">
          <div class="pn-count" aria-hidden="true">
            <svg viewBox="0 0 44 44"><circle class="pn-track" cx="22" cy="22" r="19"/><circle class="pn-ring" cx="22" cy="22" r="19"/></svg>
            <b>${COUNT}</b>
          </div>
          <div class="pn-body">
            <span class="pn-kicker">Starter snart …</span>
            <b class="pn-title">${esc(what)}</b>
            ${name && name !== what ? `<span class="pn-sub">${esc(name)}</span>` : ''}
            <div class="pn-acts">
              <button class="btn btn-primary" data-next="now">${icon('play')}<span>Spill nå</span></button>
              <button class="btn" data-next="cancel">Avbryt</button>
            </div>
          </div>
        </div>`;
      let left = COUNT;
      const num = box.querySelector('.pn-count b');
      timer = setInterval(() => {
        left -= 1;
        if (left <= 0) go();
        else num.textContent = String(left);
      }, 1000);
    } else {
      box.innerHTML = `<button class="btn btn-primary pn-skip" data-next="now" title="${esc(what)}">${icon('next')}<span>Neste episode</span></button>`;
    }
    box.hidden = false;
    p.el.classList.add('has-next');
    // fjernkontroll/tastatur: OK starter med en gang, Tilbake avbryter
    if (kind === 'soon' && (document.documentElement.classList.contains('tv') || p.el.contains(document.activeElement))) {
      box.querySelector('[data-next="now"]')?.focus();
    }
  }

  box.addEventListener('click', (e) => {
    const b = e.target.closest('[data-next]');
    if (!b) return;
    e.stopPropagation();
    if (b.dataset.next === 'now') go(); else hide();
  });

  // episoden er slutt
  p.addEventListener('ended', () => {
    if (app.playing?.kind !== 'episode') return;
    if (store.settings.autoNext === false) { hide(); return; }
    if (nextEp()) show('soon');
  });

  // rulletekst: siste 7 % (minst 2 minutter) gir en «Neste episode»-knapp
  p.video.addEventListener('timeupdate', () => {
    if (mode === 'soon' || app.playing?.kind !== 'episode') return;
    const v = p.video, d = v.duration;
    if (!isFinite(d) || d < 300) { if (mode) hide(); return; }
    const credits = d - v.currentTime < Math.max(120, d * 0.07);
    if (credits && !mode && nextEp()) show('credits');
    else if (!credits && mode === 'credits') hide();
  });

  app.on('playing', () => { if (app.playing?.id !== forId) hide(); });
  p.addEventListener('stopped', hide);
  p.addEventListener('close', hide);

  app.nextUp = {
    counting: () => mode === 'soon',
    cancel: hide,
  };
}
