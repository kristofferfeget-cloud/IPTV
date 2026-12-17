// Små hjelpere som brukes overalt
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const FOLD = { 'ø': 'o', 'æ': 'ae', 'ß': 'ss', 'đ': 'd', 'ł': 'l' };
export const norm = (s) => (s || '').toLowerCase().replace(/[øæßđł]/g, (c) => FOLD[c]).normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
// søkeform av navnet, regnet ut første gang det trengs (sparer mye når katalogen er stor)
export const normName = (x) => x.nameN || (x.nameN = norm(x.name));
const foldChar = (c) => { const l = c.toLowerCase(); return FOLD[l] || l.normalize('NFD').replace(/[\u0300-\u036f]/g, ''); };

export const tokens = (q) => norm(q).split(' ').filter(Boolean);

export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const MIN = 60_000;
export const HOUR = 3_600_000;

export function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

// På en https-side må leverandøradressen også være https, ellers blokkerer nettleseren den
export function directUrl(u) {
  if (typeof location === 'undefined' || location.protocol !== 'https:' || !u.startsWith('http://')) return u;
  return 'https://' + u.slice(7).replace(/^([^/]+):80(?=\/|$)/, '$1');
}

export function b64url(s) {
  const bytes = new TextEncoder().encode(s);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// ---------- tid ----------
const hmFmt = new Intl.DateTimeFormat('nb-NO', { hour: '2-digit', minute: '2-digit' });
const dayFmt = new Intl.DateTimeFormat('nb-NO', { weekday: 'long', day: 'numeric', month: 'long' });
const wdFmt = new Intl.DateTimeFormat('nb-NO', { weekday: 'long' });
export const hm = (t) => hmFmt.format(t);
export const startOfDay = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

export function dayLabel(t) {
  const diff = Math.round((startOfDay(t) - startOfDay(Date.now())) / 86_400_000);
  if (diff === 0) return 'I dag';
  if (diff === 1) return 'I morgen';
  if (diff === -1) return 'I går';
  if (diff > 1 && diff < 7) return cap(wdFmt.format(t));
  return cap(dayFmt.format(t));
}
export const fullDay = (t) => cap(dayFmt.format(t));

export function dur(ms) {
  const m = Math.max(1, Math.round(ms / MIN));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60), r = m % 60;
  return r ? `${h} t ${r} min` : `${h} t`;
}
export const left = (e, now = Date.now()) => `${dur(e - now)} igjen`;
export function until(s, now = Date.now()) {
  const d = s - now;
  if (d <= 0) return 'nå';
  if (d < 12 * HOUR) return `om ${dur(d)}`;
  return `${dayLabel(s).toLowerCase()} ${hm(s)}`;
}
export const pct = (s, e, now = Date.now()) => clamp(((now - s) / (e - s)) * 100, 0, 100);

// ---------- sport og kamper ----------
const SPORT = /sport|fotball|football|soccer|hockey|basket|tennis|golf|motor|formel|formula|\bf1\b|racing|boks|boxing|ufc|mma|handball|håndball|skiskyting|langrenn|alpint|hopp|sykkel|cycling|cricket|rugby|\bnfl\b|\bnba\b|\bnhl\b|\bmlb\b|darts|snooker|friidrett|athletics|league|liga|cup\b|serie a|bundesliga/i;
const VS = /\s+(?:-|–|—|vs\.?|v\.?|mot)\s+/i;
const STRONG_VS = /\s+(?:vs\.?|v\.?|mot)\s+/i;
const TEAM_SPORT = /fotball|football|soccer|hockey|basket|håndball|handball|rugby|\bnfl\b|\bnba\b|\bnhl\b|\bmlb\b|\bshl\b|\bkhl\b|baseball|volleyball|bandy|cricket|futsal|league|liga|serie\b|bundesliga|eliteserien|obos|toppserien|allsvenskan|superliga|eredivisie|ligue|copa|premier|champions|europa|pokal|cup\b|\bnm\b|\bvm\b|\bem\b|world cup|euro \d/i;
const NOT_TEAM = /\b(reprise|høydepunkt\w*|highlights?|sprint|finale?|kvalifisering|qualifying|trening|practice|studio|magasin|oppsummering|replay|preview|forhånd\w*|etappe|stage|menn|kvinner|women|men|race|løp|press|konferanse|conference|del \d|part \d|episode|sesong|season|runde \d+|round \d+|\d{4})\b/i;

