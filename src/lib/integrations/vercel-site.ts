// The files a Vercel deployment gets, shaped to Vercel's rules. Pure (no Cloudflare or network), so it is tested on its own.

type File = {path: string; content: string};

// What goes live follows Vercel's rules:
// - the web pages and their files. Server code, Docker and database files, real .env files and the agents' notes stay behind;
// - Vercel Functions: an api/ folder of Node functions goes too, with the package.json that lists their packages (Vercel
//   installs them) and vercel.json (routes and headers). A kit's starting data (server/seed.json) travels inside
//   api/_pos/, which Vercel never serves as a public file;
// - index.html is the home page: a site whose front page has another name gets a small index.html that opens it.
const SKIP_FOR_WEB = [/^server\//i, /^db\//i, /^server\.js$/i, /(^|\/)dockerfile/i, /(^|\/)docker-compose/i, /(^|\/)nginx\.conf$/i, /\.sh$/i, /\.sql$/i, /(^|\/)\.env/i, /^package(-lock)?\.json$/i, /\.md$/i, /^blueprint\.json$/i];
// A Vercel Function: a file directly in api/ (names starting with _ are helpers, not functions).
const isFunction = (path: string) => /^api\/(?!_)[^/]+\.(m?js|cjs|ts)$/i.test(path);
// Pages that ask a server of their own for data (fetch('/api/...')).
const callsApi = (files: File[]) => files.some(f => /\.html?$/i.test(f.path) && /fetch\(\s*['"`]\/?api\//.test(f.content));
const HOME_NAMES = ['home', 'dashboard', 'main', 'app', 'landing', 'cashier', 'start'];

export function vercelSite(files: File[]): {site: File[]; notes: string[]; functions: boolean} {
  const functions = files.some(f => isFunction(f.path));
  const notes: string[] = [];
  if (!functions && callsApi(files) && files.some(f => /^(server|backend)\//i.test(f.path) || /^server\.js$/i.test(f.path)))
    throw Error("This app's pages get their data from its own server, which Vercel can't run, so it would open without data and fail on every save. Run it on a computer with Install & run, or ask SNOW to make its server Vercel-ready (Vercel Functions in an api/ folder).");
  const site = files.filter(f => functions && (/^api\//i.test(f.path) || /^package\.json$/i.test(f.path)) ? true : !SKIP_FOR_WEB.some(r => r.test(f.path)));
  const seed = files.find(f => f.path === 'server/seed.json');
  if (functions && seed && files.some(f => f.path.startsWith('api/_pos/')) && !site.some(f => f.path === 'api/_pos/seed.json')) site.push({path: 'api/_pos/seed.json', content: seed.content});
  if (!site.some(f => f.path === 'index.html')) {
    const pages = site.filter(f => /^[^/]+\.html?$/i.test(f.path)).map(f => f.path);
    const home = HOME_NAMES.map(n => pages.find(p => p.toLowerCase() === `${n}.html`)).find(Boolean) || pages.sort()[0];
    if (!home) throw Error('This project has no web page at the top level to open, so the site would have no home page. Ask the agents for one.');
    site.push({path: 'index.html', content: `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="refresh" content="0; url=${home}"><title>Opening…</title></head>\n<body><p><a href="${home}">Open the app</a></p></body></html>\n`});
    notes.push(`Added index.html, which opens ${home}.`);
  }
  return {site, notes, functions};
}
