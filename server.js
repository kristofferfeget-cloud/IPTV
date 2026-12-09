// Sendetid – IPTV-spiller for nettleseren. Serveren er bare en tynn proxy:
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

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || path.join(__dirname, 'data');
const AUTH_COOKIE = 'sendetid_auth';
// versjon brukes av nettleseren til å oppdage at en ny utgave er lagt ut
const VERSION = (process.env.RAILWAY_GIT_COMMIT_SHA || String(Date.now())).slice(0, 12);
const users = createUsers({ dataDir: DATA_DIR, usersEnv: process.env.USERS, secret: process.env.SESSION_SECRET });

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
  'GET /api/me/data': async (req, res) => send(req, res, 200, { data: users.getData(req.user) }),
  'PUT /api/me/data': async (req, res) => {
    const { data } = await readJson(req, 500_000);
    if (!data || typeof data !== 'object') throw new HttpError(400, 'Mangler data');
    users.setData(req.user, data);
    send(req, res, 200, { ok: true });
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

// MIDLERTIDIG: sammenligner leverandørens svar for ulike User-Agent/Origin (ingen innlogging brukes)
routes['GET /api/diag-ua'] = async (req, res) => {
  const uas = {
    vlc: 'VLC/3.0.21 LibVLC/3.0.21',
    chrome: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36',
    okhttp: 'okhttp/4.12.0',
    tivimate: 'TiviMate/5.1.6 (Android 12)',
    none: '',
  };
  const out = {};
  for (const path of ['/player_api.php', '/player_api.php?username=x&password=y', '/live/x/y/1.ts']) {
    for (const [name, ua] of Object.entries(uas)) {
      for (const withOrigin of [false, true]) {
        const h = {};
        if (ua) h['User-Agent'] = ua;
        if (withOrigin) { h.Origin = 'https://sendetid-production.up.railway.app'; h.Referer = 'https://sendetid-production.up.railway.app/'; }
        try {
          const r = await fetch('http://cf.voxecure.com' + path, { redirect: 'manual', headers: h, signal: AbortSignal.timeout(8000) });
          const body = (await r.text()).slice(0, 80).replace(/\s+/g, ' ');
          out[`${path} | ${name}${withOrigin ? ' +origin' : ''}`] = `${r.status} ${body}`;
        } catch (e) { out[`${path} | ${name}${withOrigin ? ' +origin' : ''}`] = 'ERR ' + (e.cause?.code || e.message); }
      }
    }
  }
  send(req, res, 200, out);
};
const OPEN_ROUTES = new Set(['GET /api/config', 'POST /api/login', 'POST /api/logout', 'GET /api/diag-ua']);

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
    if (pathname.startsWith('/img/')) {
      if (!req.user) throw new HttpError(401, 'Logg inn først');
      return await proxyStream(req, res, unb64url(pathname.slice(5)), { cache: 'public, max-age=86400' });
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
  console.log(`Sendetid kjører på http://localhost:${PORT}`);
  console.log(`  brukere: ${users.multi ? users.names().join(', ') : 'av (sett USERS før du legger den ut på nett)'}`);
  console.log(`  lagring: ${DATA_DIR}`);
  console.log(`  kompatibilitetsmodus (ffmpeg): ${hasFfmpeg ? 'tilgjengelig' : 'ikke installert'}`);
});
