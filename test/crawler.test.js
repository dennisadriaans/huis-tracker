import assert from 'node:assert/strict';
import test from 'node:test';
import { AGENCIES } from '../src/agencies.js';
import { runDate, tick } from '../src/crawler.js';
import { distanceToOss, geocode } from '../src/geo.js';
import { getDetail, getListings } from '../src/index.js';
import { normalizeStatus, parseDetail, parseList } from '../src/parse.js';
import { openDb } from '../scripts/sqlite-d1.js';

const agency = (id) => AGENCIES.find((a) => a.id === id);
const DAY = 864e5;
const T0 = Date.UTC(2026, 11, 25, 6);

const detail = (street, price, status = 'Beschikbaar') => `<title>${street} Oss - Akker Makelaardij</title>
  <meta property="og:title" content="${street} Oss - Akker Makelaardij">
  <nav><a>Verkocht</a><a>Verhuur</a></nav><h1>${street}</h1><p>Vraagprijs:</p><p>€ ${price} k.k.</p>
  <p>Omschrijving</p><p>${'Fijne woning. '.repeat(12)}</p><p>Kenmerken</p>
  <b>Status:</b><i>${status}</i><b>Woonoppervlakte:</b><i>113 m<sup>2</sup></i><b>Perceeloppervlakte:</b><i>1.342 m<sup>2</sup></i>
  <b>Kamers:</b><i>5</i><b>Slaapkamers:</b><i>4</i><b>Energielabel:</b><i>A++</i>
  <img src="https://www.akkermakelaardij.nl/wp-content/uploads/2026/12/302697669-1024x683.jpg">
  <h2>Ook te koop bij Akker</h2><p>€ 999.000 k.k.</p>`;
const card = (slug, text) => `<a href="/aanbod/${slug}/" x-data="a => a"><b>Oss</b> ${text}</a>`;
const list = (...cards) => `<html>${cards.join('')}<script>{"total_pages":1}</script></html>`;

/** Nagemaakt internet: alleen Akker en PDOK bestaan, de rest faalt. */
function web(pages) {
  const seen = [];
  const fetcher = async (url) => {
    const u = String(url);
    if (u.includes('api.pdok.nl')) {
      const [, straat, nr] = new URL(u).searchParams.get('q').match(/^(.*?) (\d+)/);
      return Response.json({ response: { docs: [{ straatnaam: straat, huisnummer: Number(nr), huis_nlt: nr, postcode: '5341AA', woonplaatsnaam: 'Oss', centroide_ll: 'POINT(5.5217 51.7649)' }] } });
    }
    seen.push(u);
    if (pages[u] === undefined) return new Response('', { status: u.includes('akker') ? 404 : 503 });
    return new Response(pages[u]);
  };
  return { fetcher, seen, pages };
}
const START = 'https://www.akkermakelaardij.nl/aanbod/';
async function run(db, net, from, minutes = 90) {
  for (let i = 0; i < minutes; i++) await tick(db, { now: from + i * 60e3, fetcher: net.fetcher });
}

test('volledige levenscyclus: nieuw, prijswijziging, verdwenen', async () => {
  const db = openDb();
  const net = web({ [START]: list(card('a-1-oss', 'Te koop € 1'), card('oud-9-oss', 'Verkocht')), [`${START}a-1-oss/`]: detail('Astraat 1', '350.000') });
  await run(db, net, T0);
  let [a, ...rest] = await getListings(db, T0);
  assert.equal(rest.length, 0);
  assert.deepEqual([a.address, a.city, a.price, a.living_area, a.plot_area, a.bedrooms, a.energy_label, a.distance_m, a.is_new],
    ['Astraat 1', 'Oss', 350000, 113, 1342, 4, 'A++', 0, 0]);
  assert.ok(!net.seen.some((u) => u.includes('oud-9')), 'verkochte woning niet opgehaald');

  // Dag 2: prijs omlaag en een nieuwe woning.
  net.pages[START] = list(card('a-1-oss', 'Te koop € 2'), card('b-2-oss', 'Nieuw'));
  net.pages[`${START}a-1-oss/`] = detail('Astraat 1', '325.000');
  net.pages[`${START}b-2-oss/`] = detail('Bstraat 2', '400.000');
  await run(db, net, T0 + DAY);
  const day2 = await getListings(db, T0 + DAY);
  a = day2.find((l) => l.address === 'Astraat 1');
  assert.equal(a.price, 325000);
  assert.equal(a.old_price, '350000');
  assert.equal(day2.find((l) => l.address === 'Bstraat 2').is_new, 1);
  assert.equal((await getDetail(db, a.id)).events[0].kind, 'price');

  // Dag 3: site stuk. Niets mag als verdwenen gelden.
  net.pages[START] = '<html>onderhoud</html>';
  await run(db, net, T0 + 2 * DAY, 200);
  assert.equal((await getListings(db, T0 + 2 * DAY)).length, 2);
  assert.match((await db.prepare("SELECT last_error FROM agencies WHERE id = 'akker'").first()).last_error, /geen woningen/);

  // Dag 4: woning A is weg, B ongewijzigd en dus niet opnieuw opgehaald.
  net.pages[START] = list(card('b-2-oss', 'Nieuw'));
  net.seen.length = 0;
  await run(db, net, T0 + 3 * DAY);
  assert.deepEqual((await getListings(db, T0 + 3 * DAY)).map((l) => l.address), ['Bstraat 2']);
  assert.ok(!net.seen.some((u) => u.includes('b-2')));
});

