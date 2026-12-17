// Egen skjermsparer på TV.
// Samsung-appen slår av TV-ens skjermsparer (den kom midt i filmer). For at en stillestående meny
// ikke skal brenne seg inn på en OLED-skjerm, svartes skjermen ut her i stedet: bare når ingenting
// spilles og fjernkontrollen ikke er rørt på fem minutter. Klokken flytter seg hvert halve minutt.
// Første tastetrykk vekker bare skjermen; det blir ikke brukt til noe annet.
import { brandMark } from './util.js';

const IDLE = 5 * 60_000;
const MOVE = 30_000;
let app = null;
let last = Date.now();
let el = null;
let moveTimer = 0;
let clockTimer = 0;
let hooked = null;

const playing = () => {
  const v = app?.player?.video;
  return !!(app?.player?.active && v && !v.paused && !v.ended);
};

function clockText() {
  const d = new Date();
  return {
    time: d.toLocaleTimeString('nb-NO', { hour: '2-digit', minute: '2-digit' }),
    date: d.toLocaleDateString('nb-NO', { weekday: 'long', day: 'numeric', month: 'long' }),
  };
}

function place() {
  if (!el) return;
  const box = el.firstElementChild;
  box.style.opacity = '0';
  setTimeout(() => {
    if (!el) return;
    const t = clockText();
    box.querySelector('.sv-time').textContent = t.time;
    box.querySelector('.sv-date').textContent = t.date;
    const maxX = Math.max(0, window.innerWidth - box.offsetWidth - 40);
    const maxY = Math.max(0, window.innerHeight - box.offsetHeight - 40);
    box.style.left = `${20 + Math.round(Math.random() * maxX)}px`;
    box.style.top = `${20 + Math.round(Math.random() * maxY)}px`;
    box.style.opacity = '1';
  }, 1200);
}

function show() {
  if (el) return;
  el = document.createElement('div');
  el.className = 'saver';
  el.setAttribute('aria-hidden', 'true');
  const t = clockText();
  el.innerHTML = `<div class="sv-box">${brandMark()}<div class="sv-time">${t.time}</div><div class="sv-date">${t.date}</div><div class="sv-hint">Trykk en knapp for å fortsette</div></div>`;
  document.body.appendChild(el);
  place();
  moveTimer = setInterval(place, MOVE);
  clockTimer = setInterval(() => {
    const b = el?.firstElementChild;
    if (b) b.querySelector('.sv-time').textContent = clockText().time;
  }, 10_000);
}

function hide() {
  clearInterval(moveTimer);
  clearInterval(clockTimer);
  el?.remove();
  el = null;
  last = Date.now();
}

function check() {
  // avspilling startet (neste episode, en annen skjerm): vekk og nullstill
  const v = app?.player?.video;
  if (v && hooked !== v) { hooked = v; v.addEventListener('playing', () => { last = Date.now(); if (el) hide(); }); }
  if (playing() || document.hidden) { last = Date.now(); if (el && playing()) hide(); return; }
  if (!el && Date.now() - last > IDLE) show();
}

export function initSaver(theApp) {
  app = theApp;
  // på window i fangstfasen: kjører før TV-navigeringen, så vekketrykket ikke også flytter markeringen
  const wake = (e) => {
    last = Date.now();
    if (!el) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    hide();
  };
  window.addEventListener('keydown', wake, true);
  window.addEventListener('pointerdown', wake, true);
  window.addEventListener('wheel', () => { last = Date.now(); if (el) hide(); }, true);
  setInterval(check, 15_000);
}

// til testing: vis med en gang
export const showSaverNow = () => show();
