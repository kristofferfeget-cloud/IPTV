# KJ TV

IPTV-spiller for nettleseren. Støtter **Xtream Codes** og **M3U-lenker**, med TV-guide (XMLTV), søk etter kamper og programmer i hele guiden, filmer og serier, og egen innlogging per person.

## Hva den gjør

- **Hjem:** sport som går akkurat nå, det som starter de neste timene, sist sett og favoritter.
  Kampene sorteres med de store turneringene først (Premier League, Champions League, Europa/Conference League, FA-cupen, ligacupen, VM, EM, Nations League, Eliteserien), deretter annen fotball, andre kamper og annen sport. Reprise, studio og høydepunkter havner sist. Går samme kamp på flere kanaler, vises den som ett kort med den norske kanalen først (det er den som spilles); de andre ligger under «+N».
  Kampene vises med lagslogoene mot hverandre i lagenes farger, og den største kampen får et dobbelt så bredt kort. Logoer og klubbfarger hentes fra football-data.org med en gratis personlig nøkkel i `FOOTBALL_DATA_TOKEN` (Premier League, Championship, Champions League, La Liga, Serie A, Bundesliga, Ligue 1, Eredivisie, Portugal, Brasil, VM og EM). Lagslistene fornyes hvert tredje døgn og mellomlagres i `DATA_DIR/crests`. Uten nøkkel, og for lag og idretter som ikke finnes der, får lagene et skjold med forbokstavene i en fast farge.
- **Direkte:** kategorier, kanaler med nå-program og fremdrift, spiller med programinfo og «senere på kanalen». Pil opp/ned bytter kanal.
- **TV-guide:** rutenett for i dag og de neste dagene, med rød nå-linje. HD/FHD-varianter av samme kanal slås sammen.
- **Søk:** skriv et lag eller en turnering, og få treff i hele guiden: «Direkte nå» først, deretter per dag, med knapp rett til kanalen.
- **Filmer og serier:** plakater, beskrivelser, sesonger og episoder, og avspilling fortsetter der du slapp.
- **Brukere:** hver person har egne spillelister, favoritter og innstillinger lagret på serveren, så de følger med på alle enheter. Egne lenker: `/kristoffer`, `/thomas`.

## Hvor videoen går

IPTV-leverandører tillater sjelden at nettleseren henter strømmen direkte (CORS), og de fleste bruker `http://`, som nettlesere blokkerer på en `https://`-side. Videoen går derfor **via serveren** som standard. Spilleren kan også prøve direkte fra nettleseren som reserve, eller bare direkte (Innstillinger → «Hent strømmen»).

Mange abonnementer tillater bare én strøm om gangen. Et mislykket direkteforsøk kan likevel oppta den ene plassen hos leverandøren en kort stund, og derfor prøves serveren først.

Serveren tar seg også av kanalliste og Xtream-API, TV-guiden (store XMLTV-filer parses med strømming, og en søkbar indeks holdes i minnet), brukere, logoer og kompatibilitetsmodus. På Railway betyr video via serveren utgående trafikk: én HD-strøm er omtrent 2–4 GB i timen.

Under Innstillinger finnes en tilkoblingstest. Den prøver kanallisten og en kanal på hver måte og logger bare statuskoder til serverloggen.

## Miljøvariabler

| Variabel | Beskrivelse |
|---|---|
| `USERS` | Brukere og startpassord: `Kristoffer:passord1,Thomas:passord2,Pappa hjemme:passord3`. Navn kan ha mellomrom; adressen blir da `/pappa-hjemme`. Uten denne er appen åpen for alle (bare til lokal bruk). |
| `USERS_EXTRA` | Flere brukere i samme format. Kommer i tillegg til `USERS`, så du slipper å skrive den om. |
| `FOOTBALL_DATA_TOKEN` | Gratis nøkkel fra football-data.org (registrer deg på football-data.org/client/register). Gir lagslogoer og klubbfarger på kampkortene. |
| `LINE_ASSIGN` | Engangs-bytte av linje, for eksempel `Pappa hjemme=Linje 2`. Brukerens andre linjer hos samme leverandør fjernes. Kjøres én gang per verdi; vanlige bytter gjør du under «Gi en linje til en bruker» på adminsiden. |
| `IMDB` | Sett til `off` for å slå av IMDb topp 250. Listene regnes ut én gang i uka fra IMDbs åpne datasett (personlig, ikke-kommersiell bruk) og lagres i `DATA_DIR/imdb`. |
| `ADMIN_USERS` | Hvem som får adminsiden, for eksempel `Kristoffer`. |
| `ADMIN_LINES` | Leverandørlinjene som vises på adminsiden: `Linje 1\|http://server\|brukernavn\|passord;Linje 2\|…`. Hemmelig, så den skal bare ligge på Railway. Linjer som brukerne har lagret, vises også. |
| `SESSION_SECRET` | Tilfeldig streng for innloggingscookies. Lages automatisk og lagres på volumet hvis den mangler. |
| `DATA_DIR` | Hvor brukerdata lagres. På Railway brukes volumet automatisk (`RAILWAY_VOLUME_MOUNT_PATH`). |
| `EPG_DAYS` | Hvor mange dager frem guiden holdes i minnet (standard 3). |
| `EPG_PAST_HOURS` | Timer bakover (standard 4). |
| `USER_AGENT` | User-Agent mot leverandøren (standard VLC). |
| `MAX_TRANSCODES` | Maks samtidige strømmer i kompatibilitetsmodus (standard 3). |
| `OPENSUBTITLES_API_KEY` | Slår på «Finn tekst på nett» (OpenSubtitles.com). Lag en gratis konto og en API-nøkkel under *Consumers* på opensubtitles.com. |
| `OPENSUBTITLES_USERNAME` / `OPENSUBTITLES_PASSWORD` | Valgfritt. Nedlastinger teller da mot kontoens egen dagskvote i stedet for den lille anonyme kvoten. |
| `SUBS_DAILY_LIMIT` | Maks antall nye tekster som hentes fra OpenSubtitles per døgn (standard 100). Tekster som allerede er lastet ned, teller ikke. |
| `ALLOW_PRIVATE` | `1` tillater adresser på lokalt nett (sperret som standard). |

