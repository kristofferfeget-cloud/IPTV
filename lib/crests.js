// Lagslogoer og draktfarger til kampkortene.
// Lagslistene hentes fra ESPN sitt åpne API (fotball-ligaer, landslag, NHL, NBA, NFL) og lagres på /data.
// Logoene hentes én gang og ligger så i et eget mellomlager, så TV-ene slipper å gå til ESPN selv.
import fs from 'node:fs';
import path from 'node:path';

const API = (process.env.CRESTS_API || 'https://site.api.espn.com/apis/site/v2/sports').replace(/\/$/, '');
const IMG = (process.env.CRESTS_IMG || 'https://a.espncdn.com/i/teamlogos').replace(/\/$/, '');
const OFF = /^(0|off|nei|false)$/i.test(process.env.CRESTS || '');
const MAX_AGE = 3 * 24 * 3600_000;

const LEAGUES = [
  ['soccer', 'eng.1'], ['soccer', 'eng.2'], ['soccer', 'eng.fa'], ['soccer', 'eng.league_cup'],
  ['soccer', 'uefa.champions'], ['soccer', 'uefa.europa'], ['soccer', 'uefa.europa.conf'],
  ['soccer', 'esp.1'], ['soccer', 'ger.1'], ['soccer', 'ita.1'], ['soccer', 'fra.1'], ['soccer', 'ned.1'],
  ['soccer', 'por.1'], ['soccer', 'sco.1'], ['soccer', 'bel.1'], ['soccer', 'tur.1'], ['soccer', 'usa.1'], ['soccer', 'ksa.1'],
  ['soccer', 'nor.1'], ['soccer', 'nor.2'], ['soccer', 'swe.1'], ['soccer', 'den.1'],
  ['soccer', 'fifa.world'], ['soccer', 'uefa.euro'], ['soccer', 'uefa.nations'], ['soccer', 'fifa.worldq.uefa'], ['soccer', 'fifa.friendly'],
  ['hockey', 'nhl'], ['basketball', 'nba'], ['football', 'nfl'],
];
// turneringsnavn i TV-guiden → ESPN-liga, brukes når to lag passer like godt
const COMP_HINT = [
  [/premier league/i, 'eng.1'], [/championship/i, 'eng.2'], [/fa[\s-]?cup|fa-cupen/i, 'eng.fa'], [/carabao|league cup|ligacup|efl/i, 'eng.league_cup'],
  [/champions league|mesterliga/i, 'uefa.champions'], [/conference league/i, 'uefa.europa.conf'], [/europa league/i, 'uefa.europa'],
  [/la ?liga|laliga/i, 'esp.1'], [/bundesliga/i, 'ger.1'], [/serie a/i, 'ita.1'], [/ligue 1/i, 'fra.1'], [/eredivisie/i, 'ned.1'],
  [/eliteserien/i, 'nor.1'], [/obos/i, 'nor.2'], [/allsvenskan/i, 'swe.1'], [/superliga/i, 'den.1'], [/\bmls\b/i, 'usa.1'],
  [/\bvm\b|world cup/i, 'fifa.world'], [/\bem\b|\beuro\b|european championship/i, 'uefa.euro'], [/nations league/i, 'uefa.nations'],
  [/\bnhl\b/i, 'nhl'], [/\bnba\b/i, 'nba'], [/\bnfl\b/i, 'nfl'],
];

// ---------- navn ----------
const FOLD = { ø: 'o', æ: 'ae', å: 'a', ß: 'ss', đ: 'd', ł: 'l' };
const base = (s) => String(s || '').toLowerCase().replace(/[øæåßđł]/g, (c) => FOLD[c]).normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
// hele navnet: norske og vanlige kortformer → det ESPN bruker (begge sider går gjennom samme kart)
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
let index = { at: 0, teams: [] };
let prepared = [];
let allowed = new Set();
let refreshing = null;
const memo = new Map();

