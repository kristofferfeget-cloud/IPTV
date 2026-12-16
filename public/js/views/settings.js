// Innstillinger: spillelister, avspilling, TV-guide, konto og passord
import { api, streamUrl } from '../api.js';
import { normalizeServer } from '../source.js';
import { store } from '../store.js';
import { profileForm } from './profiles.js';
import { setTvMode, tvModeSetting } from '../tv.js';
import { $, esc, icon, fullDay, hm, directUrl, LANG_NAMES } from '../util.js';

export function mount(el, r, app) {
  const lib = app.lib;
  const s = () => store.settings;

  let subsStatusText = 'Sjekker OpenSubtitles …';
  const opt = (key, value, label) => `<option value="${value}" ${String(s()[key]) === String(value) ? 'selected' : ''}>${label}</option>`;

  const epgState = () => {
    const epg = app.epg;
    if (!lib.epgUrl) return 'Ikke koblet til';
    if (epg?.status === 'ready') return `Klar, ${(epg.info?.programmes || 0).toLocaleString('nb-NO')} programmer`;
    if (epg?.status === 'error') return `Feilet: ${esc(epg.error || '')}`;
    return 'Laster …';
  };

  const draw = () => {
    const acc = lib.account;
    const epg = app.epg;
    const active = store.active;
    el.innerHTML = `
      <div class="settings">
        <h1>Innstillinger</h1>

        <section class="set-sec">
          <header><h2>Spillelister</h2><p>Lagres på kontoen til ${esc(app.user?.name || 'deg')}, så de er der på alle enheter. Hver skjerm husker hvilken den bruker.</p></header>
          <ul class="plist">
            ${store.profiles.map((p) => `
              <li class="${p.id === active?.id ? 'active' : ''}">
                <button class="plist-main" data-use="${esc(p.id)}" ${p.id === active?.id ? 'aria-current="true"' : ''}>
                  <b>${esc(p.name)}</b><span>${p.kind === 'xtream' ? 'Xtream Codes' : 'M3U'}${p.id === active?.id ? '  <em>På denne skjermen</em>' : ''}</span>
                </button>
                <button class="icon-btn" data-edit="${esc(p.id)}" title="Endre" aria-label="Endre ${esc(p.name)}">${icon('settings')}</button>
                <button class="icon-btn danger" data-del="${esc(p.id)}" title="Slett" aria-label="Slett ${esc(p.name)}">${icon('trash')}</button>
              </li>`).join('')}
          </ul>
          <button class="btn" id="addP">${icon('plus')}Legg til spilleliste</button>
          <label class="set-row"><span><b>Bytt til ledig linje automatisk</b><small>Har du flere innlogginger hos samme leverandør, for eksempel én per skjerm, legg dem inn over. Er linjen opptatt, spiller kanalen på en ledig innlogging i stedet. Da kan dere se hver deres kanal på flere skjermer samtidig.</small></span>
            <input type="checkbox" class="switch" data-set="autoLine" ${s().autoLine !== false ? 'checked' : ''}></label>
        </section>

        ${acc ? `
        <section class="set-sec">
          <header><h2>Abonnement</h2></header>
          <dl class="facts">
            <div><dt>Status</dt><dd>${acc.status === 'Active' ? 'Aktivt' : esc(acc.status || 'Ukjent')}${acc.trial ? ' (prøveperiode)' : ''}</dd></div>
            <div><dt>Utløper</dt><dd>${acc.expires ? esc(fullDay(acc.expires)) : 'Aldri'}</dd></div>
            <div><dt>Strømmer i bruk</dt><dd id="accActive">${acc.activeCons} av ${acc.maxConnections ?? '?'}</dd></div>
            <div><dt>Kanaler</dt><dd>${lib.channels.length.toLocaleString('nb-NO')}</dd></div>
          </dl>
        </section>` : ''}

        <section class="set-sec">
          <header><h2>Innhold</h2></header>
          <label class="set-row"><span><b>Skjul voksent innhold</b><small>Skjuler XXX- og pornokategorier, -kanaler, -filmer og -serier overalt i appen. Gjelder brukeren din på alle skjermer.</small></span>
            <input type="checkbox" class="switch" data-set="hideAdult" ${s().hideAdult !== false ? 'checked' : ''}></label>
        </section>

        <section class="set-sec">
          <header><h2>Avspilling</h2></header>
          <label class="set-row"><span><b>Spill neste episode automatisk</b><small>Når en episode er slutt, vises «Starter snart …» med nedtelling i 5 sekunder før neste episode starter.</small></span>
            <input type="checkbox" class="switch" data-set="autoNext" ${s().autoNext !== false ? 'checked' : ''}></label>
          <label class="set-row"><span><b>Hopp over intro automatisk</b><small>Når introen i en serie er kjent, hoppes den over uten at du trykker «Hopp over intro».</small></span>
            <input type="checkbox" class="switch" data-set="autoSkipIntro" ${s().autoSkipIntro ? 'checked' : ''}></label>
          <label class="set-row"><span><b>Strømformat</b><small>Hvis en kanal hakker eller ikke starter, prøv det andre formatet.</small></span>
            <select data-set="format">${opt('format', 'auto', 'Automatisk')}${opt('format', 'ts', 'MPEG-TS først')}${opt('format', 'hls', 'HLS først')}</select></label>
          ${app.config.transcode ? `
          <label class="set-row"><span><b>Kompatibilitetsmodus</b><small>Serveren gjør om lyden til et format alle nettlesere støtter. Hjelper når det er bilde uten lyd. Virker bare hvis leverandøren godtar strømmer via serveren.</small></span>
            <select data-set="compat">${opt('compat', 'fallback', 'Ved feil')}${opt('compat', 'always', 'Alltid')}${opt('compat', 'off', 'Av')}</select></label>` : ''}
          <label class="set-row"><span><b>Hent strømmen</b><small>Via server fungerer med de fleste leverandører. Direkte betyr at nettleseren henter videoen selv, men mange leverandører tillater ikke det.</small></span>
            <select data-set="source">${opt('source', 'auto', 'Via server, ellers direkte')}${opt('source', 'server', 'Bare via server')}${opt('source', 'direct', 'Bare direkte')}</select></label>
          <details class="adv"><summary>Direkte avspilling blir stoppet av nettleseren?</summary>
            <p class="set-help">Leverandørens videoservere bruker ofte vanlig http, som nettleseren stopper på en sikker side. I Chrome og Edge kan du tillate det for KJ TV: trykk på ikonet til venstre for adressen, velg <b>Nettstedsinnstillinger</b>, finn <b>Usikkert innhold</b> og velg <b>Tillat</b>. Last inn siden på nytt, og velg «Bare direkte» over. Dette virker bare hvis leverandøren tillater nettlesere, og ikke på mobil.</p>
          </details>
        </section>

        <section class="set-sec">
          <header><h2>Tekst</h2><p>${app.config.subtitles ? 'Tekst til filmer og serier hentes fra OpenSubtitles.com. Hver tekst lagres på serveren, så samme episode bare lastes ned én gang.' : 'Søk etter tekst på nett er ikke slått på ennå (serveren mangler en OpenSubtitles-nøkkel). Egne .srt-filer kan du bruke uansett, via tekst-knappen i spilleren.'}</p></header>
          ${app.config.subtitles ? `<p class="set-help" id="subsStatus">${esc(subsStatusText)}</p>` : ''}
          <div class="set-row"><span><b>Språk</b><small>Trykk i den rekkefølgen du foretrekker dem. Det første språket brukes når tekst hentes automatisk.</small></span>
            <div class="lang-picks">${['no', 'en', 'sv', 'da', 'fi', 'de', 'fr', 'es'].map((l) => { const i = (s().subLangs || []).indexOf(l); return `<button class="chip ${i >= 0 ? 'on' : ''}" data-lang="${l}" aria-pressed="${i >= 0}">${i >= 0 ? `<em>${i + 1}</em>` : ''}${LANG_NAMES[l]}</button>`; }).join('')}</div></div>
          <label class="set-row"><span><b>Slå på tekst automatisk</b><small>Henter tekst på det første språket du har valgt når en film eller episode starter. Hver ny tekst bruker én nedlasting av dagskvoten hos OpenSubtitles.</small></span>
            <input type="checkbox" class="switch" data-set="subAuto" ${s().subAuto ? 'checked' : ''} ${app.config.subtitles ? '' : 'disabled'}></label>
          <label class="set-row"><span><b>Tekststørrelse</b></span>
            <select data-set="subSize">${opt('subSize', 's', 'Liten')}${opt('subSize', 'm', 'Normal')}${opt('subSize', 'l', 'Stor')}</select></label>
        </section>

        <section class="set-sec">
          <header><h2>TV-guide</h2></header>
          <dl class="facts">
            <div><dt>Status</dt><dd id="epgState">${epgState()}</dd></div>
            ${epg?.loadedAt ? `<div><dt>Sist hentet</dt><dd>${hm(epg.loadedAt)}</dd></div>` : ''}
          </dl>
          <label class="set-row"><span><b>Tidsforskyvning</b><small>Bruk dette hvis programmene i guiden ligger feil med hele timer.</small></span>
            <select data-set="epgOffset">${[-3, -2, -1, 0, 1, 2, 3].map((h) => opt('epgOffset', h, h === 0 ? 'Ingen' : `${h > 0 ? '+' : ''}${h} t`)).join('')}</select></label>
          <div class="row-actions"><button class="btn" id="reloadEpg" ${lib.epgUrl ? '' : 'disabled'}>${icon('refresh')}Hent TV-guiden på nytt</button></div>
        </section>

        ${app.config.multi ? `
        <section class="set-sec">
          <header><h2>Kontoen din</h2><p>Logget inn som ${esc(app.user?.name || '')}. Din egen lenke er <a href="/${esc(app.user?.key || '')}">${esc(location.host)}/${esc(app.user?.key || '')}</a>.</p></header>
          <form class="pw-form" id="pwForm">
            <label class="field"><span>Nåværende passord</span><input type="password" name="current" autocomplete="current-password" required></label>
            <label class="field"><span>Nytt passord</span><input type="password" name="next" autocomplete="new-password" minlength="6" required></label>
            <p class="form-error" role="alert"></p>
            <div class="row-actions">
              <button class="btn" type="submit">Bytt passord</button>
              <button class="btn" type="button" id="logout">${icon('logout')}Logg ut</button>
            </div>
          </form>
        </section>` : ''}

        <section class="set-sec">
          <header><h2>TV-modus</h2><p>Styring med fjernkontroll og større visning. Slås på automatisk på Samsung- og LG-TV-er.</p></header>
          <label class="set-row"><span><b>TV-modus på denne skjermen</b><small>Piltaster flytter markeringen, OK velger, Tilbake går tilbake. Kanal opp/ned og tallknapper bytter kanal.</small></span>
            <select id="tvMode"><option value="auto" ${tvModeSetting() === 'auto' ? 'selected' : ''}>Automatisk</option><option value="on" ${tvModeSetting() === 'on' ? 'selected' : ''}>På</option><option value="off" ${tvModeSetting() === 'off' ? 'selected' : ''}>Av</option></select></label>
        </section>

        <section class="set-sec">
          <header><h2>Tilkoblingstest</h2><p>Prøver kanallisten og en kanal på hver måte, direkte fra nettleseren og via serveren, og viser hva leverandøren svarer. Stopper avspillingen mens testen går.</p></header>
          <div class="row-actions"><button class="btn" id="runTest">${icon('refresh')}Kjør tilkoblingstest</button></div>
          <ol class="diag" id="diag"></ol>
        </section>

        <section class="set-sec">
          <header><h2>Hurtigtaster</h2></header>
          <dl class="keys">
            <div><dt><kbd>/</kbd></dt><dd>Søk</dd></div>
            <div><dt><kbd>↑</kbd> <kbd>↓</kbd></dt><dd>Forrige og neste kanal</dd></div>
            <div><dt><kbd>Mellomrom</kbd></dt><dd>Spill av og pause</dd></div>
            <div><dt><kbd>F</kbd></dt><dd>Fullskjerm</dd></div>
            <div><dt><kbd>M</kbd></dt><dd>Lyd av og på</dd></div>
            <div><dt><kbd>←</kbd> <kbd>→</kbd></dt><dd>Spol 10 sekunder i filmer</dd></div>
          </dl>
        </section>
      </div>`;
  };

  const openForm = (profile) => {
    app.modal(`<h2 class="modal-h">${profile ? 'Endre spilleliste' : 'Legg til spilleliste'}</h2><div id="pfBox"></div>`, {
      className: 'modal-form',
      onMount: (m, close) => profileForm(m.querySelector('#pfBox'), {
        profile,
        submitLabel: 'Lagre og koble til',
        onCancel: close,
        onSave: async (data) => {
          if (profile) { store.updateProfile(profile.id, data); store.setActive(profile.id); } else store.addProfile(data);
          await store.flush();
          close();
          app.startActive();
        },
      }),
    });
  };

  el.addEventListener('change', (e) => {
    if (e.target.id === 'tvMode') { setTvMode(e.target.value); return; }
    const k = e.target.dataset.set;
    if (!k) return;
    let v = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
    if (k === 'epgOffset') v = Number(v);
    store.set(k, v);
    if (k === 'epgOffset') { app.toast('Tidsforskyvningen er lagret. Guiden lastes på nytt.'); app.startActive(); return; }
    if (k === 'hideAdult') {
      store.flush();
      app.toast(v ? 'Voksent innhold er skjult' : 'Voksent innhold vises');
      app.startActive();
      return;
    }
    app.toast('Lagret');
  });

  el.addEventListener('click', async (e) => {
    const use = e.target.closest('[data-use]');
    if (use) {
      if (use.dataset.use === store.active?.id) return;
      store.setActive(use.dataset.use);
      await store.flush();
      app.startActive();
      return;
    }
    const ed = e.target.closest('[data-edit]');
    if (ed) return openForm(store.profiles.find((p) => p.id === ed.dataset.edit));
    const del = e.target.closest('[data-del]');
    if (del) {
      const p = store.profiles.find((x) => x.id === del.dataset.del);
      app.modal(`<h2 class="modal-h">Slette ${esc(p.name)}?</h2><p>Spillelisten, favorittene og historikken for den fjernes fra kontoen din. IPTV-abonnementet ditt påvirkes ikke.</p><div class="row-actions"><button class="btn btn-danger" id="yes">Slett</button><button class="btn" data-close>Avbryt</button></div>`, {
        onMount: (m, close) => m.querySelector('#yes').addEventListener('click', async () => {
          const wasActive = p.id === store.active?.id;
          store.removeProfile(p.id);
          await store.flush();
          close();
          if (wasActive) app.startActive(); else draw();
        }),
      });
      return;
    }
    if (e.target.closest('#addP')) return openForm(null);
    if (e.target.closest('#runTest')) { runTest(e.target.closest('#runTest')); return; }
    const lb = e.target.closest('[data-lang]');
    if (lb) {
      const list = (s().subLangs || []).slice();
      const i = list.indexOf(lb.dataset.lang);
      if (i >= 0) { if (list.length > 1) list.splice(i, 1); else return app.toast('Velg minst ett språk'); } else list.push(lb.dataset.lang);
      store.set('subLangs', list);
      const y = el.scrollTop;
      draw();
      el.scrollTop = y;
      return;
    }
    if (e.target.closest('#reloadEpg')) {
      app.toast('Henter TV-guiden på nytt');
      app.epg.schedCache.clear();
      app.epg.start(true);
      return;
    }
    if (e.target.closest('#logout')) {
      await store.flush();
      app.player?.stop();
      await api.logout();
      location.href = '/';
    }
  });

  // ---------- tilkoblingstest ----------
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  async function probe(url, opts = {}) {
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), 10_000);
    try {
      const r = await fetch(url, { credentials: opts.credentials || 'omit', cache: 'no-store', referrerPolicy: opts.referrerPolicy, signal: ac.signal });
      let first = '';
      if (r.ok && r.body) {
        const reader = r.body.getReader();
        const chunk = await reader.read();
        first = chunk.value ? new TextDecoder().decode(chunk.value.slice(0, 16)) : '';
        reader.cancel().catch(() => {});
      }
      ac.abort();
      return { status: r.status, ok: r.ok, first };
    } catch (err) {
      return { status: err.name === 'AbortError' ? 'tidsavbrudd' : 'blokkert', error: err.name };
    } finally { clearTimeout(t); }
  }
  const describe = (r) => {
    if (r.ok) return { good: true, text: `Virker (${r.status})` };
    if (r.status === 'blokkert') return { good: false, text: 'Stoppet av nettleseren (leverandøren tillater ikke dette, eller https mangler)' };
    if (r.status === 'tidsavbrudd') return { good: false, text: 'Ingen svar innen 10 sekunder' };
    return { good: false, text: `Avvist av leverandøren (kode ${r.status})` };
  };

  async function runTest(btn) {
    const list = $('#diag', el);
    btn.disabled = true;
    app.player?.stop();
    list.innerHTML = '';
    const results = [];
    const row = (name, r) => {
      const d = describe(r);
      results.push({ test: name, status: r.status, error: r.error });
      list.insertAdjacentHTML('beforeend', `<li class="${d.good ? 'ok' : 'bad'}"><b>${esc(name)}</b><span>${esc(d.text)}</span></li>`);
    };
    const p = lib.profile;
    const ch = (app.playing?.kind === 'live' && app.playing.ch) || lib.byId.get(store.recents()[0]) || lib.channels[0];
    try {
      if (lib.kind === 'xtream') {
        const base = normalizeServer(p.server);
        const qs = `username=${encodeURIComponent(p.username)}&password=${encodeURIComponent(p.password)}`;
        // via server først, så direkte: hvis leverandøren knytter kontoen til IP-en som sist
        // hentet kanallisten, er det hjemme-IP-en som gjelder når videoen testes
        try { await api.xtream(p); row('Kanalliste via server', { status: 200, ok: true }); } catch (err) { row('Kanalliste via server', { status: err.status || 'feil' }); }
        await sleep(1000);
        row('Kanalliste direkte', await probe(`${directUrl(base)}/player_api.php?${qs}`));
      }
      await sleep(1500);
      const cands = lib.liveCandidates(ch, { format: 'ts' });
      const ts = cands.find((c) => c.engine === 'mpegts') || cands[0];
      const hls = cands.find((c) => c.engine === 'hls');
      list.insertAdjacentHTML('beforeend', `<li class="info"><span>Testkanal: ${esc(ch.name)}</span></li>`);
      row('Video direkte', await probe(directUrl(ts.url)));
      await sleep(3000);
      row('Video direkte uten henvisning', await probe(directUrl(ts.url), { referrerPolicy: 'no-referrer' }));
      await sleep(3000);
      if (hls && hls.url !== ts.url) { row('Video direkte (HLS)', await probe(directUrl(hls.url))); await sleep(3000); }
      row('Video via server', await probe(streamUrl(ts.url), { credentials: 'same-origin' }));
      const st = await app.player?.accountStatus?.().catch(() => null);
      if (st) list.insertAdjacentHTML('beforeend', `<li class="info"><span>Leverandøren melder ${st.active} av ${st.max} strømmer i bruk.</span></li>`);
      results.push({ test: 'aktive', status: st ? `${st.active}/${st.max}` : 'ukjent' });
    } finally {
      api.diag({ kind: 'test', results });
      btn.disabled = false;
    }
  }

  el.addEventListener('submit', async (e) => {
    if (e.target.id !== 'pwForm') return;
    e.preventDefault();
    const f = e.target;
    const err = f.querySelector('.form-error');
    err.textContent = '';
    try {
      await api.changePassword(f.current.value, f.next.value);
      f.reset();
      app.toast('Passordet er byttet');
    } catch (ex) { err.textContent = ex.message; }
  });

  draw();
  const setSubsStatus = (t) => { subsStatusText = t; const d = $('#subsStatus', el); if (d) d.textContent = t; };
  const showSubsStatus = () => {
    if (!app.config.subtitles) return;
    api.subsStatus().then((st) => {
      if (st.keyOk === false) { setSubsStatus(`OpenSubtitles svarer med feil: ${st.error}`); return; }
      const acct = st.loggedIn ? `Innlogget hos OpenSubtitles${st.vip ? ' som VIP' : ''}` : 'Bruker den anonyme kvoten hos OpenSubtitles (ikke innlogget)';
      const left = st.remaining != null ? `, ${st.remaining} nedlastinger igjen i dag` : '';
      setSubsStatus(`${acct}${left}. Nye tekster hentet i dag: ${st.today} av maks ${st.limit}.`);
    }).catch(() => {});
  };
  showSubsStatus();
  // hent fersk status fra leverandøren
  if (lib.kind === 'xtream') app.player?.accountStatus?.().then((st) => { const d = $('#accActive', el); if (st && d) d.textContent = `${st.active} av ${st.max}`; }).catch(() => {});
  const off = app.on('epg-status', () => { const d = $('#epgState', el); if (d) d.innerHTML = epgState(); });
  return { cleanup: off };
}
