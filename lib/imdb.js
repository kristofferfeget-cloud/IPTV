// IMDb topp 250 (filmer og serier), regnet ut fra IMDbs åpne datasett (datasets.imdbws.com).
// Dataene er til personlig, ikke-kommersiell bruk. Listene lages én gang i uka og lagres på /data.
// Samme regel som IMDb bruker: vektet snitt = (v / (v + m)) · R + (m / (v + m)) · C,
// der R er snittkarakteren, v antall stemmer, m minste antall stemmer og C snittet for alle titlene.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import readline from 'node:readline';
import { Readable } from 'node:stream';

const BASE = (process.env.IMDB_DATASETS || 'https://datasets.imdbws.com').replace(/\/$/, '');
const OFF = /^(0|off|nei|false)$/i.test(process.env.IMDB || '');
const MAX_AGE = 7 * 24 * 3600_000;
const MOVIE_MIN = 25000;   // IMDb: minst 25 000 stemmer for topp 250 filmer
const SERIES_MIN = 10000;
const AKA_REGIONS = new Set(['NO']); // norske titler, så «Gudfaren» også blir funnet

let dir = null;
let top = { at: 0, movies: [], series: [] };
let refreshing = null;
let lastError = '';

export function setImdbDir(d) {
  dir = d;
  try {
    const j = JSON.parse(fs.readFileSync(path.join(dir, 'top.json'), 'utf8'));
    if (Array.isArray(j.movies) && Array.isArray(j.series)) top = j;
  } catch { /* første gang */ }
  if (OFF) return;
  // vent litt etter oppstart, så nedlastingen ikke konkurrerer med de første brukerne
  if (Date.now() - (top.at || 0) > MAX_AGE) setTimeout(refresh, 45_000).unref();
  setInterval(() => { if (Date.now() - top.at > MAX_AGE) refresh(); }, 12 * 3600_000).unref();
}

async function* lines(file) {
  const res = await fetch(`${BASE}/${file}`, { signal: AbortSignal.timeout(20 * 60_000) });
  if (!res.ok || !res.body) throw new Error(`${file}: HTTP ${res.status}`);
  const rl = readline.createInterface({ input: Readable.fromWeb(res.body).pipe(zlib.createGunzip()), crlfDelay: Infinity });
  let first = true;
  for await (const line of rl) {
    if (first) { first = false; continue; } // overskriftsraden
    yield line;
  }
}

const val = (x) => (x === '\\N' ? '' : x);

export function refresh() {
  if (refreshing || OFF) return refreshing;
  refreshing = (async () => {
    const t0 = Date.now();
    // 1) karakterer: bare titler med nok stemmer til å kunne komme på en av listene
    const cand = new Map();
    for await (const line of lines('title.ratings.tsv.gz')) {
      const [id, r, v] = line.split('\t');
      const votes = Number(v);
      if (votes >= SERIES_MIN) cand.set(id, { r: Number(r), v: votes });
    }
    // 2) titler: type, navn og år
    const movies = [], series = [];
    for await (const line of lines('title.basics.tsv.gz')) {
      const id = line.slice(0, line.indexOf('\t'));
      const c = cand.get(id);
      if (!c) continue;
      const [, type, primary, original, adult, year, , , genres] = line.split('\t');
      if (adult === '1') continue;
      const e = { id, t: primary, ot: original !== primary ? original : undefined, y: Number(val(year)) || 0, r: c.r, v: c.v };
      if (type === 'movie' && c.v >= MOVIE_MIN && !/Documentary/.test(genres)) movies.push(e);
      else if (type === 'tvSeries' || type === 'tvMiniSeries') series.push(e);
    }
    const rank = (list, m) => {
      if (!list.length) return [];
      const C = list.reduce((s, e) => s + e.r, 0) / list.length;
      for (const e of list) e.w = (e.v / (e.v + m)) * e.r + (m / (e.v + m)) * C;
      return list.sort((a, b) => b.w - a.w || b.v - a.v).slice(0, 250).map((e, i) => ({ n: i + 1, id: e.id, t: e.t, ot: e.ot, y: e.y, r: e.r, v: e.v }));
    };
    const res = { movies: rank(movies, MOVIE_MIN), series: rank(series, SERIES_MIN) };
    if (res.movies.length < 100 || res.series.length < 100) throw new Error(`for få titler (${res.movies.length} filmer, ${res.series.length} serier)`);
    // 3) norske titler for de 500 på listene (valgfritt: går det ikke, brukes de engelske)
    const byId = new Map([...res.movies, ...res.series].map((e) => [e.id, e]));
    try {
      for await (const line of lines('title.akas.tsv.gz')) {
        const id = line.slice(0, line.indexOf('\t'));
        const e = byId.get(id);
        if (!e) continue;
        const [, , title, region] = line.split('\t');
        if (!AKA_REGIONS.has(region) || !title || title === e.t || title === e.ot) continue;
        (e.aka ||= []).includes(title) || e.aka.push(title);
      }
    } catch (err) { console.log('[imdb] norske titler:', err.message); }
    top = { at: Date.now(), ...res };
    lastError = '';
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'top.json'), JSON.stringify(top));
    console.log(`[imdb] topp 250 laget på ${Math.round((Date.now() - t0) / 1000)} s (${res.movies.length} filmer, ${res.series.length} serier)`);
  })().catch((err) => {
    lastError = err.message;
    console.log('[imdb] klarte ikke å lage listene:', err.message);
    setTimeout(refresh, 6 * 3600_000).unref();
  }).finally(() => { refreshing = null; });
  return refreshing;
}

export const list = () => ({ at: top.at || 0, movies: top.movies, series: top.series, building: !!refreshing, error: lastError });
