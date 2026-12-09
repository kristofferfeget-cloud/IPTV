// TV-guiden i nettleseren: kobler kanaler til EPG, holder «nå og neste» oppdatert
import { api } from './api.js';
import { norm, HOUR } from './util.js';

const cleanName = (s) => norm(s)
  .replace(/^(no|nor|norge|uk|gb|se|swe|dk|den|us|usa|de|fi|nl|fr|es|it|pl)\s+/, '')
  .replace(/\b(hd|fhd|uhd|sd|4k|hevc|h265|h264|backup|raw|50fps|60fps|vip|plus)\b/g, '')
  .replace(/\s+/g, ' ').trim();

// [s, e, t, cat, sub, d] → objekt med tidsforskyvning
const toProg = (a, shift) => ({ s: a[0] + shift, e: a[1] + shift, t: a[2], cat: a[3] || '', sub: a[4] || '', d: a[5] || '' });

export class Epg extends EventTarget {
  constructor(lib, offsetHours = 0) {
    super();
    this.lib = lib;
    this.shift = (Number(offsetHours) || 0) * HOUR;
    this.status = lib.epgUrl ? 'loading' : 'off';
    this.info = null;
    this.error = null;
    this.key = null;
    this.now = new Map();      // epgId → [prog]
    this.chToEpg = new Map();  // kanal-id → epgId
    this.epgToCh = new Map();  // epgId → [kanaler]
    this.schedCache = new Map();
    this.timers = [];
  }

  emit(type) { this.dispatchEvent(new Event(type)); }

  // serveren glemmer guiden ved omstart (404): last den inn på nytt i stedet for å feile
  async call(fn, fallback) {
    try {
      return await fn();
    } catch (err) {
      if (err.status === 404 && this.status === 'ready' && !this.reloading) {
        this.reloading = true;
        this.start().finally(() => { this.reloading = false; });
      }
      if (fallback !== undefined) return fallback;
      throw err;
    }
  }

  async start(force = false) {
    if (!this.lib.epgUrl) { this.status = 'off'; this.emit('status'); return; }
    const quiet = this.status === 'ready' && !force;
    if (!quiet) { this.status = 'loading'; this.emit('status'); }
    try {
      let st = await api.epgLoad(this.lib.epgUrl, force);
      this.key = st.key;
      while (st.status === 'loading' || st.status === 'idle' || (force && st.status === 'refreshing')) {
        this.info = st;
        if (!quiet) this.emit('status');
        await new Promise((r) => setTimeout(r, 1500));
        st = await api.epgStatus(this.key);
        if (this.stopped) return;
      }
      if (st.status === 'error') throw new Error(st.error || 'TV-guiden kunne ikke lastes');
      this.info = st;
      this.loadedAt = st.loadedAt;
      await this.mapChannels();
      await this.refreshNow();
      this.status = 'ready';
      this.error = st.error || null;
      this.emit('status');
      this.emit('update');
      this.schedule();
    } catch (err) {
      this.status = 'error';
      this.error = err.message;
      this.emit('status');
    }
  }

  schedule() {
    this.timers.forEach(clearInterval);
    // nå/neste hvert femte minutt, og be serveren friske opp guiden ved behov
    this.timers = [
      setInterval(() => this.call(() => this.refreshNow()).then(() => this.emit('update')).catch(() => {}), 5 * 60_000),
      setInterval(async () => {
        try {
          const st = await api.epgLoad(this.lib.epgUrl);
          if (st.key !== this.key || st.status !== 'ready') { this.start(); return; }
          if (st.loadedAt && st.loadedAt !== this.loadedAt) {
            this.loadedAt = st.loadedAt;
            this.schedCache.clear();
            await this.mapChannels();
            await this.refreshNow();
            this.emit('update');
          }
        } catch { /* prøver igjen senere */ }
      }, 30 * 60_000),
    ];
  }

  stop() { this.stopped = true; this.timers.forEach(clearInterval); }

