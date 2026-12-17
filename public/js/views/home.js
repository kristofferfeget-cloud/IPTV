// Hjem: direkte sport som scorebugs, det som starter snart, sist sett og favoritter
import { store } from '../store.js';
import { esc, hm, logo, pct, left, until, isSport, matchParts, HOUR } from '../util.js';
import { rankSport } from '../sportrank.js';
import { sportOf, crestHtml, markHtml, matchColors, hydrate, patch, onCrests } from '../crests.js';

// kamp: logoene mot hverandre i lagenes farger. Den største kampen får et dobbelt så bredt kort.
function matchCard(entry, mp, hero) {
  const { prog: p, channels } = entry;
  const ch = channels[0];
  const comp = entry.comp || mp.comp || p.sub || p.cat.split(',')[0] || '';
  const sport = sportOf(p, comp);
  const { h, a } = matchColors(mp.home, mp.away, sport);
  return `
    <button class="bug is-match mx ${hero ? 'mx-hero' : ''}" data-play="${esc(ch.id)}" data-epg="${esc(entry.epgId)}" data-s="${p.s}"
      data-mx data-home="${esc(mp.home)}" data-away="${esc(mp.away)}" data-sport="${sport}" data-comp="${esc(comp)}" style="--h:${h};--a:${a}">
      <span class="mx-bg" aria-hidden="true">${markHtml(mp.home, sport, 'h')}${markHtml(mp.away, sport, 'a')}<i class="mx-seam"></i></span>
      <span class="mx-top"><span class="bug-comp">${esc(comp)}</span><span class="live-tag"><i></i>Direkte</span></span>
      <span class="mx-face">
        <span class="mx-team mx-home">${crestHtml(mp.home, sport, 'mx-crest')}<span class="mx-name">${esc(mp.home)}</span></span>
        <span class="mx-vs">mot</span>
        <span class="mx-team mx-away">${crestHtml(mp.away, sport, 'mx-crest')}<span class="mx-name">${esc(mp.away)}</span></span>
      </span>
      <span class="bug-foot">
        <span class="bug-ch">${logo(ch, 'logo-sm')}<span>${esc(ch.name)}</span>${channels.length > 1 ? `<em>+${channels.length - 1}</em>` : ''}</span>
        <span class="bug-clock"><span data-left="${p.e}">${esc(left(p.e))}</span></span>
      </span>
      <span class="bar bar-live"><i data-s="${p.s}" data-e="${p.e}" style="width:${pct(p.s, p.e)}%"></i></span>
    </button>`;
}

function bug(entry, i, list) {
  const { prog: p, channels } = entry;
  const ch = channels[0];
  const mp = entry.mp || matchParts(p.t, p.cat);
  if (mp) return matchCard(entry, mp, entry === list.find((x) => x.mp && x.tier === 0));
  const comp = entry.comp || p.sub || p.cat.split(',')[0] || '';
  return `
    <button class="bug" data-play="${esc(ch.id)}" data-epg="${esc(entry.epgId)}" data-s="${p.s}">
      <span class="bug-comp">${esc(comp)}</span>
      <span class="bug-title">${esc(p.t)}</span>
      <span class="bug-foot">
        <span class="bug-ch">${logo(ch, 'logo-sm')}<span>${esc(ch.name)}</span>${channels.length > 1 ? `<em>+${channels.length - 1}</em>` : ''}</span>
        <span class="bug-clock"><span class="live-tag"><i></i>Direkte</span><span data-left="${p.e}">${esc(left(p.e))}</span></span>
      </span>
      <span class="bar bar-live"><i data-s="${p.s}" data-e="${p.e}" style="width:${pct(p.s, p.e)}%"></i></span>
    </button>`;
}

function soonRow(entry) {
  const { prog: p, channels } = entry;
  const mp = entry.mp || matchParts(p.t, p.cat);
  const comp = entry.comp || mp?.comp || p.sub || p.cat;
  const sport = mp ? sportOf(p, comp) : '';
  return `
    <li>
      <button class="soon" data-detail="${esc(entry.epgId)}" data-s="${p.s}" data-comp="${esc(comp)}">
        <span class="soon-time"><b>${hm(p.s)}</b><small>${esc(until(p.s))}</small></span>
        <span class="soon-main">
          <span class="soon-title">${mp ? `${crestHtml(mp.home, sport, 'crest-sm')}${esc(mp.home)} <span class="vs">mot</span> ${crestHtml(mp.away, sport, 'crest-sm')}${esc(mp.away)}` : esc(p.t)}</span>
          <span class="soon-sub">${esc(comp)}</span>
        </span>
        <span class="soon-ch">${logo(channels[0], 'logo-sm')}<span>${esc(channels[0].name)}</span></span>
      </button>
    </li>`;
}

