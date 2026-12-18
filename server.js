// KJ TV – IPTV-spiller for nettleseren. Serveren er bare en tynn proxy:
// den henter fra leverandøren (som sjelden tillater nettleseren å gjøre det selv),
// parser TV-guiden og sender strømmen videre.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  HttpError, fetchText, proxyStream, transcodeStream, unb64url, hasFfmpeg, videoTranscodeAllowed,
} from './lib/upstream.js';
import * as epg from './lib/epg.js';
import { createUsers, userKey } from './lib/users.js';
import * as subs from './lib/subs.js';
import * as admin from './lib/admin.js';
import { createLinks } from './lib/links.js';
import * as intro from './lib/intro.js';
import * as crests from './lib/crests.js';
import * as imdb from './lib/imdb.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || path.join(__dirname, 'data');
const AUTH_COOKIE = 'sendetid_auth';
// versjon brukes av nettleseren til å oppdage at en ny utgave er lagt ut
const VERSION = (process.env.RAILWAY_GIT_COMMIT_SHA || String(Date.now())).slice(0, 12);
// USERS_EXTRA: flere brukere uten å måtte skrive om USERS (samme format)
const usersEnv = [process.env.USERS, process.env.USERS_EXTRA].filter(Boolean).join(',');
const users = createUsers({ dataDir: DATA_DIR, usersEnv, secret: process.env.SESSION_SECRET });
// ADMIN_USERS: hvem som ser adminsiden. ADMIN_LINES: leverandørlinjene som vises der (hemmelig, bare på Railway)
const ADMIN_KEYS = new Set(String(process.env.ADMIN_USERS || '').split(',').map((n) => userKey(n.trim())).filter(Boolean));
const ADMIN_LINES = admin.parseLines(process.env.ADMIN_LINES);
const isAdmin = (key) => !!key && ADMIN_KEYS.has(key);
const links = createLinks(DATA_DIR);
const nameOf = (key) => users.get(key)?.name || key;
epg.setEpgDir(path.join(DATA_DIR, 'epg'));
subs.setSubsDir(path.join(DATA_DIR, 'subs'));
intro.setIntroDir(path.join(DATA_DIR, 'intro'));
crests.setCrestDir(path.join(DATA_DIR, 'crests'));
// linjetest ved oppstart: skrives til loggen (til feilsøking av linjer leverandøren avviser)
if (ADMIN_LINES.length) setTimeout(() => admin.probe({ lines: ADMIN_LINES, users: users.all() }).catch((e) => console.log('[linjetest] feilet:', e.message)), 20_000).unref();
imdb.setImdbDir(path.join(DATA_DIR, 'imdb'));

const PUBLIC = path.join(__dirname, 'public');
const VENDOR = {
  '/vendor/hls.min.js': 'node_modules/hls.js/dist/hls.min.js',
  '/vendor/mpegts.js': 'node_modules/mpegts.js/dist/mpegts.js',
};
const FONT_DIR = path.join(__dirname, 'node_modules/@fontsource-variable/archivo');

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.map': 'application/json',
};

// ---------- hjelpere ----------
function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
const currentUser = (req) => users.check(parseCookies(req)[AUTH_COOKIE]);

// enkel sperre mot gjetting av passord
const failures = new Map(); // ip -> [tidspunkt]
const clientIp = (req) => (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress;
function tooManyFailures(ip) {
  const list = (failures.get(ip) || []).filter((t) => Date.now() - t < 15 * 60_000);
  failures.set(ip, list);
  return list.length >= 10;
}
const cookie = (req, value, maxAge) =>
  `${AUTH_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : ''}`;

async function readJson(req, limit = 2_000_000) {
  let size = 0;
  const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw new HttpError(413, 'Forespørselen er for stor');
    chunks.push(c);
  }
  if (!chunks.length) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new HttpError(400, 'Ugyldig JSON'); }
}

function send(req, res, status, body, type = 'application/json; charset=utf-8', extra = {}) {
  let data = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  const headers = { 'Content-Type': type, 'Cache-Control': 'no-store', ...extra };
  if (data.length > 2048 && /\bgzip\b/.test(req.headers['accept-encoding'] || '')) {
    data = zlib.gzipSync(data, { level: 5 });
    headers['Content-Encoding'] = 'gzip';
    headers.Vary = 'Accept-Encoding';
  }
  res.writeHead(status, headers);
  res.end(data);
}

