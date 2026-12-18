// Henting fra IPTV-leverandører: SSRF-vern, manuell redirect-følging,
// strømproxy med HLS-omskriving og valgfri ffmpeg-kompatibilitetsmodus.
import dns from 'node:dns/promises';
import net from 'node:net';
import { Readable } from 'node:stream';
import { spawn, spawnSync } from 'node:child_process';

export const USER_AGENT = process.env.USER_AGENT || 'VLC/3.0.21 LibVLC/3.0.21';
const ALLOW_PRIVATE = process.env.ALLOW_PRIVATE === '1';
const MAX_TRANSCODES = Number(process.env.MAX_TRANSCODES || 3);
const ALLOW_VIDEO_TRANSCODE = process.env.ALLOW_VIDEO_TRANSCODE === '1';

export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

// ---------- base64url for strøm-adresser ----------
export const b64url = (s) => Buffer.from(s, 'utf8').toString('base64url');
export const unb64url = (s) => Buffer.from(s, 'base64url').toString('utf8');

// ---------- SSRF-vern ----------
const dnsCache = new Map(); // host -> { addrs, at }

function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 ||
      (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  }
  const v = ip.toLowerCase();
  if (v.startsWith('::ffff:')) return isPrivateIp(v.slice(7));
  return v === '::1' || v === '::' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80');
}

export async function checkUrl(raw) {
  let url;
  try { url = new URL(raw); } catch { throw new HttpError(400, 'Ugyldig adresse'); }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new HttpError(400, 'Bare http- og https-adresser støttes');
  if (ALLOW_PRIVATE) return url;
  const host = url.hostname.replace(/^\[|\]$/g, '');
  let addrs;
  if (net.isIP(host)) addrs = [host];
  else {
    const hit = dnsCache.get(host);
    if (hit && Date.now() - hit.at < 300_000) addrs = hit.addrs;
    else {
      try { addrs = (await dns.lookup(host, { all: true })).map((a) => a.address); }
      catch { throw new HttpError(502, `Fant ikke serveren ${host}`); }
      dnsCache.set(host, { addrs, at: Date.now() });
    }
  }
  if (addrs.some(isPrivateIp)) throw new HttpError(403, 'Lokale nettverksadresser er sperret. Sett ALLOW_PRIVATE=1 for å tillate dem.');
  return url;
}

// ---------- fetch med redirect-kontroll ----------
export async function upstreamFetch(raw, { headers = {}, signal, timeoutMs = 30_000 } = {}) {
  let current = raw;
  const timeout = timeoutMs ? AbortSignal.timeout(timeoutMs) : null;
  const sig = signal && timeout ? AbortSignal.any([signal, timeout]) : (signal || timeout || undefined);
  for (let hop = 0; hop < 6; hop++) {
    await checkUrl(current);
    let res;
    try {
      res = await fetch(current, {
        redirect: 'manual',
        signal: sig,
        headers: { 'User-Agent': USER_AGENT, Accept: '*/*', ...headers },
      });
    } catch (err) {
      if (err.name === 'TimeoutError') throw new HttpError(504, 'Leverandøren svarte ikke i tide');
      if (err.name === 'AbortError') throw err;
      throw new HttpError(502, `Fikk ikke kontakt med leverandøren (${err.cause?.code || err.message})`);
    }
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      current = new URL(res.headers.get('location'), current).href;
      res.body?.cancel().catch(() => {});
      continue;
    }
    return { res, finalUrl: current };
  }
  throw new HttpError(508, 'For mange videresendinger fra leverandøren');
}

export async function fetchText(raw, opts) {
  const { res, finalUrl } = await upstreamFetch(raw, opts);
  if (!res.ok) throw new HttpError(502, `Leverandøren svarte med feil ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  // .gz-filer uten Content-Encoding
  if (buf[0] === 0x1f && buf[1] === 0x8b) {
    const { gunzipSync } = await import('node:zlib');
    return { text: gunzipSync(buf).toString('utf8'), finalUrl, res };
  }
  return { text: buf.toString('utf8'), finalUrl, res };
}

// ---------- strømproxy ----------
const isPlaylist = (ct, url) => /mpegurl/i.test(ct || '') || /\.m3u8?$/i.test(new URL(url).pathname);

function rewritePlaylist(text, baseUrl) {
  const mk = (u) => `/stream/${b64url(new URL(u, baseUrl).href)}`;
  return text.split(/\r?\n/).map((line) => {
    const l = line.trim();
    if (!l) return line;
    if (l.startsWith('#')) return line.replace(/URI="([^"]+)"/g, (_, u) => `URI="${mk(u)}"`);
    return mk(l);
  }).join('\n');
}

const seenHosts = new Map();
function logUpstream(target, finalUrl, ures) {
  try {
    const f = new URL(finalUrl);
    const key = `${f.protocol}//${f.host}`;
    if (Date.now() - (seenHosts.get(key) || 0) < 600_000) return;
    seenHosts.set(key, Date.now());
    const redirected = new URL(target).host !== f.host;
    console.log(`[videoserver] ${key} status=${ures.status} omdirigert=${redirected ? 'ja' : 'nei'} cors=${ures.headers.get('access-control-allow-origin') || 'nei'} type=${ures.headers.get('content-type') || '-'}`);
  } catch { /* bare logging */ }
}

