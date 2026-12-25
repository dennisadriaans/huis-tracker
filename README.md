# Huis Tracker Oss

Verzamelt dagelijks de koopwoningen van de eigen sites van makelaars in Oss en toont ze in één responsive overzicht: Oss plus 2 km rond de plaatsgrens. Draait op Cloudflare Workers, D1 en een cron trigger.

## Deployen

```sh
npm ci
npx wrangler login
npm run deploy
```

In een omgeving zonder browser werkt een API-token in `CLOUDFLARE_API_TOKEN`, met de rechten **Workers Scripts: Edit**, **D1: Edit** en **Account Settings: Read**.

`npm run deploy` maakt de D1-database aan als die nog niet bestaat, draait de migraties en deployt de Worker met cron. De eerste ronde start binnen een minuut en duurt enkele uren.

## Hoe het crawlen werkt

- De cron draait elke minuut, maar start één ronde per dag, vanaf 04:00 UTC. Elke minuut worden hooguit twee pagina's verwerkt, elk van een andere site.
- Detailpagina's worden alleen opgehaald als een woning nieuw is, de kaart in het overzicht is gewijzigd, of de gegevens ouder zijn dan 7 dagen.
- Mislukte verzoeken worden tot zes keer opnieuw geprobeerd, met oplopende wachttijd.
- Een woning geldt pas als verdwenen als alle overzichtspagina's van die makelaar gelukt zijn.
- Adressen en coördinaten komen van de PDOK Locatieserver (BAG).
- Van foto's wordt alleen de URL opgeslagen; de bestanden blijven bij de makelaar.

Makelaars staan in `src/agencies.js`; een site toevoegen is één blok configuratie. Berg & Broek, Walboomers-Timmers en Raadhuys gebruiken een botcontrole. Die wordt niet omzeild; de app linkt naar hun aanbod.

## Ontwikkelen

```sh
npm test                 # tests, zonder netwerk
npm run crawl:local 600  # echte crawl van 600 seconden naar local.sqlite
npm run dev              # Worker lokaal
```

## Gebruik van de gegevens

Teksten en foto's zijn van de makelaars. De app staat op `noindex` en is bedoeld voor eigen gebruik. Vraag toestemming voordat je hem openbaar aanbiedt.
