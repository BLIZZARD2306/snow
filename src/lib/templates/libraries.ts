import {isLibrary, type Template} from './templates';

// The library shelf: well-known libraries stored in the Master Notes RAG (category "library", lib/<id>) with one pinned
// version, the exact tags that load it (with an integrity hash, so a changed file is refused by the browser) and short,
// current usage notes. Agents write code against a library's global (new Chart(...), Papa.parse(...)); SNOW sees the
// use and adds the tags itself, so a page never loads a guessed version, a wrong file or a library from a random site.
// Pages stay plain files with no build step, so the preview, the download and Vercel all run them as they are.

// Libraries that load in the browser (lib/node-packages is the server list and has no tags).
export const browserLibraries = (templates: Map<string, Template>) =>
  [...templates.values()].filter(t => isLibrary(t) && t.load.length).sort((a, b) => a.name.localeCompare(b.name));

// One line per library for the prompts: name, pinned package, when to use it.
export const libraryLines = (templates: Map<string, Template>) =>
  [...templates.values()].filter(isLibrary).sort((a, b) => a.name.localeCompare(b.name))
    .map(t => `${t.name}${t.pkg ? ` (${t.pkg})` : ''} — ${t.useWhen.replace(/\s+/g, ' ').slice(0, 140)}`);

// What an agent reads to use one library: when (and when not), its usage example and its rules.
export const libraryGuide = (t: Template) => `${t.name}${t.pkg ? ` (${t.pkg})` : ''}\nUse when: ${t.useWhen}\nNot for: ${t.notFor}\n${t.notes.trim()}`;

// "chartjs", "lib/chartjs" or "chart.js" → the shelf entry.
export function findLibrary(ref: string, templates: Map<string, Template>): Template | undefined {
  const want = ref.trim().toLowerCase().replace(/^lib\//, '').replace(/@[^@/]*$/, '');
  const flat = (s: string) => s.replace(/[^a-z0-9]/g, '');
  return [...templates.values()].find(t => isLibrary(t) && (t.name === `lib/${want}` || flat(t.pkg.replace(/@[^@]*$/, '')) === flat(want) || flat(t.name.slice(4)) === flat(want)));
}

const detects = (t: Template, code: string) => { if (!t.detect) return false; try { return new RegExp(t.detect).test(code); } catch { return false; } };

// A library plus what it needs, needs first (jspdf before jspdf-autotable, DOMPurify before marked).
function withNeeds(wanted: Template[], templates: Map<string, Template>): Template[] {
  const out: Template[] = [];
  const add = (t: Template, depth = 0) => {
    if (out.includes(t) || depth > 5) return;
    for (const n of t.needs) { const dep = templates.get(n); if (dep && isLibrary(dep) && dep.load.length) add(dep, depth + 1); }
    out.push(t);
  };
  for (const t of wanted) add(t);
  return out;
}

const CDN = /^(?:https?:)?\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|esm\.sh|cdn\.skypack\.dev|ga\.jspm\.io)\//i;
// The shelf library a CDN address points at (any version, any of the usual CDNs), longest package name first so
// jspdf-autotable is not taken for jspdf.
function libraryOfUrl(url: string, libs: Template[]): Template | undefined {
  if (!CDN.test(url)) return undefined;
  const path = url.replace(CDN, '/').toLowerCase().replace(/[?#].*$/, '').replace(/@[^/]*/g, '').replace(/[^a-z0-9/]/g, '');
  return [...libs].sort((a, b) => b.pkg.length - a.pkg.length)
    .find(t => { const name = t.pkg.replace(/@[^@]*$/, '').toLowerCase().replace(/[^a-z0-9]/g, ''); return !!name && new RegExp(`/(npm/)?${name}(/|$)`).test(path) || path.includes(`/ajax/libs/${name}/`); });
}

const TAG = /[ \t]*<(script)\b[^>]*\bsrc=["']([^"']+)["'][^>]*>\s*<\/script>[ \t]*\r?\n?|[ \t]*<(link)\b[^>]*\bhref=["']([^"']+)["'][^>]*>[ \t]*\r?\n?/gi;

// Puts the pinned tags of every shelf library a page uses into its <head>, ahead of the page's own styles and scripts,
// and takes out any other copy of those libraries (another version or CDN). `code` is the page plus the local scripts
// it loads. Running it twice gives the same page.
export function withLibraries(html: string, code: string, templates: Map<string, Template>): {html: string; libraries: string[]} {
  const libs = browserLibraries(templates);
  if (!libs.length || !/<\/head>/i.test(html)) return {html, libraries: []};
  const found = new Set<Template>();
  let out = html.replace(TAG, (tag, _s, src, _l, href) => {
    const lib = libraryOfUrl(src || href || '', libs);
    if (!lib) return tag;
    found.add(lib);
    return '';
  });
  for (const t of libs) if (detects(t, code)) found.add(t);
  if (!found.size) return {html, libraries: []};
  const ordered = withNeeds(libs.filter(t => found.has(t)), templates);
  const tags = ordered.flatMap(t => t.load);
  const headEnd = /<\/head>/i.exec(out)!.index;
  const first = /<(link|script)\b/i.exec(out.slice(0, headEnd));
  out = first
    ? out.slice(0, first.index) + tags.map(t => `${t}\n  `).join('') + out.slice(first.index)
    : out.slice(0, headEnd) + tags.map(t => `  ${t}\n`).join('') + out.slice(headEnd);
  return {html: out, libraries: ordered.map(t => t.name)};
}

// Server packages agents may put in package.json (lib/node-packages). Anything else must be named by the user:
// a guessed package name can install someone else's code.
export const NODE_PACKAGES = new Set(['express', 'zod', 'bcryptjs', 'jsonwebtoken', 'helmet', 'cors', 'express-rate-limit', 'multer', 'cookie-parser', 'pg']);
