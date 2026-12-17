// Rangering av sport på forsiden:
// 1) de store turneringene (Premier League, Champions League, FA-cupen, ligacupen, VM, EM, Nations League …)
// 2) andre fotballkamper, 3) andre kamper, 4) annen sport, 5) studio, reprise og høydepunkter.
// Samme kamp på flere kanaler (norsk og utenlandsk) blir ett kort, og norske kanaler kommer først.
import { norm, matchParts } from './util.js';

// ---------- norske kanaler ----------
const NO_CODE = /(^|[^A-Za-z])(NO|NOR)([^A-Za-z]|$)/;          // «NO | Sport», «NO: TV 2», «TV 2 Sport NO» (store bokstaver)
const NO_WORD = /(^|[^a-z])(norge|norway|norsk|norwegian)([^a-z]|$)/i;
const OTHER_CODE = /(^|[^A-Za-z])(SE|SWE|SV|DK|DAN|DANMARK|SVERIGE|SUOMI|FI|FIN|UK|GB|US|USA|DE|GER|FR|ES|IT|NL|PL|PT|TR|AR|EXYU|EX-YU|AL|IN|CA)([^A-Za-z]|$)/;
const NO_BRAND = /(^|[^a-z])(tv ?2|nrk|tvnorge|tv ?3|v ?sport|viaplay|eurosport ?(norge|n\b)|max ?sport|vg ?tv)/i;

export function isNorwegian(ch) {
  if (!ch) return false;
  if (ch._no !== undefined) return ch._no;
  const cat = ch.catName || '', name = ch.name || '';
  let no = NO_CODE.test(cat) || NO_WORD.test(cat) || NO_CODE.test(name) || NO_WORD.test(name);
  // kanalmerker som finnes i flere land (V Sport, Viaplay): norsk bare hvis ingen annen landskode står på
  if (!no && !OTHER_CODE.test(cat) && !OTHER_CODE.test(name)) no = NO_BRAND.test(name);
  ch._no = no;
  return no;
}

export const sortChannelsNo = (chans) => [...chans].sort((a, b) => (isNorwegian(b) ? 1 : 0) - (isNorwegian(a) ? 1 : 0));

// ---------- turneringer ----------
const TOP = /premier league|champions league|mesterliga|europa league|conference league|\bfa[\s-]?cup|emirates fa|carabao|\bleague cup|ligacup|\befl[\s-]?cup|\bvm\b|world cup|verdensmesterskap|\bfifa\b|\bem\b|\beuro\s?20\d\d|european championship|europamesterskap|nations league|eliteserien/i;
const NOT_TOP = /dart|snooker|sjakk|chess|poker|padel|tennis|golf|esport|e-sport|cricket|\bipl\b|\befifa|\bea fc\b/i;
const FOOTBALL = /fotball|football|soccer|premier|la ?liga|laliga|bundesliga|serie a|ligue 1|eredivisie|allsvenskan|superliga|eliteserien|obos|championship|primeira|mls\b|copa|pokal|\bcup\b|\bfc\b/i;
const GENERIC = /^(fotball|football|soccer|sport|sports|direkte|live)$/i;
const REPLAY = /(^|[^a-zæøå])(reprise|repeat|replay|høydepunkt\w*|highlights?|classics?|magasin\w*|studio\w*|preview|review|oppsummering|forhåndsprat\w*|\(r\))([^a-zæøå]|$)/i;

function tierOf(entry, mp) {
  const p = entry.prog;
  const text = [p.t, p.sub, p.cat, mp?.comp].filter(Boolean).join(' ');
  if (REPLAY.test(`${p.t} ${p.sub || ''}`)) return 4;
  if (!mp) return 3;
  // kanalnavnet kan si hvilken turnering det er (V Sport Premier League, TV 2 Sport Premium …)
  const chanText = entry.channels.map((c) => c.name).join(' ');
  if (!NOT_TOP.test(text) && (TOP.test(text) || TOP.test(chanText))) return 0;
  if (FOOTBALL.test(text) || FOOTBALL.test(chanText) || FOOTBALL.test(entry.channels[0]?.catName || '')) return 1;
  return 2;
}

