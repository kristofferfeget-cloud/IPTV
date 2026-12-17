# KJ TV på Samsung-TV

Denne mappen er en liten Samsung-app (Tizen). Den åpner KJ TV-nettsiden i fullskjerm og sørger for at fjernkontrollens fargetaster, medietaster, kanal opp/ned og tallknapper går til KJ TV i stedet for til TV-en.

Selve spilleren ligger fortsatt på nettsiden. Når nettsiden oppdateres, får TV-appen endringene automatisk. Du trenger bare å installere appen én gang.

Unntaket er selve app-skallet (filene i denne mappen). Versjon 1.0.1 slår av TV-ens skjermsparer, som ellers kom midt i filmer på OLED-TV-er. Har du en eldre versjon installert, bytter du ut filene i prosjektet og kjører steg 5 på nytt. KJ TV viser da sin egen skjermsparer i menyene når ingenting spilles på fem minutter, så skjermen er beskyttet likevel.

## Raskeste vei: TV-ens nettleser

Vil du prøve før du installerer noe, åpner du nettleseren («Internet») på TV-en og går til

    https://kjtv.up.railway.app

Siden kjenner igjen TV-en og går over i TV-modus. I nettleseren tar TV-en selv noen av tastene (Tilbake, fargetastene og medietastene). Det fungerer derfor best som egen app.

## Installere som app

Du trenger en PC på samme nettverk som TV-en. Det tar 20–30 minutter første gang.

### 1. Slå på utviklermodus på TV-en

1. Finn PC-ens IP-adresse (Windows: `ipconfig`, Mac: Systemvalg → Nettverk).
2. Åpne **Apps** på TV-en og trykk **1 2 3 4 5** på fjernkontrollen.
3. Slå **Developer mode** på, skriv inn PC-ens IP-adresse og velg OK.
4. Slå TV-en helt av og på igjen (hold inne av/på-knappen til Samsung-logoen vises).

Skriv ned TV-ens IP-adresse: Innstillinger → Generelt → Nettverk → Nettverksstatus → IP-innstillinger.

### 2. Installer verktøyene i VS Code

Tizen Studio er avviklet. Samsung bruker nå utvidelser til Visual Studio Code.

1. Installer Visual Studio Code fra code.visualstudio.com.
2. Åpne Extensions (Ctrl+Shift+X), søk etter «Tizen TV» og installer den fra utgiveren «samsungtvsdk». Utvidelsen «Tizen Extension» følger med automatisk.
3. Når Tizen Extension spør om Tizen Baseline SDK, sier du ja til å installere den (standardmappe er fint).
4. Åpne Tizen-ikonet i venstre kant, velg «Packages» og deretter «Advanced». Installer nyeste **TV Extension** og **Samsung Certificate Extension**.

### 3. Lag et Samsung-sertifikat

1. Tizen-panelet → ACTIONS → **Create Certificate**.
2. Gi profilen et navn, for eksempel `kjtv`, og velg **Create Samsung Certificate**.
3. Fyll inn navn under «Author Details». Under «Distributor Details» velger du privilegienivået **Public**.
4. Huk av for TV-ens DUID (den dukker opp når TV-en er koblet til, se steg 4; lag gjerne sertifikatet etter det).
5. Trykk **Create** og logg inn med Samsung-kontoen din.

### 4. Koble til TV-en

1. Tizen-panelet → ACTIONS → **Connect Device**.
2. Velg **+ Create Custom Connection**, skriv et navn, TV-ens IP-adresse og port **26101**, og trykk **Add**.
3. Velg TV-en og trykk **Connect**.

### 5. Installer appen

1. File → Open Folder… og velg denne `tizen`-mappen.
2. Tizen-panelet → ACTIONS → **Run Project**. Appen pakkes med sertifikatet ditt, installeres og startes på TV-en.

Finner ikke VS Code prosjektet, lager du et nytt webprosjekt med veiviseren (Web → tv-samsung → Basic Empty), kopierer `config.xml`, `index.html`, `kjtv.css`, `kjtv.js` og `icon.png` herfra inn i det nye prosjektet (erstatt filene som er der), og kjører **Run Project** på det.

**Med kommandolinjen i stedet:** Tizen Baseline SDK har med `tizen` og `sdb`:

    tizen package -t wgt -s kjtv -- .
    sdb connect <TV-ens IP-adresse>
    sdb devices
    tizen install -n "<filen som slutter på .wgt>" -t <navnet på TV-en fra sdb devices>

KJ TV ligger nå under Apps på TV-en. Hold OK inne på appen for å flytte den fremover i menyen.

## Fjernkontrollen i KJ TV

| Tast | Hva den gjør |
| --- | --- |
| Piltastene | Flytter markeringen |
| OK | Velger. På en kanal som allerede spiller: fullskjerm |
| Tilbake | Lukker vinduer, går ut av fullskjerm og tilbake en side |
| Opp / ned i fullskjerm | Forrige / neste kanal |
| Venstre / høyre i fullskjerm | Spoler 10 sekunder i filmer og serier |
| OK i fullskjerm | Viser knappene i spilleren |
| Kanal opp / ned | Bytter kanal |
| Tallknapper | Går til kanalnummeret |
| Spill / pause, stopp, spol | Styrer avspillingen |
| Rød | Favoritter |
| Grønn | TV-guide |
| Gul | Søk |
| Blå | Direkte |

## Hvis noe ikke virker

- **«Får ikke kontakt»** når appen starter: TV-en når ikke nettsiden. Sjekk nettverket og trykk Prøv igjen.
- **Installasjonen feiler med sertifikatfeil**: TV-en mangler i distributørsertifikatet. Lag sertifikatet på nytt mens TV-en er koblet til (Connect Device), og huk av for TV-en.
- **Appen er borte eller vil ikke starte**, for eksempel etter en programvareoppdatering på TV-en: kjør steg 5 på nytt.
- **Nytt domene**: Flytter du nettsiden, endrer du `ADRESSE` øverst i `index.html` og installerer appen på nytt.
