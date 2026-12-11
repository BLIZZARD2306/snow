// Free, deterministic checks on a project's files (no model involved).
// Catches the "pile of disconnected files" problems: broken links, scripts no
// page loads, pages missing the shared styles, pages nothing links to.
// Results are shown in Deliverables and fed to later agents and QA.

import {NODE_PACKAGES} from '../templates/libraries';
import {stubProblems} from './stubs';

export type CheckFile ={path: string; content: string; instance_id?: string};
export type CheckIssue = {file: string; problem: string; fix: string; author?: string; role?: string}; // role: who should fix it, when it isn't simply the file's author

const ATTR = /<(a|link|script|img|form)\b[^>]*?\b(href|src|action)\s*=\s*["']([^"']+)["']/gi;
const external = (ref: string) => /^(https?:|mailto:|tel:|data:|javascript:|#)/i.test(ref) || ref.startsWith('//');
// Template placeholders filled in by JavaScript (${…}, {{…}}) can't be checked as files.
const placeholder = (ref: string) => /\$\{|\{\{|<%/.test(ref);

function resolve(from: string, ref: string) {
  const clean = ref.split(/[?#]/)[0];
  const base = from.includes('/') ? from.slice(0, from.lastIndexOf('/') + 1) : '';
  const out: string[] = [];
  for (const part of (clean.startsWith('/') ? clean.slice(1) : base + clean).split('/')) {
    if (part === '..') out.pop(); else if (part && part !== '.') out.push(part);
  }
  return out.join('/');
}

export function checkProject(files: CheckFile[]): CheckIssue[] {
  const issues: CheckIssue[] = [];
  const byPath = new Map(files.map(f => [f.path, f]));
  const pages = files.filter(f => /\.html?$/i.test(f.path));
  // Front-end scripts only: not files in server/api/backend/db folders, and not Node server code that happens to sit at the root.
  const SERVER_CODE = /\brequire\(\s*['"](express|http|https|fs|path|cors|helmet|bcrypt|body-parser|cookie-parser|express-session)['"]\s*\)|\bapp\.listen\(|\bprocess\.env\b/;
  const scripts = files.filter(f => /\.m?js$/i.test(f.path) && !/^(server|api|backend|db)\//i.test(f.path) && !SERVER_CODE.test(f.content));
  const sharedCss = files.filter(f => /^css\/.+\.css$/i.test(f.path)).map(f => f.path);
  const loadedScripts = new Set<string>();
  const linkedPages = new Set<string>();

  for (const page of pages) {
    const author = page.instance_id;
    const usedCss = new Set<string>();
    for (const m of page.content.matchAll(ATTR)) {
      const [, tag, , ref] = m;
      if (external(ref) || !ref.trim()) continue;
      if (ref.startsWith('/')) issues.push({file: page.path, author, problem: `links to "${ref}" with a leading slash`, fix: `use a relative link ("${ref.slice(1)}") so it works when the files are opened directly`});
      if (placeholder(ref)) {
        // A link built from a template ("recipe.html?id=${id}") still counts as a link to that page.
        const core = resolve(page.path, ref.split(/[?#]|\$\{|\{\{|<%/)[0]);
        if (/\.html?$/i.test(core) && byPath.has(core) && core !== page.path) linkedPages.add(core);
        continue;
      }
      const target = resolve(page.path, ref);
      if (tag.toLowerCase() === 'form') continue; // forms may post to an API
      if (!byPath.has(target)) { issues.push({file: page.path, author, problem: `links to "${ref}", which doesn't exist`, fix: `create ${target} or point the link at an existing page`}); continue; }
      if (/\.m?js$/i.test(target)) loadedScripts.add(target);
      if (/\.css$/i.test(target)) usedCss.add(target);
      if (/\.html?$/i.test(target) && target !== page.path) linkedPages.add(target);
    }
    for (const css of sharedCss) if (!usedCss.has(css)) issues.push({file: page.path, author, problem: `doesn't load the shared stylesheet ${css}`, fix: `add <link rel="stylesheet" href="${css}"> in <head>`});
  }
  // Pages that a loaded script links to (for example a generated navigation) count as linked.
  for (const script of scripts) if (loadedScripts.has(script.path)) for (const m of script.content.matchAll(/["']([\w./-]+\.html?)["']/gi)) linkedPages.add(resolve('', m[1])); // a page name in a script is relative to the page that loads it (the root), not to js/
  for (const script of scripts) if (pages.length && !loadedScripts.has(script.path)) issues.push({file: script.path, author: script.instance_id, problem: 'no page loads this script, so it never runs', fix: `add <script src="${script.path}" defer></script> to the pages that need it`});
  for (const page of pages) {
    // The home page, and pages reached from an emailed link (password reset), need no link from other pages.
    const isHome = /(^|\/)(index|reset[-_a-z]*)\.html?$/i.test(page.path);
    if (!isHome && pages.length > 1 && !linkedPages.has(page.path)) issues.push({file: page.path, author: page.instance_id, problem: 'no other page links here', fix: 'link it from the navigation or a related page'});
  }
  issues.push(...checkMoneyRoutes(files.filter(f => /\.(m?js|ts)$/i.test(f.path) && (/^(server|api|backend)\//i.test(f.path) || SERVER_CODE.test(f.content)))));
  issues.push(...checkOutsideCode(files, pages));
  for (const s of stubProblems(files)) issues.push({file: s.file, author: byPath.get(s.file)?.instance_id, problem: s.problem, fix: s.file.endsWith('.js') ? 'write the real code for this page, or remove the file and the tag that loads it' : 'build the page for real: its content and the script that loads and shows its data'});
  return issues;
}

// Code from elsewhere. A page script from another site without an integrity hash runs whatever that site serves
// (SNOW's shelf libraries always carry one), and a server package that is not on SNOW's list may be a guessed name
// that installs someone else's code.
function checkOutsideCode(files: CheckFile[], pages: CheckFile[]): CheckIssue[] {
  const issues: CheckIssue[] = [];
  for (const page of pages) for (const m of page.content.matchAll(/<script\b[^>]*\bsrc=["']((?:https?:)?\/\/([^/"']+)[^"']*)["'][^>]*>/gi)) {
    if (/\bintegrity=["']sha(256|384|512)-/i.test(m[0])) continue;
    issues.push({file: page.path, author: page.instance_id, problem: `loads code from ${m[2]} without an integrity check`, fix: `use the matching library from SNOW's library shelf (SNOW adds its tag) or remove ${m[1]}`});
  }
  // A server whose Content-Security-Policy allows scripts only from itself blocks every library the pages load, so the
  // real app breaks while the preview (which has no such header) looks fine.
  const cdns = [...new Set(pages.flatMap(p => [...p.content.matchAll(/<script\b[^>]*\bsrc=["']https:\/\/([^/"']+)\//gi)].map(m => m[1])))];
  for (const file of files.filter(f => /\.(m?js|ts|cjs)$/i.test(f.path))) {
    const policy = /script-src([^;"'`]*(?:'[^']*'[^;"'`]*)*)/i.exec(file.content.match(/Content-Security-Policy['"`]?\s*[:,]\s*['"`]([^'"`]*(?:'[^'"`]*'[^'"`]*)*)/i)?.[1] || '')?.[1];
    if (policy === undefined) continue;
    const blocked = cdns.filter(host => !policy.includes(host) && !/\bhttps:(?!\/)/.test(policy) && !policy.includes('*'));
    if (blocked.length) issues.push({file: file.path, author: file.instance_id, role: 'Backend', problem: `its Content-Security-Policy blocks the libraries the pages load from ${blocked.join(', ')}`, fix: `add https://${blocked[0]} to script-src (and style-src if a library has a stylesheet)`});
  }
  for (const file of files) {
    if (!/(^|\/)package\.json$/i.test(file.path)) continue;
    let deps: Record<string, unknown> = {};
    try { deps = {...JSON.parse(file.content).dependencies, ...JSON.parse(file.content).devDependencies}; } catch { continue; }
    const unknown = Object.keys(deps).filter(name => !NODE_PACKAGES.has(name));
    if (unknown.length) issues.push({file: file.path, author: file.instance_id, role: 'Backend', problem: `uses packages that are not on SNOW's list: ${unknown.join(', ')}`, fix: `use Node's built-ins or a package from lib/node-packages, unless the user asked for ${unknown.length === 1 ? 'it' : 'them'} by name`});
  }
  return issues;
}

// A route that takes money (a sale, order or checkout) must price it from the database. When the handler never reads a
// price from the products table, it is charging whatever the browser sent, so anyone can edit the request and pay 1.
// Repayments (/payments) are left alone: their amount is what the customer handed over.
const MONEY_ROUTE = /\b(?:app|router)\.post\(\s*['"`](\/api\/(?:sales|orders|checkout|purchases)(?:\/[^'"`]*)?)['"`]/g;
const NEXT_ROUTE = /\b(?:app|router)\.(?:get|post|put|patch|delete|use)\(/g;
const READS_PRICE = /SELECT[\s\S]{0,300}?\bprice\b[\s\S]{0,300}?\bFROM\s+["'`]?products\b|SELECT\s+\*\s+FROM\s+["'`]?products\b|\bproducts?\.(?:find\w*|get\w*)\(|\bfrom\(\s*['"`]products['"`]\s*\)/i;
function checkMoneyRoutes(serverFiles: CheckFile[]): CheckIssue[] {
  const issues: CheckIssue[] = [];
  for (const file of serverFiles) {
    for (const m of file.content.matchAll(MONEY_ROUTE)) {
      NEXT_ROUTE.lastIndex = m.index! + m[0].length;
      const end = NEXT_ROUTE.exec(file.content)?.index ?? file.content.length;
      const handler = file.content.slice(m.index!, end);
      if (READS_PRICE.test(handler)) continue;
      issues.push({file: file.path, author: file.instance_id, role: 'Backend',
        problem: `POST ${m[1]} takes prices or totals from the browser (it never reads a price from the products table)`,
        fix: 'for each item read name, price and cost from products (plus its size and add-on prices), work out the total and change on the server, and ignore unit_price and total in the request'});
    }
  }
  return issues;
}

export const formatIssues = (issues: CheckIssue[]) => issues.map(i => `- ${i.file}: ${i.problem} → ${i.fix}`).join('\n');
