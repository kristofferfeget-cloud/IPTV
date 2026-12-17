# KJ TV på Samsung-TV

Denne mappen er en liten Samsung-app (Tizen). Den åpner KJ TV-nettsiden i fullskjerm og sørger for at fjernkontrollens fargetaster, medietaster, kanal opp/ned og tallknapper går til KJ TV i stedet for til TV-en.

Selve spilleren ligger fortsatt på nettsiden. Når nettsiden oppdateres, får TV-appen endringene automatisk. Du trenger bare å installere appen én gang.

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

### 2. Installer Tizen Studio på PC-en

1. Last ned **Tizen Studio med CLI** fra developer.samsung.com (søk etter «Tizen Studio»).
2. Åpne **Package Manager** og installer
   - under *Main SDK*: **Tizen SDK tools**
   - under *Extension SDK*: **Samsung Certificate Extension** og **TV Extensions** (nyeste versjon).

### 3. Koble til TV-en

1. Åpne **Device Manager** i Tizen Studio.
2. Velg **Remote Device Manager** → **+**, skriv inn TV-ens IP-adresse (port 26101) og slå på tilkoblingen.

TV-en skal nå stå i listen.

### 4. Lag et Samsung-sertifikat

Samsung-TV-er kjører bare apper som er signert med et Samsung-sertifikat som kjenner akkurat din TV.

1. Åpne **Certificate Manager** i Tizen Studio og trykk **+**.
2. Velg **Samsung**, deretter **TV**, og gi profilen et navn, for eksempel `kjtv`.
3. Lag et nytt forfattersertifikat (Author) og logg inn med Samsung-kontoen din når du blir spurt.
4. Ved distributørsertifikatet (Distributor) beholder du standardvalgene. Pass på at TV-en din står i listen over enheter (DUID). Er TV-en koblet til i steg 3, legges den til automatisk.

### 5. Bygg og installer appen

Åpne et terminalvindu i denne `tizen`-mappen og kjør (bytt ut navnet på profilen hvis du kalte den noe annet enn `kjtv`):

    tizen package -t wgt -s kjtv -- .
    sdb connect <TV-ens IP-adresse>
    sdb devices
    tizen install -n "<filen som slutter på .wgt>" -t <navnet på TV-en fra sdb devices>

Første kommando lager en `.wgt`-fil i mappen. Den heter typisk `KJ TV.wgt`.

På Windows ligger programmene her, hvis kommandoene ikke blir funnet:

    C:\tizen-studio\tools\ide\bin\tizen.bat
    C:\tizen-studio\tools\sdb.exe

På Mac og Linux ligger de i `~/tizen-studio/tools/ide/bin/tizen` og `~/tizen-studio/tools/sdb`.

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
- **Installasjonen feiler med sertifikatfeil**: TV-en mangler i distributørsertifikatet. Lag sertifikatet på nytt mens TV-en er koblet til i Device Manager.
- **Appen er borte eller vil ikke starte**, for eksempel etter en programvareoppdatering på TV-en: kjør steg 5 på nytt.
- **Nytt domene**: Flytter du nettsiden, endrer du `ADRESSE` øverst i `index.html` og installerer appen på nytt.