// ---------- samme kamp på flere kanaler ----------
const STOP = new Set(['fc', 'afc', 'cf', 'sc', 'ac', 'as', 'ss', 'fk', 'if', 'bk', 'sk', 'club', 'the', 'de', 'la', 'cd', 'rc', 'sv', 'vfb', 'vfl', 'tsg', 'ssc', 'us', 'hotspur', 'and', 'og']);
const ALIAS = { utd: 'united', man: 'manchester', munich: 'munchen', muenchen: 'munchen', internazionale: 'inter', wolves: 'wolverhampton', spurs: 'tottenham', psg: 'paris', germain: 'paris', atleti: 'atletico', forest: 'nottingham', villa: 'aston', palace: 'crystal', norge: 'norway', norwegen: 'norway', sverige: 'sweden', danmark: 'denmark', tyskland: 'germany', spania: 'spain', frankrike: 'france', italia: 'italy', nederland: 'netherlands', holland: 'netherlands', skottland: 'scotland', irland: 'ireland', belgia: 'belgium', sveits: 'switzerland', østerrike: 'austria', osterrike: 'austria', polen: 'poland', tsjekkia: 'czechia', kroatia: 'croatia', serbia: 'serbia', tyrkia: 'turkey', hellas: 'greece', ungarn: 'hungary', island: 'iceland' };
function teamTokens(name) {
  return new Set(norm(name).replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/)
    .filter((t) => t.length > 1 && !STOP.has(t)).map((t) => ALIAS[t] || t));
}
function sameTeam(a, b) {
  if (!a.size || !b.size) return false;
  const [s, l] = a.size <= b.size ? [a, b] : [b, a];
  for (const t of s) if (!l.has(t)) return false;
  return true;
}

// slår sammen like kamper, legger norske kanaler først og sorterer.
// Direkte: turnering → norsk kanal → starttid.
// Starter snart (byTime): de store turneringene, så andre kamper, så resten – hver gruppe etter klokka.
export function rankSport(entries, { byTime = false } = {}) {
  const groups = [];
  for (const e of entries) {
    const mp = matchParts(e.prog.t, e.prog.cat);
    const item = { ...e, channels: [...e.channels], mp, home: mp && teamTokens(mp.home), away: mp && teamTokens(mp.away) };
    item.tier = tierOf(item, mp);
    item.comp = mp?.comp || '';
    const twin = mp && groups.find((g) => g.mp && Math.abs(g.prog.s - e.prog.s) < 45 * 60_000
      && ((sameTeam(g.home, item.home) && sameTeam(g.away, item.away)) || (sameTeam(g.home, item.away) && sameTeam(g.away, item.home))));
    if (!twin) { groups.push(item); continue; }
    // teksten fra den norske kanalen vinner; turneringsnavnet tas fra den som har det
    const itemNo = item.channels.some(isNorwegian), twinNo = twin.channels.some(isNorwegian);
    const all = [...twin.channels, ...item.channels.filter((c) => !twin.channels.includes(c))];
    const swap = itemNo && !twinNo;
    const comps = swap ? [item.comp, twin.comp] : [twin.comp, item.comp];
    const comp = comps.find((c) => TOP.test(c)) || comps.find((c) => c && !GENERIC.test(c)) || comps[0] || comps[1];
    if (swap) Object.assign(twin, { prog: item.prog, epgId: item.epgId, mp: item.mp });
    Object.assign(twin, { channels: all, comp, tier: Math.min(twin.tier, item.tier) });
  }
  for (const g of groups) {
    g.channels = sortChannelsNo(g.channels);
    g.hasNo = isNorwegian(g.channels[0]) ? 1 : 0;
  }
  const bucket = (g) => [0, 1, 1, 2, 3][g.tier];
  return groups.sort((a, b) => (byTime
    ? bucket(a) - bucket(b) || a.prog.s - b.prog.s || b.hasNo - a.hasNo
    : a.tier - b.tier || b.hasNo - a.hasNo || a.prog.s - b.prog.s));
}
