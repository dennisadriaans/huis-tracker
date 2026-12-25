// Draait de echte crawler lokaal tegen een SQLite-bestand: npm run crawl:local [seconden]
import { openDb } from './sqlite-d1.js';
import { tick } from '../src/crawler.js';

const db = openDb('local.sqlite');
const until = Date.now() + Number(process.argv[2] ?? 600) * 1000;
while (Date.now() < until) {
  const n = await tick(db);
  const left = await db.prepare("SELECT COUNT(*) AS n FROM queue WHERE state = 'open'").first();
  if (!left.n) break;
  if (!n) await new Promise((r) => setTimeout(r, 1000));
}
console.table((await db.prepare(`SELECT a.id, a.last_success, a.last_error,
  (SELECT COUNT(*) FROM queue WHERE agency = a.id AND state = 'open') AS open,
  (SELECT COUNT(*) FROM listings WHERE agency = a.id) AS listings,
  (SELECT COUNT(*) FROM listings WHERE agency = a.id AND distance_m <= 2000) AS in_area FROM agencies a`).all()).results);