function normalizeServer(raw) {
  let s = String(raw || '').trim();
  if (!s) throw new HttpError(400, 'Mangler serveradresse');
  if (!/^https?:\/\//i.test(s)) s = 'http://' + s;
  const u = new URL(s);
  u.pathname = u.pathname.replace(/\/(player_api|get|xmltv)\.php$/i, '').replace(/\/+$/, '');
  u.search = '';
  u.hash = '';
  return u.href.replace(/\/+$/, '');
}

// ---------- API ----------
// Gi en bruker en av linjene i ADMIN_LINES. replace: fjern brukerens andre linjer hos samme leverandør
// (ellers kan spilleren falle tilbake til dem når linjen er opptatt, og to steder deler da linje).
function giveLine(key, l, replace) {
  const server = (/^https?:\/\//i.test(l.server) ? l.server : `http://${l.server}`).replace(/\/+$/, '');
  const data = users.getData(key) || {};
  data.profiles = Array.isArray(data.profiles) ? data.profiles : [];
  const host = (s) => { try { return new URL(/^https?:\/\//i.test(s) ? s : `http://${s}`).host.toLowerCase(); } catch { return ''; } };
  const same = (p) => p.kind === 'xtream' && host(p.server) === host(server);
  const has = data.profiles.find((p) => same(p) && p.username === l.username);
  if (has && !replace) return 'har';
  if (replace) {
    const others = data.profiles.filter((p) => same(p) && p.username !== l.username);
    if (has && !others.length && data.activeId === has.id) return 'uendret';
    data.profiles = data.profiles.filter((p) => !others.includes(p));
  }
  let id = has?.id;
  if (!has) {
    id = crypto.randomUUID();
    data.profiles.push({ id, createdAt: Date.now(), name: l.label, kind: 'xtream', server, username: l.username, password: l.password });
  }
  if (replace || !data.activeId || !data.profiles.some((p) => p.id === data.activeId)) data.activeId = id;
  users.setData(key, data);
  return 'ok';
}

// Engangs-bytte av linje fra Railway: LINE_ASSIGN="Pappa hjemme=Linje 2;…". Kjøres én gang per verdi
// (husket i DATA_DIR), så et senere bytte på adminsiden ikke blir overstyrt ved omstart.
(function lineAssignOnce() {
  const spec = String(process.env.LINE_ASSIGN || '').trim();
  if (!spec) return;
  const mark = path.join(DATA_DIR, 'line-assign-done.txt');
  try { if (fs.readFileSync(mark, 'utf8') === spec) return; } catch { /* ikke kjørt */ }
  for (const part of spec.split(';').map((x) => x.trim()).filter(Boolean)) {
    const [who, label] = part.split('=').map((x) => x.trim());
    const key = userKey(who);
    const l = ADMIN_LINES.find((x) => x.label.toLowerCase() === String(label).toLowerCase());
    if (!users.get(key) || !l) { console.log(`[linjebytte] hoppet over «${part}»: ukjent bruker eller linje`); continue; }
    console.log(`[linjebytte] ${nameOf(key)} → ${l.label}: ${giveLine(key, l, true)}`);
  }
  try { fs.writeFileSync(mark, spec); } catch (e) { console.log('[linjebytte] kunne ikke huske at det er gjort:', e.message); }
})();

const routes = {
  'GET /api/config': async (req, res) => {
    const key = currentUser(req);
    const u = key ? users.get(key) : null;
    send(req, res, 200, {
      multi: users.multi,
      users: users.names(),
      user: u ? { key: u.key, name: u.name } : null,
      transcode: hasFfmpeg,
      videoTranscode: videoTranscodeAllowed,
      version: VERSION,
      subtitles: subs.subsEnabled(),
      admin: isAdmin(key),
    });
  },

  'POST /api/login': async (req, res) => {
    const ip = clientIp(req);
    if (tooManyFailures(ip)) throw new HttpError(429, 'For mange feil forsøk. Vent et kvarter og prøv igjen.');
    const { user, password } = await readJson(req);
    const key = userKey(user);
    if (!users.multi || !users.verify(key, password)) {
      failures.get(ip).push(Date.now());
      await new Promise((r) => setTimeout(r, 600));
      throw new HttpError(401, 'Feil brukernavn eller passord');
    }
    failures.delete(ip);
    const u = users.get(key);
    send(req, res, 200, { user: { key: u.key, name: u.name } }, undefined, { 'Set-Cookie': cookie(req, users.token(key), 31536000) });
  },

  'POST /api/logout': async (req, res) => send(req, res, 200, { ok: true }, undefined, { 'Set-Cookie': cookie(req, '', 0) }),

  // brukerens lagrede data (spillelister, favoritter, innstillinger)
  // hva denne skjermen spiller akkurat nå (vises på adminsiden)
  'POST /api/me/now': async (req, res) => {
    const body = await readJson(req, 10_000);
    admin.report(req.user, nameOf(req.user), body || {}, req.headers['user-agent'] || '', clientIp(req));
    send(req, res, 200, { ok: true });
  },
  // IMDb topp 250 filmer og serier (regnet ut fra IMDbs åpne datasett)
  'GET /api/imdb/top': async (req, res) => send(req, res, 200, imdb.list()),
  // lagslogoer og farger til kampkortene: ?t=lag&t=lag&sp=soccer&c=Premier League
  'GET /api/crests': async (req, res, q) => {
    const names = q.getAll('t').map((t) => String(t).slice(0, 60)).filter(Boolean).slice(0, 60);
    const opt = { sport: String(q.get('sp') || '').slice(0, 20), comp: String(q.get('c') || '').slice(0, 80) };
    const teams = {};
    for (const n of names) teams[n] = crests.find(n, opt);
    send(req, res, 200, { ready: crests.ready(), teams });
  },
  // intro i serier: hent kjent intro, send fingeravtrykk, eller meld fra om en intro spilleren fant
  'GET /api/intro': async (req, res) => {
    const q = new URL(req.url, 'http://x').searchParams;
    const [g, s, se, ep] = ['g', 's', 'season', 'ep'].map((k) => String(q.get(k) || '').slice(0, 120));
    if (!g || !s || !ep) throw new HttpError(400, 'Mangler serie eller episode');
    send(req, res, 200, intro.get(g, s, se, ep));
  },
  'POST /api/intro': async (req, res) => {
    const b = await readJson(req, 300_000);
    const [g, s, se, ep] = [b.g, b.s, b.season, b.ep].map((v) => String(v ?? '').slice(0, 120));
    if (!g || !s || !ep) throw new HttpError(400, 'Mangler serie eller episode');
    if (b.found) { intro.addFound(g, s, se, ep, b.found.start, b.found.end); return send(req, res, 200, { ok: true }); }
    const found = intro.addFingerprint(g, s, se, ep, b.fp);
    if (found) console.log(`[intro] fant intro ${found.start}–${found.end} s`);
    send(req, res, 200, { intro: found ? { start: found.start, end: found.end } : null });
  },
  'GET /api/admin/links': async (req, res) => {
    if (!isAdmin(req.user)) throw new HttpError(403, 'Bare for administrator');
    send(req, res, 200, {
      links: links.list().filter((l) => users.get(l.user)).map((l) => ({ ...l, userName: nameOf(l.user) })),
      lines: ADMIN_LINES.map((l) => ({ label: l.label, username: l.username })),
    });
  },
  // legg en av linjene i ADMIN_LINES inn som spilleliste hos en bruker (slipper å skrive den inn på TV-en)
  'POST /api/admin/assign': async (req, res) => {
    if (!isAdmin(req.user)) throw new HttpError(403, 'Bare for administrator');
    const { line, user, replace } = await readJson(req, 5_000);
    const l = ADMIN_LINES.find((x) => x.username === line);
    const key = userKey(user);
    if (!l) throw new HttpError(400, 'Ukjent linje');
    if (!users.get(key)) throw new HttpError(400, 'Ukjent bruker');
    const r = giveLine(key, l, !!replace);
    if (r === 'har') throw new HttpError(409, `${nameOf(key)} har allerede ${l.label}`);
    admin.logEvent({ user: nameOf(req.user), level: 'info', text: `${replace ? 'Byttet til' : 'La'} ${l.label} ${replace ? 'for' : 'inn hos'} ${nameOf(key)}` });
    send(req, res, 200, { ok: true });
  },
  'POST /api/admin/links': async (req, res) => {
    if (!isAdmin(req.user)) throw new HttpError(403, 'Bare for administrator');
    const { user, label, tv, remove } = await readJson(req, 5_000);
    if (remove) { links.remove(String(remove)); return send(req, res, 200, { ok: true }); }
    const key = userKey(user);
    if (!users.get(key)) throw new HttpError(400, 'Ukjent bruker');
    send(req, res, 200, { code: links.create(key, label, tv) });
  },
  'GET /api/admin/status': async (req, res) => {
    if (!isAdmin(req.user)) throw new HttpError(403, 'Bare for administrator');
    send(req, res, 200, await admin.status({ lines: ADMIN_LINES, users: users.all() }));
  },
  // test alle linjene fra serveren (innlogging, tillatte formater, hva leverandøren svarer på en strøm)
  'POST /api/admin/probe': async (req, res) => {
    if (!isAdmin(req.user)) throw new HttpError(403, 'Bare for administrator');
    send(req, res, 200, { lines: await admin.probe({ lines: ADMIN_LINES, users: users.all() }) });
  },

  // ?since=<versjon>: svarer bare med versjonen hvis ingenting er endret (billig å spørre ofte)
  'GET /api/me/data': async (req, res) => {
    const rev = users.getRev(req.user);
    const since = new URL(req.url, 'http://x').searchParams.get('since');
    if (since !== null && Number(since) === rev) return send(req, res, 200, { rev, same: true });
    send(req, res, 200, { data: users.getData(req.user), rev });
  },
  // rev = versjonen skjermen bygde endringene sine på. Er den utdatert (endret på en annen skjerm),
  // svarer vi 409 med de nyeste dataene, så skjermen kan legge endringene sine oppå og prøve igjen.
  'PUT /api/me/data': async (req, res) => {
    const { data, rev } = await readJson(req, 500_000);
    if (!data || typeof data !== 'object') throw new HttpError(400, 'Mangler data');
    const cur = users.getRev(req.user);
    if (rev !== undefined && rev !== null && Number(rev) !== cur) {
      return send(req, res, 409, { error: 'Endret på en annen skjerm', data: users.getData(req.user), rev: cur });
    }
    send(req, res, 200, { ok: true, rev: users.setData(req.user, data) });
  },
  'POST /api/me/password': async (req, res) => {
    if (!users.multi) throw new HttpError(400, 'Brukere er ikke slått på');
    const { current, next } = await readJson(req);
    if (!users.verify(req.user, current)) throw new HttpError(403, 'Nåværende passord er feil');
    if (typeof next !== 'string' || next.length < 6) throw new HttpError(400, 'Nytt passord må ha minst 6 tegn');
    users.setPassword(req.user, next);
    send(req, res, 200, { ok: true }, undefined, { 'Set-Cookie': cookie(req, users.token(req.user), 31536000) });
  },

  // Xtream Codes: player_api.php
  'POST /api/xtream': async (req, res) => {
    const { server, username, password, action, params } = await readJson(req);
    if (!username || !password) throw new HttpError(400, 'Mangler brukernavn eller passord');
    const u = new URL(normalizeServer(server) + '/player_api.php');
    u.searchParams.set('username', username);
    u.searchParams.set('password', password);
    if (action) u.searchParams.set('action', action);
    for (const [k, v] of Object.entries(params || {})) u.searchParams.set(k, String(v));
    const { text } = await fetchText(u.href, { timeoutMs: 90_000 });
    const t = text.trimStart();
    if (!t.startsWith('{') && !t.startsWith('[')) {
      if (!t) throw new HttpError(401, 'Leverandøren avviste innloggingen (tomt svar)');
      throw new HttpError(502, 'Leverandøren svarte ikke med gyldige data. Sjekk serveradressen.');
    }
    send(req, res, 200, text);
  },

  // M3U-spillelister (og andre tekstressurser)
  'POST /api/m3u': async (req, res) => {
    const { url } = await readJson(req);
    const { text } = await fetchText(String(url || '').trim(), { timeoutMs: 120_000 });
    if (!/#EXTM3U|#EXTINF/i.test(text.slice(0, 20000))) throw new HttpError(422, 'Adressen ga ikke en M3U-spilleliste');
    send(req, res, 200, text, 'text/plain; charset=utf-8');
  },

  // undertekster
  'GET /api/subs/status': async (req, res) => send(req, res, 200, await subs.status()),
  'POST /api/subs/search': async (req, res) => {
    const q = await readJson(req, 10_000);
    send(req, res, 200, await subs.search(q));
  },
  'POST /api/subs/download': async (req, res) => {
    const { fileId } = await readJson(req, 2_000);
    const r = await subs.download(fileId);
    send(req, res, 200, r.vtt, 'text/vtt; charset=utf-8', { 'X-Subs-Cached': r.cached ? '1' : '0', 'X-Subs-Remaining': r.remaining ?? '' });
  },

  // TV-guide
  'POST /api/epg/load': async (req, res) => {
    const { url, force } = await readJson(req);
    if (!url) throw new HttpError(400, 'Mangler adresse til TV-guiden');
    send(req, res, 200, epg.loadEpg(String(url).trim(), { force: !!force }));
  },
  'GET /api/epg/status': async (req, res, q) => send(req, res, 200, epg.status(epg.getEntry(q.get('key')))),
  'GET /api/epg/channels': async (req, res, q) => send(req, res, 200, epg.channelList(epg.getEntry(q.get('key')))),
  'GET /api/epg/now': async (req, res, q) => send(req, res, 200, {
    t: Date.now(), ch: epg.nowNext(epg.getEntry(q.get('key')), Math.min(8, Number(q.get('n')) || 4)),
  }),
  'POST /api/epg/range': async (req, res) => {
    const { key, ids, from, to } = await readJson(req);
    send(req, res, 200, epg.range(epg.getEntry(key), Array.isArray(ids) ? ids : [], Number(from), Number(to)));
  },
  'GET /api/epg/schedule': async (req, res, q) => send(req, res, 200, epg.schedule(epg.getEntry(q.get('key')), q.get('id'))),
  'POST /api/epg/search': async (req, res) => {
    const { key, q, ids, limit } = await readJson(req);
    send(req, res, 200, epg.search(epg.getEntry(key), String(q || ''), { ids: Array.isArray(ids) ? ids : null, limit: Math.min(500, limit || 200) }));
  },
};

// tilkoblingstest fra nettleseren: logger bare statuskoder og feiltyper
routes['POST /api/diag/log'] = async (req, res) => {
  const body = await readJson(req, 20_000);
  const clean = (v) => String(v ?? '').replace(/[^\w .:/()+-]/g, '').slice(0, 80);
  const rows = (Array.isArray(body.results) ? body.results : [body]).slice(0, 20)
    .map((r) => `${clean(r.test)}=${clean(r.status)}${r.error ? `(${clean(r.error)})` : ''}`);
  const ua = String(req.headers['user-agent'] || '');
  const dev = `${admin.deviceName(ua)}${/Chrome\/(\d+)/.test(ua) ? ` c${ua.match(/Chrome\/(\d+)/)[1]}` : ''}${/webOS\.TV-(\d+)/i.test(ua) ? ` webOS ${ua.match(/webOS\.TV-(\d+)/i)[1]}` : ''}`;
  console.log(`[diag] ${req.user} (${dev}) ${clean(body.kind)} ${rows.join('  ')}`);
  if (body.kind === 'play') {
    const r = Array.isArray(body.results) ? body.results[0] || {} : body;
    const test = clean(r.test);
    admin.logEvent({ user: nameOf(req.user), level: /^ok-/.test(test) ? 'ok' : /^fail-/.test(test) ? 'warn' : 'info', test, status: clean(r.status), error: clean(r.error) });
  } else if (body.kind === 'test') {
    admin.logEvent({ user: nameOf(req.user), level: 'info', test: 'tilkoblingstest', status: rows.join('  ').slice(0, 300) });
  }
  send(req, res, 200, { ok: true });
};
const OPEN_ROUTES = new Set(['GET /api/config', 'POST /api/login', 'POST /api/logout']);

// ---------- statiske filer ----------
function serveFile(req, res, file, cache) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return send(req, res, 404, { error: 'Ikke funnet' });
    const type = MIME[path.extname(file)] || 'application/octet-stream';
    const lastMod = st.mtime.toUTCString();
    const since = req.headers['if-modified-since'];
    if (since && Math.floor(st.mtimeMs / 1000) <= Math.floor(Date.parse(since) / 1000)) {
      res.writeHead(304, { 'Cache-Control': cache, 'Last-Modified': lastMod });
      return res.end();
    }
    const headers = { 'Content-Type': type, 'Content-Length': st.size, 'Cache-Control': cache, 'Last-Modified': lastMod };
    res.writeHead(200, headers);
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).pipe(res);
  });
}

function serveStatic(req, res, pathname) {
  if (VENDOR[pathname]) return serveFile(req, res, path.join(__dirname, VENDOR[pathname]), 'public, max-age=604800');
  if (pathname.startsWith('/vendor/archivo/')) {
    const f = path.normalize(path.join(FONT_DIR, pathname.slice('/vendor/archivo/'.length)));
    if (!f.startsWith(FONT_DIR)) return send(req, res, 403, { error: 'Nei' });
    return serveFile(req, res, f, 'public, max-age=2592000, immutable');
  }
  let f = path.normalize(path.join(PUBLIC, decodeURIComponent(pathname)));
  if (!f.startsWith(PUBLIC)) return send(req, res, 403, { error: 'Nei' });
  if (pathname === '/' || !path.extname(pathname)) f = path.join(PUBLIC, 'index.html');
  const cache = 'no-cache';
  serveFile(req, res, f, cache);
}

// ---------- server ----------
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const { pathname } = url;
  try {
    req.user = currentUser(req);
    // innloggingslenke: logger inn på brukeren og går til forsiden
    if (pathname.startsWith('/inn/')) {
      const ip = clientIp(req);
      const l = tooManyFailures(ip) ? null : links.use(pathname.slice(5));
      if (!l || !users.get(l.user)) {
        failures.set(ip, [...(failures.get(ip) || []), Date.now()]);
        res.writeHead(302, { Location: '/?lenke=ugyldig', 'Cache-Control': 'no-store' });
        return res.end();
      }
      console.log(`[lenke] ${nameOf(l.user)} logget inn med lenken «${l.label || 'uten navn'}»`);
      admin.logEvent({ user: nameOf(l.user), level: 'info', text: `Logget inn med lenken «${l.label || 'uten navn'}»`, device: admin.deviceName(req.headers['user-agent'] || '') });
      res.writeHead(302, { Location: l.tv ? '/?tv=1' : '/', 'Set-Cookie': cookie(req, users.token(l.user), 31536000), 'Cache-Control': 'no-store' });
      return res.end();
    }
    if (pathname.startsWith('/img/')) {
      if (!req.user) throw new HttpError(401, 'Logg inn først');
      return await proxyStream(req, res, unb64url(pathname.slice(5)), { cache: 'public, max-age=86400' });
    }
    if (pathname.startsWith('/crest/')) {
      if (!req.user) throw new HttpError(401, 'Logg inn først');
      const img = await crests.image(decodeURIComponent(pathname.slice(7))).catch(() => null);
      if (!img) throw new HttpError(404, 'Fant ikke logoen');
      res.writeHead(200, {
        'Content-Type': img.type, 'Content-Length': img.buf.length, 'Cache-Control': 'private, max-age=2592000',
        // SVG fra en annen kilde skal aldri kunne kjøre skript på vår adresse
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox", 'X-Content-Type-Options': 'nosniff',
      });
      return res.end(req.method === 'HEAD' ? undefined : img.buf);
    }
    if (pathname.startsWith('/stream/') || pathname.startsWith('/transcode/')) {
      if (!req.user) throw new HttpError(401, 'Logg inn først');
      const [, kind, enc] = pathname.split('/');
      const target = unb64url(enc || '');
      if (kind === 'stream') return await proxyStream(req, res, target);
      return await transcodeStream(req, res, target, {
        video: url.searchParams.get('v') === '1',
        seek: Number(url.searchParams.get('ss')) || 0,
      });
    }
    if (pathname.startsWith('/api/')) {
      const key = `${req.method} ${pathname}`;
      const handler = routes[key];
      if (!handler) throw new HttpError(404, 'Ukjent API-kall');
      if (!OPEN_ROUTES.has(key) && !req.user) throw new HttpError(401, 'Logg inn først');
      return await handler(req, res, url.searchParams);
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Metoden støttes ikke');
    serveStatic(req, res, pathname);
  } catch (err) {
    if (err.name === 'AbortError') return;
    const status = err.status || 500;
    if (status >= 500) console.error(`[${req.method} ${pathname}]`, err.message);
    if (res.headersSent) return res.destroy();
    send(req, res, status, { error: err.message || 'Noe gikk galt på serveren' });
  }
});

server.requestTimeout = 0; // live-strømmer varer lenge
server.listen(PORT, () => {
  console.log(`KJ TV kjører på http://localhost:${PORT}`);
  console.log(`  brukere: ${users.multi ? users.names().join(', ') : 'av (sett USERS før du legger den ut på nett)'}`);
  if (ADMIN_KEYS.size) console.log(`  admin: ${[...ADMIN_KEYS].map(nameOf).join(', ')}, ${ADMIN_LINES.length} linjer i ADMIN_LINES`);
  console.log(`  lagring: ${DATA_DIR}`);
  subs.selfCheck().catch((e) => console.log('  tekst (OpenSubtitles): sjekk feilet –', e.message));
  console.log(`  kompatibilitetsmodus (ffmpeg): ${hasFfmpeg ? 'tilgjengelig' : 'ikke installert'}`);
});
