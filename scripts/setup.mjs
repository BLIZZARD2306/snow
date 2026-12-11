// Runs before `npm run dev` and `npm start`, so a fresh clone needs nothing else:
// 1. creates .dev.vars with a random MODEL_VAULT_KEY if there is none (it encrypts the API keys you save in SNOW);
// 2. creates or updates the local database by applying the migrations in drizzle/.
import {spawnSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const devVars = path.join(root, '.dev.vars');
if (!fs.existsSync(devVars)) {
  fs.writeFileSync(devVars, [
    '# Made by scripts/setup.mjs. Never commit this file.',
    '# Encrypts the model and service keys you save in SNOW; if you lose it, add those keys again.',
    `MODEL_VAULT_KEY=${randomBytes(32).toString('hex')}`,
    '',
    '# Only on your own computer: lets SNOW use local model servers (Ollama, LM Studio).',
    '# SNOW_ALLOW_LOCAL_MODELS=1',
    '',
  ].join('\n'));
  console.log('SNOW setup: created .dev.vars with a new MODEL_VAULT_KEY.');
}

// The same D1 binding the dev server uses (vite.config.ts), so both open one database file.
const config = path.join(root, '.wrangler', 'migrate.json');
fs.mkdirSync(path.dirname(config), {recursive: true});
fs.writeFileSync(config, JSON.stringify({name: 'snow-migrate', compatibility_date: '2026-05-15',
  d1_databases: [{binding: 'DB', database_name: 'site-creator-d1', database_id: '00000000-0000-4000-8000-000000000000', migrations_dir: '../drizzle'}]}));

const wrangler = (...args) => spawnSync(process.execPath, ['--import', './scripts/sites-env.mjs', './node_modules/wrangler/bin/wrangler.js', 'd1', ...args,
  'DB', '--local', '--config', config, '--persist-to', '.wrangler/state'], {cwd: root, encoding: 'utf8', env: {...process.env, CI: '1'}});
const sql = command => {
  const run = wrangler('execute', '--json', '--command', command);
  if (run.status !== 0) throw Error(run.stderr || run.stdout);
  return JSON.parse(run.stdout)[0]?.results || [];
};

try {
  // A database made before setup tracked migrations already has every table: record them as applied
  // instead of replaying them over its data.
  const tables = new Set(sql("SELECT name FROM sqlite_master WHERE type='table'").map(r => r.name));
  if (tables.has('roles') && !tables.has('d1_migrations')) {
    const names = fs.readdirSync(path.join(root, 'drizzle')).filter(f => f.endsWith('.sql')).sort();
    sql(`CREATE TABLE d1_migrations(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL); INSERT INTO d1_migrations(name) VALUES ${names.map(n => `('${n}')`).join(',')};`);
    console.log(`SNOW setup: marked ${names.length} existing migrations as applied.`);
  }
  const applied = wrangler('migrations', 'apply');
  if (applied.status !== 0) throw Error(applied.stderr || applied.stdout);
  // Wrangler prints a table with one row per migration it applied.
  const count = new Set(applied.stdout.match(/\d{4}_[\w-]+\.sql/g) || []).size;
  console.log(/No migrations to apply/.test(applied.stdout) ? 'SNOW setup: database up to date.' : `SNOW setup: database ready (${count} migrations applied).`);
} catch (error) {
  console.error(`SNOW setup could not prepare the database:\n${String(error.message || error).slice(0, 2000)}`);
  process.exit(1);
}
