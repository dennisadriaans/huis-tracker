import { OSS_BOUNDARY } from './oss-boundary.js';

const M_LAT = 111320;
const M_LON = M_LAT * Math.cos((51.76 * Math.PI) / 180);

/** Afstand in meters tot de plaatsgrens van Oss; 0 als het punt in Oss ligt. */
export function distanceToOss(lon, lat) {
  let inside = false;
  let best = Infinity;
  for (let i = 0, j = OSS_BOUNDARY.length - 1; i < OSS_BOUNDARY.length; j = i++) {
    const [x1, y1] = OSS_BOUNDARY[i];
    const [x2, y2] = OSS_BOUNDARY[j];
    if (y1 > lat !== y2 > lat && lon < ((x2 - x1) * (lat - y1)) / (y2 - y1) + x1) inside = !inside;
    const ax = (x1 - lon) * M_LON, ay = (y1 - lat) * M_LAT;
    const dx = (x2 - x1) * M_LON, dy = (y2 - y1) * M_LAT;
    const len = dx * dx + dy * dy;
    const t = len ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len)) : 0;
    best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return inside ? 0 : Math.round(best);
}

const squash = (s) => s.toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '');

/** Zoekt het officiële adres op bij PDOK (BAG). Geeft null als er geen betrouwbare match is. */
export async function geocode(address, fetcher = fetch) {
  const url = new URL('https://api.pdok.nl/bzk/locatieserver/search/v3_1/free');
  url.search = new URLSearchParams({
    q: address, fq: 'type:adres', rows: '1',
    fl: 'straatnaam,huis_nlt,huisnummer,postcode,woonplaatsnaam,centroide_ll',
  });
  const res = await fetcher(url);
  if (!res.ok) throw new Error(`PDOK gaf HTTP ${res.status}`);
  const doc = (await res.json()).response.docs[0];
  if (!doc) return null;
  // PDOK geeft altijd de beste gok; accepteer die alleen als straat, nummer en plaats kloppen.
  const q = squash(address);
  if (!q.includes(squash(doc.straatnaam) + doc.huisnummer) || !q.includes(squash(doc.woonplaatsnaam))) return null;
  const [lon, lat] = doc.centroide_ll.match(/[\d.]+/g).map(Number);
  return {
    address: `${doc.straatnaam} ${doc.huis_nlt}`, postcode: doc.postcode, city: doc.woonplaatsnaam,
    lat, lon, distance_m: distanceToOss(lon, lat),
  };
}
