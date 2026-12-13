// Innlogging (hvem ser på?) og oppsett av spillelister
import { api } from '../api.js';
import { store } from '../store.js';
import { xtreamFromM3U, normalizeServer } from '../source.js';
import { $, esc, icon, brandMark } from '../util.js';

// ---------- innlogging ----------
export function renderLogin(root, app, done) {
  const names = app.config.users || [];
  // adressen /pappa-hjemme går rett til «Pappa hjemme»
  const slugOf = (n) => n.toLowerCase().trim().replace(/\s+/g, '-');
  const slug = slugOf(decodeURIComponent(location.pathname.replace(/^\/+|\/+$/g, '')));
  let chosen = names.find((n) => slugOf(n) === slug) || null;
  const badLink = new URLSearchParams(location.search).get('lenke') === 'ugyldig';
  if (badLink) history.replaceState(null, '', location.pathname + location.hash);

  const draw = () => {
    root.innerHTML = `
      <div class="gate">
        <div class="gate-card">
          <div class="gate-brand">${brandMark()}<span>KJ TV</span></div>
          ${badLink ? '<p class="gate-note">Innloggingslenken virker ikke lenger. Logg inn med passord, eller be om en ny lenke.</p>' : ''}
          ${chosen ? `
            <form class="gate-form" id="loginForm" autocomplete="on">
              <div class="gate-who"><span class="who-av big">${esc(chosen.charAt(0))}</span><h1>Hei, ${esc(chosen)}</h1></div>
              <input type="hidden" name="username" value="${esc(chosen)}" autocomplete="username">
              <label class="field"><span>Passord</span><input type="password" name="password" autocomplete="current-password" required autofocus></label>
              <p class="form-error" id="err" role="alert"></p>
              <button class="btn btn-primary btn-wide" type="submit">Logg inn</button>
              ${names.length > 1 ? `<button class="btn-link" type="button" id="other">Ikke ${esc(chosen)}? Velg en annen</button>` : ''}
            </form>` : `
            <h1 class="gate-q">Hvem ser på?</h1>
            <div class="gate-people">
              ${names.map((n) => `<button class="person" data-user="${esc(n)}"><span class="who-av big">${esc(n.charAt(0))}</span><span>${esc(n)}</span></button>`).join('')}
            </div>`}
        </div>
      </div>`;
    root.querySelectorAll('[data-user]').forEach((b) => b.addEventListener('click', () => {
      chosen = b.dataset.user;
      history.replaceState(null, '', `/${encodeURIComponent(slugOf(chosen))}${location.hash}`);
      draw();
    }));
    $('#other', root)?.addEventListener('click', () => { chosen = null; history.replaceState(null, '', `/${location.hash}`); draw(); });
    $('#loginForm', root)?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.target;
      const btn = f.querySelector('[type="submit"]');
      btn.disabled = true;
      $('#err', root).textContent = '';
      try {
        await api.login(chosen, f.password.value);
        done();
      } catch (err) {
        $('#err', root).textContent = err.message;
        btn.disabled = false;
        f.password.select();
      }
    });
  };
  draw();
}

