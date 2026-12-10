// Videospilleren. Prøver hver kandidat i tur og orden (TS, HLS, kompatibilitetsmodus)
// til noe spiller, og kobler til på nytt hvis en direktesending faller ut.
import { api, streamUrl, transcodeUrl } from './api.js';
import { icon, esc, hm, pct, clamp, directUrl } from './util.js';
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
          <div class="p-track"><div class="p-fill"></div><input type="range" class="p-seek" min="0" max="1000" step="1" value="0" aria-label="Spol"></div>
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
          <button class="icon-btn" data-act="pip" title="Bilde-i-bilde" aria-label="Bilde-i-bilde">${icon('pip')}</button>
          <button class="icon-btn" data-act="full" title="Fullskjerm (F)" aria-label="Fullskjerm">${icon('full')}</button>
        </div>
      </div>`;
    const q = (s) => el.querySelector(s);
    this.video = q('video');
    this.r = {
      logo: q('.p-logo'), title: q('.p-title'), sub: q('.p-sub'), msg: q('.p-msg'), tech: q('.p-tech'),
      t0: q('.p-t0'), t1: q('.p-t1'), fill: q('.p-fill'), seek: q('.p-seek'), vol: q('.p-volr'), mute: q('.p-mute'), pp: q('.p-pp'),
    };
    if (!document.pictureInPictureEnabled) q('[data-act="pip"]').remove();

    // volum per enhet
    const dev = store.device;
    this.video.volume = clamp(Number(dev.volume) || 1, 0, 1);
    this.video.muted = !!dev.muted;
    this.syncVolume();

    el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-act]');
      if (b) { e.stopPropagation(); this.action(b.dataset.act); return; }
      if (e.target === this.video || e.target.classList.contains('p-shade')) {
        if (this.item && !this.item.live) this.toggle();
        this.poke();
      }
    });
    el.addEventListener('dblclick', (e) => { if (!e.target.closest('.p-bottom, .p-top')) this.fullscreen(); });
    el.addEventListener('pointermove', () => this.poke());
    el.addEventListener('pointerleave', () => { if (!this.video.paused) el.classList.add('is-idle'); });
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
    this.r.logo.innerHTML = item.logoHtml || '';
    this.r.title.textContent = item.title || '';
    this.r.sub.textContent = item.sub || '';
    this.r.t0.textContent = this.r.t1.textContent = '';
    this.r.fill.style.width = '0%';
    this.next();
  }

  stop() {
    this.stopEngines();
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
  fullscreen() {
    if (document.fullscreenElement) return document.exitFullscreen();
    if (this.el.requestFullscreen) this.el.requestFullscreen().catch(() => {});
    else if (this.video.webkitEnterFullscreen) this.video.webkitEnterFullscreen();
  }
  get active() { return !!this.item; }

  // ---------- intern ----------
  action(act) {
    if (act === 'toggle') this.toggle();
    else if (act === 'mute') this.toggleMute();
    else if (act === 'full') this.fullscreen();
    else if (act === 'pip') { if (document.pictureInPictureElement) document.exitPictureInPicture(); else this.video.requestPictureInPicture?.().catch(() => {}); }
    else if (act === 'retry') this.retry();
    else if (act === 'prev' || act === 'next' || act === 'skip') this.dispatchEvent(new CustomEvent('zap', { detail: act === 'prev' ? -1 : 1 }));
    else if (act === 'expand' || act === 'close') this.dispatchEvent(new Event(act));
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
      // linjen er opptatt: prøv samme kanal på en annen innlogging hos samme leverandør
      const alts = this.item.alternates || [];
      if (this.altIdx < alts.length) {
        const next = alts[this.altIdx++];
        this.r.msg.textContent = `Linjen er opptatt, prøver ${next.name} …`;
        this.stopEngines();
        this.attempts = this.buildAttempts(next.candidates);
        this.idx = -1;
        this.limitTries = 0;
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
        this.lastReason = `Alle de ${alts.length + 1} linjene dine er i bruk akkurat nå (kode ${code})`;
        this.lastHint = 'Stopp avspillingen på en annen skjerm, eller legg inn flere innlogginger under Innstillinger, og trykk Prøv igjen.';
        return this.showError();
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
      : `Leverandøren melder at bare ${active} av ${max} strøm${max === 1 ? '' : 'mer'} er i bruk, men nekter likevel (kode ${code}). Da låser den sannsynligvis kontoen til én IP-adresse eller én type app. Dette må leverandøren svare på.`;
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
    this.r.t0.textContent = fmtClock(v.currentTime);
    this.r.t1.textContent = `−${fmtClock(d - v.currentTime)}`;
    const p = (v.currentTime / d) * 100;
    this.r.fill.style.width = `${p}%`;
    if (document.activeElement !== this.r.seek) this.r.seek.value = String(Math.round(p * 10));
    const now = Date.now();
    if (!this.lastSave || now - this.lastSave > 10_000) {
      this.lastSave = now;
      if (d - v.currentTime > 60) store.setResume(this.item.id, v.currentTime);
      else store.setResume(this.item.id, 0);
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
    this.idleTimer = setTimeout(() => { if (!this.video.paused && !this.el.matches(':focus-within')) this.el.classList.add('is-idle'); }, 2800);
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
