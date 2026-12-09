// XMLTV-lasting og -indeks. Parseren strømmer, så store guider (hundrevis av MB)
// går fint, og bare programmer innenfor tidsvinduet holdes i minnet.
import { Readable } from 'node:stream';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { upstreamFetch, HttpError } from './upstream.js';

const HOUR = 3_600_000;
const PAST_MS = Number(process.env.EPG_PAST_HOURS || 4) * HOUR;
const FUTURE_MS = Number(process.env.EPG_DAYS || 3) * 24 * HOUR;
const DESC_CHARS = Number(process.env.EPG_DESC_CHARS || 300);
const REFRESH_MS = Number(process.env.EPG_REFRESH_HOURS || 6) * HOUR;
const EVICT_MS = 24 * HOUR;

const store = new Map();

// Guiden lagres på disken, så en omstart ikke krever ny nedlasting fra leverandøren
let diskDir = null;
export function setEpgDir(dir) {
  diskDir = dir;
  try { fs.mkdirSync(dir, { recursive: true }); } catch { diskDir = null; }
}
function saveToDisk(entry) {
  if (!diskDir || !entry.data) return;
  const d = entry.data;
  const progs = {};
  for (const [id, arr] of d.progs) progs[id] = arr.map((p) => [p.s, p.e, p.t, p.sub, p.d, p.cat]);
  const json = JSON.stringify({ loadedAt: entry.loadedAt, channels: [...d.channels.values()].map((c) => [c.id, c.name, c.icon]), progs });
  zlib.gzip(json, (err, buf) => {
    if (err) return;
    const f = path.join(diskDir, `${entry.key}.json.gz`);
    fs.writeFile(`${f}.tmp`, buf, (e) => { if (!e) fs.rename(`${f}.tmp`, f, () => {}); });
  });
}
function loadFromDisk(entry) {
  if (!diskDir) return false;
  try {
    const raw = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(diskDir, `${entry.key}.json.gz`))).toString('utf8'));
    const channels = new Map(raw.channels.map(([id, name, icon]) => [id, { id, name, icon }]));
    const progs = new Map();
    const flat = [];
    const now = Date.now();
    for (const id in raw.progs) {
      const arr = raw.progs[id].filter((a) => a[1] > now - PAST_MS).map(([s, e, t, sub, d, cat]) => ({ s, e, t, sub, d, cat, n: normalize(`${t} ${sub}`) }));
      if (!arr.length) continue;
      progs.set(id, arr);
      for (const p of arr) flat.push([id, p]);
    }
    entry.data = { channels, progs, flat, count: flat.length };
    entry.loadedAt = raw.loadedAt;
    entry.status = 'ready';
    return true;
  } catch { return false; }
}

export const epgKey = (url) => crypto.createHash('sha1').update(url).digest('hex').slice(0, 16);

// ---------- hjelpere ----------
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
function decode(s) {
  if (!s) return '';
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, g) => {
      if (g[0] === '#') {
        const n = g[1] === 'x' || g[1] === 'X' ? parseInt(g.slice(2), 16) : parseInt(g.slice(1), 10);
        try { return String.fromCodePoint(n); } catch { return m; }
      }
      return ENT[g.toLowerCase()] ?? m;
    })
    .replace(/\s+/g, ' ')
    .trim();
}

const FOLD = { 'ø': 'o', 'æ': 'ae', 'ß': 'ss', 'đ': 'd', 'ł': 'l' };
export function normalize(s) {
  return (s || '').toLowerCase().replace(/[øæßđł]/g, (c) => FOLD[c]).normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function parseTime(s) {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?\s*(?:([+-])(\d{2}):?(\d{2}))?/.exec(s || '');
  if (!m) return NaN;
  let t = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0));
  if (m[7]) t -= (m[7] === '+' ? 1 : -1) * (+m[8] * 60 + +m[9]) * 60_000;
  return t;
}

