// Gjenkjenning av intro i serier. Spillerne sender et lydfingeravtrykk av de første minuttene
// av hver episode (én 32-bits verdi per 0,1 sekund). Når to episoder i samme sesong har et
// felles stykke på minst 15 sekunder, er det introen. Lagres i DATA_DIR/intro/.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const MIN_LEN = 150;      // 15 s
const MAX_LEN = 1800;     // 3 min
const MAX_EPS = 24;       // fingeravtrykk vi tar vare på per sesong
const HAM = 9;            // så mange ulike biter (av 32) regnes fortsatt som likt
let dir = null;

export function setIntroDir(d) { dir = d; fs.mkdirSync(d, { recursive: true }); }

const POP = new Uint8Array(65536);
for (let i = 1; i < 65536; i++) POP[i] = POP[i >> 1] + (i & 1);
const ham = (a, b) => { const x = (a ^ b) >>> 0; return POP[x & 0xffff] + POP[x >>> 16]; };

const fileFor = (group, series, season) => path.join(dir, `${crypto.createHash('sha1').update(`${group}|${series}|${season}`).digest('hex').slice(0, 24)}.json`);
function load(f) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return { eps: {}, intros: {}, ref: null }; } }
function save(f, d) { fs.mkdirSync(path.dirname(f), { recursive: true }); const t = `${f}.tmp`; fs.writeFileSync(t, JSON.stringify(d)); fs.renameSync(t, f); }

// lengste felles stykke mellom to fingeravtrykk (på tvers av alle forskyvninger)
const GAP = 30;        // hull på inntil 3 s mellom treff er greit (støy, ulik koding)
const DENSITY = 0.35;  // minst så stor andel av rammene i stykket må være like
export function bestMatch(a, b) {
  let best = null;
  const hitAt = (i, d) => { const x = a[i], y = b[i - d]; return x != null && y != null && ham(x, y) <= HAM; };
  for (let d = -(b.length - MIN_LEN); d <= a.length - MIN_LEN; d++) {
    const i0 = Math.max(0, d), i1 = Math.min(a.length, b.length + d);
    if (i1 - i0 < MIN_LEN) continue;
    let first = -1, last = -1, count = 0;
    const close = () => {
      const len = last - first + 1;
      if (first >= 0 && len >= MIN_LEN && count / len >= DENSITY && (!best || len > best.len)) best = { d, first, last, len };
    };
    for (let i = i0; i < i1; i++) {
      if (!hitAt(i, d)) continue;
      if (first >= 0 && i - last > GAP) { close(); first = -1; count = 0; }
      if (first < 0) first = i;
      last = i;
      count++;
    }
    close();
  }
  if (!best) return null;
  // kantene: der det er minst 3 treff på 1 sekund
  const { d } = best;
  const dense = (p, dir) => { let n = 0; for (let k = 0; k < 10; k++) if (hitAt(p + dir * k, d)) n++; return n >= 3; };
  let x = best.first, y = best.last;
  while (x < y && !dense(x, 1)) x++;
  while (y > x && !dense(y, -1)) y--;
  const len = Math.min(y - x + 1, MAX_LEN);
  return len >= MIN_LEN ? { a: x, b: x - d, len } : null;
}

function cleanFp(fp) {
  if (!Array.isArray(fp)) return null;
  const out = fp.slice(0, 6000).map((v) => (v === null || v === undefined ? null : (Number(v) >>> 0)));
  return out.filter((v) => v !== null).length >= 300 ? out : null;
}

export function get(group, series, season, ep) {
  if (!dir) return { intro: null };
  const d = load(fileFor(group, series, season));
  const intro = d.intros[ep] || null;
  return {
    intro: intro ? { start: intro.start, end: intro.end } : null,
    // referansen lar spilleren kjenne igjen introen mens en ny episode spilles
    ref: !intro && d.ref ? d.ref.hashes : null,
    need: !d.eps[ep],
  };
}

export function addFingerprint(group, series, season, ep, fp) {
  if (!dir) return null;
  const clean = cleanFp(fp);
  if (!clean) return null;
  const f = fileFor(group, series, season);
  const d = load(f);
  d.eps[ep] = { fp: clean, at: Date.now() };
  // sammenlign med de nyeste episodene i samme sesong
  const others = Object.entries(d.eps).filter(([id]) => id !== ep).sort((x, y) => y[1].at - x[1].at).slice(0, 4);
  for (const [id, o] of others) {
    const m = bestMatch(clean, o.fp);
    if (!m) continue;
    const set = (epId, s, len) => {
      const cur = d.intros[epId];
      if (cur && cur.len >= len) return;
      d.intros[epId] = { start: Math.round(s) / 10, end: Math.round(s + len) / 10, len };
    };
    set(ep, m.a, m.len);
    set(id, m.b, m.len);
    if (!d.ref || d.ref.hashes.length < m.len) d.ref = { hashes: clean.slice(m.a, m.a + m.len), from: ep };
  }
  // hold filen liten: dropp de eldste fingeravtrykkene (introene beholdes)
  const ids = Object.keys(d.eps);
  if (ids.length > MAX_EPS) ids.sort((x, y) => d.eps[x].at - d.eps[y].at).slice(0, ids.length - MAX_EPS).forEach((x) => delete d.eps[x]);
  save(f, d);
  return d.intros[ep] || null;
}

// den som spiller fant introen selv (mot referansen): lagres hvis vi ikke har noe bedre
export function addFound(group, series, season, ep, start, end) {
  if (!dir) return;
  const s = Number(start), e = Number(end);
  if (!(s >= 0 && e - s >= MIN_LEN / 10 && e - s <= MAX_LEN / 10)) return;
  const f = fileFor(group, series, season);
  const d = load(f);
  if (d.intros[ep]) return;
  d.intros[ep] = { start: Math.round(s * 10) / 10, end: Math.round(e * 10) / 10, len: 0 };
  save(f, d);
}