export function isSport(p, ch) {
  if (!p) return false;
  if (SPORT.test(p.cat || '')) return true;
  return VS.test(p.t) && (SPORT.test(ch?.catName || '') || SPORT.test(ch?.name || '') || SPORT.test(p.t));
}

// «Champions League: Liverpool - Real Madrid» → { comp, home, away }
export function matchParts(title, cat = '') {
  let t = (title || '').replace(/^(live|direkte|direct|\(d\)|ᴸᶦᵛᵉ)[:\s-]+/i, '').replace(/\s*\((d|live|r|reprise)\)\s*$/i, '').trim();
  let comp = '';
  const ci = t.lastIndexOf(': ');
  if (ci > 0) { comp = t.slice(0, ci).trim(); t = t.slice(ci + 2).trim(); }
  const m = t.split(VS);
  if (m.length !== 2 || !m[0] || !m[1] || m[0].length > 36 || m[1].length > 36) return null;
  // «v»/«vs»/«mot» er et sterkt tegn; bindestrek bare for lagidretter
  const strong = STRONG_VS.test(t);
  if (!strong && !(TEAM_SPORT.test(cat) || TEAM_SPORT.test(comp))) return null;
  if (NOT_TEAM.test(m[1]) || NOT_TEAM.test(m[0])) return null;
  if (m[0].split(/\s+/).length > 4 || m[1].split(/\s+/).length > 4) return null;
  return { comp, home: m[0].trim(), away: m[1].trim() };
}

// «NO - Filmnavn (2023) 4K» → { title: 'Filmnavn', year: 2023 } for søk etter tekst
const LANG_PREFIX = /^\s*(?:\|(?:[A-Z]{2,5})\||\[(?:[A-Z]{2,5})\]|(?:NO|NOR|EN|ENG|SE|SV|SWE|DK|DA|DAN|FI|FIN|DE|GER|UK|US|NL|FR|ES|IT|PL|TR|AR|MULTI|NORDIC)\s*[-:|])\s*/i;
export function cleanTitle(raw) {
  let t = String(raw || '');
  let year = 0;
  const y = t.match(/[([]((?:19|20)\d{2})[)\]]/) || t.match(/\s((?:19|20)\d{2})\s*$/);
  if (y) { year = Number(y[1]); t = t.replace(y[0], ' '); }
  t = t.replace(LANG_PREFIX, '')
    .replace(/\b(4k|uhd|fhd|hd|sd|hevc|x26[45]|h26[45]|multi|subs?|dub|nordic|1080p|720p|2160p)\b/gi, ' ')
    .replace(/[._]+/g, ' ').replace(/\s*[-|:]\s*$/, '').replace(/\s{2,}/g, ' ').trim();
  return { title: t, year };
}

export const LANG_NAMES = { no: 'Norsk', nb: 'Norsk', nn: 'Nynorsk', en: 'Engelsk', sv: 'Svensk', da: 'Dansk', fi: 'Finsk', de: 'Tysk', fr: 'Fransk', es: 'Spansk', it: 'Italiensk', nl: 'Nederlandsk', pl: 'Polsk', 'pt-br': 'Portugisisk (BR)', pt: 'Portugisisk', ar: 'Arabisk', tr: 'Tyrkisk' };

