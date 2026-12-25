import { AGENCIES } from './agencies.js';
import { geocode } from './geo.js';
import { parseDetail, parseList } from './parse.js';

// Eén ronde per dag, vanaf 04:00 UTC. De cron draait elke minuut en verwerkt per keer
// hooguit PER_TICK pagina's, elk van een andere site. Zo blijven we binnen de limieten
// van Workers én belasten we geen enkele makelaarssite.
const START_HOUR_UTC = 4;
const PER_TICK = 2;
const MAX_ATTEMPTS = 6;
const MAX_LIST_PAGES = 40;
const REFRESH_DAYS = 7;
const USER_AGENT = 'Mozilla/5.0 (compatible; HuisTracker/1.0)';

const byId = new Map(AGENCIES.map((a) => [a.id, a]));

/** Datum van de ronde die nu hoort te lopen. */
export const runDate = (now) => new Date(now - START_HOUR_UTC * 3600e3).toISOString().slice(0, 10);

export async function seed(db, now) {
  const run = runDate(now);
  const known = await db.prepare('SELECT id, last_run FROM agencies').all();
  const last = new Map(known.results.map((r) => [r.id, r.last_run]));
  const due = AGENCIES.filter((a) => last.get(a.id) !== run);
  if (!due.length) return;
  await db.batch(due.flatMap((a) => [
    // Onafgemaakt werk van gisteren vervalt; de nieuwe ronde vindt dezelfde pagina's opnieuw.
    db.prepare('DELETE FROM queue WHERE agency = ?').bind(a.id),
    ...a.start.map((url) => db.prepare("INSERT INTO queue (url, agency, kind, run) VALUES (?, ?, 'list', ?)").bind(url, a.id, run)),
    db.prepare(`INSERT INTO agencies (id, last_run) VALUES (?, ?)
      ON CONFLICT (id) DO UPDATE SET last_run = excluded.last_run`).bind(a.id, run),
  ]));
}

export async function tick(db, { now = Date.now(), fetcher = fetch } = {}) {
  await seed(db, now);
  // Per makelaar het eerstvolgende werk: overzichten vóór detailpagina's.
  const { results } = await db.prepare(`
    SELECT * FROM (
      SELECT q.*, a.next_fetch_at,
        ROW_NUMBER() OVER (PARTITION BY q.agency ORDER BY q.kind = 'detail', q.attempts, q.rowid) AS n
      FROM queue q JOIN agencies a ON a.id = q.agency
      WHERE q.state = 'open' AND q.not_before <= ?1 AND a.next_fetch_at <= ?1
    ) WHERE n = 1 ORDER BY next_fetch_at`).bind(now).all();

  const groups = new Set();
  const jobs = [];
  for (const job of results) {
    const agency = byId.get(job.agency);
    const group = agency?.group ?? job.agency;
    if (!agency || groups.has(group) || jobs.length >= PER_TICK) continue;
    groups.add(group);
    jobs.push(process(db, agency, job, now, fetcher));
  }
  await Promise.all(jobs);
  return jobs.length;
}

async function process(db, agency, job, now, fetcher) {
  await db.prepare('UPDATE agencies SET next_fetch_at = ? WHERE id = ?').bind(now + (agency.delay ?? 15) * 1000, agency.id).run();
  try {
    const res = await fetcher(job.url, {
      headers: { 'User-Agent': USER_AGENT, 'Accept-Language': 'nl', Accept: 'text/html' },
      signal: AbortSignal.timeout(20000),
    });
    if (job.kind === 'detail' && (res.status === 404 || res.status === 410)) {
      await setStatus(db, job.url, 'verdwenen', now);
      await finish(db, job);
    } else {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const html = await res.text();
      if (job.kind === 'list') await handleList(db, agency, job, html);
      else await handleDetail(db, agency, job, html, now, fetcher);
      await finish(db, job);
    }
  } catch (e) {
    const attempts = job.attempts + 1;
    const message = `${job.kind === 'list' ? 'Overzicht' : 'Woning'}: ${[e.message, e.cause?.code].filter(Boolean).join(' ')}`.slice(0, 300);
    await db.batch([
      db.prepare('UPDATE queue SET attempts = ?, not_before = ?, state = ? WHERE url = ?')
        .bind(attempts, now + 2 ** attempts * 60e3, attempts >= MAX_ATTEMPTS ? 'failed' : 'open', job.url),
      db.prepare('UPDATE agencies SET last_error = ?, last_error_at = ? WHERE id = ?')
        .bind(message, new Date(now).toISOString(), agency.id),
    ]);
  }
  await completeRun(db, agency, job.run, now);
}

const finish = (db, job) => db.prepare("UPDATE queue SET state = 'done' WHERE url = ?").bind(job.url).run();

