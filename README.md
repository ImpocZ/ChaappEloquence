# ChaappEloquence - Maturitní projekt

## Spuštění aplikace

Při prvním spuštění postupujte podle [návodu k instalaci a nastavení přihlášení](my-app/README.md#local-setup).
Docker Compose sestaví aplikaci a připraví databázi PostgreSQL.

Pokud už máte nastavený soubor `my-app/server/.env`, spusťte po změnách z kořenové složky projektu tyto příkazy.

```sh
cd my-app
docker compose --env-file server/.env up -d --build
docker compose --env-file server/.env ps -a
```

Aplikaci otevřete na [http://localhost:3001](http://localhost:3001).

Odkaz na diagram databáze
https://dbdiagram.io/d/ChattingApp-6ada61e3f65bbc60f608cffb

## Hlavní myšlenka
// Delusions
Cílem je vytvořit chattovací aplikaci, která by navázala na můj velmi amatérský pokus v 2. ročníku.
Hlavní je vytvořit aplikaci s mnoha místnostmi, které by sami uživatelé mohli tvořit a upravovat.
Chtěl bych tam mít i hovorovou komunikaci, autentizace při přihlášení a možnost hraní hudby v místnostech, ať už general, nebo specifické vytvořené uživateli.
Dodatečné funkce jsou video hovory, kontrola hovorů, gify a nahrávání vlastních fotek (rozpoznávání řeči)
// End of Delusions
### Must have!
#### Public Room
#### Direct Messages
#### GifAPI
#### At least two AUTH options
#### A nice database (POSTGRESQL pref)
#### !!Hidden secrets!!
### What I'd like
#### Calls
#### Music in Rooms
### What I don't want, but maybe I will push
#### Video Calls (I wont)
#### Images (I want it, but I don't want the breaches)

### Technologie
Frontend - JavaScript, Tailwind CSS, React nebo Vue\
Vite pro správu.\
Prisma na ORM s PostgreSQL (nebo SUPABASE) a Node.js - Socket.io, Express\
Cloudinary jako úložiště imgs.\
YouTube IFrame API na hudbu\
Klipy API na gify: "https://docs.klipy.com/getting-started"\
Auth.js na přihlášení přes Google a Discord.\
Livekit SDK na hovory

### Completed
Github Auth - 21.10.2026 - the default for dev
Public Room - 12.10.2026 - general room works.
Database - circa beginning of November implemented locally
Docker - 18.11.2026

