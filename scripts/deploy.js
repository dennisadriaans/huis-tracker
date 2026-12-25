// Maakt de D1-database aan als die nog niet bestaat, draait migraties en deployt de Worker + cron.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const wrangler = (args, capture) => execFileSync('npx', ['wrangler', ...args], { encoding: 'utf8', stdio: capture ? ['inherit', 'pipe', 'inherit'] : 'inherit' });
const find = () => JSON.parse(wrangler(['d1', 'list', '--json'], true)).find((d) => d.name === 'huis-tracker')?.uuid;

let id = find();
if (!id) {
  wrangler(['d1', 'create', 'huis-tracker', '--location', 'weur']);
  id = find();
}
if (!id) throw new Error('D1-database huis-tracker niet gevonden na aanmaken');
const config = readFileSync('wrangler.jsonc', 'utf8');
writeFileSync('wrangler.jsonc', config.replace(/("database_id":\s*")[^"]*/, `$1${id}`));
wrangler(['d1', 'migrations', 'apply', 'huis-tracker', '--remote']);
wrangler(['deploy']);