export async function proxyStream(req, res, target, { cache = 'no-store' } = {}) {
  const ac = new AbortController();
  res.on('close', () => ac.abort());
  const headers = {};
  if (req.headers.range) headers.Range = req.headers.range;
  let up;
  try {
    up = await upstreamFetch(target, { headers, signal: ac.signal, timeoutMs: 0 });
  } catch (err) {
    if (err.name === 'AbortError') return;
    throw err;
  }
  const { res: ures, finalUrl } = up;
  const ct = ures.headers.get('content-type') || '';
  if (cache === 'no-store') logUpstream(target, finalUrl, ures);

  if (ures.ok && isPlaylist(ct, finalUrl)) {
    const text = await ures.text();
    if (text.trimStart().startsWith('#EXTM3U')) {
      const body = rewritePlaylist(text, finalUrl);
      res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl', 'Cache-Control': 'no-store' });
      res.end(body);
      return;
    }
    res.writeHead(ures.status, { 'Content-Type': ct || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(text);
    return;
  }

  const out = { 'Cache-Control': ures.ok ? cache : 'no-store' };
  for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
    const v = ures.headers.get(h);
    if (v) out[h] = v;
  }
  // fetch pakker ut gzip automatisk; da stemmer ikke lengden lenger
  if (ures.headers.get('content-encoding')) delete out['content-length'];
  res.writeHead(ures.status, out);
  if (!ures.body) return res.end();
  const body = Readable.fromWeb(ures.body);
  body.on('error', () => res.destroy());
  body.pipe(res);
}

// ---------- kompatibilitetsmodus (ffmpeg) ----------
export const hasFfmpeg = (() => {
  if (process.env.DISABLE_FFMPEG === '1') return false;
  try { return spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0; } catch { return false; }
})();
export const videoTranscodeAllowed = hasFfmpeg && ALLOW_VIDEO_TRANSCODE;

let activeTranscodes = 0;

export async function transcodeStream(req, res, target, { video = false, seek = 0 } = {}) {
  if (!hasFfmpeg) throw new HttpError(501, 'Kompatibilitetsmodus krever ffmpeg på serveren');
  if (activeTranscodes >= MAX_TRANSCODES) throw new HttpError(503, 'For mange samtidige strømmer i kompatibilitetsmodus');
  // Vi åpner selv tilkoblingen til leverandøren og sender den inn i ffmpeg.
  // Da brukes bare én tilkobling, og leverandørens statuskode sendes videre til spilleren.
  const ac = new AbortController();
  res.on('close', () => ac.abort());
  let up;
  try {
    up = await upstreamFetch(target, { signal: ac.signal, timeoutMs: 0 });
  } catch (err) {
    if (err.name === 'AbortError') return;
    throw err;
  }
  const { res: ures, finalUrl } = up;
  if (!ures.ok) {
    ures.body?.cancel().catch(() => {});
    res.writeHead(ures.status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(`Leverandøren svarte med ${ures.status}`);
    return;
  }
  const hls = isPlaylist(ures.headers.get('content-type'), finalUrl);
  if (hls) ures.body?.cancel().catch(() => {}); // HLS: ffmpeg må hente segmentene selv

  const args = ['-hide_banner', '-nostats', '-loglevel', 'info'];
  if (hls) args.push('-user_agent', USER_AGENT);
  if (seek > 0) args.push('-ss', String(seek));
  args.push('-i', hls ? finalUrl : 'pipe:0', '-map', '0:v:0?', '-map', '0:a:0?');
  if (video && videoTranscodeAllowed) args.push('-c:v', 'libx264', '-preset', 'veryfast', '-tune', 'zerolatency', '-crf', '23', '-maxrate', '6M', '-bufsize', '8M', '-pix_fmt', 'yuv420p');
  else args.push('-c:v', 'copy');
  args.push('-c:a', 'aac', '-ac', '2', '-b:a', '160k', '-f', 'mpegts', '-muxdelay', '0', 'pipe:1');

  const ff = spawn('ffmpeg', args, { stdio: ['pipe', 'pipe', 'pipe'] });
  activeTranscodes++;
  if (!hls && ures.body) {
    const body = Readable.fromWeb(ures.body);
    body.on('error', () => ff.stdin.destroy());
    ff.stdin.on('error', () => {});
    body.pipe(ff.stdin);
  } else ff.stdin.end();
  let stderr = '';
  let logged = false;
  ff.stderr.on('data', (d) => {
    stderr = (stderr + d).slice(-4000);
    // formatet på kilden, til feilsøking av enheter som ikke kan spille den (ingen adresser i loggen)
    if (!logged && /Output #0/.test(stderr)) {
      logged = true;
      const inn = stderr.split('Output #0')[0].match(/Stream #0:\d+[^:]*: (Video|Audio): [^\n]{0,90}/g) || [];
      console.log(`[tc] kilde${hls ? ' (HLS)' : ''}: ${inn.map((x) => x.replace(/^Stream #0:\d+[^:]*: /, '')).join(' | ') || 'ukjent'}${video && videoTranscodeAllowed ? ' → koder om bildet' : ''}`);
    }
  });
  const done = () => { if (!ff.killed) ff.kill('SIGKILL'); };
  res.on('close', done);
  ff.on('close', (code) => {
    activeTranscodes--;
    ac.abort();
    if (code && code !== 255 && !res.headersSent) {
      res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(`ffmpeg feilet: ${stderr.trim().split('\n').pop() || code}`);
    } else res.end();
  });
  ff.stdout.once('data', () => {
    if (!res.headersSent) res.writeHead(200, { 'Content-Type': 'video/mp2t', 'Cache-Control': 'no-store' });
  });
  ff.stdout.on('data', (chunk) => {
    if (res.headersSent && !res.write(chunk)) {
      ff.stdout.pause();
      res.once('drain', () => ff.stdout.resume());
    }
  });
}