const attrRe = {};
function attr(tag, name) {
  const re = attrRe[name] ||= new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`);
  const m = re.exec(tag);
  return m ? decode(m[1] ?? m[2]) : '';
}
const childRe = {};
function child(el, name) {
  const re = childRe[name] ||= new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`);
  const m = re.exec(el);
  return m ? decode(m[1]) : '';
}
function children(el, name, max = 3) {
  const re = new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`, 'g');
  const out = [];
  let m;
  while ((m = re.exec(el)) && out.length < max) { const v = decode(m[1]); if (v && !out.includes(v)) out.push(v); }
  return out;
}

// ---------- strømmende parser ----------
const TAG_RE = /<(programme|channel)[\s>]/g;

class XmltvParser {
  constructor(onChannel, onProgramme) {
    this.buf = '';
    this.onChannel = onChannel;
    this.onProgramme = onProgramme;
  }
  feed(text) {
    const buf = this.buf + text;
    let pos = 0;
    for (;;) {
      TAG_RE.lastIndex = pos;
      const m = TAG_RE.exec(buf);
      if (!m) { pos = Math.max(pos, buf.length - 16); break; }
      const start = m.index;
      const isProg = m[1] === 'programme';
      const gt = buf.indexOf('>', start);
      if (gt === -1) { pos = start; break; }
      if (buf[gt - 1] === '/') { this.handle(buf.slice(start, gt + 1), isProg); pos = gt + 1; continue; }
      const endTag = isProg ? '</programme>' : '</channel>';
      const end = buf.indexOf(endTag, gt);
      if (end === -1) { pos = start; break; }
      this.handle(buf.slice(start, end + endTag.length), isProg);
      pos = end + endTag.length;
    }
    this.buf = buf.slice(pos);
  }
  handle(el, isProg) {
    const open = el.slice(0, el.indexOf('>') + 1);
    if (isProg) {
      this.onProgramme({
        c: attr(open, 'channel'),
        s: parseTime(attr(open, 'start')),
        e: parseTime(attr(open, 'stop')),
        t: child(el, 'title'),
        sub: child(el, 'sub-title'),
        d: child(el, 'desc'),
        cat: children(el, 'category').join(', '),
      });
    } else {
      const iconM = /<icon\b[^>]*\ssrc\s*=\s*"([^"]*)"/.exec(el);
      this.onChannel({ id: attr(open, 'id'), name: child(el, 'display-name'), icon: iconM ? decode(iconM[1]) : '' });
    }
  }
}

async function download(entry) {
  const { res } = await upstreamFetch(entry.url, { timeoutMs: 10 * 60_000 });
  if (!res.ok) throw new HttpError(502, `TV-guiden svarte med feil ${res.status}`);
  const total = Number(res.headers.get('content-length')) || 0;
  entry.total = total;
  entry.bytes = 0;

  const now = Date.now();
  const from = now - PAST_MS;
  const to = now + FUTURE_MS;
  const channels = new Map();
  const progs = new Map();
  let count = 0;

  const parser = new XmltvParser(
    (ch) => { if (ch.id && !channels.has(ch.id)) channels.set(ch.id, ch); },
    (p) => {
      if (!p.c || !p.t || !(p.s < to) || !(p.e > from)) return;
      if (!(p.e > p.s)) return;
      if (p.d.length > DESC_CHARS) p.d = p.d.slice(0, DESC_CHARS - 1).replace(/\s\S*$/, '') + '…';
      let arr = progs.get(p.c);
      if (!arr) progs.set(p.c, (arr = []));
      arr.push({ s: p.s, e: p.e, t: p.t, sub: p.sub, d: p.d, cat: p.cat });
      count++;
    },
  );

  const src = Readable.fromWeb(res.body);
  const it = src[Symbol.asyncIterator]();
  const first = await it.next();
  if (first.done) throw new HttpError(502, 'TV-guiden er tom');
  const firstChunk = first.value;
  const gz = firstChunk[0] === 0x1f && firstChunk[1] === 0x8b;
  async function* raw() {
    entry.bytes += firstChunk.length;
    yield firstChunk;
    for (;;) {
      const r = await it.next();
      if (r.done) return;
      entry.bytes += r.value.length;
      yield r.value;
    }
  }
  let stream = Readable.from(raw());
  if (gz) stream = stream.pipe(zlib.createGunzip());
  stream.setEncoding('utf8');
  let sawXml = false;
  for await (const text of stream) {
    if (!sawXml) {
      if (!/<tv[\s>]|<\?xml|<channel|<programme/.test(text.slice(0, 4096))) throw new HttpError(502, 'Adressen ga ikke en XMLTV-guide');
      sawXml = true;
    }
    parser.feed(text);
    entry.parsed = count;
  }

  // sorter og fjern duplikater
  const flat = [];
  for (const [cid, arr] of progs) {
    arr.sort((a, b) => a.s - b.s);
    const clean = [];
    for (const p of arr) {
      const prev = clean[clean.length - 1];
      if (prev && prev.s === p.s) continue;
      if (prev && prev.e > p.s) prev.e = p.s; // klipp overlapp
      clean.push(p);
    }
    progs.set(cid, clean);
    for (const p of clean) {
      p.n = normalize(`${p.t} ${p.sub}`);
      flat.push([cid, p]);
    }
  }
  return { channels, progs, flat, count: flat.length };
}

function run(entry) {
  if (entry.loading) return entry.loading;
  entry.status = entry.data ? 'refreshing' : 'loading';
  entry.error = null;
  entry.loading = download(entry)
    .then((data) => {
      entry.data = data;
      entry.status = 'ready';
      entry.loadedAt = Date.now();
      entry.failedAt = 0;
      saveToDisk(entry);
    })
    .catch((err) => {
      entry.error = err.message || 'Ukjent feil';
      entry.failedAt = Date.now();
      entry.status = entry.data ? 'ready' : 'error';
      console.error('[epg]', entry.key, entry.error);
    })
    .finally(() => { entry.loading = null; });
  return entry.loading;
}

export function loadEpg(url, { force = false } = {}) {
  const key = epgKey(url);
  let entry = store.get(key);
  if (!entry) {
    entry = { key, url, status: 'idle', bytes: 0, total: 0, parsed: 0, lastAccess: Date.now() };
    store.set(key, entry);
    // fra disken først; last ned på nytt bare hvis kopien er gammel
    if (!loadFromDisk(entry) || Date.now() - entry.loadedAt > REFRESH_MS) run(entry);
  } else {
    entry.lastAccess = Date.now();
    // etter en mislykket nedlasting venter vi 5 minutter, så vi ikke maser på leverandøren
    const backoff = entry.failedAt && Date.now() - entry.failedAt < 5 * 60_000;
    const stale = entry.status === 'ready' && Date.now() - entry.loadedAt > REFRESH_MS;
    if (force || (!backoff && (stale || entry.status === 'error'))) run(entry);
  }
  return status(entry);
}

export function getEntry(key) {
  const e = store.get(key);
  if (!e) throw new HttpError(404, 'TV-guiden er ikke lastet. Last inn siden på nytt.');
  e.lastAccess = Date.now();
  return e;
}

export function status(e) {
  return {
    key: e.key,
    status: e.status,
    error: e.error,
    bytes: e.bytes,
    total: e.total,
    parsed: e.parsed,
    channels: e.data?.channels.size || 0,
    programmes: e.data?.count || 0,
    loadedAt: e.loadedAt || null,
  };
}

const need = (e) => {
  if (!e.data) throw new HttpError(409, 'TV-guiden laster fortsatt');
  return e.data;
};

export function channelList(e) {
  const d = need(e);
  const out = [];
  for (const [id, ch] of d.channels) out.push([id, ch.name, ch.icon, d.progs.has(id) ? 1 : 0]);
  // kanaler som bare finnes i programmer
  for (const id of d.progs.keys()) if (!d.channels.has(id)) out.push([id, id, '', 1]);
  return out;
}

// nå + de neste n programmene for alle kanaler
export function nowNext(e, n = 4) {
  const d = need(e);
  const now = Date.now();
  const out = {};
  for (const [id, arr] of d.progs) {
    let lo = 0, hi = arr.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (arr[mid].e <= now) lo = mid + 1; else hi = mid; }
    if (lo >= arr.length) continue;
    out[id] = arr.slice(lo, lo + n).map((p) => [p.s, p.e, p.t, p.cat, p.sub]);
  }
  return out;
}

export function range(e, ids, from, to) {
  const d = need(e);
  const out = {};
  for (const id of ids.slice(0, 400)) {
    const arr = d.progs.get(id);
    if (!arr) continue;
    out[id] = arr.filter((p) => p.e > from && p.s < to).map((p) => [p.s, p.e, p.t, p.cat, p.sub]);
  }
  return out;
}

export function schedule(e, id) {
  const d = need(e);
  return (d.progs.get(id) || []).map((p) => [p.s, p.e, p.t, p.cat, p.sub, p.d]);
}

export function search(e, q, { limit = 200, ids = null } = {}) {
  const d = need(e);
  const tokens = normalize(q).split(' ').filter(Boolean);
  if (!tokens.length) return [];
  const now = Date.now();
  const allowed = ids ? new Set(ids) : null;
  const hits = [];
  for (const [cid, p] of d.flat) {
    if (p.e <= now) continue;
    if (allowed && !allowed.has(cid)) continue;
    let score = 0;
    let ok = true;
    for (const tk of tokens) {
      const i = p.n.indexOf(tk);
      if (i === -1) { ok = false; break; }
      score += (i === 0 || p.n[i - 1] === ' ') ? 3 : 1;
    }
    if (!ok) {
      // treff i beskrivelse teller mindre
      const dn = p.dn ??= normalize(p.d);
      if (!dn || !tokens.every((tk) => dn.includes(tk))) continue;
      score = 0.5;
    }
    hits.push({ c: cid, s: p.s, e: p.e, t: p.t, sub: p.sub, d: p.d, cat: p.cat, score });
  }
  hits.sort((a, b) => {
    const la = a.s <= now ? 0 : 1, lb = b.s <= now ? 0 : 1;
    if (la !== lb) return la - lb;
    if ((a.score >= 1) !== (b.score >= 1)) return b.score - a.score;
    return a.s - b.s || b.score - a.score;
  });
  return hits.slice(0, limit);
}

// rydd opp i guider ingen har brukt på et døgn
setInterval(() => {
  for (const [k, e] of store) if (Date.now() - e.lastAccess > EVICT_MS && !e.loading) store.delete(k);
}, HOUR).unref();
