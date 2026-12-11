// The blueprint is the written agreement between agents (blueprint.json, written by the Manager first).
// This check is free and deterministic: it compares what the code does with what the blueprint promised,
// so mismatches are caught after the agent that caused them, not at QA.

import {checkProject, type CheckFile, type CheckIssue} from './project-check';

export type Blueprint = {
  app?: string; stack?: string;
  // The design style for every page (a style/<id> note from the design system), for example "night".
  style?: string;
  pages: {file: string; title?: string; owner?: string; scripts?: string[]; calls?: string[]; template?: string}[];
  api: {method: string; path: string; owner?: string; request?: string; response?: string}[];
  data?: {table: string; fields?: string}[];
  design?: Record<string, string>;
  owners?: Record<string, string>;
};

const METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);
const SAFE_FILE = /^(?!.*\.\.)[A-Za-z0-9_][A-Za-z0-9._-]*(\/[A-Za-z0-9_][A-Za-z0-9._-]*)*$/;
const text = (v: unknown, max = 300) => typeof v === 'string' ? v.trim().slice(0, max) : '';
// Models write request and response shapes as text or as JSON objects; keep both as text.
const shape = (v: unknown) => typeof v === 'string' ? text(v) : v && typeof v === 'object' ? JSON.stringify(v).slice(0, 300) : '';

