// Brukere og lagring. Brukerne defineres i miljøvariabelen USERS
// («Kristoffer:passord,Thomas:passord»). Spillelister, favoritter og
// innstillinger lagres per bruker i DATA_DIR/users.json (Railway-volum).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const YEAR = 365 * 24 * 3600e3;
const safeEq = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};
export const userKey = (name) => String(name || '').toLowerCase().normalize('NFC').replace(/[^\p{L}\p{N}_-]/gu, '');

export function createUsers({ dataDir, usersEnv, secret }) {
  fs.mkdirSync(dataDir, { recursive: true });
  const file = path.join(dataDir, 'users.json');
  let db = {};
  try { db = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* ny installasjon */ }

  // hemmelighet for innloggingscookies: miljøvariabel, ellers lagret på disk
  let sessionSecret = secret;
  if (!sessionSecret) {
    const sf = path.join(dataDir, 'session-secret');
    try { sessionSecret = fs.readFileSync(sf, 'utf8').trim(); } catch { /* lages under */ }
    if (!sessionSecret) {
      sessionSecret = crypto.randomBytes(32).toString('hex');
      try { fs.writeFileSync(sf, sessionSecret, { mode: 0o600 }); } catch { /* skrivebeskyttet */ }
    }
  }

  const users = new Map();
  for (const part of String(usersEnv || '').split(',')) {
    const i = part.indexOf(':');
    if (i < 1) continue;
    const name = part.slice(0, i).trim();
    const key = userKey(name);
    if (key) users.set(key, { key, name, pass: part.slice(i + 1).trim() });
  }
  const multi = users.size > 0;
  if (!multi) users.set('local', { key: 'local', name: 'Meg', pass: null });

  let timer = null;
  const flush = () => {
    clearTimeout(timer);
    timer = null;
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(db));
    fs.renameSync(tmp, file);
  };
  const persist = () => { if (!timer) timer = setTimeout(flush, 300); };
  for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => { if (timer) flush(); process.exit(0); });

  const pwVersion = (key) => (db[key]?.hash ? db[key].hash.slice(-16) : 'env');
  const sign = (payload) => crypto.createHmac('sha256', sessionSecret).update(payload).digest('base64url');

  return {
    multi,
    names: () => (multi ? [...users.values()].map((u) => u.name) : []),
    get: (key) => users.get(key) || null,

    verify(key, password) {
      const u = users.get(key);
      if (!u || typeof password !== 'string') return false;
      const rec = db[key];
      if (rec?.hash) {
        const [salt, hash] = rec.hash.split(':');
        return safeEq(crypto.scryptSync(password, salt, 32).toString('hex'), hash);
      }
      return u.pass != null && safeEq(password, u.pass);
    },
    setPassword(key, password) {
      const salt = crypto.randomBytes(16).toString('hex');
      db[key] = { ...db[key], hash: `${salt}:${crypto.scryptSync(password, salt, 32).toString('hex')}` };
      persist();
    },

    token(key) {
      const payload = `${key}.${Date.now() + YEAR}`;
      return `${payload}.${sign(`${payload}.${pwVersion(key)}`)}`;
    },
    check(token) {
      if (!multi) return 'local';
      const [key, exp, sig] = String(token || '').split('.');
      if (!users.has(key) || !(Number(exp) > Date.now())) return null;
      return safeEq(sig || '', sign(`${key}.${exp}.${pwVersion(key)}`)) ? key : null;
    },

    getData: (key) => db[key]?.data ?? null,
    all: () => [...users.values()].map((u) => ({ key: u.key, name: u.name, data: db[u.key]?.data || null })),
    // versjonsnummer: øker ved hver lagring, så en skjerm med gamle data ikke overskriver nyere
    getRev: (key) => db[key]?.rev || 0,
    setData(key, data) {
      const rev = (db[key]?.rev || 0) + 1;
      db[key] = { ...db[key], data, rev, updatedAt: Date.now() };
      persist();
      return rev;
    },
  };
}