Passord kan byttes i appen under Innstillinger. Da lagres et nytt passord (hash) på volumet, og det overstyrer `USERS`.

## Railway

1. Koble repoet til en tjeneste. Dockerfilen installerer Node og ffmpeg.
2. Legg til et volum montert på `/data`.
3. Sett `USERS` (og gjerne `SESSION_SECRET`).
4. Generer et domene.

## Lokalt

```bash
npm install
npm run build      # lager public/dist (skript og stilark for alle nettlesere)
npm start          # http://localhost:3000
```

Kjør `npm run build` på nytt etter endringer i `public/js` eller `public/css`. Dockerfilen gjør det automatisk ved hver utrulling.

## TV

På Samsung- og LG-TV-er går siden automatisk over i TV-modus: større visning, markering som flyttes med piltastene, fullskjerm når du velger en kanal, og støtte for kanal opp/ned, tallknapper, fargetaster og medietaster. TV-modus kan også slås på eller av for hver skjerm under Innstillinger, eller med `?tv=1` i adressen.

Mappen `tizen/` er en liten Samsung-app som åpner siden i fullskjerm med full tilgang til fjernkontrollen. Se [tizen/README.md](tizen/README.md) for installasjon.

## Admin

Brukerne i `ADMIN_USERS` får «Admin» i menyen. Der ser du for hver linje hvor mange tilkoblinger leverandøren melder i bruk, hvem i KJ TV som bruker den akkurat nå (bruker, enhet, kanal, om det går via server eller direkte), hvem som har den lagret, og siste feil og hendelser fra spillerne. Tilkoblinger leverandøren teller, men som ingen KJ TV-skjerm melder om, vises som «ikke en KJ TV-skjerm» (typisk en annen app).

På adminsiden kan du også legge en linje inn hos en bruker (så ingen må skrive inn brukernavn og passord på TV-en), og lage innloggingslenker. En lenke som `/inn/k7m2p9` logger rett inn på brukeren uten passord og åpner i TV-modus. Åpne den én gang på TV-en og legg siden til på Hjem-skjermen. Lenkene lagres i `DATA_DIR/links.json` og kan slettes når som helst.

## Hopp over intro

Spilleren lytter på lyden de første 10 minuttene av en episode og lager et lite lydfingeravtrykk (ingen lyd lagres). Serveren sammenligner episoder i samme sesong, og et felles stykke på 15 sekunder til 3 minutter regnes som introen. Når introen er kjent i én episode, kjenner spilleren den igjen i nye episoder mens de spilles. Da vises «Hopp over intro», eller den hoppes over av seg selv hvis det er slått på under Innstillinger. Introene deles mellom alle brukere med samme leverandør og lagres i `DATA_DIR/intro/`.

Lytting virker i Chrome, Edge, Samsung- og LG-TV-er. Safari og Firefox bidrar ikke med fingeravtrykk, men får knappen når introen er kjent.

## Voksent innhold

«Skjul voksent innhold» under Innstillinger er på som standard. Kanaler, filmer og serier i kategorier med ord som XXX, porn, adult, 18+ eller voksen skjules, i tillegg til titler leverandøren har merket som voksne og noen kjente pornokanaler. Valget gjelder per bruker, på alle skjermer.

## Tekst og favoritter

- **Tekst:** tekst-knappen i spilleren (eller T) viser innebygde spor, «Finn tekst på nett» og «Bruk fil fra PC-en» (.srt/.vtt). Søket bruker TMDB-ID-en fra leverandøren når den finnes, og ellers tittel og år, eller sesong og episode. Teksten kan forskyves i halvsekunder. Valget huskes per film og episode, og nedlastede tekster lagres i `DATA_DIR/subs`, så de bare hentes én gang. Under Innstillinger velger du språk, størrelse og om tekst skal hentes automatisk.
- **Favoritter:** stjernen i spilleren, på plakater, i film- og seriedetaljer og ved kanaler. Alt samles under Favoritter i menyen.

## Kompatibilitetsmodus

Noen kanaler har AC3/E-AC3-lyd som Chrome og Firefox ikke kan spille. Da gjør serveren om lyden til AAC med ffmpeg (bildet kopieres uendret). Velg «Ved feil» (standard), «Alltid» eller «Av» under Innstillinger.
