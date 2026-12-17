// Adressen til nettsiden. Bytt her hvis du flytter den til et eget domene.
var ADRESSE = 'https://kjtv.up.railway.app/?tv=1';

// Be TV-en sende disse tastene til appen i stedet for å bruke dem selv
var TASTER = ['MediaPlayPause', 'MediaPlay', 'MediaPause', 'MediaStop', 'MediaFastForward', 'MediaRewind',
  'ChannelUp', 'ChannelDown', 'ColorF0Red', 'ColorF1Green', 'ColorF2Yellow', 'ColorF3Blue', 'Info',
  '0', '1', '2', '3', '4', '5', '6', '7', '8', '9'];
try {
  if (window.tizen && tizen.tvinputdevice) {
    for (var i = 0; i < TASTER.length; i++) { try { tizen.tvinputdevice.registerKey(TASTER[i]); } catch (e) {} }
  }
} catch (e) {}

var $ = function (id) { return document.getElementById(id); };

function koble() {
  $('title').textContent = 'KJ TV';
  $('text').textContent = 'Kobler til …';
  $('dots').className = 'dots';
  $('retry').className = 'hide';
  var ferdig = false;
  var tidsavbrudd = setTimeout(function () { if (!ferdig) { ferdig = true; feil(); } }, 12000);
  var base = ADRESSE.replace(/\/?(\?.*)?$/, '');
  fetch(base + '/api/config', { mode: 'no-cors', cache: 'no-store' }).then(function () {
    if (ferdig) return;
    ferdig = true; clearTimeout(tidsavbrudd);
    location.replace(ADRESSE);
  }, function () {
    if (ferdig) return;
    ferdig = true; clearTimeout(tidsavbrudd);
    feil();
  });
}

function feil() {
  $('title').textContent = 'Får ikke kontakt';
  $('text').textContent = 'TV-en når ikke KJ TV. Sjekk at TV-en er koblet til internett, og prøv igjen.';
  $('dots').className = 'dots hide';
  $('retry').className = '';
  $('retry').focus();
}

$('retry').addEventListener('click', koble);
document.addEventListener('keydown', function (e) {
  if (e.keyCode === 13 && $('retry').className !== 'hide') { e.preventDefault(); koble(); }
  if (e.keyCode === 10009) { try { tizen.application.getCurrentApplication().exit(); } catch (x) {} }
});

koble();
