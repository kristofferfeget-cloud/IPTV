// Undertekster fra OpenSubtitles.com. Søk koster ingenting; nedlastinger teller mot
// en daglig kvote, så hver nedlastede tekst lagres på disken og gjenbrukes.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const API = process.env.OPENSUBTITLES_API_URL || 'https://api.opensubtitles.com/api/v1';
const KEY = process.env.OPENSUBTITLES_API_KEY || '';
const USER = process.env.OPENSUBTITLES_USERNAME || '';
const PASS = process.env.OPENSUBTITLES_PASSWORD || '';
const UA = 'Sendetid v1.0';

export class SubsError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

let dir = null;
export function setSubsDir(d) {
  dir = d;
  try { fs.mkdirSync(d, { recursive: true }); } catch { dir = null; }
}
export const subsEnabled = () => !!KEY;

let token = null;
let tokenAt = 0;
let lastRemaining = null;
let account = null; // { vip, allowed, remaining, level }

// Eget dagstak (nye nedlastinger per døgn, norsk tid), lagret på disken
const DAILY_LIMIT = Number(process.env.SUBS_DAILY_LIMIT || 100);
const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Oslo' });
function counter() {
  try {
    const c = JSON.parse(fs.readFileSync(path.join(dir, '_count.json'), 'utf8'));
    if (c.day === today()) return c;
  } catch { /* ny dag eller ingen fil */ }
  return { day: today(), count: 0 };
}
function bump() {
  if (!dir) return;
  const c = counter();
  c.count++;
  try { fs.writeFileSync(path.join(dir, '_count.json'), JSON.stringify(c)); } catch { /* ok */ }
}

