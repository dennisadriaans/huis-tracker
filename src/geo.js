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
  const exact = await lookup(address, 'type:adres', fetcher);
  // PDOK geeft altijd de beste gok; accepteer die alleen als straat, nummer en plaats kloppen.
  const q = squash(address);
  const has = (s) => Boolean(s) && q.includes(squash(s));
  if (exact && has(exact.straatnaam + exact.huisnummer) && has(exact.woonplaatsnaam)) {
    return { address: `${exact.straatnaam} ${exact.huis_nlt}`, ...position(exact) };
  }
  // Nieuwbouw en kavels hebben nog geen adres: gebruik dan het midden van de postcode of straat.
  const near = await lookup(address.replace(/\b\d+\s?ong\w*/i, ''), 'type:(postcode OR weg)', fetcher);
  if (near && has(near.woonplaatsnaam) && (has(near.postcode) || has(near.straatnaam))) {
    return { address: address.replace(/\s*\b\d{4}\s?[A-Z]{2}\b/, '').replace(new RegExp(`\\s+${near.woonplaatsnaam}$`, 'i'), ''), ...position(near) };
  }
  return null;
}

function position(doc) {
  const [lon, lat] = doc.centroide_ll.match(/[\d.]+/g).map(Number);
  return { postcode: doc.postcode ?? null, city: doc.woonplaatsnaam, lat, lon, distance_m: distanceToOss(lon, lat) };
}

async function lookup(q, fq, fetcher) {
  const url = new URL('https://api.pdok.nl/bzk/locatieserver/search/v3_1/free');
  url.search = new URLSearchParams({
    q, fq, rows: '1',
    fl: 'straatnaam,huis_nlt,huisnummer,postcode,woonplaatsnaam,centroide_ll',
  });
  const res = await fetcher(url);
  if (!res.ok) throw new Error(`PDOK gaf HTTP ${res.status}`);
  return (await res.json()).response.docs[0] ?? null;
}