// ---------- skjema for spilleliste (brukes også i innstillinger) ----------
export function profileForm(container, { profile = null, onSave, onCancel, submitLabel = 'Koble til' } = {}) {
  let kind = profile?.kind || 'xtream';
  const v = (k) => esc(profile?.[k] || '');
  const draw = () => {
    container.innerHTML = `
      <form class="pform" novalidate>
        <div class="seg" role="tablist" aria-label="Type spilleliste">
          <button type="button" role="tab" data-kind="xtream" aria-selected="${kind === 'xtream'}">Xtream Codes</button>
          <button type="button" role="tab" data-kind="m3u" aria-selected="${kind === 'm3u'}">M3U-lenke</button>
        </div>
        <label class="field"><span>Navn <em>valgfritt</em></span><input name="name" value="${v('name')}" placeholder="F.eks. Hjemme-TV" autocomplete="off"></label>
        ${kind === 'xtream' ? `
          <label class="field"><span>Serveradresse</span><input name="server" value="${v('server')}" placeholder="http://leverandor.no:8080" inputmode="url" autocomplete="off" required></label>
          <div class="field-row">
            <label class="field"><span>Brukernavn</span><input name="username" value="${v('username')}" autocomplete="off" autocapitalize="off" required></label>
            <label class="field"><span>Passord</span><input name="password" type="password" value="${v('password')}" autocomplete="off" required></label>
          </div>
          <details class="adv" ${profile?.epgUrl ? 'open' : ''}><summary>Egen adresse til TV-guiden</summary>
            <label class="field"><span>XMLTV-adresse <em>valgfritt, ellers brukes leverandørens</em></span><input name="epgUrl" value="${v('epgUrl')}" inputmode="url" autocomplete="off"></label>
          </details>` : `
          <label class="field"><span>Adresse til spillelisten</span><input name="url" value="${v('url')}" placeholder="http://…/playlist.m3u" inputmode="url" autocomplete="off" required></label>
          <p class="hint" id="xhint" hidden></p>
          <label class="field"><span>Adresse til TV-guiden <em>valgfritt hvis spillelisten har den</em></span><input name="epgUrl" value="${v('epgUrl')}" placeholder="http://…/epg.xml.gz" inputmode="url" autocomplete="off"></label>`}
        <p class="form-error" role="alert"></p>
        <div class="row-actions">
          <button class="btn btn-primary" type="submit">${esc(submitLabel)}</button>
          ${onCancel ? '<button class="btn" type="button" data-cancel>Avbryt</button>' : ''}
        </div>
      </form>`;
    const f = container.querySelector('form');
    f.querySelectorAll('[data-kind]').forEach((b) => b.addEventListener('click', () => {
      if (b.dataset.kind === kind) return;
      kind = b.dataset.kind;
      draw();
    }));
    f.querySelector('[data-cancel]')?.addEventListener('click', onCancel);
    const urlInput = f.querySelector('[name="url"]');
    if (urlInput) {
      const check = () => {
        const x = xtreamFromM3U(urlInput.value);
        const hint = f.querySelector('#xhint');
        hint.hidden = !x;
        if (x) {
          hint.innerHTML = `Denne lenken er en Xtream-konto. Med Xtream får du kategorier, filmer, serier og raskere TV-guide. <button type="button" class="btn-link" id="useX">Bruk Xtream</button>`;
          hint.querySelector('#useX').onclick = () => {
            profile = { ...(profile || {}), name: f.name.value, kind: 'xtream', ...x };
            kind = 'xtream';
            draw();
          };
        }
      };
      urlInput.addEventListener('input', check);
      check();
    }
    f.addEventListener('submit', (e) => {
      e.preventDefault();
      const err = f.querySelector('.form-error');
      const data = Object.fromEntries(new FormData(f));
      for (const k in data) data[k] = String(data[k]).trim();
      if (kind === 'xtream') {
        if (!data.server || !data.username || !data.password) { err.textContent = 'Fyll inn serveradresse, brukernavn og passord.'; return; }
        data.server = normalizeServer(data.server);
        if (!data.name) { try { data.name = new URL(data.server).hostname; } catch { data.name = 'Xtream'; } }
      } else {
        if (!/^https?:\/\//i.test(data.url || '')) { err.textContent = 'Adressen må begynne med http:// eller https://'; return; }
        if (!data.name) { try { data.name = new URL(data.url).hostname; } catch { data.name = 'M3U'; } }
      }
      onSave({ ...data, kind });
    });
  };
  draw();
}

// ---------- første oppsett / velg spilleliste ----------
export function renderProfiles(root, app, { first = false, edit = null } = {}) {
  const editing = edit ? store.profiles.find((p) => p.id === edit) : null;
  const others = store.profiles.filter((p) => p.id !== edit);
  root.innerHTML = `
    <div class="gate">
      <div class="gate-card wide">
        <div class="gate-brand">${brandMark()}<span>KJ TV</span>${app.user ? `<span class="gate-user">${esc(app.user.name)}</span>` : ''}</div>
        <h1 class="gate-q">${editing ? 'Endre spilleliste' : first ? 'Koble til IPTV-kontoen din' : 'Velg spilleliste'}</h1>
        ${first ? '<p class="gate-lead">Lim inn Xtream-innloggingen eller M3U-lenken du har fått fra leverandøren. Den lagres på kontoen din, så du slipper å gjøre det igjen på andre enheter.</p>' : ''}
        ${!editing && others.length ? `
          <ul class="plist">
            ${others.map((p) => `
              <li>
                <button class="plist-main" data-use="${esc(p.id)}"><b>${esc(p.name)}</b><span>${p.kind === 'xtream' ? 'Xtream Codes' : 'M3U'}</span></button>
                <button class="icon-btn" data-edit="${esc(p.id)}" title="Endre" aria-label="Endre ${esc(p.name)}">${icon('settings')}</button>
              </li>`).join('')}
          </ul>
          <h2 class="gate-sub">Eller legg til en ny</h2>` : ''}
        <div id="formBox"></div>
        ${app.config.multi ? `<button class="btn-link gate-logout" id="logout">${icon('logout')}Logg ut</button>` : ''}
      </div>
    </div>`;
  profileForm($('#formBox', root), {
    profile: editing,
    submitLabel: editing ? 'Lagre og koble til' : 'Koble til',
    onCancel: editing ? () => renderProfiles(root, app) : null,
    onSave: (data) => {
      if (editing) { store.updateProfile(editing.id, data); store.setActive(editing.id); } else store.addProfile(data);
      store.flush();
      app.startActive();
    },
  });
  root.querySelectorAll('[data-use]').forEach((b) => b.addEventListener('click', () => { store.setActive(b.dataset.use); app.startActive(); }));
  root.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => renderProfiles(root, app, { edit: b.dataset.edit })));
  $('#logout', root)?.addEventListener('click', async () => { await store.flush(); await api.logout(); location.href = '/'; });
}
