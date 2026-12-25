import { AGENCIES, BLOCKED } from './agencies.js';
import { tick } from './crawler.js';

const RADIUS_M = 2000;
const NEW_DAYS = 7;

export async function getListings(db, now = Date.now()) {
  const { results } = await db.prepare(`
    SELECT l.id, l.agency, l.url, l.address, l.postcode, l.city, l.lat, l.lon, l.distance_m, l.status, l.price, l.price_suffix,
      l.type, l.living_area, l.plot_area, l.rooms, l.bedrooms, l.build_year, l.energy_label, l.first_seen,
      l.images ->> '$[0]' AS image, json_array_length(l.images) AS image_count,
      (a.baseline_run IS NOT NULL AND date(l.first_seen, '-4 hours') > a.baseline_run AND l.first_seen > ?2) AS is_new,
      (SELECT old_value FROM events e WHERE e.listing_id = l.id AND e.kind = 'price' ORDER BY e.id DESC LIMIT 1) AS old_price
    FROM listings l JOIN agencies a ON a.id = l.agency
    WHERE l.status IN ('binnenkort', 'beschikbaar', 'onder_bod', 'verkocht_ov') AND l.distance_m <= ?1
    ORDER BY l.first_seen DESC, l.id DESC`)
    .bind(RADIUS_M, new Date(now - NEW_DAYS * 864e5).toISOString()).all();
  return results;
}

export async function getDetail(db, id) {
  const listing = await db.prepare('SELECT id, description, images FROM listings WHERE id = ? AND distance_m <= ?').bind(id, RADIUS_M).first();
  if (!listing) return null;
  const events = await db.prepare('SELECT at, kind, old_value, new_value FROM events WHERE listing_id = ? ORDER BY id DESC LIMIT 20').bind(id).all();
  return { ...listing, images: JSON.parse(listing.images), events: events.results };
}

export async function getAgencies(db) {
  const { results } = await db.prepare('SELECT id, last_success, last_error, last_error_at FROM agencies').all();
  const state = new Map(results.map((r) => [r.id, r]));
  return [
    ...AGENCIES.map(({ id, name, site }) => ({ id, name, site, blocked: false, ...state.get(id) })),
    ...BLOCKED.map((a) => ({ ...a, blocked: true })),
  ];
}

const json = (data, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'public, max-age=60' } });

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (request.method !== 'GET') return json({ error: 'Methode niet toegestaan' }, 405);
    if (pathname === '/api/listings') {
      const [listings, agencies] = await Promise.all([getListings(env.DB), getAgencies(env.DB)]);
      return json({ listings, agencies });
    }
    const id = pathname.match(/^\/api\/listings\/(\d+)$/)?.[1];
    const detail = id && (await getDetail(env.DB, Number(id)));
    return detail ? json(detail) : json({ error: 'Niet gevonden' }, 404);
  },
  async scheduled(_event, env) {
    await tick(env.DB);
  },
};
