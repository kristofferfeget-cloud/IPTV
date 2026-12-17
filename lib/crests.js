// Lagslogoer og draktfarger til kampkortene, fra football-data.org.
// Krever en gratis personlig nøkkel (FOOTBALL_DATA_TOKEN). Gratisnivået dekker Premier League, Championship,
// Champions League, La Liga, Serie A, Bundesliga, Ligue 1, Eredivisie, Portugal, Brasil, VM og EM.
// Lagslistene lagres på /data og fornyes hvert tredje døgn; logoene hentes én gang og ligger i et eget mellomlager.
import fs from 'node:fs';
import path from 'node:path';

const TOKEN_ENV = String(process.env.FOOTBALL_DATA_TOKEN || '').trim();
const API = (process.env.FOOTBALL_DATA_API || 'https://api.football-data.org/v4').replace(/\/$/, '');
const MAX_AGE = 3 * 24 * 3600_000;
const COMPS = ['PL', 'CL', 'ELC', 'PD', 'SA', 'BL1', 'FL1', 'DED', 'PPL', 'WC', 'EC', 'BSA'];
// turneringsnavn i TV-guiden → turnering hos football-data.org, brukes når to lag passer like godt
const COMP_HINT = [
  [/premier league/i, 'PL'], [/championship/i, 'ELC'], [/champions league|mesterliga/i, 'CL'],
  [/la ?liga|laliga/i, 'PD'], [/bundesliga/i, 'BL1'], [/serie a/i, 'SA'], [/ligue 1/i, 'FL1'], [/eredivisie/i, 'DED'],
  [/primeira|liga portugal/i, 'PPL'], [/brasileir/i, 'BSA'], [/\bvm\b|world cup/i, 'WC'], [/\bem\b|\beuro\b|european championship/i, 'EC'],
];
// «Red / White» → hex
const COLOR_NAMES = {
  red: 'c8102e', white: 'ffffff', black: '000000', blue: '1d4ed8', 'royal blue': '1d4ed8', 'navy blue': '1b2a5b', navy: '1b2a5b',
  'dark blue': '1b2a5b', 'sky blue': '6cabdd', 'light blue': '6cabdd', claret: '7a263a', maroon: '7a1f2b', burgundy: '800020',
  'wine red': '722f37', garnet: '7b1e3a', yellow: 'fdd116', gold: 'd4a017', amber: 'ffb000', orange: 'f47b20', tangerine: 'f28c28',
  green: '00843d', 'dark green': '005a32', 'light green': '6abf4b', purple: '5b2c86', violet: '7f3fbf', grey: '8a8d8f', gray: '8a8d8f',
  silver: 'c0c0c0', pink: 'f19cbb', brown: '7b4a26', crimson: 'b0172f', scarlet: 'e0201b', turquoise: '00a3ad', teal: '00827f',
};
const colorList = (txt) => String(txt || '').toLowerCase().split(/\s*[/,&]\s*|\s+and\s+/).map((c) => COLOR_NAMES[c.trim()]).filter(Boolean);