// Parses and cleans blueprint.json. Returns an error string when it can't be used, so the agent can be asked again.
export function parseBlueprint(raw: string): Blueprint | string {
  let data: any;
  try { data = JSON.parse(raw); } catch { return 'blueprint.json is not valid JSON'; }
  if (!data || typeof data !== 'object') return 'blueprint.json must be an object';
  const pages = (Array.isArray(data.pages) ? data.pages : []).slice(0, 40).map((p: any) => ({
    file: text(p?.file, 120), title: text(p?.title, 80), owner: text(p?.owner, 40),
    // A design template for this page, "group/name" with an optional "#variant" (for example auth/login#split).
    template: /^[a-z][a-z0-9-]*\/[a-z][a-z0-9-]*(#[a-z0-9-]+)?$/i.test(text(p?.template, 60)) ? text(p?.template, 60).toLowerCase() : '',
    scripts: (Array.isArray(p?.scripts) ? p.scripts : []).map((s: unknown) => text(s, 120)).filter((s: string) => SAFE_FILE.test(s)).slice(0, 10),
    calls: (Array.isArray(p?.calls) ? p.calls : []).map((s: unknown) => text(s, 160)).filter(Boolean).slice(0, 20),
  })).filter((p: {file: string}) => SAFE_FILE.test(p.file) && /\.html?$/i.test(p.file));
  const api = (Array.isArray(data.api) ? data.api : []).slice(0, 80).map((e: any) => ({
    method: text(e?.method, 8).toUpperCase(), path: text(e?.path, 160), owner: text(e?.owner, 40), request: shape(e?.request), response: shape(e?.response),
  })).filter((e: {method: string; path: string}) => METHODS.has(e.method) && e.path.startsWith('/'));
  if (!pages.length) return 'blueprint.json needs a "pages" list with at least one .html file';
  const owners = data.owners && typeof data.owners === 'object' ? Object.fromEntries(Object.entries(data.owners).slice(0, 40).map(([k, v]) => [text(k, 80), text(v, 40)])) : undefined;
  const design = data.design && typeof data.design === 'object' ? Object.fromEntries(Object.entries(data.design).slice(0, 12).map(([k, v]) => [text(k, 40), text(v, 160)])) : undefined;
  const tables = (Array.isArray(data.data) ? data.data : []).slice(0, 30).map((t: any) => ({table: text(t?.table, 60), fields: text(t?.fields, 400)})).filter((t: {table: string}) => t.table);
  const style = text(data.style, 40).toLowerCase().replace(/^style\//, '');
  return {app: text(data.app, 80), stack: text(data.stack, 200), style: /^[a-z][a-z0-9-]*$/.test(style) ? style : undefined, pages, api, data: tables, design, owners};
}

// "/api/recipes/:id", "/api/recipes/${id}" and "/api/recipes/{id}" are the same route.
const normalize = (path: string) => '/' + path.split(/[?#]/)[0].replace(/\$\{[^}]*\}|:\w+|\{\w+\}|<\w+>/g, ':p').split('/').filter(Boolean).join('/');
// Servers are often mounted under a prefix ("/api"), so one path may be a tail of the other.
const same = (a: string, b: string) => a === b || a.endsWith(b) || b.endsWith(a);
const isServerFile = (path: string) => /^(server|api|backend|src\/server|routes)\//i.test(path) || /(^|\/)(server|app|index|routes?)\.m?js$/i.test(path) && !/^(js|public|static|css)\//i.test(path);

const ROUTE = /\b(?:app|router|server|api|routes?)\.(get|post|put|patch|delete)\(\s*['"`]([^'"`]+)['"`]/gi;
// fetch('/a/' + id + '/b', {...}): the address may continue with "+" pieces (group 3); quoted pieces are kept and
// anything else becomes a path parameter, so it compares like the template-literal form `/a/${id}/b`.
const CALL = /\bfetch\(\s*(['"`])((?:\\.|(?!\1)[^\\])*)\1((?:\s*\+\s*(?:'[^']*'|"[^"]*"|[\w.$[\]()]+))*)(?:\s*,\s*\{([^}]*)\})?/gi;
const joinTail = (tail: string) => tail.split(/\s*\+\s*/).filter(Boolean).map(part => /^(['"]).*\1$/.test(part) ? part.slice(1, -1) : '${p}').join('');

export function checkContract(files: CheckFile[], blueprint: Blueprint): CheckIssue[] {
  const issues: CheckIssue[] = [];
  const byPath = new Map(files.map(f => [f.path, f]));
  const authorOf = (path: string) => byPath.get(path)?.instance_id;

  // 1. Every promised page exists and loads the scripts the blueprint lists for it.
  for (const page of blueprint.pages) {
    const file = byPath.get(page.file);
    if (!file) { issues.push({file: page.file, problem: 'is in the blueprint but was never created', fix: `create ${page.file}`, role: page.owner || 'Frontend'}); continue; }
    for (const script of page.scripts || []) {
      if (!new RegExp(`src=["'](?:\\./)?${script.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["']`, 'i').test(file.content) && byPath.has(script))
        issues.push({file: page.file, author: file.instance_id, problem: `doesn't load ${script}, which the blueprint lists for this page`, fix: `add <script src="${script}" defer></script>`});
    }
  }

  // 2. The backend's real routes, read from the code.
  const implemented: {method: string; path: string}[] = [];
  for (const file of files) if (/\.m?js$/i.test(file.path) && isServerFile(file.path)) for (const m of file.content.matchAll(ROUTE)) implemented.push({method: m[1].toUpperCase(), path: normalize(m[2])});
  const haveBackend = implemented.length > 0;

  // 3. Every endpoint the blueprint promises is implemented (only once some backend code exists).
  if (haveBackend) for (const e of blueprint.api) {
    if (!implemented.some(i => i.method === e.method && same(i.path, normalize(e.path))))
      issues.push({file: files.find(f => isServerFile(f.path) && /\.m?js$/i.test(f.path))?.path || 'server/index.js', problem: `doesn't implement ${e.method} ${e.path}, which the blueprint promises`, fix: `add the ${e.method} ${e.path} route${e.response ? ` returning ${e.response}` : ''}`, role: e.owner || 'Backend'});
  }

  // 4. Every call the frontend makes is an endpoint in the blueprint.
  if (blueprint.api.length) for (const file of files) {
    if (!/\.(html?|m?js)$/i.test(file.path) || isServerFile(file.path)) continue;
    for (const m of file.content.matchAll(CALL)) {
      let url = (m[2] + joinTail(m[3] || '')).replace(/^\$\{[^}]*\}/, '').replace(/^https?:\/\/[^/]+/i, '');
      if (!url.startsWith('/') && !/^api\//i.test(url)) continue; // not an API-looking address
      if (!url.startsWith('/')) url = '/' + url;
      if (/\.(html?|css|m?js|json|png|jpe?g|svg|ico)(\?|$)/i.test(url)) continue;
      const method = (/method\s*:\s*['"`](\w+)['"`]/i.exec(m[4] || '')?.[1] || 'GET').toUpperCase();
      const wanted = normalize(url);
      if (!blueprint.api.some(e => e.method === method && same(normalize(e.path), wanted)))
        issues.push({file: file.path, author: file.instance_id, problem: `calls ${method} ${url.split(/[?#]/)[0]}, which isn't in the blueprint`, fix: `call one of the blueprint's endpoints, or ask the Backend (needs) to add this one and update blueprint.json`});
    }
  }
  return issues;
}

// Each page built from a design template must still contain the template's structure (its form fields, ids and
// classes: the "## Check" list). Plain substring checks, so they run anywhere, with no HTML parser.
export function checkTemplates(files: CheckFile[], blueprint: Blueprint, checks: Record<string, string[]>): CheckIssue[] {
  const issues: CheckIssue[] = [];
  const byPath = new Map(files.map(f => [f.path, f]));
  for (const page of blueprint.pages) {
    const name = (page.template || '').split('#')[0];
    const required = checks[name];
    const file = byPath.get(page.file);
    if (!name || !required?.length || !file) continue;
    // A page's script may live in its own file (js/login.js), so the local scripts it loads count as part of the page.
    const dir = page.file.includes('/') ? page.file.slice(0, page.file.lastIndexOf('/') + 1) : '';
    const scripts = [...file.content.matchAll(/<script\b[^>]*\bsrc=["'](?!https?:|\/\/)\.?\/?([^"'?#]+)["']/gi)]
      .map(m => byPath.get(m[1].startsWith('/') ? m[1].slice(1) : dir + m[1])?.content || byPath.get(m[1])?.content || '');
    const text = [file.content, ...scripts].join('\n');
    const missing = required.filter(s => !text.includes(s));
    if (missing.length) issues.push({file: page.file, author: file.instance_id, role: page.owner || undefined,
      problem: `is missing ${missing.slice(0, 4).map(s => `"${s}"`).join(', ')}${missing.length > 4 ? ` and ${missing.length - 4} more` : ''}, which the ${name} template requires`,
      fix: `restore the structure from the ${name} template (keep its class names, ids and form fields)`});
  }
  return issues;
}

// The free checks together: files connected, the blueprint followed, and (when templates are synced) each page's
// template structure kept. `templateChecks` maps a template name to its Check list.
export function checkProjectFull(files: CheckFile[], templateChecks?: Record<string, string[]>): CheckIssue[] {
  const issues = checkProject(files);
  const raw = files.find(f => f.path === 'blueprint.json')?.content;
  if (!raw) return issues;
  const blueprint = parseBlueprint(raw);
  if (typeof blueprint === 'string') return issues;
  return [...issues, ...checkContract(files, blueprint), ...(templateChecks ? checkTemplates(files, blueprint, templateChecks) : [])];
}