async function handleList(db, agency, job, html) {
  const { total, items, pages } = parseList(html, agency, job.url);
  // Een eerste pagina zonder één woning betekent vrijwel zeker dat de site is veranderd.
  // Falen is dan beter dan alle woningen als verdwenen markeren.
  if (total === 0 && job.url === agency.start[0]) throw new Error('geen woningen herkend, is de site gewijzigd?');

  const statements = pages.slice(0, MAX_LIST_PAGES).map((url) => db
    .prepare("INSERT OR IGNORE INTO queue (url, agency, kind, run) VALUES (?, ?, 'list', ?)").bind(url, agency.id, job.run));
  if (items.length) {
    const json = JSON.stringify(items);
    statements.push(
      db.prepare(`UPDATE listings SET last_seen = ?1 WHERE url IN (SELECT value ->> 'url' FROM json_each(?2))`).bind(job.run, json),
      // Detailpagina alleen ophalen als de woning nieuw is, de kaart is gewijzigd of de gegevens oud zijn.
      // Al verkochte woningen die we nooit te koop zagen, slaan we over.
      db.prepare(`
        INSERT OR IGNORE INTO queue (url, agency, kind, run, card_hash)
        SELECT i.value ->> 'url', ?2, 'detail', ?3, i.value ->> 'hash'
        FROM json_each(?1) i LEFT JOIN listings l ON l.url = i.value ->> 'url'
        WHERE CASE WHEN l.id IS NULL THEN NOT (i.value ->> 'sold')
          ELSE l.card_hash IS NOT i.value ->> 'hash' OR l.status = 'verdwenen'
            OR (l.status NOT IN ('verkocht', 'huur') AND l.detail_at < date(?3, ?4)) END`)
        .bind(json, agency.id, job.run, `-${REFRESH_DAYS} days`),
    );
  }
  if (statements.length) await db.batch(statements);
}

async function handleDetail(db, agency, job, html, now, fetcher) {
  const d = parseDetail(html, agency, job.url);
  if (!d.title) throw new Error('geen adres gevonden op de pagina');
  const old = await db.prepare('SELECT id, status, price, lat, address, postcode, city, lon, distance_m FROM listings WHERE url = ?').bind(job.url).first();
  const place = (old?.lat ? old : await geocode(d.query, fetcher))
    ?? { address: d.title, postcode: null, city: null, lat: null, lon: null, distance_m: null };

  const at = new Date(now).toISOString();
  const row = {
    agency: agency.id, url: job.url, address: place.address, postcode: place.postcode, city: place.city,
    lat: place.lat, lon: place.lon, distance_m: place.distance_m, status: d.status, price: d.price,
    price_suffix: d.price_suffix, type: d.type, living_area: d.living_area, plot_area: d.plot_area,
    rooms: d.rooms, bedrooms: d.bedrooms, build_year: d.build_year, energy_label: d.energy_label,
    description: d.description, images: JSON.stringify(d.images), card_hash: job.card_hash,
    first_seen: at, last_seen: job.run, detail_at: job.run,
  };
  const cols = Object.keys(row);
  const statements = [db.prepare(`
    INSERT INTO listings (${cols}) VALUES (${cols.map(() => '?')})
    ON CONFLICT (url) DO UPDATE SET ${cols.filter((c) => c !== 'first_seen' && c !== 'url').map((c) => `${c} = excluded.${c}`)}`)
    .bind(...Object.values(row))];
  if (old) {
    const event = (kind, a, b) => statements.push(db
      .prepare('INSERT INTO events (listing_id, at, kind, old_value, new_value) VALUES (?, ?, ?, ?, ?)').bind(old.id, at, kind, a, b));
    if (old.price && d.price && old.price !== d.price) event('price', String(old.price), String(d.price));
    if (old.status !== d.status) event('status', old.status, d.status);
  }
  await db.batch(statements);
}

async function setStatus(db, url, status, now) {
  await db.batch([
    db.prepare(`INSERT INTO events (listing_id, at, kind, old_value, new_value)
      SELECT id, ?2, 'status', status, ?3 FROM listings WHERE url = ?1 AND status <> ?3`).bind(url, new Date(now).toISOString(), status),
    db.prepare('UPDATE listings SET status = ?2 WHERE url = ?1').bind(url, status),
  ]);
}

/** Zodra álle overzichtspagina's van een makelaar gelukt zijn, weten we welke woningen weg zijn. */
async function completeRun(db, agency, run, now) {
  const left = await db.prepare(`SELECT
      SUM(kind = 'list' AND state <> 'done') AS lists, SUM(state = 'open') AS open, SUM(state = 'failed') AS failed
    FROM queue WHERE agency = ?`).bind(agency.id).first();
  if (left.lists > 0 || left.open > 0) return;
  const gone = "agency = ?1 AND last_seen < ?2 AND status NOT IN ('verdwenen', 'verkocht', 'huur')";
  await db.batch([
    db.prepare(`INSERT INTO events (listing_id, at, kind, old_value, new_value)
      SELECT id, ?3, 'status', status, 'verdwenen' FROM listings WHERE ${gone}`).bind(agency.id, run, new Date(now).toISOString()),
    db.prepare(`UPDATE listings SET status = 'verdwenen' WHERE ${gone}`).bind(agency.id, run),
    db.prepare(`UPDATE agencies SET last_success = ?2, baseline_run = COALESCE(baseline_run, ?2),
      last_error = CASE WHEN ?3 THEN last_error END WHERE id = ?1`).bind(agency.id, run, left.failed > 0 ? 1 : 0),
  ]);
}
