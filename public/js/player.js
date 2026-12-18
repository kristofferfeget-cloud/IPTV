// Videospilleren. Prøver hver kandidat i tur og orden (TS, HLS, kompatibilitetsmodus)
// til noe spiller, og kobler til på nytt hvis en direktesending faller ut.
import { api, streamUrl, transcodeUrl } from './api.js';
import { icon, esc, hm, pct, clamp, directUrl, LANG_NAMES } from './util.js';
import { store } from './store.js';

// Leverandørkoder: «opptatt» (grense for tilkoblinger/kvote) og «avvist» (konto/IP)
const LIMIT_CODES = new Set([429, 456, 458, 460, 461, 462, 509]);
const DENY_CODES = new Set([401, 403, 405, 406, 407, 451]);

const fmtClock = (s) => {
  if (!isFinite(s)) return '';
  s = Math.max(0, Math.floor(s));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`;
};

export class Player extends EventTarget {
  constructor({ canTranscode = false } = {}) {
    super();
    this.canTranscode = canTranscode;
    this.token = 0;
    this.item = null;
    const el = (this.el = document.createElement('div'));
    el.className = 'player is-empty';
    el.tabIndex = -1;
    el.innerHTML = `
      <video playsinline preload="auto"></video>
      <div class="p-shade"></div>
      <div class="p-subs" aria-live="off"></div>
      <div class="p-top">
        <div class="p-id"><span class="p-logo"></span><div class="p-idtext"><div class="p-title"></div><div class="p-sub"></div></div></div>
        <div class="p-dock-actions">
          <button class="icon-btn" data-act="expand" title="Åpne stort" aria-label="Åpne stort">${icon('expand')}</button>
          <button class="icon-btn" data-act="close" title="Stopp og lukk" aria-label="Stopp og lukk">${icon('x')}</button>
        </div>
      </div>
      <div class="p-center" aria-live="polite">
        <div class="p-spin"></div>
        <div class="p-msg"></div>
        <div class="p-err-actions">
          <button class="btn btn-primary" data-act="retry">${icon('refresh')}Prøv igjen</button>
          <button class="btn" data-act="skip">Neste kanal</button>
        </div>
        <button class="btn btn-primary p-tap" data-act="toggle">${icon('play')}Spill av</button>
      </div>
      <div class="p-bottom">
        <div class="p-prog">
          <span class="p-t0"></span>
          <div class="p-track"><div class="p-fill"></div><div class="p-knob"><span class="p-bubble"></span></div><input type="range" class="p-seek" min="0" max="1000" step="1" value="0" aria-label="Spol"></div>
          <span class="p-t1"></span>
        </div>
        <div class="p-ctrls">
          <button class="icon-btn" data-act="prev" title="Forrige (pil opp)" aria-label="Forrige">${icon('prev')}</button>
          <button class="icon-btn p-pp" data-act="toggle" title="Spill av / pause (mellomrom)" aria-label="Spill av eller pause">${icon('pause')}</button>
          <button class="icon-btn" data-act="next" title="Neste (pil ned)" aria-label="Neste">${icon('next')}</button>
          <div class="p-vol">
            <button class="icon-btn p-mute" data-act="mute" title="Lyd av/på (M)" aria-label="Lyd av eller på">${icon('volume')}</button>
            <input type="range" class="p-volr" min="0" max="1" step="0.05" aria-label="Volum">
          </div>
          <span class="p-live"><i></i>Direkte</span>
          <span class="p-tech"></span>
          <span class="p-flex"></span>
          <button class="icon-btn p-fav" data-act="fav" title="Favoritt" aria-label="Favoritt" aria-pressed="false">${icon('star')}</button>
          <button class="icon-btn p-cc" data-act="subs" title="Tekst (T)" aria-label="Tekst" aria-expanded="false">${icon('cc')}</button>
          <button class="icon-btn" data-act="pip" title="Bilde-i-bilde" aria-label="Bilde-i-bilde">${icon('pip')}</button>
          <button class="icon-btn" data-act="full" title="Fullskjerm (F)" aria-label="Fullskjerm">${icon('full')}</button>
        </div>
      </div>
      <div class="p-panel" role="dialog" aria-label="Tekst" hidden></div>`;
    const q = (s) => el.querySelector(s);
    this.video = q('video');
    this.r = {
      logo: q('.p-logo'), title: q('.p-title'), sub: q('.p-sub'), msg: q('.p-msg'), tech: q('.p-tech'),
      t0: q('.p-t0'), t1: q('.p-t1'), fill: q('.p-fill'), seek: q('.p-seek'), track: q('.p-track'), bubble: q('.p-bubble'), vol: q('.p-volr'), mute: q('.p-mute'), pp: q('.p-pp'),
      subs: q('.p-subs'), panel: q('.p-panel'), cc: q('.p-cc'), fav: q('.p-fav'),
    };
    this.subs = null; // { cues, label, offset, fileId, lang }
    this.r.panel.addEventListener('click', (e) => this.onPanelClick(e));
    this.r.panel.addEventListener('change', (e) => this.onPanelFile(e));
    if (!document.pictureInPictureEnabled) q('[data-act="pip"]').remove();

    // volum per enhet
    const dev = store.device;
    this.video.volume = clamp(Number(dev.volume) || 1, 0, 1);
    this.video.muted = !!dev.muted;
    this.syncVolume();

    el.addEventListener('click', (e) => {
      if (e.target.closest('.p-panel')) return;
      const b = e.target.closest('[data-act]');
      if (b) { e.stopPropagation(); this.action(b.dataset.act); return; }
      if (e.target === this.video || e.target.classList.contains('p-shade')) {
        if (this.item && !this.item.live) this.toggle();
        this.poke();
      }
    });
    el.addEventListener('dblclick', (e) => { if (!e.target.closest('.p-bottom, .p-top')) this.fullscreen(); });
    el.addEventListener('pointermove', () => this.poke());
    el.addEventListener('pointerleave', () => { this.overBar = false; if (!this.video.paused) this.goIdle(); });
    // Knappene skjules etter litt. Et klikk på en knapp gir den fokus, og det skal ikke holde
    // knappene fremme for alltid. Bare tastatur/fjernkontroll gjør det (litt lenger).
    el.addEventListener('pointerdown', () => { this.byPointer = true; }, true);
    document.addEventListener('keydown', () => {
      this.byPointer = false;
      if (this.el.contains(document.activeElement)) this.poke();
    }, true);
    // musepeker som hviler over knapperaden: la den stå
    el.querySelectorAll('.p-top, .p-bottom').forEach((bar) => {
      bar.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') this.overBar = true; });
      bar.addEventListener('pointerleave', () => { this.overBar = false; });
    });
    this.r.vol.addEventListener('input', () => {
      this.video.volume = Number(this.r.vol.value);
      this.video.muted = this.video.volume === 0;
      this.saveVolume();
    });
    this.r.seek.addEventListener('input', () => {
      const d = this.video.duration;
      if (isFinite(d)) this.video.currentTime = (Number(this.r.seek.value) / 1000) * d;
    });

    const v = this.video;
    v.addEventListener('playing', () => this.onPlaying());
    v.addEventListener('waiting', () => this.onWaiting());
    v.addEventListener('pause', () => { el.classList.add('is-paused'); this.r.pp.innerHTML = icon('play'); });
    v.addEventListener('play', () => { el.classList.remove('is-paused'); this.r.pp.innerHTML = icon('pause'); });
    v.addEventListener('volumechange', () => this.syncVolume());
    v.addEventListener('timeupdate', () => this.onTime());
    v.addEventListener('loadedmetadata', () => this.onMeta());
    v.addEventListener('ended', () => this.onEnded());
    v.addEventListener('error', () => { if (this.attempt?.engine === 'native' && v.error) this.fail(v.error.code === 4 ? 'Nettleseren kan ikke spille av dette formatet' : 'Avspillingen stoppet', v.error.code === 4); });
  }

  // ---------- offentlig ----------
  play(item) {
    this.stopEngines();
    this.formatTried = false;
    clearTimeout(this.scrubTimer); this.scrubSt = null; this.el.classList.remove('is-scrubbing');
    this.item = item;
    this.attempts = this.buildAttempts(item.candidates || []);
    this.altIdx = 0;
    this.idx = -1;
    this.lastReason = '';
    this.lastHint = '';
    this.limitTries = 0;
    this.directReached = false;
    this.serverRefused = 0;
    this.loggedOk = false;
    this.el.classList.remove('is-empty', 'is-error');
    this.el.classList.toggle('is-live', !!item.live);
    this.clearSubtitles(false);
    this.closeSubsPanel();
    this.r.logo.innerHTML = item.logoHtml || '';
    this.r.title.textContent = item.title || '';
    this.r.sub.textContent = item.sub || '';
    this.r.t0.textContent = this.r.t1.textContent = '';
    this.r.fill.style.width = '0%';
    this.next();
  }

  stop() {
    this.stopEngines();
    clearTimeout(this.scrubTimer); this.scrubSt = null; this.el.classList.remove('is-scrubbing');
    this.clearSubtitles(false);
    this.closeSubsPanel();
    this.item = null;
    this.el.className = 'player is-empty' + (this.el.classList.contains('docked') ? ' docked' : '');
    this.dispatchEvent(new Event('stopped'));
  }

  retry() { if (this.item) this.play(this.item); }

  setInfo({ sub, now } = {}) {
    if (sub !== undefined) this.r.sub.textContent = sub;
    this.liveProg = now || null;
    this.renderLiveProgress();
  }

  toggle() {
    if (!this.item) return;
    if (this.video.paused) this.tryPlay(); else this.video.pause();
  }
  toggleMute() { this.video.muted = !this.video.muted; this.saveVolume(); }
  nudgeVolume(d) { this.video.muted = false; this.video.volume = clamp(this.video.volume + d, 0, 1); this.saveVolume(); }
  seekBy(sec) { if (this.item && !this.item.live && isFinite(this.video.duration)) this.video.currentTime = clamp(this.video.currentTime + sec, 0, this.video.duration); }
  get seekable() { return !!this.item && !this.item.live && !this.attempt?.transcode && isFinite(this.video.duration) && this.video.duration > 0; }

  // Spoling med fjernkontrollen: trykkene samles opp og tidslinjen viser hvor man havner.
  // Hopper først 10 s, så 30 s, 1 min og 2 min jo lenger knappen holdes inne.
  // Videoen hopper først når man slipper, så strømmen slipper å starte på nytt for hvert trykk.
  scrub(dir, mult = 1) {
    if (!this.seekable) return false;
    const v = this.video, now = Date.now();
    const st = this.scrubSt;
    const fresh = !st || now - st.last > 900;
    if (!fresh && now - st.last < 70) { st.last = now; this.armScrub(); return true; } // TV-ens autorepetisjon
    const start = fresh || st.dir !== dir ? now : st.start;
    const held = now - start;
    const step = (held < 1200 ? 10 : held < 3000 ? 30 : held < 6000 ? 60 : 120) * mult;
    const base = fresh ? v.currentTime : st.target;
    const target = clamp(base + dir * step, 0, Math.max(0, v.duration - 2));
    this.scrubSt = { dir, start, last: now, target, from: fresh ? v.currentTime : st.from };
    this.el.classList.add('is-scrubbing');
    this.showPos(target, target - this.scrubSt.from);
    this.armScrub();
    this.poke();
    return true;
  }
  armScrub() {
    clearTimeout(this.scrubTimer);
    this.scrubTimer = setTimeout(() => this.commitScrub(), 750);
  }
  commitScrub() {
    clearTimeout(this.scrubTimer);
    const st = this.scrubSt;
    this.scrubSt = null;
    this.el.classList.remove('is-scrubbing');
    if (!st || !this.seekable) return false;
    this.video.currentTime = st.target;
    this.onTime();
    this.poke();
    return true;
  }
  cancelScrub() { clearTimeout(this.scrubTimer); this.scrubSt = null; this.el.classList.remove('is-scrubbing'); this.onTime(); }
  // tidslinjen: posisjon, tidene og boblen over knotten
  showPos(t, delta) {
    const d = this.video.duration;
    const p = clamp((t / d) * 100, 0, 100);
    this.r.fill.style.width = `${p}%`;
    this.r.track.style.setProperty('--pos', `${p}%`);
    this.r.t0.textContent = fmtClock(t);
    this.r.t1.textContent = `−${fmtClock(d - t)}`;
    this.r.bubble.textContent = delta == null ? fmtClock(t) : `${fmtClock(t)}  ${delta < 0 ? '−' : '+'}${fmtClock(Math.abs(delta))}`;
  }
  fullscreen() {
    if (this.tvToggle) return this.tvToggle();
    if (document.fullscreenElement) return document.exitFullscreen();
    if (this.el.requestFullscreen) { const r = this.el.requestFullscreen(); if (r && r.catch) r.catch(() => {}); }
    else if (this.video.webkitEnterFullscreen) this.video.webkitEnterFullscreen();
  }
  get active() { return !!this.item; }

  // ---------- favoritt ----------
  setFav(on) {
    this.r.fav.classList.toggle('on', !!on);
    this.r.fav.setAttribute('aria-pressed', String(!!on));
    this.r.fav.title = on ? 'Fjern fra favoritter' : 'Legg til i favoritter';
  }

  // ---------- tekst ----------
  // Ekstern tekst (nett eller fil) tegnes av spilleren selv, så den kan forskyves i tid
  // og alltid ligger over kontrollene. Innebygde spor vises av nettleseren.
  setSubtitles(text, { label = 'Tekst', fileId = null, lang = '', offset = 0 } = {}) {
    const cues = parseSubs(text);
    if (!cues.length) throw new Error('Fant ingen tekstlinjer i filen');
    this.disableTracks();
    this.subs = { cues, label, fileId, lang, offset };
    this.el.dataset.subsize = store.settings.subSize || 'm';
    this.el.classList.add('has-subs');
    clearInterval(this.subTimer);
    this.subTimer = setInterval(() => this.renderCues(), 150);
    this.renderCues(true);
    if (!this.r.panel.hidden) this.renderPanel();
  }

  clearSubtitles(notify = true) {
    clearInterval(this.subTimer);
    this.subTimer = null;
    const had = !!this.subs;
    this.subs = null;
    this.r.subs.innerHTML = '';
    this.lastCueKey = '';
    this.el.classList.remove('has-subs');
    if (notify && had) this.dispatchEvent(new CustomEvent('subchoice', { detail: null }));
  }

  nudgeSubs(d) {
    if (!this.subs) return;
    this.subs.offset = Math.round((this.subs.offset + d) * 10) / 10;
    this.renderCues(true);
    this.dispatchEvent(new CustomEvent('subchoice', { detail: this.subChoice() }));
    if (!this.r.panel.hidden) this.renderPanel();
  }

  subChoice() {
    const s = this.subs;
    return s?.fileId ? { fileId: s.fileId, lang: s.lang, label: s.label, offset: s.offset } : null;
  }

  renderCues(force = false) {
    const s = this.subs;
    if (!s) return;
    const t = this.video.currentTime - s.offset;
    const active = s.cues.filter((c) => c.s <= t && c.e > t);
    const key = active.map((c) => c.s).join(',');
    if (!force && key === this.lastCueKey) return;
    this.lastCueKey = key;
    this.r.subs.innerHTML = active.map((c) => `<span>${esc(c.text).replace(/&lt;(\/?)(i|b|u)&gt;/gi, '<$1$2>').replace(/\n/g, '<br>')}</span>`).join('<br>');
  }

  disableTracks() {
    if (this.hls) { try { this.hls.subtitleTrack = -1; this.hls.subtitleDisplay = false; } catch { /* ok */ } }
    for (const t of this.video.textTracks) if (t.mode !== 'disabled') t.mode = 'disabled';
  }

  embeddedTracks() {
    const out = [];
    if (this.hls?.subtitleTracks?.length) {
      this.hls.subtitleTracks.forEach((t, i) => out.push({ id: `hls:${i}`, label: t.name || LANG_NAMES[t.lang] || t.lang || `Spor ${i + 1}`, on: this.hls.subtitleTrack === i && this.hls.subtitleDisplay }));
    } else {
      [...this.video.textTracks].forEach((t, i) => {
        if (t.kind === 'subtitles' || t.kind === 'captions') out.push({ id: `tt:${i}`, label: t.label || LANG_NAMES[t.language] || t.language || `Spor ${i + 1}`, on: t.mode === 'showing' });
      });
    }
    return out;
  }

  toggleSubsPanel() { if (this.r.panel.hidden) this.openSubsPanel(); else this.closeSubsPanel(); }
  openSubsPanel() {
    if (!this.item) return;
    this.r.panel.hidden = false;
    this.r.cc.setAttribute('aria-expanded', 'true');
    this.el.classList.add('panel-open');
    this.renderPanel();
  }
  closeSubsPanel() {
    this.r.panel.hidden = true;
    this.r.cc.setAttribute('aria-expanded', 'false');
    this.el.classList.remove('panel-open');
    this.subResults = null;
  }

  renderPanel(status = '') {
    const s = this.subs;
    const tracks = this.embeddedTracks();
    const anyOn = !!s || tracks.some((t) => t.on);
    const canSearch = !!(this.subtitleSearch && this.item && !this.item.live && this.searchEnabled);
    const res = this.subResults;
    this.r.panel.innerHTML = `
      <div class="sp-head"><b>Tekst</b><button class="icon-btn" data-sp="close" aria-label="Lukk">${icon('x')}</button></div>
      <div class="sp-list">
        <button class="sp-opt ${anyOn ? '' : 'on'}" data-sp="off">${icon('check')}<span>Av</span></button>
        ${tracks.map((t) => `<button class="sp-opt ${t.on ? 'on' : ''}" data-sp="${t.id}">${icon('check')}<span>${esc(t.label)}</span><em>Innebygd</em></button>`).join('')}
        ${s ? `<button class="sp-opt on" data-sp="ext">${icon('check')}<span>${esc(s.label)}</span></button>` : ''}
      </div>
      ${s ? `<div class="sp-offset"><span>Kommer teksten feil?</span><button class="sp-btn" data-off="-0.5" aria-label="Vis teksten et halvt sekund tidligere">−0,5 s</button><b>${s.offset > 0 ? '+' : ''}${s.offset.toFixed(1).replace('.', ',')} s</b><button class="sp-btn" data-off="0.5" aria-label="Vis teksten et halvt sekund senere">+0,5 s</button></div>` : ''}
      <div class="sp-actions">
        ${canSearch ? `<button class="sp-btn wide" data-sp="search">${icon('search')}Finn tekst på nett</button>` : ''}
        <label class="sp-btn wide">${icon('upload')}Bruk fil fra PC-en<input type="file" accept=".srt,.vtt,.txt,text/vtt" hidden></label>
      </div>
      ${this.item?.live && !tracks.length ? '<p class="sp-note">Tekst fra direkte-TV (tekst-TV) kan ikke vises i nettleseren.</p>' : ''}
      ${status ? `<p class="sp-note">${status}</p>` : ''}
      ${res ? (res.length ? `<div class="sp-results">${res.slice(0, 40).map((r, i) => `
        <button class="sp-res ${s?.fileId === r.fileId ? 'on' : ''}" data-res="${i}">
          <b>${esc(LANG_NAMES[r.lang] || r.lang)}</b>
          <span>${esc(r.release || r.title || 'Uten navn')}</span>
          <em>${r.cached ? 'Lagret' : `${r.downloads.toLocaleString('nb-NO')} nedlastinger`}${r.hi ? ', for hørselshemmede' : ''}${r.machine ? ', maskinoversatt' : ''}</em>
        </button>`).join('')}</div>` : '<p class="sp-note">Fant ingen tekst på språkene du har valgt. Du kan velge flere språk under Innstillinger.</p>') : ''}`;
  }

  async onPanelClick(e) {
    const b = e.target.closest('[data-sp], [data-off], [data-res]');
    if (!b) return;
    e.stopPropagation();
    if (b.dataset.off) return this.nudgeSubs(Number(b.dataset.off));
    if (b.dataset.res !== undefined) {
      const r = this.subResults?.[Number(b.dataset.res)];
      if (!r) return;
      this.renderPanel('Henter tekst …');
      try {
        const text = await this.subtitleDownload(r.fileId);
        this.setSubtitles(text, { label: `${LANG_NAMES[r.lang] || r.lang} fra nettet`, fileId: r.fileId, lang: r.lang });
        this.dispatchEvent(new CustomEvent('subchoice', { detail: this.subChoice() }));
        this.closeSubsPanel();
      } catch (err) { this.renderPanel(esc(err.message)); }
      return;
    }
    const v = b.dataset.sp;
    if (v === 'close') return this.closeSubsPanel();
    if (v === 'off') { this.clearSubtitles(); this.disableTracks(); return this.renderPanel(); }
    if (v === 'ext') return;
    if (v === 'search') {
      this.subResults = null;
      this.renderPanel('Søker …');
      try { this.subResults = await this.subtitleSearch(); this.renderPanel(); } catch (err) { this.renderPanel(esc(err.message)); }
      return;
    }
    if (v.startsWith('hls:')) { this.clearSubtitles(); this.hls.subtitleTrack = Number(v.slice(4)); this.hls.subtitleDisplay = true; return this.renderPanel(); }
    if (v.startsWith('tt:')) {
      this.clearSubtitles();
      [...this.video.textTracks].forEach((t, i) => { t.mode = i === Number(v.slice(3)) ? 'showing' : 'disabled'; });
      return this.renderPanel();
    }
  }

  async onPanelFile(e) {
    const f = e.target.files?.[0];
    if (!f) return;
    try {
      const text = await f.text();
      this.setSubtitles(text, { label: f.name.replace(/\.(srt|vtt|txt)$/i, '') });
      this.closeSubsPanel();
    } catch (err) { this.renderPanel(esc(err.message || 'Kunne ikke lese filen')); }
  }

  // ---------- intern ----------
  action(act) {
    if (act === 'toggle') this.toggle();
    else if (act === 'mute') this.toggleMute();
    else if (act === 'full') this.fullscreen();
    else if (act === 'pip') { if (document.pictureInPictureElement) document.exitPictureInPicture(); else this.video.requestPictureInPicture?.().catch(() => {}); }
    else if (act === 'retry') this.retry();
    else if (act === 'prev' || act === 'next' || act === 'skip') this.dispatchEvent(new CustomEvent('zap', { detail: act === 'prev' ? -1 : 1 }));
    else if (act === 'expand' || act === 'close' || act === 'fav') this.dispatchEvent(new Event(act));
    else if (act === 'subs') this.toggleSubsPanel();
  }

  buildAttempts(cands) {
    const s = store.settings;
    const out = [];
    const viaServer = s.source !== 'direct';
    const direct = s.source !== 'server';
    const compat = this.canTranscode && viaServer && s.compat !== 'off' && cands.length;
    const tc = (c) => ({ ...c, engine: 'mpegts', live: true, transcode: true, label: 'Kompatibilitet via server', src: transcodeUrl(c.url) });
    // Via serveren først: et mislykket direkteforsøk kan likevel bruke opp kontoens
    // eneste tilkobling hos leverandøren, så direkte er bare reserve.
    // Har denne enheten erfart at kontoen avviser serveren mens direkte virker, går vi rett på direkte
    const directs = direct ? cands.map((c) => ({ ...c, src: directUrl(c.url), direct: true, label: `${c.label} direkte` })) : [];
    if (direct && store.device[`directFirst:${store.active?.id}`]) out.push(...directs);
    if (compat && s.compat === 'always') out.push(tc(cands[0]));
    if (viaServer) for (const c of cands) out.push({ ...c, src: streamUrl(c.url), label: `${c.label} via server` });
    if (compat && s.compat !== 'always') out.push(tc(cands[0]));
    if (!out.includes(directs[0])) out.push(...directs);
    return out;
  }

  next() {
    this.stopEngines();
    this.reconnects = [];
    this.idx++;
    const a = this.attempts[this.idx];
    if (!a) return this.showError();
    this.attempt = a;
    this.retries = 0;
    this.start(a);
  }

  start(a) {
    const token = ++this.token;
    this.recovered = false;
    this.started = false;
    this.el.classList.remove('is-error', 'needs-tap');
    this.el.classList.add('is-loading');
    this.r.msg.textContent = this.idx === 0 ? 'Kobler til …' : `Prøver ${a.label.toLowerCase()} …`;
    this.r.tech.textContent = a.label;
    clearTimeout(this.watchdog);
    this.watchdog = setTimeout(() => { if (token === this.token && !this.started) this.fail('Ingen bilde etter 20 sekunder', false, `watchdog rs${this.video.readyState}`); }, 20_000);
    try {
      if (a.engine === 'hls') this.startHls(a, token);
      else if (a.engine === 'mpegts') this.startTs(a, token);
      else this.startNative(a);
    } catch (err) {
      this.fail(err.message, false, `start ${err.name}`);
    }
  }

  startHls(a, token) {
    const Hls = window.Hls;
    if (Hls && Hls.isSupported()) {
      const hls = (this.hls = new Hls({
        enableWorker: true, lowLatencyMode: false, backBufferLength: 30, maxBufferLength: 30,
        manifestLoadingMaxRetry: 1, manifestLoadingTimeOut: 10_000, levelLoadingMaxRetry: 2, fragLoadingMaxRetry: 4,
        startPosition: !a.live && this.item.resume ? this.item.resume : -1,
      }));
      hls.on(Hls.Events.ERROR, (_, d) => {
        if (token !== this.token || !d.fatal) return;
        if (d.type === Hls.ErrorTypes.MEDIA_ERROR && !this.recovered) { this.recovered = true; hls.recoverMediaError(); return; }
        const code = d.response?.code;
        if (code >= 400) return this.providerError(code);
        const media = d.type === Hls.ErrorTypes.MEDIA_ERROR;
        this.fail(media ? 'Nettleseren kan ikke spille av formatet' : 'Strømmen svarer ikke', media, `hls ${d.details}`);
      });
      hls.on(Hls.Events.MANIFEST_PARSED, () => { if (token === this.token) this.tryPlay(); });
      hls.loadSource(a.src);
      hls.attachMedia(this.video);
    } else if (this.video.canPlayType('application/vnd.apple.mpegurl')) {
      this.startNative(a);
    } else throw new Error('HLS støttes ikke i denne nettleseren');
  }

  startTs(a, token) {
    const m = window.mpegts;
    if (!m || !m.getFeatureList().mseLivePlayback) throw new Error('MPEG-TS støttes ikke i denne nettleseren');
    const p = (this.mp = m.createPlayer(
      { type: 'mpegts', isLive: a.live !== false, url: new URL(a.src, location.href).href },
      {
        // direkte: hent i selve siden, ikke i en worker, så nettstedstillatelsen for usikkert innhold gjelder
        enableWorker: !a.direct, lazyLoad: false, autoCleanupSourceBuffer: true,
        liveBufferLatencyChasing: true, liveBufferLatencyMaxLatency: 8, liveBufferLatencyMinRemain: 2,
      },
    ));
    p.on(m.Events.ERROR, (type, detail, info) => {
      if (token !== this.token) return;
      if (type === m.ErrorTypes.NETWORK_ERROR) {
        const code = info?.code;
        if (code >= 400) return this.providerError(code);
        if (this.started && this.retries < 3) return this.reconnect();
        this.fail('Strømmen svarer ikke', false, `ts ${detail} ${info?.code ?? ''} ${String(info?.msg || '').slice(0, 40)}`);
      } else this.fail('Nettleseren kan ikke spille av lyd- eller bildeformatet', true, `ts ${type} ${detail}`);
    });
    p.on(m.Events.LOADING_COMPLETE, () => { if (token === this.token && a.live && this.started) this.reconnect(); });
    p.attachMediaElement(this.video);
    p.load();
    this.tryPlay();
  }

  startNative(a) {
    this.video.src = a.src;
    if (!a.live && this.item.resume) {
      this.video.addEventListener('loadedmetadata', () => { try { this.video.currentTime = this.item.resume; } catch { /* ok */ } }, { once: true });
    }
    this.tryPlay();
  }

  tryPlay() {
    const p = this.video.play();
    if (p?.catch) p.catch((err) => {
      if (err.name === 'NotAllowedError') {
        this.el.classList.remove('is-loading');
        this.el.classList.add('needs-tap');
      }
    });
  }

  // direktesendingen falt ut: koble til samme kilde igjen (maks 4 ganger på 30 sekunder)
  reconnect() {
    if (!this.attempt) return;
    const now = Date.now();
    this.reconnects = (this.reconnects || []).filter((t) => now - t < 30_000);
    this.reconnects.push(now);
    if (this.reconnects.length > 4) { this.reconnects = []; this.fail('Strømmen faller ut hele tiden'); return; }
    this.retries++;
    const a = this.attempt, r = this.retries;
    this.stopEngines();
    this.retries = r;
    this.attempt = a;
    this.started = false;
    this.el.classList.add('is-loading');
    this.r.msg.textContent = 'Kobler til på nytt …';
    const token = this.token;
    this.retryTimer = setTimeout(() => { if (token === this.token) this.start(a); }, 2500);
  }

  // leverandøren svarte med en feilkode
  providerError(code) {
    if (!this.item) return;
    api.diag({ kind: 'play', test: `${this.attempt?.direct ? 'direct' : 'server'}-${this.attempt?.engine}${this.attempt?.transcode ? '-tc' : ''}`, status: code });
    if (this.attempt?.direct) this.directReached = true;
    else if (this.directReached && (LIMIT_CODES.has(code) || DENY_CODES.has(code))) {
      // direkte fra nettleseren kom fram, men leverandøren stopper strømmer via serveren
      if (!/kode \d{3}/.test(this.lastReason || '')) this.lastReason = 'Nettleseren kan ikke spille av lyd- eller bildeformatet i denne kanalen';
      this.lastHint = `Leverandøren stopper strømmer som går via serveren (kode ${code}), så kompatibilitetsmodus kan ikke brukes. Prøv en annen variant av kanalen (for eksempel HD i stedet for FHD), eller Edge eller Safari, som støtter flere lydformater.`;
      return this.showError();
    }
    if (LIMIT_CODES.has(code)) {
      // Noen leverandører gir denne koden når linjen ikke tillater formatet (f.eks. bare HLS):
      // prøv det andre formatet via serveren én gang før vi tror at linjen er opptatt
      if (!this.attempt?.direct && !this.attempt?.transcode && !this.formatTried) {
        const eng = this.attempt?.engine;
        const o = this.attempts.findIndex((x, i) => i > this.idx && !x.direct && !x.transcode && x.engine !== eng);
        if (o > 0) { this.formatTried = true; this.idx = o - 1; return this.next(); }
      }
      // linjen er opptatt: prøv samme kanal på en annen innlogging hos samme leverandør
      const alts = this.item.alternates || [];
      if (this.altIdx < alts.length) {
        const next = alts[this.altIdx++];
        this.r.msg.textContent = `Linjen er opptatt, prøver ${next.name} …`;
        this.stopEngines();
        this.attempts = this.buildAttempts(next.candidates);
        this.idx = -1;
        this.limitTries = 0;
        this.formatTried = false;
        return this.next();
      }
      // alle linjene er prøvd: ett nytt forsøk (forrige tilkobling kan henge igjen), så tydelig beskjed
      if (alts.length) {
        this.limitTries++;
        if (this.limitTries <= 1) {
          const a = this.attempts[this.idx];
          this.stopEngines();
          this.attempt = a;
          this.el.classList.add('is-loading');
          this.r.msg.textContent = 'Alle linjene er opptatt. Prøver igjen om 3 sekunder …';
          const token = this.token;
          this.retryTimer = setTimeout(() => { if (token === this.token) this.start(a); }, 3000);
          return;
        }
        this.lastReason = `Ingen av de ${alts.length + 1} linjene dine slapp gjennom (kode ${code})`;
        this.lastHint = 'Enten er linjene i bruk på andre skjermer, eller så avviser leverandøren avspilling via serveren. Sjekker hos leverandøren …';
        this.showError();
        this.explainLimit(code);
        return;
      }
      // ofte teller leverandøren forrige tilkobling noen sekunder til: vent og prøv samme kilde igjen
      this.limitTries++;
      // finnes det et direkteforsøk å gå videre til, holder det med ett nytt forsøk via serveren
      const hasDirect = !this.attempt?.direct && this.attempts.some((x, i) => i > this.idx && x.direct);
      if (this.limitTries <= (hasDirect ? 1 : 3)) {
        const wait = [3000, 6000, 10000][this.limitTries - 1];
        const a = this.attempts[this.idx];
        this.stopEngines();
        this.attempt = a;
        this.el.classList.add('is-loading');
        this.r.msg.textContent = `Kontoen er opptatt hos leverandøren (kode ${code}). Prøver igjen om ${wait / 1000} sekunder …`;
        const token = this.token;
        this.retryTimer = setTimeout(() => { if (token === this.token) this.start(a); }, wait);
        return;
      }
      // serveren avvist: prøv direkte fra nettleseren hvis det finnes et slikt forsøk
      if (!this.attempt?.direct) {
        const d = this.attempts.findIndex((x, i) => i > this.idx && x.direct);
        if (d > 0) { this.serverRefused = code; this.limitTries = 0; this.idx = d - 1; return this.next(); }
      }
      this.lastReason = `Leverandøren sier at kontoen er opptatt (kode ${code})`;
      this.lastHint = 'Lukk andre apper, TV-bokser eller faner som bruker samme IPTV-konto, vent litt og trykk Prøv igjen.';
      this.showError();
      this.explainLimit(code);
      return;
    }
    if (DENY_CODES.has(code) && !this.attempt?.direct) {
      const d = this.attempts.findIndex((x, i) => i > this.idx && x.direct);
      if (d > 0) { this.serverRefused = code; this.idx = d - 1; return this.next(); }
    }
    if (DENY_CODES.has(code)) {
      this.lastReason = `Leverandøren avviste strømmen (kode ${code})`;
      this.lastHint = 'Kontoen kan være utløpt eller sperret, eller leverandøren tillater ikke avspilling via en server.';
      return this.showError();
    }
    if (code === 404) { this.lastReason = 'Kanalen finnes ikke hos leverandøren (kode 404)'; return this.next(); }
    this.fail(`Leverandøren har problemer med kanalen (kode ${code})`);
  }

  // codec-feil: et annet strømformat har samme lyd/bilde, så hopp rett til kompatibilitetsmodus
  fail(reason, codec = false, tech = '') {
    if (this.attempt) api.diag({ kind: 'play', test: `fail-${this.attempt.direct ? 'direct' : 'server'}-${this.attempt.engine}${this.attempt.transcode ? '-tc' : ''}`, status: tech || (codec ? 'codec' : 'net') });
    if (codec && this.attempt?.direct) this.directReached = true;
    if (reason && !/kode \d{3}/.test(this.lastReason || '')) this.lastReason = reason;
    if (!this.item) return;
    if (codec && !this.attempt?.transcode) {
      const tc = this.attempts.findIndex((x, i) => i > this.idx && x.transcode);
      if (tc > 0) this.idx = tc - 1;
    }
    this.next();
  }

  // spør leverandøren hvor mange strømmer den selv mener er i bruk
  async explainLimit(code) {
    if (!this.accountStatus) return;
    const token = this.token;
    let st;
    try { st = await this.accountStatus(); } catch { return; }
    if (!st || token !== this.token || !this.el.classList.contains('is-error')) return;
    const span = this.r.msg.querySelector('span');
    if (!span) return;
    const { active, max } = st;
    span.textContent = active >= max
      ? `Leverandøren melder at ${active} av ${max} strøm${max === 1 ? '' : 'mer'} er i bruk akkurat nå, så kontoen brukes et annet sted (for eksempel på TV-en). Stopp avspillingen der, eller vent til den er ferdig, og trykk Prøv igjen.`
      : `Linjen er ikke i bruk (${active} av ${max} strøm${max === 1 ? '' : 'mer'} ifølge leverandøren), men leverandøren avviser likevel strømmer som går via KJ TV-serveren (kode ${code}). Linjen er trolig låst til én IP-adresse eller internettleverandør, for eksempel der den først ble brukt. Be leverandøren nullstille eller fjerne IP-/ISP-låsen på linjen.`;
  }

  showError() {
    if (this.serverRefused && !this.directReached) {
      this.lastReason = `Leverandøren avviser strømmer via serveren for denne kontoen (kode ${this.serverRefused}), og nettleseren stoppet direkte avspilling`;
      this.lastHint = 'Kontoen kan være låst til Norge eller til én IP-adresse. Be leverandøren åpne den, eller tillat «Usikkert innhold» for denne siden i nettleseren (se Innstillinger) og velg «Bare direkte».';
    }
    this.stopEngines();
    this.el.classList.remove('is-loading');
    this.el.classList.add('is-error');
    const what = this.item?.live ? 'Kanalen starter ikke' : 'Avspillingen starter ikke';
    const hint = this.lastHint || (this.item?.live ? 'Kanalen kan være nede, eller kontoen har nådd grensen for samtidige tilkoblinger.' : 'Filen kan være i et format nettleseren ikke støtter.');
    this.r.msg.innerHTML = `<strong>${what}</strong><span>${esc(this.lastReason || 'Ukjent feil')}. ${esc(hint)}</span>`;
    this.dispatchEvent(new Event('failed'));
  }

  stopEngines() {
    this.token++;
    clearTimeout(this.watchdog);
    clearTimeout(this.waitTimer);
    clearTimeout(this.retryTimer);
    clearTimeout(this.stable);
    if (this.hls) { try { this.hls.destroy(); } catch { /* ok */ } this.hls = null; }
    if (this.mp) {
      try { this.mp.pause(); this.mp.unload(); this.mp.detachMediaElement(); this.mp.destroy(); } catch { /* ok */ }
      this.mp = null;
    }
    const v = this.video;
    if (v.getAttribute('src')) { v.removeAttribute('src'); v.load(); }
    this.attempt = null;
  }

  onPlaying() {
    if (!this.started && this.attempt) {
      // husk at direkte virker for denne kontoen på denne enheten når serveren ble avvist
      if (this.attempt.direct && this.serverRefused && store.active) store.setDevice(`directFirst:${store.active.id}`, true);
      if (!this.loggedOk) { this.loggedOk = true; api.diag({ kind: 'play', test: `ok-${this.attempt.direct ? 'direct' : 'server'}-${this.attempt.engine}`, status: 200 }); }
    }
    this.started = true;
    this.limitTries = 0;
    clearTimeout(this.stable);
    const token = this.token;
    this.stable = setTimeout(() => { if (token === this.token) this.retries = 0; }, 15_000);
    clearTimeout(this.watchdog);
    clearTimeout(this.waitTimer);
    this.el.classList.remove('is-loading', 'needs-tap', 'is-error');
    const h = this.video.videoHeight;
    if (this.attempt) this.r.tech.textContent = `${this.attempt.label}${this.attempt.line ? `  ${this.attempt.line}` : ''}${h ? `  ${h}p` : ''}`;
    this.poke();
    this.dispatchEvent(new Event('playing'));
  }

  onWaiting() {
    if (!this.started) return;
    this.el.classList.add('is-loading');
    this.r.msg.textContent = 'Laster …';
    clearTimeout(this.waitTimer);
    const token = this.token;
    this.waitTimer = setTimeout(() => {
      if (token !== this.token || !this.item?.live) return;
      const v = this.video, b = v.buffered;
      if (b.length && b.end(b.length - 1) - v.currentTime > 1.5) { v.currentTime = b.end(b.length - 1) - 0.5; return; }
      this.waitTimer = setTimeout(() => {
        if (token === this.token && this.retries < 3) this.reconnect();
      }, 10_000);
    }, 4_000);
  }

  onEnded() {
    if (this.item?.live) { if (this.retries < 3) this.reconnect(); return; }
    if (this.item) store.setResume(this.item.id, 0);
    if (this.item?.showId) store.markShow(this.item.showId, this.item.id, true);
    this.dispatchEvent(new Event('ended'));
  }

  onMeta() {
    if (!this.item || this.item.live) return;
    this.onTime();
  }

  onTime() {
    if (!this.item || this.item.live) return;
    const v = this.video, d = v.duration;
    if (!isFinite(d) || this.attempt?.transcode) {
      this.r.t0.textContent = fmtClock(v.currentTime);
      this.r.t1.textContent = '';
      return;
    }
    if (this.scrubSt) return; // spoler: tidslinjen viser målet, ikke der videoen er
    this.showPos(v.currentTime);
    const p = (v.currentTime / d) * 100;
    if (document.activeElement !== this.r.seek) this.r.seek.value = String(Math.round(p * 10));
    const now = Date.now();
    if (!this.lastSave || now - this.lastSave > 10_000) {
      this.lastSave = now;
      // rulletekst teller som ferdig sett: siste 7 % (minst 2 minutter)
      const done = d - v.currentTime < Math.max(120, d * 0.07);
      store.setResume(this.item.id, done ? 0 : v.currentTime);
      if (this.item.showId && done) store.markShow(this.item.showId, this.item.id, true);
    }
  }

  renderLiveProgress() {
    if (!this.item?.live) return;
    const p = this.liveProg;
    if (!p) { this.r.t0.textContent = this.r.t1.textContent = ''; this.r.fill.style.width = '0%'; return; }
    this.r.t0.textContent = hm(p.s);
    this.r.t1.textContent = hm(p.e);
    this.r.fill.style.width = `${pct(p.s, p.e)}%`;
  }

  poke() {
    this.el.classList.remove('is-idle');
    clearTimeout(this.idleTimer);
    const keyFocus = !this.byPointer && this.el.contains(document.activeElement);
    this.idleTimer = setTimeout(() => this.goIdle(), keyFocus ? 6000 : 2800);
  }

  goIdle() {
    clearTimeout(this.idleTimer);
    if (this.video.paused || this.el.classList.contains('panel-open')) return;
    if (this.overBar) { this.idleTimer = setTimeout(() => this.goIdle(), 2800); return; }
    // slipp fokus fra knappen som ble brukt, ellers blir knapperaden «hengende»
    // (og på TV går piltastene da tilbake til å bytte kanal)
    const a = document.activeElement;
    if (a && this.el.contains(a) && a.matches('button, input[type="range"]') && !a.closest('.p-next, .p-skip')) a.blur();
    this.el.classList.add('is-idle');
  }

  syncVolume() {
    const v = this.video;
    this.r.vol.value = String(v.muted ? 0 : v.volume);
    this.r.mute.innerHTML = icon(v.muted || v.volume === 0 ? 'mute' : 'volume');
    this.r.vol.style.setProperty('--v', `${(v.muted ? 0 : v.volume) * 100}%`);
  }
  saveVolume() {
    store.setDevice('volume', this.video.volume);
    store.setDevice('muted', this.video.muted);
  }
}

// SRT og WebVTT → [{ s, e, text }] (sekunder)
function parseSubs(raw) {
  let text = String(raw || '');
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  text = text.replace(/\r\n?/g, '\n');
  const TIME = /(?:(\d{1,2}):)?(\d{1,2}):(\d{2})[.,](\d{1,3})\s*-->\s*(?:(\d{1,2}):)?(\d{1,2}):(\d{2})[.,](\d{1,3})/;
  const sec = (h, m, s, ms) => Number(h || 0) * 3600 + Number(m) * 60 + Number(s) + Number(ms.padEnd(3, '0')) / 1000;
  const cues = [];
  for (const block of text.split(/\n{2,}/)) {
    const lines = block.split('\n');
    const i = lines.findIndex((l) => TIME.test(l));
    if (i < 0) continue;
    const m = lines[i].match(TIME);
    const body = lines.slice(i + 1).join('\n')
      .replace(/\{\\[^}]*\}/g, '')
      .replace(/<(?!\/?(i|b|u)>)[^>]+>/gi, '')
      .trim();
    if (body) cues.push({ s: sec(m[1], m[2], m[3], m[4]), e: sec(m[5], m[6], m[7], m[8]), text: body });
  }
  return cues.sort((a, b) => a.s - b.s);
}