  async mapChannels() {
    const list = await api.epgChannels(this.key);
    const ids = new Map(), lower = new Map(), byName = new Map();
    for (const [id, name, , has] of list) {
      if (!has) continue;
      ids.set(id, id);
      lower.set(id.toLowerCase(), id);
      const n = cleanName(name);
      if (n && !byName.has(n)) byName.set(n, id);
      const ni = cleanName(id.replace(/\.[a-z]{2,3}$/i, ''));
      if (ni && !byName.has(ni)) byName.set(ni, id);
    }
    this.chToEpg.clear();
    this.epgToCh.clear();
    for (const ch of this.lib.channels) {
      let id = (ch.epgId && (ids.get(ch.epgId) || lower.get(ch.epgId.toLowerCase()))) || '';
      if (!id) id = byName.get(cleanName(ch.tvgName || ch.name)) || '';
      if (!id) continue;
      this.chToEpg.set(ch.id, id);
      if (!this.epgToCh.has(id)) this.epgToCh.set(id, []);
      this.epgToCh.get(id).push(ch);
    }
  }

  async refreshNow() {
    const r = await api.epgNow(this.key, 6);
    const shift = this.shift;
    this.now.clear();
    for (const id in r.ch) this.now.set(id, r.ch[id].map((a) => toProg(a, shift)));
  }

  epgId(ch) { return this.chToEpg.get(ch?.id) || null; }
  channelsFor(epgId) { return this.epgToCh.get(epgId) || []; }

  // { now, next, upcoming } for en kanal, beregnet mot klokka
  nowNext(ch, t = Date.now()) {
    const list = this.now.get(this.epgId(ch));
    if (!list) return { now: null, next: null, upcoming: [] };
    const i = list.findIndex((p) => p.e > t);
    if (i < 0) return { now: null, next: null, upcoming: [] };
    const cur = list[i].s <= t ? list[i] : null;
    const rest = list.slice(cur ? i + 1 : i);
    return { now: cur, next: rest[0] || null, upcoming: rest };
  }

  // alt som går akkurat nå (én oppføring per EPG-kanal)
  liveNow(t = Date.now()) {
    const out = [];
    for (const [id, list] of this.now) {
      const chans = this.epgToCh.get(id);
      if (!chans) continue;
      const p = list.find((x) => x.s <= t && x.e > t);
      if (p) out.push({ epgId: id, prog: p, channels: chans });
    }
    return out;
  }

  upcoming(withinMs, t = Date.now()) {
    const out = [];
    for (const [id, list] of this.now) {
      const chans = this.epgToCh.get(id);
      if (!chans) continue;
      for (const p of list) if (p.s > t && p.s < t + withinMs) out.push({ epgId: id, prog: p, channels: chans });
    }
    return out.sort((a, b) => a.prog.s - b.prog.s);
  }

  async scheduleFor(epgId) {
    if (!epgId || this.status !== 'ready') return [];
    const hit = this.schedCache.get(epgId);
    if (hit && Date.now() - hit.at < 10 * 60_000) return hit.list;
    const raw = await this.call(() => api.epgSchedule(this.key, epgId), []);
    const list = raw.map((a) => toProg(a, this.shift));
    this.schedCache.set(epgId, { list, at: Date.now() });
    return list;
  }

  async range(epgIds, from, to) {
    if (this.status !== 'ready' || !epgIds.length) return {};
    const r = await this.call(() => api.epgRange(this.key, epgIds, from - this.shift, to - this.shift), {});
    const out = {};
    for (const id in r) out[id] = r[id].map((a) => toProg(a, this.shift));
    return out;
  }

  async search(q) {
    if (this.status !== 'ready') return [];
    const ids = [...this.epgToCh.keys()];
    const hits = await this.call(() => api.epgSearch(this.key, q, ids), []);
    return hits.map((h) => ({
      epgId: h.c, channels: this.epgToCh.get(h.c) || [], score: h.score,
      prog: { s: h.s + this.shift, e: h.e + this.shift, t: h.t, sub: h.sub, d: h.d, cat: h.cat },
    })).filter((h) => h.channels.length);
  }
}