// fast farge per lag (som draktfargen i en TV-grafikk)
export function teamColor(name) {
  let h = 7;
  for (const c of norm(name)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return `hsl(${h % 360} 60% 58%)`;
}

// ---------- markering av søketreff ----------
export function highlight(text, toks) {
  const src = String(text || '');
  if (!toks?.length) return esc(src);
  let plain = '';
  const map = [];
  for (let i = 0; i < src.length; i++) for (const ch of foldChar(src[i])) { plain += ch; map.push(i); }
  const marks = [];
  for (const tk of toks) {
    let from = 0, idx;
    while ((idx = plain.indexOf(tk, from)) !== -1) { marks.push([map[idx], map[idx + tk.length - 1] + 1]); from = idx + tk.length; }
  }
  if (!marks.length) return esc(src);
  marks.sort((a, b) => a[0] - b[0]);
  let out = '', pos = 0;
  for (const [a, b] of marks) {
    if (a < pos) continue;
    out += esc(src.slice(pos, a)) + '<mark>' + esc(src.slice(a, b)) + '</mark>';
    pos = b;
  }
  return out + esc(src.slice(pos));
}

// ---------- bilder ----------
// plakater fra TMDB finnes i flere størrelser: hent en som passer, ikke originalen
// (90 store plakater samtidig er tungt å pakke ut for en TV)
export function posterUrl(u, w = 342) {
  if (!u || typeof u !== 'string') return '';
  return u.replace(/^(https?:\/\/image\.tmdb\.org\/t\/p\/)[^/]+\//i, `$1w${w}/`);
}
export function imgUrl(u) {
  if (!u || typeof u !== 'string') return '';
  if (u.startsWith('http://')) return `/img/${b64url(u)}`;
  return u;
}
const initials = (name) => (name || '?').replace(/\b(hd|fhd|uhd|4k|sd)\b/gi, '').replace(/^[a-z]{2,3}\s*[:|]\s*/i, '')
  .trim().split(/\s+/).map((w) => w[0]).join('').slice(0, 3).toUpperCase();

export function logo(ch, cls = '') {
  const src = imgUrl(ch?.logo);
  return `<span class="logo ${cls}"><b>${esc(initials(ch?.name))}</b>${src ? `<img src="${esc(src)}" alt="" loading="lazy" onerror="this.remove()">` : ''}</span>`;
}

// ---------- ikoner ----------
const P = {
  home: '<path d="M3.5 10.2 12 3.5l8.5 6.7V19a1.5 1.5 0 0 1-1.5 1.5h-4.5V14h-5v6.5H5A1.5 1.5 0 0 1 3.5 19z"/>',
  live: '<rect x="2.5" y="6" width="19" height="13.5" rx="2.5"/><path d="m8 2.5 4 3.5 4-3.5"/>',
  guide: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9.5h18M3 14.8h18M8.5 4v16M14.5 9.5v5.3"/>',
  film: '<rect x="3" y="3" width="18" height="18" rx="2.5"/><path d="M7.5 3v18M16.5 3v18M3 8h4.5M3 16h4.5M16.5 8H21M16.5 16H21M7.5 12h9"/>',
  series: '<path d="m12 3 9 5-9 5-9-5z"/><path d="m3 12.5 9 5 9-5"/><path d="m3 16.5 9 5 9-5" opacity=".55"/>',
  settings: '<path d="M4 6.5h9M17 6.5h3M4 12h3M11 12h9M4 17.5h11M19 17.5h1"/><circle cx="15" cy="6.5" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="17.5" r="2"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/>',
  star: '<path d="m12 3.2 2.6 5.5 6 .8-4.4 4.2 1.1 6-5.3-2.9-5.3 2.9 1.1-6-4.4-4.2 6-.8z"/>',
  play: '<path d="M7.5 4.8v14.4a.8.8 0 0 0 1.2.7l11.6-7.2a.8.8 0 0 0 0-1.4L8.7 4.1a.8.8 0 0 0-1.2.7z" fill="currentColor" stroke="none"/>',
  pause: '<rect x="6" y="4.5" width="4" height="15" rx="1" fill="currentColor" stroke="none"/><rect x="14" y="4.5" width="4" height="15" rx="1" fill="currentColor" stroke="none"/>',
  volume: '<path d="M4 9.2v5.6h3.8L13 19V5L7.8 9.2z"/><path d="M16.5 8.6a5 5 0 0 1 0 6.8M19 6.2a8.5 8.5 0 0 1 0 11.6"/>',
  mute: '<path d="M4 9.2v5.6h3.8L13 19V5L7.8 9.2z"/><path d="m16.5 9.5 5 5M21.5 9.5l-5 5"/>',
  full: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  pip: '<rect x="2.5" y="4.5" width="19" height="15" rx="2.5"/><rect x="12" y="11.5" width="7" height="5.5" rx="1" fill="currentColor" stroke="none"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  up: '<path d="m5 15 7-7 7 7"/>',
  down: '<path d="m5 9 7 7 7-7"/>',
  left: '<path d="m15 5-7 7 7 7"/>',
  right: '<path d="m9 5 7 7-7 7"/>',
  prev: '<path d="M6 5v14"/><path d="M19 5.5v13a.6.6 0 0 1-.9.5L9 12.5a.6.6 0 0 1 0-1L18.1 5a.6.6 0 0 1 .9.5z" fill="currentColor" stroke="none"/>',
  next: '<path d="M18 5v14"/><path d="M5 5.5v13a.6.6 0 0 0 .9.5l9.1-6.5a.6.6 0 0 0 0-1L5.9 5a.6.6 0 0 0-.9.5z" fill="currentColor" stroke="none"/>',
  refresh: '<path d="M20 11.5A8 8 0 1 1 17.6 6"/><path d="M20.5 3.5v5h-5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  trash: '<path d="M4 7h16M9.5 7V4.5h5V7M6 7l1 13h10l1-13"/>',
  logout: '<path d="M14 4h5v16h-5M10 8l-4 4 4 4M6 12h11"/>',
  expand: '<path d="M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7"/>',
  alert: '<path d="M12 3.5 2.5 20h19z"/><path d="M12 10v4.5M12 17.2v.1"/>',
  pulse: '<path d="M2.5 12.5h4l2.5-6 4 12 3-8.5 1.5 2.5h4"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  back: '<path d="M10 5 3 12l7 7M3 12h18"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  cc: '<rect x="2.5" y="5" width="19" height="14" rx="2.5"/><path d="M10.5 10.3a2.3 2.3 0 1 0 0 3.4M17.5 10.3a2.3 2.3 0 1 0 0 3.4"/>',
  upload: '<path d="M12 15V4M7.5 8.5 12 4l4.5 4.5M4.5 15v3.5A1.5 1.5 0 0 0 6 20h12a1.5 1.5 0 0 0 1.5-1.5V15"/>',
};
export const icon = (name, cls = '') =>
  `<svg class="ico ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name] || ''}</svg>`;

export const brandMark = () =>
  `<svg class="brand-mark" viewBox="0 0 40 40" aria-hidden="true"><rect x="3" y="8" width="34" height="25" rx="6" fill="none" stroke="currentColor" stroke-width="3"/><path d="M14 38h12" stroke="currentColor" stroke-width="3" stroke-linecap="round"/><circle cx="30" cy="15" r="3.6" fill="var(--live)"/></svg>`;

// ---------- virtuell liste (tusenvis av kanaler) ----------
export class VList {
  constructor(el, { rowHeight, render, overscan = 8 }) {
    this.el = el;
    this.rh = rowHeight;
    this.render = render;
    this.overscan = overscan;
    this.items = [];
    this.range = [-1, -1];
    el.classList.add('vlist');
    this.inner = document.createElement('div');
    this.inner.className = 'vlist-inner';
    el.append(this.inner);
    this.onScroll = () => { if (!this.raf) this.raf = requestAnimationFrame(() => { this.raf = 0; this.draw(); }); };
    el.addEventListener('scroll', this.onScroll, { passive: true });
    this.ro = new ResizeObserver(() => this.draw(true));
    this.ro.observe(el);
  }
  setItems(items) {
    this.items = items;
    this.inner.style.height = `${items.length * this.rh}px`;
    this.draw(true);
  }
  draw(force = false) {
    const top = this.el.scrollTop, h = this.el.clientHeight || 600;
    const start = Math.max(0, Math.floor(top / this.rh) - this.overscan);
    const end = Math.min(this.items.length, Math.ceil((top + h) / this.rh) + this.overscan);
    if (!force && start === this.range[0] && end === this.range[1]) return;
    this.range = [start, end];
    let html = '';
    for (let i = start; i < end; i++) {
      html += `<div class="vrow" style="transform:translateY(${i * this.rh}px);height:${this.rh}px" data-i="${i}">${this.render(this.items[i], i)}</div>`;
    }
    this.inner.innerHTML = html;
  }
  scrollTo(i, center = true) {
    const y = i * this.rh - (center ? this.el.clientHeight / 2 - this.rh / 2 : 0);
    this.el.scrollTop = Math.max(0, y);
    this.draw(true);
  }
  destroy() { this.ro.disconnect(); this.el.removeEventListener('scroll', this.onScroll); }
}