function tile(ch, app) {
  const { now } = app.epg?.nowNext(ch) || {};
  return `
    <button class="tile" data-play="${esc(ch.id)}">
      ${logo(ch, 'logo-lg')}
      <span class="tile-name">${esc(ch.name)}</span>
      <span class="tile-now">${now ? esc(now.t) : '&nbsp;'}</span>
      ${now ? `<span class="bar"><i data-s="${now.s}" data-e="${now.e}" style="width:${pct(now.s, now.e)}%"></i></span>` : ''}
    </button>`;
}

export function mount(el, r, app) {
  const lib = app.lib;
  let shown = [];

  const draw = () => {
    const epg = app.epg;
    const ready = epg?.status === 'ready';
    const now = Date.now();
    let liveSport = [], soon = [];
    if (ready) {
      // samme kamp på flere kanaler blir ett kort; norske kanaler og de store turneringene først
      liveSport = rankSport(epg.liveNow(now).filter((x) => isSport(x.prog, x.channels[0]))).slice(0, 18);
      soon = rankSport(epg.upcoming(6 * HOUR, now).filter((x) => isSport(x.prog, x.channels[0])), { byTime: true }).slice(0, 12);
    }
    shown = [...liveSport, ...soon];
    const recents = store.recents().map((id) => lib.byId.get(id)).filter(Boolean).slice(0, 12);
    const favs = store.favs().map((id) => lib.byId.get(id)).filter(Boolean);

    let hero;
    if (!lib.epgUrl) {
      hero = `<div class="empty-hero"><h2>Ingen TV-guide koblet til</h2><p>Legg inn en XMLTV-adresse i innstillingene for å se hva som går, og søke etter kamper.</p><a class="btn" href="#/settings">Åpne innstillinger</a></div>`;
    } else if (!ready) {
      const failed = epg?.status === 'error';
      hero = `<div class="empty-hero ${failed ? 'is-error' : 'is-loading'}"><h2>${failed ? 'TV-guiden kunne ikke lastes' : 'Henter TV-guiden'}</h2><p>${failed ? esc(epg.error || '') : 'Store guider kan ta et halvt minutt første gang. Kanalene kan du se med en gang.'}</p>${failed ? '<a class="btn" href="#/settings">Se innstillinger</a>' : '<span class="loader-line"><i></i></span>'}</div>`;
    } else if (!liveSport.length) {
      hero = `<div class="empty-hero"><h2>Ingen sport på akkurat nå</h2><p>${soon.length ? 'Her er det som starter de neste timene.' : 'Søk etter et lag eller en turnering for å finne neste sending.'}</p></div>`;
    } else {
      hero = `<div class="bugs">${liveSport.map(bug).join('')}</div>`;
    }

    el.innerHTML = `
      <div class="home">
        <section class="home-live">
          <header class="sec-head"><h1>Sport akkurat nå</h1>${ready && liveSport.length ? `<span class="sec-count">${liveSport.length} sendinger</span>` : ''}</header>
          ${hero}
        </section>
        ${soon.length ? `
          <section class="home-soon">
            <header class="sec-head"><h2>Starter snart</h2></header>
            <ul class="soon-list">${soon.map(soonRow).join('')}</ul>
          </section>` : ''}
        <div class="home-cols">
          <section>
            <header class="sec-head"><h2>Sist sett</h2></header>
            ${recents.length ? `<div class="tiles">${recents.map((c) => tile(c, app)).join('')}</div>` : `<p class="muted">Kanalene du ser på havner her.</p>`}
          </section>
          <section>
            <header class="sec-head"><h2>Favoritter</h2>${favs.length ? `<a class="sec-link" href="#/live/fav">Vis alle</a>` : ''}</header>
            ${favs.length ? `<div class="tiles">${favs.slice(0, 12).map((c) => tile(c, app)).join('')}</div>` : `<p class="muted">Trykk på stjernen ved en kanal for å legge den til her.</p>`}
          </section>
        </div>
        ${!recents.length && !favs.length ? `
          <section class="home-cats">
            <header class="sec-head"><h2>Kategorier</h2><span class="sec-count">${lib.channels.length.toLocaleString('nb-NO')} kanaler</span></header>
            <div class="chips">${lib.liveCats.slice(0, 40).map((c) => `<a class="chip" href="#/live/${encodeURIComponent(c.id)}">${esc(c.name)}<em>${c.count}</em></a>`).join('')}</div>
          </section>` : ''}
      </div>`;
    hydrate(el);
  };

  el.addEventListener('click', (e) => {
    const play = e.target.closest('[data-play]');
    if (play) return app.playChannel(lib.byId.get(play.dataset.play));
    const det = e.target.closest('[data-detail]');
    if (det) {
      const entry = shown.find((x) => x.epgId === det.dataset.detail && String(x.prog.s) === det.dataset.s);
      if (entry) app.showProgram(entry);
    }
  });

  draw();
  const offs = [app.on('epg', draw), app.on('epg-status', draw), store.onChange((w) => { if (w === 'favs') draw(); }), onCrests(() => patch(el))];
  const t = setInterval(draw, 60_000);
  return { cleanup: () => { offs.forEach((f) => f()); clearInterval(t); } };
}
