// The connection check (free, no model): does every API call a page makes reach a route the server really has?
// It reads the server code itself, not the blueprint, so "the pages were written against a plan the server never
// followed" shows up as plain problems: a missing endpoint, a wrong method, or pages calling a server that isn't there.

export type CFile = {path: string; content: string; instance_id?: string};
export type Route = {method: string; path: string; file: string};
export type Call = {method: string; path: string; prefix: boolean; file: string};
export type ConnectionIssue = {file: string; problem: string; fix: string; role: string};

const SERVER_PATH = /^(server|api|backend)\//i;
const SERVER_CODE = /\b(app|router)\.listen\(|\bcreateServer\(|\bexpress\(\)|\brequire\(\s*['"](node:)?http['"]\s*\)|from\s+['"](node:)?http['"]/;
export const isServerFile = (f: CFile) => /\.(m?js|ts|cjs)$/i.test(f.path) && (SERVER_PATH.test(f.path) || SERVER_CODE.test(f.content));

const shape = (path: string) => path.split('?')[0].replace(/\/+$/, '') || '/';

// Routes in the server code: SNOW's own servers (route('GET', '/api/x', …)) and Express-style (app.get('/api/x', …)).
export function serverRoutes(files: CFile[]): Route[] {
  const out: Route[] = [];
  for (const f of files.filter(isServerFile)) {
    for (const m of f.content.matchAll(/\broute\(\s*['"](GET|POST|PUT|PATCH|DELETE)['"]\s*,\s*['"`]([^'"`]+)['"`]/g)) out.push({method: m[1], path: shape(m[2]), file: f.path});
    for (const m of f.content.matchAll(/\b(?:app|router|api)\.(get|post|put|patch|delete|all)\(\s*['"`]([^'"`]+)['"`]/g)) out.push({method: m[1].toUpperCase(), path: shape(m[2]), file: f.path});
  }
  return out;
}

// API calls on a page and in the scripts it loads: fetch('/api/x', {method: 'POST'}), template literals with ${id},
// and string joins ('/api/customers/' + id) which count as a prefix.
export function pageApiCalls(page: CFile, lookup: (path: string) => string | undefined): Call[] {
  const own = [...page.content.matchAll(/<script\b[^>]*\bsrc=["']([^"':]+)["']/gi)].map(m => lookup(m[1].replace(/^\.\//, '')) || '');
  const code = [page.content, ...own].join('\n');
  const out: Call[] = [];
  for (const m of code.matchAll(/fetch\(\s*(['"`])(\/?api\/[^'"`]*)\1/g)) {
    const raw = (m[2].startsWith('/') ? m[2] : '/' + m[2]).replace(/\$\{[^}]*\}/g, '*');
    const after = code.slice(m.index! + m[0].length, m.index! + m[0].length + 400);
    const args = after.slice(0, Math.max(0, after.search(/\)\s*[.;,]/)) || 400);
    const method = /\bmethod\s*:\s*['"`](\w+)['"`]/i.exec(args)?.[1]?.toUpperCase() || 'GET';
    const joined = /^\s*\+/.test(after) && raw.endsWith('/');
    out.push({method, path: shape(raw.replace(/\/\*$/, '/*')), prefix: joined, file: page.path});
  }
  // The same call written twice on a page counts once.
  return out.filter((c, i) => out.findIndex(o => o.method === c.method && o.path === c.path && o.prefix === c.prefix) === i);
}

const routeRe = (path: string) => new RegExp(`^${path.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/:[A-Za-z_]\w*/g, '[^/]+').replace(/\\\*|\*/g, '[^/]+')}$`);
const reaches = (call: Call, route: Route) => {
  const concrete = call.path.replace(/\*/g, 'x1');
  return call.prefix ? route.path.startsWith(call.path) || routeRe(route.path).test(concrete + '/x1') || route.path.replace(/\/:[^/]+.*$/, '') === call.path.replace(/\/$/, '')
    : routeRe(route.path).test(concrete);
};

export function checkConnections(files: CFile[], opts: {optional?: (page: string) => string[]} = {}): {issues: ConnectionIssue[]; calls: number; routes: number} {
  const byPath = new Map(files.map(f => [f.path, f.content]));
  const routes = serverRoutes(files);
  const pages = files.filter(f => /\.html?$/i.test(f.path));
  const issues: ConnectionIssue[] = [];
  let calls = 0;
  for (const page of pages) {
    const optional = new Set(opts.optional?.(page.path) || []);
    for (const call of pageApiCalls(page, p => byPath.get(p))) {
      if (optional.has(call.path)) continue;
      calls++;
      const label = `${call.method} ${call.path}${call.prefix ? '…' : ''}`;
      if (!routes.length) { issues.push({file: page.path, role: 'Builder', problem: `calls ${label}, but the project has no server code with routes`, fix: 'build the server routes this page calls (or make the page work without them)'}); continue; }
      const same = routes.filter(r => reaches(call, r));
      if (!same.length) issues.push({file: page.path, role: 'Builder', problem: `calls ${label}, which the server does not have`, fix: `add ${label} to the server, or point the page at an endpoint it has (${[...new Set(routes.map(r => `${r.method} ${r.path}`))].slice(0, 8).join(', ')})`});
      else if (!same.some(r => r.method === call.method || r.method === 'ALL')) issues.push({file: page.path, role: 'Builder', problem: `calls ${label}, but the server only answers ${same.map(r => r.method).join('/')} there`, fix: `use the method the server has, or add ${call.method} ${call.path} to the server`});
    }
  }
  return {issues, calls, routes: routes.length};
}