test('overzicht: context voor/na de link, regio en verkocht', () => {
  const digi = parseList(`<p>Nieuw</p><p>amsterdam</p><a href="/woning/x-1/">meer</a><p>Te huur</p><p>oss</p><a href="/woning/y-2/">meer</a>
    <p>Te koop</p><p>oss</p><a href="/woning/z-3/">meer</a><a href="/woningen/page/2/">2</a>`, agency('digimakelaars'), 'https://digimakelaars.nl/woningen/');
  assert.equal(digi.total, 3);
  assert.deepEqual(digi.items.map((i) => [i.url.slice(-4), i.sold]), [['y-2/', true], ['z-3/', false]]);
  assert.deepEqual(digi.pages, ['https://digimakelaars.nl/woningen/page/2/']);
});

test('huurwoning wordt niet als koopwoning gezien', () => {
  const d = parseDetail('<title>Kade 2 - Digi</title><p>5038 HK tilburg</p><h1>Kade 2</h1><p>Status</p><p>beschikbaar</p><p>Huurprijs</p><p>€1.885</p><footer>Kruisstraat 70, 5341 HE Oss</footer>', agency('digimakelaars'), 'https://digimakelaars.nl/woning/kade-2/');
  assert.equal(d.status, 'huur');
  assert.equal(d.query, 'Kade 2 5038HK tilburg');
});

test('status', () => {
  assert.equal(normalizeStatus('Verkocht onder voorbehoud'), 'verkocht_ov');
  assert.equal(normalizeStatus('– VERKOCHT.'), 'verkocht');
  assert.equal(normalizeStatus('Onder optie'), 'onder_bod');
});

test('afstand tot Oss', () => {
  assert.equal(distanceToOss(5.5217, 51.7649), 0); // centrum
  assert.ok(distanceToOss(5.6533, 51.6608) > 5000); // Uden
});

test('PDOK-match met ander adres wordt geweigerd', async () => {
  const fetcher = async () => Response.json({ response: { docs: [{ straatnaam: 'Anderestraat', huisnummer: 5, woonplaatsnaam: 'Oss', centroide_ll: 'POINT(5.5 51.7)' }] } });
  assert.equal(await geocode('Dorpsstraat 5 Oss', fetcher), null);
});

test('bouwkavel zonder huisnummer valt terug op de straat', async () => {
  const fetcher = async (url) => Response.json({ response: { docs: url.searchParams.get('fq') === 'type:adres' ? []
    : [{ straatnaam: 'Derde Heistraat', woonplaatsnaam: 'Berghem', centroide_ll: 'POINT(5.57141879 51.75134442)' }] } });
  const place = await geocode('Derde Heistraat 0ong Berghem', fetcher);
  assert.equal(place.city, 'Berghem');
  assert.ok(place.distance_m > 0 && place.distance_m < 2000);
});

test('ronde start om 04:00 UTC', () => {
  assert.equal(runDate(Date.UTC(2026, 11, 25, 3, 59)), '2026-12-24');
  assert.equal(runDate(Date.UTC(2026, 11, 25, 4, 0)), '2026-12-25');
});
