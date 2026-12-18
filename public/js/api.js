// Kall mot vår egen server
import { b64url } from './util.js';

export class ApiError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

let onUnauthorized = () => {};
export const setUnauthorizedHandler = (fn) => { onUnauthorized = fn; };

async function req(method, path, body) {
  let res;
  try {
    res = await fetch(path, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
      credentials: 'same-origin',
    });
  } catch {
    throw new ApiError('Fikk ikke kontakt med KJ TV-serveren. Sjekk at den kjører.', 0);
  }
  if (res.status === 401 && !path.startsWith('/api/login')) onUnauthorized();
  const ct = res.headers.get('content-type') || '';
  if (!res.ok) {
    let body = null;
    try { body = await res.json(); } catch { /* tomt */ }
    const err = new ApiError(body?.error || `Serveren svarte med feil ${res.status}`, res.status);
    err.body = body;
    throw err;
  }
  return ct.includes('json') ? res.json() : res.text();
}

export const api = {
  config: () => req('GET', '/api/config'),
  login: (user, password) => req('POST', '/api/login', { user, password }),
  getData: (since) => req('GET', since == null ? '/api/me/data' : `/api/me/data?since=${since}`),
  putData: (data, rev) => req('PUT', '/api/me/data', { data, rev }),
  changePassword: (current, next) => req('POST', '/api/me/password', { current, next }),
  logout: () => req('POST', '/api/logout'),
  xtream: (p, action, params) => req('POST', '/api/xtream', { server: p.server, username: p.username, password: p.password, action, params }),
  m3u: (url) => req('POST', '/api/m3u', { url }),
  diag: (payload) => req('POST', '/api/diag/log', payload).catch(() => {}),
  now: (payload) => req('POST', '/api/me/now', payload).catch(() => {}),
  adminStatus: () => req('GET', '/api/admin/status'),
  introGet: (g, s, season, ep) => req('GET', `/api/intro?g=${encodeURIComponent(g)}&s=${encodeURIComponent(s)}&season=${encodeURIComponent(season)}&ep=${encodeURIComponent(ep)}`),
  introSend: (body) => req('POST', '/api/intro', body),
  imdbTop: () => req('GET', '/api/imdb/top'),
  crests: (names, sport, comp) => req('GET', `/api/crests?${names.map((n) => `t=${encodeURIComponent(n)}`).join('&')}&sp=${encodeURIComponent(sport || '')}&c=${encodeURIComponent(comp || '')}`),
  adminLinks: () => req('GET', '/api/admin/links'),
  adminLinkCreate: (user, label, tv) => req('POST', '/api/admin/links', { user, label, tv }),
  adminLinkRemove: (code) => req('POST', '/api/admin/links', { remove: code }),
  adminAssign: (line, user, replace) => req('POST', '/api/admin/assign', { line, user, replace }),
  subsStatus: () => req('GET', '/api/subs/status'),
  subsSearch: (q) => req('POST', '/api/subs/search', q),
  subsDownload: (fileId) => req('POST', '/api/subs/download', { fileId }),
  epgLoad: (url, force = false) => req('POST', '/api/epg/load', { url, force }),
  epgStatus: (key) => req('GET', `/api/epg/status?key=${key}`),
  epgChannels: (key) => req('GET', `/api/epg/channels?key=${key}`),
  epgNow: (key, n = 5) => req('GET', `/api/epg/now?key=${key}&n=${n}`),
  epgRange: (key, ids, from, to) => req('POST', '/api/epg/range', { key, ids, from, to }),
  epgSchedule: (key, id) => req('GET', `/api/epg/schedule?key=${key}&id=${encodeURIComponent(id)}`),
  epgSearch: (key, q, ids) => req('POST', '/api/epg/search', { key, q, ids, limit: 300 }),
};

export const streamUrl = (u) => `/stream/${b64url(u)}`;
export const transcodeUrl = (u, opts = {}) => {
  const qs = new URLSearchParams();
  if (opts.video) qs.set('v', '1');
  if (opts.seek) qs.set('ss', String(Math.floor(opts.seek)));
  const q = qs.toString();
  return `/transcode/${b64url(u)}${q ? `?${q}` : ''}`;
};
