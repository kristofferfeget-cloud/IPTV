// Admin: oversikt over leverandørlinjene, hvem som ser på hva akkurat nå, og siste feil.
// Linjene kommer fra miljøvariabelen ADMIN_LINES («Linje 1|http://server|bruker|passord;…»)
// og fra spillelistene brukerne har lagret. Passord sendes aldri til nettleseren.
import { fetchText, upstreamFetch } from './upstream.js';

const SESSION_TTL = 75_000;   // en skjerm som ikke har meldt seg på så lenge, regnes som av
const LINE_CACHE = 8_000;
const MAX_EVENTS = 200;

const sessions = new Map(); // `${user}:${device}` -> økt
const events = [];

const clean = (v, n = 120) => String(v ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, n);
const hostOf = (s) => { try { return new URL(/^https?:\/\//i.test(s) ? s : `http://${s}`).host.toLowerCase(); } catch { return ''; } };

export function parseLines(env) {
  return String(env || '').split(/[;\n]+/).map((row) => row.trim()).filter(Boolean).map((row) => {
    const [label, server, username, password] = row.split('|').map((x) => x.trim());
    return username && password ? { label: label || username, server, username, password } : null;
  }).filter(Boolean);
}

// enheten ut fra nettleserens User-Agent
export function deviceName(ua = '') {
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : '';
  if (/Tizen|SMART-TV.*Samsung|SamsungBrowser.*TV/i.test(ua)) return 'Samsung-TV';
  if (/Web0S|webOS|NetCast/i.test(ua)) return 'LG-TV';
  if (/AFT[A-Z]/.test(ua)) return 'Fire TV';
  if (/iPhone/.test(ua)) return `iPhone${browser && browser !== 'Safari' ? ` (${browser})` : ''}`;
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && /Mobile\//.test(ua))) return 'iPad';
  if (/Android/.test(ua)) return /Mobile/.test(ua) ? 'Android-mobil' : 'Android-nettbrett/TV';
  if (/Macintosh/.test(ua)) return `Mac${browser ? ` (${browser})` : ''}`;
  if (/Windows/.test(ua)) return `Windows-PC${browser ? ` (${browser})` : ''}`;
  if (/Linux/.test(ua)) return `Linux${browser ? ` (${browser})` : ''}`;
  return browser || 'Ukjent enhet';
}

export function logEvent(e) {
  events.push({ t: Date.now(), ...e });
  if (events.length > MAX_EVENTS) events.splice(0, events.length - MAX_EVENTS);
}

// en skjerm melder hva den spiller (hvert 30. sekund og når noe endrer seg)
export function report(user, userName, body, ua, ip) {
  const device = clean(body.device, 40);
  if (!device) return;
  const key = `${user}:${device}`;
  const prev = sessions.get(key);
  if (body.state === 'stopped') { sessions.delete(key); return; }
  const s = {
    user, userName,
    device,
    deviceName: deviceName(ua),
    ip,
    kind: clean(body.kind, 10),
    title: clean(body.title),
    sub: clean(body.sub),
    host: clean(body.host, 80).toLowerCase(),
    line: clean(body.line, 60),
    lineLabel: clean(body.lineLabel, 40),
    mode: clean(body.mode, 40),
    state: ['playing', 'loading', 'paused', 'error'].includes(body.state) ? body.state : 'playing',
    error: clean(body.error, 300),
    since: prev && prev.title === clean(body.title) ? prev.since : Date.now(),
    seen: Date.now(),
  };
  sessions.set(key, s);
  // feil som er nye for denne skjermen havner i hendelsesloggen
  if (s.state === 'error' && (prev?.state !== 'error' || prev?.title !== s.title)) {
    logEvent({ user: userName, level: 'error', text: `${s.title || 'Avspilling'}: ${s.error || 'starter ikke'}`, device: s.deviceName, line: s.line });
  }
}

function liveSessions() {
  const now = Date.now();
  for (const [k, s] of sessions) if (now - s.seen > SESSION_TTL) sessions.delete(k);
  return [...sessions.values()].sort((a, b) => a.userName.localeCompare(b.userName, 'nb') || a.since - b.since);
}

const lineCache = new Map();
async function providerStatus(line) {
  const k = `${hostOf(line.server)}|${line.username}`;
  const hit = lineCache.get(k);
  if (hit && Date.now() - hit.t < LINE_CACHE) return hit.v;
  let v;
  try {
    const base = /^https?:\/\//i.test(line.server) ? line.server : `http://${line.server}`;
    const u = new URL('player_api.php', base.replace(/\/*$/, '/'));
    u.searchParams.set('username', line.username);
    u.searchParams.set('password', line.password);
    const { text } = await fetchText(u.href, { timeoutMs: 8000 });
    const ui = JSON.parse(text)?.user_info;
    if (!ui) throw new Error('Leverandøren svarte uten kontoinformasjon');
    if (Number(ui.auth) !== 1) throw new Error('Leverandøren godtar ikke brukernavnet eller passordet');
    v = {
      ok: Number(ui.auth) === 1,
      status: String(ui.status || (Number(ui.auth) === 1 ? 'Active' : 'Ukjent')),
      active: Number(ui.active_cons) || 0,
      max: Number(ui.max_connections) || 0,
      exp: ui.exp_date && Number(ui.exp_date) > 0 ? Number(ui.exp_date) * 1000 : null,
      trial: String(ui.is_trial) === '1',
    };
  } catch (err) {
    v = { ok: false, error: clean(err.message, 160) };
  }
  lineCache.set(k, { t: Date.now(), v });
  return v;
}

// Linjetest fra serveren: hva leverandøren sier om kontoen, og hva den svarer når serveren ber om en strøm.
// Logger bare navn, koder og formater – aldri brukernavn, passord eller adresser.
export async function probe({ lines: envLines, users }) {
  const lines = allLines(envLines, users);
  const out = [];
  for (const l of lines) {
    const r = { label: l.label, usedBy: l.usedBy.map((u) => (u.name ? `${u.user} (${u.name})` : u.user)) };
    try {
      const base = (/^https?:\/\//i.test(l.server) ? l.server : `http://${l.server}`).replace(/\/*$/, '');
      const api = (action, extra = '') => `${base}/player_api.php?username=${encodeURIComponent(l.username)}&password=${encodeURIComponent(l.password)}${action ? `&action=${action}` : ''}${extra}`;
      const info = JSON.parse((await fetchText(api(''), { timeoutMs: 10000 })).text);
      const ui = info?.user_info || {};
      r.login = Number(ui.auth) === 1 ? 'ok' : 'avvist';
      r.status = String(ui.status || '');
      r.active = Number(ui.active_cons) || 0;
      r.max = Number(ui.max_connections) || 0;
      r.formats = Array.isArray(ui.allowed_output_formats) ? ui.allowed_output_formats.join(',') : '';
      if (r.login === 'ok') {
        if (r.max && r.active >= r.max) r.streams = 'ikke testet (alle tilkoblingene er i bruk)';
        else {
          const cats = JSON.parse((await fetchText(api('get_live_categories'), { timeoutMs: 10000 })).text);
          const cat = Array.isArray(cats) && cats[0]?.category_id;
          const streams = cat ? JSON.parse((await fetchText(api('get_live_streams', `&category_id=${encodeURIComponent(cat)}`), { timeoutMs: 15000 })).text) : [];
          const id = Array.isArray(streams) && streams[0]?.stream_id;
          if (id) {
            const codes = [];
            for (const ext of ['ts', 'm3u8']) {
              try {
                const { res, finalUrl } = await upstreamFetch(`${base}/live/${encodeURIComponent(l.username)}/${encodeURIComponent(l.password)}/${id}.${ext}`, { timeoutMs: 10000 });
                res.body?.cancel().catch(() => {});
                codes.push(`.${ext}=${res.status}${new URL(finalUrl).host !== new URL(base).host ? ' (videoserver)' : ''}`);
              } catch (err) { codes.push(`.${ext}=feil (${clean(err.message, 60)})`); }
              await new Promise((ok) => setTimeout(ok, 1500)); // la leverandøren slippe tilkoblingen
            }
            r.streams = codes.join(' ');
          } else r.streams = 'fant ingen kanal å teste';
        }
      }
    } catch (err) { r.login = `feil (${clean(err.message, 80)})`; }
    console.log(`[linjetest] ${r.label}${r.usedBy.length ? ` (brukes av ${r.usedBy.join(', ')})` : ''}: innlogging ${r.login}${r.status ? `, ${r.status}` : ''}${r.max ? `, i bruk ${r.active} av ${r.max}` : ''}${r.formats ? `, formater ${r.formats}` : ''}${r.streams ? `, strøm fra serveren: ${r.streams}` : ''}`);
    out.push(r);
  }
  return out;
}

function allLines(envLines, users) {
  const lines = envLines.map((l) => ({ ...l, host: hostOf(l.server), usedBy: [] }));
  const find = (host, username) => lines.find((l) => l.host === host && l.username === username);
  for (const u of users) {
    for (const p of u.data?.profiles || []) {
      if (p.kind !== 'xtream' || !p.username) continue;
      const host = hostOf(p.server);
      let l = find(host, p.username);
      if (!l && p.password) {
        l = { label: p.name || p.username, server: p.server, username: p.username, password: p.password, host, usedBy: [] };
        lines.push(l);
      }
      if (l && !l.usedBy.some((x) => x.user === u.name && x.name === p.name)) l.usedBy.push({ user: u.name, name: p.name || '' });
    }
  }
  return lines;
}

export async function status({ lines: envLines, users }) {
  // linjer fra ADMIN_LINES, pluss Xtream-innlogginger brukerne har lagret
  const lines = allLines(envLines, users);
  const live = liveSessions();
  const provider = await Promise.all(lines.map(providerStatus));
  const out = lines.map((l, i) => {
    const watching = live.filter((s) => s.line === l.username && (!s.host || s.host === l.host));
    const busy = watching.filter((s) => s.state === 'playing' || s.state === 'loading' || s.state === 'paused').length;
    const p = provider[i];
    return {
      label: l.label,
      username: l.username,
      host: l.host,
      usedBy: l.usedBy,
      provider: p,
      watching: watching.map(pub),
      // tilkoblinger leverandøren ser, men som ingen KJ TV-skjerm melder om (andre apper, eller nettopp stoppet)
      outside: p?.ok ? Math.max(0, p.active - busy) : 0,
    };
  });
  return {
    now: Date.now(),
    lines: out,
    sessions: live.map(pub),
    events: events.slice(-80).reverse(),
  };
}

function pub(s) {
  const { device, ip, ...rest } = s;
  return { ...rest, id: `${s.user}:${device}`.slice(0, 60) };
}