// ---------- navn ----------
const FOLD = { ø: 'o', æ: 'ae', å: 'a', ß: 'ss', đ: 'd', ł: 'l' };
const base = (s) => String(s || '').toLowerCase().replace(/[øæåßđł]/g, (c) => FOLD[c]).normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
// hele navnet: norske og vanlige kortformer → én felles form (begge sider går gjennom samme kart)
const FULL = {
  'man utd': 'manchester united', 'man united': 'manchester united', 'man u': 'manchester united', 'man city': 'manchester city',
  'inter milan': 'internazionale', inter: 'internazionale', 'inter milano': 'internazionale', 'fc internazionale milano': 'internazionale',
  psg: 'paris saint germain', 'paris sg': 'paris saint germain', 'paris st germain': 'paris saint germain',
  spurs: 'tottenham hotspur', wolves: 'wolverhampton wanderers', 'nottm forest': 'nottingham forest', 'brighton and hove albion': 'brighton',
  'bayern munchen': 'bayern munich', 'fc bayern': 'bayern munich', bayern: 'bayern munich', 'atletico de madrid': 'atletico madrid',
  'bodo glimt': 'bodo glimt', 'fk bodo glimt': 'bodo glimt', glimt: 'bodo glimt', rbk: 'rosenborg', lsk: 'lillestrom', vif: 'valerenga',
  // landslag
  norge: 'norway', sverige: 'sweden', danmark: 'denmark', island: 'iceland', tyskland: 'germany', frankrike: 'france', spania: 'spain',
  italia: 'italy', nederland: 'netherlands', holland: 'netherlands', belgia: 'belgium', sveits: 'switzerland', osterrike: 'austria',
  polen: 'poland', tsjekkia: 'czechia', 'czech republic': 'czechia', kroatia: 'croatia', ungarn: 'hungary', hellas: 'greece',
  tyrkia: 'turkey', turkiye: 'turkey', ukraina: 'ukraine', russland: 'russia', skottland: 'scotland', irland: 'republic of ireland',
  ireland: 'republic of ireland', 'nord irland': 'northern ireland', kypros: 'cyprus', estland: 'estonia', litauen: 'lithuania',
  aserbajdsjan: 'azerbaijan', kasakhstan: 'kazakhstan', hviterussland: 'belarus', faeroyene: 'faroe islands', faeroyane: 'faroe islands',
  'nord makedonia': 'north macedonia', 'bosnia hercegovina': 'bosnia herzegovina', 'bosnia and herzegovina': 'bosnia herzegovina',
  brasil: 'brazil', usa: 'united states', 'sor korea': 'south korea', 'korea republic': 'south korea', marokko: 'morocco',
  elfenbenskysten: 'ivory coast', 'cote d ivoire': 'ivory coast', kamerun: 'cameroon', algerie: 'algeria', 'saudi arabia': 'saudi arabia',
  'kapp verde': 'cape verde', 'new zealand': 'new zealand', 'ny zealand': 'new zealand',
};
const TOKEN = { utd: 'united', man: 'manchester', munchen: 'munich', muenchen: 'munich', saint: 'st' };
const STOP = new Set(['fc', 'afc', 'cf', 'sc', 'ac', 'as', 'ss', 'ssc', 'us', 'fk', 'sk', 'if', 'bk', 'ik', 'il', 'cd', 'sv', 'the', 'club', 'de', 'and']);
const GENERIC = new Set(['united', 'city', 'real', 'sporting', 'athletic', 'atletico', 'town', 'county', 'rovers', 'wanderers', 'albion', 'hotspur', 'st', 'olympique', 'racing', 'dynamo', 'inter', 'young', 'boys']);

function canon(name) {
  let s = base(name).replace(/\b(w|women|kvinner|dame|damer|u21|u19|u23)\b/g, ' ').replace(/\s+/g, ' ').trim();
  if (FULL[s]) s = FULL[s];
  const toks = s.split(' ').filter((t) => t && !STOP.has(t)).map((t) => TOKEN[t] || t);
  let str = toks.join(' ');
  if (FULL[str]) { str = FULL[str]; return { str, set: new Set(str.split(' ')) }; }
  return { str, set: new Set(toks) };
}
const subset = (a, b) => { for (const x of a) if (!b.has(x)) return false; return true; };
const distinctive = (set) => [...set].some((t) => t.length >= 4 && !GENERIC.has(t)) || set.size >= 2;

// ---------- register ----------
let dir = null;
let token = TOKEN_ENV;
let index = { at: 0, teams: [] };
let prepared = [];
let urls = new Map();       // logonøkkel → adressen hos football-data.org
let refreshing = null;
let lastError = '';
const memo = new Map();

function prepare() {
  prepared = index.teams.map((t) => ({
    t,
    keys: [t.n, t.s, t.loc].filter(Boolean).map(canon).filter((k) => k.set.size),
  }));
  urls = new Map(index.teams.filter((t) => t.logo && t.url).map((t) => [t.logo, t.url]));
  memo.clear();
}

export function setCrestDir(d) {
  dir = d;
  try {
    index = JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8'));
    if (!Array.isArray(index.teams) || index.src !== 'fd') index = { at: 0, teams: [] };
    prepare();
  } catch { /* første gang */ }
  if (!token) return;
  if (Date.now() - (index.at || 0) > MAX_AGE) refresh();
  setInterval(() => { if (token && Date.now() - index.at > MAX_AGE) refresh(); }, 6 * 3600_000).unref();
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function getJson(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(15000), headers: { 'X-Auth-Token': token } });
  if (!res.ok) { const e = new Error(`HTTP ${res.status}`); e.status = res.status; throw e; }
  return res.json();
}

