// Admin (bare for brukerne i ADMIN_USERS): leverandørlinjene, skjermene som spiller nå og siste hendelser
import { api } from '../api.js';
import { esc, icon, hm } from '../util.js';

const STATUS = { active: 'Aktiv', expired: 'Utløpt', banned: 'Sperret', disabled: 'Slått av' };
const STATE = { playing: 'Spiller', loading: 'Starter', paused: 'Pause', error: 'Feil' };
const CODES = {
  net: 'nettverksfeil', codec: 'formatet støttes ikke i nettleseren', 460: 'linjen er opptatt (460)', 456: 'leverandøren avviste (456)',
  458: 'linjen er opptatt (458)', 461: 'linjen er opptatt (461)', 462: 'linjen er opptatt (462)', 429: 'for mange forsøk (429)',
  401: 'feil brukernavn eller passord (401)', 403: 'nektet (403)', 404: 'finnes ikke (404)', 502: 'leverandøren svarte med feil (502)',
  503: 'serveren er full (503)', 511: 'leverandøren svarte 511',
};
const hms = (t) => new Date(t).toLocaleTimeString('nb-NO', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const dateNb = (t) => new Date(t).toLocaleDateString('nb-NO', { day: 'numeric', month: 'long', year: 'numeric' });
const listNames = (a) => (a.length <= 1 ? a.join('') : `${a.slice(0, -1).join(', ')} og ${a[a.length - 1]}`);

// diag-koder fra spilleren som lesbar tekst
function eventText(e) {
  if (e.text) return e.text;
  if (e.test === 'tilkoblingstest') return `Kjørte tilkoblingstest: ${e.status}`;
  const m = /^(ok-|fail-)?(server|direct)-(mpegts|hls|native)(-tc)?$/.exec(e.test || '');
  if (!m) return `${e.test} ${e.status}`.trim();
  const how = `${m[4] ? 'Kompatibilitet via server' : m[2] === 'direct' ? 'Direkte' : 'Via server'} (${m[3] === 'mpegts' ? 'MPEG-TS' : m[3] === 'hls' ? 'HLS' : 'nettleseren'})`;
  const code = CODES[e.status] || e.status;
  if (m[1] === 'ok-') return `Startet: ${how}`;
  if (m[1] === 'fail-') return `${how} feilet: ${code}`;
  return `${how}: ${code}`;
}

export function mount(el, r, app) {
  if (!app.config.admin) { app.go('#/home'); return {}; }
  let data = null, err = '', onlyErrors = false, lastHtml = '';

  const lineCard = (l, now) => {
    const p = l.provider || {};
    const down = !p.ok;
    const st = down ? (p.error ? `Svarer ikke: ${p.error}` : STATUS[String(p.status).toLowerCase()] || p.status || 'Ukjent') : STATUS[String(p.status).toLowerCase()] || p.status;
    const full = !down && p.max && p.active >= p.max;
    const slots = !down && p.max ? Array.from({ length: Math.max(p.max, p.active) }, (_, i) => `<i class="${i < p.active ? 'on' : ''}"></i>`).join('') : '';
    const saved = [...new Set(l.usedBy.map((u) => u.user))];
    return `
      <article class="line-card${down ? ' is-down' : ''}${full ? ' is-full' : ''}">
        <header class="lc-head">
          <h3>${esc(l.label)}</h3>
          <span class="lc-user">${esc(l.username)}</span>
        </header>
        ${down ? `<p class="lc-state bad">${esc(st)}</p>` : `
          <div class="lc-use">
            <b class="lc-num">${p.active}</b><span class="lc-of">av ${p.max || '?'} i bruk</span>
            <span class="lc-slots" aria-hidden="true">${slots}</span>
          </div>
          <p class="lc-state">${esc(st)}${p.trial ? ', prøveperiode' : ''}. ${p.exp ? `Utløper ${esc(dateNb(p.exp))}` : 'Utløper aldri'}.${full ? ' <b>Full: nye skjermer kommer ikke inn på denne linjen.</b>' : ''}</p>`}
        <div class="lc-watch">
          ${l.watching.length ? l.watching.map((s) => `
            <div class="lc-w${s.state === 'error' ? ' is-err' : ''}">
              <span class="who-av sm">${esc(s.userName.charAt(0))}</span>
              <div><b>${esc(s.title || 'Ukjent')}</b><small>${esc(s.userName)} på ${esc(s.deviceName)}. ${esc(STATE[s.state] || s.state)}, startet ${esc(hm(s.since))}</small></div>
            </div>`).join('') : `<p class="lc-none">Ingen KJ TV-skjerm bruker linjen nå.</p>`}
          ${l.outside ? `<p class="lc-note">${l.outside} ${l.outside === 1 ? 'tilkobling' : 'tilkoblinger'} som ikke er en KJ TV-skjerm. Det kan være en annen app, eller en skjerm som nettopp stoppet.</p>` : ''}
        </div>
        <p class="lc-saved">${saved.length ? `Lagret hos ${esc(listNames(saved))}` : 'Ikke lagret hos noen bruker ennå'}</p>
      </article>`;
  };

  const sessionRow = (s, lines, now) => {
    const line = lines.find((l) => l.username === s.line);
    return `
      <tr class="${s.state === 'error' ? 'is-err' : ''}">
        <td><span class="who-av sm">${esc(s.userName.charAt(0))}</span> ${esc(s.userName)}</td>
        <td>${esc(s.deviceName)}</td>
        <td><b>${esc(s.title || 'Ukjent')}</b>${s.sub ? `<small>${esc(s.sub)}</small>` : ''}${s.state === 'error' && s.error ? `<small class="bad">${esc(s.error)}</small>` : ''}</td>
        <td>${esc(line?.label || s.line || 'Ukjent')}</td>
        <td>${esc(s.mode || 'Ukjent')}</td>
        <td><span class="st st-${esc(s.state)}">${esc(STATE[s.state] || s.state)}</span></td>
        <td>${esc(hm(s.since))}</td>
      </tr>`;
  };

  const draw = () => {
    const now = data?.now || Date.now();
    const evs = (data?.events || []).filter((e) => !onlyErrors || e.level === 'error' || e.level === 'warn');
    const html = `
      <div class="admin">
        <header class="adm-head">
          <div>
            <h1>Admin</h1>
            <p>Linjene hos leverandøren og hva som spilles akkurat nå. Siden oppdateres hvert 10. sekund.</p>
          </div>
          <button class="btn" data-refresh>${icon('refresh')}<span>Oppdater</span></button>
        </header>
        ${err ? `<p class="adm-err">${esc(err)}</p>` : ''}
        ${!data ? '<p class="adm-wait">Henter status …</p>' : `
          <section class="adm-sec">
            <h2>Linjer</h2>
            ${data.lines.length ? `<div class="lines">${data.lines.map((l) => lineCard(l, now)).join('')}</div>` : '<p class="adm-empty">Ingen linjer. Legg dem inn i ADMIN_LINES på Railway.</p>'}
          </section>
          <section class="adm-sec">
            <h2>Skjermer som spiller <span class="count">${data.sessions.length}</span></h2>
            ${data.sessions.length ? `
              <div class="adm-table"><table>
                <thead><tr><th>Hvem</th><th>Enhet</th><th>Ser på</th><th>Linje</th><th>Avspilling</th><th>Status</th><th>Startet</th></tr></thead>
                <tbody>${data.sessions.map((s) => sessionRow(s, data.lines, now)).join('')}</tbody>
              </table></div>` : '<p class="adm-empty">Ingen skjermer spiller noe akkurat nå.</p>'}
          </section>
          <section class="adm-sec">
            <div class="adm-sec-head">
              <h2>Siste hendelser</h2>
              <div class="seg">
                <button class="${onlyErrors ? '' : 'on'}" data-filter="all">Alle</button>
                <button class="${onlyErrors ? 'on' : ''}" data-filter="err">Bare feil</button>
              </div>
            </div>
            ${evs.length ? `<ol class="events">${evs.map((e) => `
              <li class="ev ev-${esc(e.level || 'info')}">
                <time>${esc(hms(e.t))}</time>
                <span class="ev-who">${esc(e.user || '')}</span>
                <span class="ev-text">${esc(eventText(e))}${e.device ? ` <small>${esc(e.device)}</small>` : ''}</span>
              </li>`).join('')}</ol>` : `<p class="adm-empty">${onlyErrors ? 'Ingen feil siden serveren startet.' : 'Ingenting ennå. Hendelser vises her når noen starter en kanal.'}</p>`}
          </section>`}
      </div>`;
    if (html === lastHtml) return;
    lastHtml = html;
    el.innerHTML = html;
  };

  let busy = false;
  const load = async () => {
    if (busy) return;
    busy = true;
    try { data = await api.adminStatus(); err = ''; } catch (e) { err = e.message; }
    busy = false;
    draw();
  };

  el.addEventListener('click', (e) => {
    if (e.target.closest('[data-refresh]')) { load(); return; }
    const f = e.target.closest('[data-filter]');
    if (f) { onlyErrors = f.dataset.filter === 'err'; draw(); }
  });

  draw();
  load();
  const timer = setInterval(() => { if (!document.hidden) load(); }, 10_000);
  return { cleanup: () => clearInterval(timer) };
}
