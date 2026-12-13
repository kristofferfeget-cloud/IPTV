// Innloggingslenker: /inn/<kode> logger rett inn på en bruker uten passord (for TV-er og foreldre).
// Lages og slettes på adminsiden. Lagres i DATA_DIR/links.json.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const ALPHABET = '23456789abcdefghjkmnpqrstuvwxyz'; // uten 0/o, 1/l/i som er lette å blande på TV-tastatur

export function createLinks(dataDir) {
  const file = path.join(dataDir, 'links.json');
  let links = {};
  try { links = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* ingen ennå */ }
  const save = () => {
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(links));
    fs.renameSync(tmp, file);
  };
  const newCode = () => {
    let code;
    do code = Array.from(crypto.randomBytes(6), (b) => ALPHABET[b % ALPHABET.length]).join('');
    while (links[code]);
    return code;
  };

  return {
    list: () => Object.entries(links).map(([code, l]) => ({ code, ...l })).sort((a, b) => a.created - b.created),
    create(user, label, tv) {
      const code = newCode();
      links[code] = { user, label: String(label || '').slice(0, 60), tv: !!tv, created: Date.now(), used: null, uses: 0 };
      save();
      return code;
    },
    remove(code) { delete links[code]; save(); },
    removeUser(user) { for (const [c, l] of Object.entries(links)) if (l.user === user) delete links[c]; save(); },
    use(raw) {
      const code = String(raw || '').toLowerCase().replace(/[^a-z0-9]/g, '');
      const l = links[code];
      if (!l) return null;
      l.used = Date.now();
      l.uses = (l.uses || 0) + 1;
      save();
      return l;
    },
  };
}