export function refresh() {
  if (refreshing || !token) return refreshing;
  refreshing = (async () => {
    const byId = new Map();
    let ok = 0;
    for (const comp of COMPS) {
      try {
        const j = await getJson(`${API}/competitions/${comp}/teams`);
        for (const x of j?.teams || []) {
          if (!x?.id) continue;
          const old = byId.get(x.id);
          if (old) { if (!old.lg.includes(comp)) old.lg.push(comp); continue; }
          const cols = colorList(x.clubColors);
          const m = String(x.crest || '').match(/^https?:\/\/[^\s?#]+\.(png|svg)(?:\?.*)?$/i);
          byId.set(x.id, {
            id: `fd:${x.id}`, sp: 'soccer', lg: [comp], n: x.name || '', s: x.shortName || '', loc: '', ab: x.tla || '',
            c: cols[0] || '', a: cols[1] || '',
            logo: m ? `fd/${x.id}.${m[1].toLowerCase()}` : '', url: m ? x.crest : '',
          });
        }
        ok++;
      } catch (e) {
        console.log(`[logoer] ${comp}: ${e.message}`);
        if (e.status === 400 || e.status === 401) { lastError = 'Nøkkelen til football-data.org ble ikke godtatt'; break; }
      }
      await sleep(6500); // gratisnivået tillater 10 kall i minuttet
    }
    if (byId.size < 20) {
      console.log(`[logoer] fikk bare ${byId.size} lag fra ${ok} turneringer – beholder det gamle registeret`);
      return;
    }
    lastError = '';
    index = { src: 'fd', at: Date.now(), teams: [...byId.values()] };
    prepare();
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify(index));
    } catch (e) { console.log('[logoer] kunne ikke lagre registeret:', e.message); }
    console.log(`[logoer] ${byId.size} lag fra ${ok} turneringer (football-data.org)`);
  })().finally(() => { refreshing = null; });
  return refreshing;
}

export const status = () => ({ enabled: !!token, teams: index.teams.length, at: index.at || 0, error: lastError });
// klar = nettleseren kan stole på svaret (uten nøkkel finnes det aldri logoer, så det er også «klart»)
export const ready = () => !token || prepared.length > 0;

// ---------- matching ----------
function scoreTeam(q, raw, p) {
  let best = 0;
  if (/^[A-Z]{2,4}$/.test(raw.trim()) && p.t.ab && p.t.ab.toUpperCase() === raw.trim()) best = 90;
  for (const k of p.keys) {
    if (k.str === q.str) return 100;
    if (k.set.size === q.set.size && subset(k.set, q.set)) best = Math.max(best, 95);
    else if (subset(k.set, q.set) && distinctive(k.set)) best = Math.max(best, 80 - 5 * (q.set.size - k.set.size));
    else if (subset(q.set, k.set) && distinctive(q.set)) best = Math.max(best, 75 - 5 * (k.set.size - q.set.size));
  }
  return best;
}

export function find(name, { sport = '', comp = '' } = {}) {
  if (!prepared.length || !name) return null;
  const mk = `${sport}|${comp}|${name}`;
  if (memo.has(mk)) return memo.get(mk);
  const q = canon(name);
  let out = null;
  if (q.set.size) {
    const hint = COMP_HINT.find(([re]) => re.test(comp))?.[1];
    const scored = [];
    for (const p of prepared) {
      if (sport && p.t.sp !== sport) continue;
      const s = scoreTeam(q, name, p);
      if (s >= 60) scored.push([s + (hint && p.t.lg.includes(hint) ? 3 : 0), p.t]);
    }
    scored.sort((a, b) => b[0] - a[0]);
    const [first, second] = scored;
    if (first && (!second || first[0] - second[0] >= 3 || second[1].logo === first[1].logo)) {
      const t = first[1];
      out = { id: t.id, n: t.n, s: t.s, ab: t.ab, c: t.c, a: t.a, logo: t.logo ? `/crest/${t.logo}` : '' };
    }
  }
  if (memo.size > 3000) memo.clear();
  memo.set(mk, out);
  return out;
}

// ---------- logobilder ----------
// bare adresser som står i registeret kan hentes, så dette er ingen åpen proxy
const inflight = new Map();
export async function image(key) {
  const url = urls.get(key);
  if (!url) return null;
  const type = key.endsWith('.svg') ? 'image/svg+xml' : 'image/png';
  const file = path.join(dir, 'img', key.replace(/[/\\]/g, '_'));
  try { return { file, type, buf: await fs.promises.readFile(file) }; } catch { /* hentes */ }
  if (!inflight.has(key)) {
    inflight.set(key, (async () => {
      const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > 2_000_000) throw new Error('for stor');
      await fs.promises.mkdir(path.dirname(file), { recursive: true });
      await fs.promises.writeFile(file, buf);
      return buf;
    })().finally(() => inflight.delete(key)));
  }
  return { file, type, buf: await inflight.get(key) };
}