async function os(pathname, { method = 'GET', body, auth = false } = {}) {
  const headers = { 'Api-Key': KEY, 'User-Agent': UA, Accept: 'application/json' };
  if (body) headers['Content-Type'] = 'application/json';
  if (auth && token) headers.Authorization = `Bearer ${token}`;
  let res;
  try {
    res = await fetch(API + pathname, { method, headers, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15_000) });
  } catch {
    throw new SubsError(502, 'Fikk ikke kontakt med OpenSubtitles');
  }
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { /* ikke JSON */ }
  if (!res.ok) {
    if (res.status === 401 || res.status === 403) throw new SubsError(502, 'OpenSubtitles godtok ikke nøkkelen eller innloggingen');
    if (res.status === 406 || res.status === 429) {
      const reset = data?.reset_time_utc || data?.reset_time;
      throw new SubsError(429, `Dagens kvote for nedlasting av tekst er brukt opp${reset ? ` (nullstilles ${new Date(reset).toLocaleTimeString('nb-NO', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Oslo' })})` : ''}`);
    }
    throw new SubsError(502, data?.message || `OpenSubtitles svarte med feil ${res.status}`);
  }
  return data;
}

async function login() {
  if (!USER || !PASS) return null;
  if (token && Date.now() - tokenAt < 20 * 3600e3) return token;
  try {
    const r = await os('/login', { method: 'POST', body: { username: USER, password: PASS } });
    token = r?.token || null;
    tokenAt = Date.now();
    if (r?.user) account = { vip: !!r.user.vip, allowed: r.user.allowed_downloads ?? null, level: r.user.level || '', remaining: account?.remaining ?? null };
  } catch (err) {
    console.error('[subs] innlogging feilet:', err.message);
    token = null;
  }
  return token;
}

// ---------- søk ----------
const searchCache = new Map();

export async function search(q) {
  if (!KEY) throw new SubsError(501, 'Søk etter tekst er ikke slått på (mangler OPENSUBTITLES_API_KEY)');
  const langs = (Array.isArray(q.langs) && q.langs.length ? q.langs : ['no', 'en'])
    .map((l) => String(l).toLowerCase().replace(/[^a-z-]/g, '')).filter(Boolean);
  // OpenSubtitles vil ha parametrene sortert alfabetisk og med små bokstaver
  const params = {};
  const episode = Number(q.season) > 0 && Number(q.episode) > 0;
  if (episode) {
    params.season_number = String(Number(q.season));
    params.episode_number = String(Number(q.episode));
    params.type = 'episode';
    if (Number(q.parentTmdbId) > 0) params.parent_tmdb_id = String(Number(q.parentTmdbId));
    else if (q.parentImdbId) params.parent_imdb_id = String(q.parentImdbId).replace(/\D/g, '');
    else params.query = String(q.title || '').toLowerCase();
  } else {
    params.type = 'movie';
    if (Number(q.tmdbId) > 0) params.tmdb_id = String(Number(q.tmdbId));
    else if (q.imdbId) params.imdb_id = String(q.imdbId).replace(/\D/g, '');
    else {
      params.query = String(q.title || '').toLowerCase();
      if (Number(q.year) > 1900) params.year = String(Number(q.year));
    }
  }
  if (!params.query && !params.tmdb_id && !params.imdb_id && !params.parent_tmdb_id && !params.parent_imdb_id) throw new SubsError(400, 'Mangler tittel å søke etter');
  params.languages = [...new Set(langs)].sort().join(',');
  const qs = Object.keys(params).sort().map((k) => `${k}=${encodeURIComponent(params[k])}`).join('&');

  const hit = searchCache.get(qs);
  if (hit && Date.now() - hit.at < 6 * 3600e3) return hit.list;

  const r = await os(`/subtitles?${qs}`);
  const order = new Map(langs.map((l, i) => [l, i]));
  const list = (r?.data || []).map((d) => {
    const a = d.attributes || {};
    const f = a.files?.[0];
    if (!f?.file_id) return null;
    return {
      fileId: f.file_id,
      lang: a.language || '',
      release: a.release || f.file_name || '',
      downloads: a.download_count || 0,
      hi: !!a.hearing_impaired,
      trusted: !!a.from_trusted,
      machine: !!(a.ai_translated || a.machine_translated),
      fps: a.fps || null,
      title: a.feature_details?.title || a.feature_details?.movie_name || '',
      cached: dir ? fs.existsSync(path.join(dir, `${f.file_id}.vtt`)) : false,
    };
  }).filter(Boolean);
  list.sort((x, y) => (order.get(x.lang) ?? 99) - (order.get(y.lang) ?? 99) || (y.cached - x.cached) || (x.machine - y.machine) || (y.trusted - x.trusted) || y.downloads - x.downloads);
  searchCache.set(qs, { list, at: Date.now() });
  return list;
}

// ---------- nedlasting ----------
export function srtToVtt(text) {
  let t = String(text || '');
  if (t.charCodeAt(0) === 0xfeff) t = t.slice(1);
  t = t.replace(/\r\n?/g, '\n').trim();
  if (t.startsWith('WEBVTT')) return t + '\n';
  const body = t.replace(/(\d{1,2}:\d{2}:\d{2}),(\d{1,3})/g, '$1.$2');
  return `WEBVTT\n\n${body}\n`;
}

export async function download(fileId) {
  if (!KEY) throw new SubsError(501, 'Søk etter tekst er ikke slått på');
  const id = String(Number(fileId));
  if (!(Number(id) > 0)) throw new SubsError(400, 'Ugyldig tekst-ID');
  const file = dir ? path.join(dir, `${id}.vtt`) : null;
  if (file && fs.existsSync(file)) return { vtt: fs.readFileSync(file, 'utf8'), cached: true, remaining: lastRemaining };

  if (dir && counter().count >= DAILY_LIMIT) {
    throw new SubsError(429, `Dagens grense på ${DAILY_LIMIT} nye tekster er nådd. Tekster dere allerede har hentet, virker fortsatt.`);
  }
  await login();
  const r = await os('/download', { method: 'POST', body: { file_id: Number(id) }, auth: true });
  bump();
  if (!r?.link) throw new SubsError(502, r?.message || 'OpenSubtitles ga ingen nedlastingslenke');
  lastRemaining = typeof r.remaining === 'number' ? r.remaining : lastRemaining;
  if (account && typeof r.remaining === 'number') account.remaining = r.remaining;
  let res;
  try { res = await fetch(r.link, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20_000) }); } catch { throw new SubsError(502, 'Fikk ikke lastet ned teksten'); }
  if (!res.ok) throw new SubsError(502, `Nedlastingen av teksten feilet (${res.status})`);
  const buf = Buffer.from(await res.arrayBuffer());
  // de fleste filer er UTF-8; faller tilbake til latin1 hvis det ikke stemmer
  let text = buf.toString('utf8');
  if (text.includes('�')) text = buf.toString('latin1');
  const vtt = srtToVtt(text);
  if (file) {
    const tmp = `${file}.${crypto.randomBytes(4).toString('hex')}`;
    fs.writeFile(tmp, vtt, (e) => { if (!e) fs.rename(tmp, file, () => {}); });
  }
  return { vtt, cached: false, remaining: lastRemaining };
}

// ---------- status (bruker ikke av kvoten) ----------
export async function status() {
  const out = { enabled: !!KEY, loggedIn: false, vip: false, allowed: null, remaining: null, limit: DAILY_LIMIT, today: dir ? counter().count : 0, keyOk: null, error: null };
  if (!KEY) return out;
  try {
    if (USER && PASS) {
      await login();
      if (token) {
        out.loggedIn = true;
        const r = await os('/infos/user', { auth: true });
        const d = r?.data || {};
        account = { vip: !!d.vip, allowed: d.allowed_downloads ?? account?.allowed ?? null, remaining: d.remaining_downloads ?? null, level: d.level || '' };
        Object.assign(out, { vip: account.vip, allowed: account.allowed, remaining: account.remaining, keyOk: true });
        return out;
      }
      out.error = 'Innlogging hos OpenSubtitles feilet. Sjekk brukernavn og passord.';
    }
    // bare nøkkel: et søk er gratis og viser om nøkkelen virker
    await os('/subtitles?languages=en&query=test');
    out.keyOk = true;
    out.remaining = lastRemaining;
  } catch (err) {
    out.keyOk = false;
    out.error = err.message;
  }
  return out;
}

export async function selfCheck() {
  if (!KEY) { console.log('  tekst (OpenSubtitles): av (mangler OPENSUBTITLES_API_KEY)'); return; }
  const s = await status();
  if (s.keyOk === false) console.log(`  tekst (OpenSubtitles): FEIL – ${s.error}`);
  else if (s.loggedIn) console.log(`  tekst (OpenSubtitles): nøkkel OK, innlogget${s.vip ? ' som VIP' : ''}, ${s.allowed ?? '?'} nedlastinger/dag, ${s.remaining ?? '?'} igjen i dag, eget tak ${s.limit}`);
  else console.log(`  tekst (OpenSubtitles): nøkkel OK, ikke innlogget (anonym kvote)${s.error ? ` – ${s.error}` : ''}; sett OPENSUBTITLES_USERNAME og OPENSUBTITLES_PASSWORD for kontoens kvote`);
}
