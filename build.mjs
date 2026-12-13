// Bygger appen til ett skript og ett stilark som også eldre TV-nettlesere forstår
// (Samsung Tizen 5.5+ / Chromium 69, LG webOS 5+). Kjøres ved hver utrulling.
import { build } from 'esbuild';
import { transform, browserslistToTargets } from 'lightningcss';
import browserslist from 'browserslist';
import fs from 'node:fs';

const targets = ['chrome69', 'firefox78']; // lavere mål kjører også i nyere nettlesere (også Safari)
fs.mkdirSync('public/dist', { recursive: true });

await build({
  entryPoints: ['public/js/main.js'],
  bundle: true,
  format: 'iife',
  target: targets,
  minify: true,
  legalComments: 'none',
  inject: ['public/js/polyfills.js'],
  outfile: 'public/dist/app.js',
  logLevel: 'warning',
});

const css = transform({
  filename: 'app.css',
  code: fs.readFileSync('public/css/app.css'),
  minify: true,
  targets: browserslistToTargets(browserslist('chrome 69, safari 13, firefox 78')),
});
fs.writeFileSync('public/dist/app.css', withMathFallbacks(css.code.toString()));

// TV-er fra 2020–2021 (Chromium 69–76) kan ikke min(), max() og clamp(). Vi legger inn en
// vanlig verdi foran hver slik regel, så de gamle nettleserne har noe å falle tilbake på.
function withMathFallbacks(code) {
  return code.replace(/([{;])([a-z-]+):([^;{}]*?(?<![a-z-])(?:min|max|clamp)\([^;{}]*)(?=[;}])/g,
    (m, pre, prop, val) => `${pre}${prop}:${resolveMath(val)};${prop}:${val}`);
}
function resolveMath(val) {
  const re = /(?<![a-z-])(min|max|clamp)\(/;
  let mm;
  while ((mm = re.exec(val))) {
    const start = mm.index, open = start + mm[0].length;
    let depth = 1, i = open;
    const args = []; let from = open;
    for (; i < val.length && depth; i++) {
      if (val[i] === '(') depth++;
      else if (val[i] === ')') { depth--; if (!depth) args.push(val.slice(from, i)); }
      else if (val[i] === ',' && depth === 1) { args.push(val.slice(from, i)); from = i + 1; }
    }
    const plain = (a) => /^\s*-?[\d.]+(px|rem|em)?\s*$/.test(a);
    // clamp(min, ønsket, maks): bruk maks (TV-skjermer er store); min/max: bruk den faste verdien
    let pick = mm[1] === 'clamp' ? args[2] : (args.find(plain) || args[0]);
    pick = pick.trim();
    if (/^calc\(/.test(pick) === false && /[*\/+]|\s-\s/.test(pick)) pick = `calc(${pick})`;
    val = val.slice(0, start) + pick + val.slice(i);
  }
  return val;
}
console.log('Bygget public/dist/app.js og public/dist/app.css');