function prepare() {
  prepared = index.teams.map((t) => ({
    t,
    keys: [t.n, t.s, t.nm, t.loc, t.nick].filter(Boolean).map(canon).filter((k) => k.set.size),
  }));
  allowed = new Set(index.teams.map((t) => t.logo).filter(Boolean));
  memo.clear();
}

export function setCrestDir(d) {
  dir = d;
  try {
    index = JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8'));
    prepare();
  } catch { /* første gang */ }
  if (OFF) return;
  if (Date.now() - (index.at || 0) > MAX_AGE) refresh();
  setInterval(() => { if (Date.now() - index.at > MAX_AGE) refresh(); }, 6 * 3600_000).unref();
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function getJson(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(15000), headers: { 'User-Agent': 'KJ-TV/1.0' } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

function logoPath(logos = []) {
  const pick = logos.find((l) => (l.rel || []).includes('dark')) || logos.find((l) => (l.rel || []).includes('default')) || logos[0];
  const href = pick?.href || '';
  const i = href.indexOf('/i/teamlogos/');
  if (i < 0) return '';
  const p = href.slice(i + '/i/teamlogos/'.length).split('?')[0];
  return /^[a-z0-9_.-]+(\/[a-z0-9_.-]+){1,3}\.png$/i.test(p) ? p : '';
}

export function refresh() {
  if (refreshing || OFF) return refreshing;
  refreshing = (async () => {
    const byKey = new Map();
    let ok = 0;
    for (const [sport, league] of LEAGUES) {
      try {
        const url = `${API}/${sport}/${league}/teams`;
        const j = await getJson(`${url}?limit=1000`).catch(() => getJson(url));
        const list = j?.sports?.[0]?.leagues?.[0]?.teams || [];
        for (const { team: x } of list) {
          if (!x?.id) continue;
          const key = `${sport}:${x.id}`;
          const old = byKey.get(key);
          if (old) { if (!old.lg.includes(league)) old.lg.push(league); continue; }
          byKey.set(key, {
            id: key, sp: sport, lg: [league], n: x.displayName || '', s: x.shortDisplayName || '', nm: x.name || '',
            loc: x.location || '', nick: sport === 'soccer' ? '' : x.nickname || '', ab: x.abbreviation || '',
            c: /^[0-9a-f]{6}$/i.test(x.color || '') ? x.color.toLowerCase() : '',
            a: /^[0-9a-f]{6}$/i.test(x.alternateColor || '') ? x.alternateColor.toLowerCase() : '',
            logo: logoPath(x.logos),
          });
        }
        ok++;
      } catch (e) {
        console.log(`[logoer] ${league}: ${e.message}`);
      }
      await sleep(250);
    }
    if (byKey.size < 40) {
      console.log(`[logoer] fikk bare ${byKey.size} lag fra ${ok} ligaer – beholder det gamle registeret`);
      return;
    }
    index = { at: Date.now(), teams: [...byKey.values()] };
    prepare();
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify(index));
    } catch (e) { console.log('[logoer] kunne ikke lagre registeret:', e.message); }
    console.log(`[logoer] ${byKey.size} lag fra ${ok} ligaer`);
  })().finally(() => { refreshing = null; });
  return refreshing;
}

export const ready = () => prepared.length > 0;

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
const inflight = new Map();
export async function image(p) {
  if (!allowed.has(p)) return null;
  const file = path.join(dir, 'img', p.replace(/[/\\]/g, '_'));
  try { return { file, buf: await fs.promises.readFile(file) }; } catch { /* hentes */ }
  if (!inflight.has(p)) {
    inflight.set(p, (async () => {
      const res = await fetch(`${IMG}/${p}`, { signal: AbortSignal.timeout(15000), headers: { 'User-Agent': 'KJ-TV/1.0' } });
      if (!res.ok || !/image\//.test(res.headers.get('content-type') || 'image/png')) throw new Error(`HTTP ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      await fs.promises.mkdir(path.dirname(file), { recursive: true });
      await fs.promises.writeFile(file, buf);
      return buf;
    })().finally(() => inflight.delete(p)));
  }
  return { file, buf: await inflight.get(p) };
}
