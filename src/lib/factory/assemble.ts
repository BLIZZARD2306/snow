// The assembler: a free, deterministic pass that turns separately written files into one connected app.
// It never calls a model. It guarantees a quality floor (sane typography and spacing, a viewport,
// working links, scripts that actually run, one shared navigation) so the result doesn't depend on how
// well each agent happened to wire things up. Agents and the Manager then build on top of this.

import {parseBlueprint} from './contract-check';
import {FORM_CSS, formPage, formPages} from './scaffold';
import {BRAND_PATH, BRAND_SCRIPT, applyBrand, brandScript, cleanBrand, type Brand} from '../templates/brand';
import {withLibraries} from '../templates/libraries';
import {TEMPLATES_CSS_PATH, styleFor, templatesCss, type Template} from '../templates/templates';

export type AFile = {path: string; content: string};

const BASE_PATH = 'css/base.css';
const NAV_PATH = 'js/snow-nav.js';

const BASE_CSS = `/* SNOW base styles: sensible defaults so every page looks finished. The project's own tokens and
   stylesheets load after this file and override anything here. */
*, *::before, *::after { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; scroll-behavior: smooth; }
body { margin: 0; font-family: var(--font-family, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif); font-size: var(--font-size-base, 1rem); line-height: 1.6; color: var(--color-text, #1f2328); background: var(--color-bg, #fff); -webkit-font-smoothing: antialiased; }
h1, h2, h3, h4 { margin: 0 0 .6em; line-height: 1.2; font-weight: 700; letter-spacing: -.01em; }
h1 { font-size: var(--font-size-3xl, 2rem); } h2 { font-size: var(--font-size-2xl, 1.5rem); } h3 { font-size: var(--font-size-xl, 1.25rem); }
p, ul, ol { margin: 0 0 1em; }
a { color: var(--color-primary, #2563eb); text-underline-offset: 3px; }
img, video { max-width: 100%; height: auto; }
main { width: min(100% - 2rem, 1100px); margin: 0 auto; padding: 2rem 0 3rem; }
label { display: block; margin: 0 0 .3em; font-weight: 600; font-size: .95em; }
input, select, textarea { width: 100%; padding: .65em .8em; font: inherit; color: inherit; background: var(--color-bg, #fff); border: 1px solid var(--color-border, #d0d7de); border-radius: var(--radius-md, .5rem); }
input:focus, select:focus, textarea:focus { outline: 2px solid var(--color-primary, #2563eb); outline-offset: 1px; }
input[type="checkbox"], input[type="radio"] { width: auto; }
button, .btn, input[type="submit"] { display: inline-block; padding: .65em 1.2em; font: inherit; font-weight: 600; text-align: center; text-decoration: none; color: #fff; background: var(--color-primary, #2563eb); border: 0; border-radius: var(--radius-md, .5rem); cursor: pointer; }
button:hover, .btn:hover { filter: brightness(1.08); }
a.btn, a.button { color: #fff; text-decoration: none; }
table { width: 100%; border-collapse: collapse; }
th, td { padding: .6em .8em; text-align: left; border-bottom: 1px solid var(--color-border, #e5e7eb); }
.snow-nav { position: sticky; top: 0; z-index: 20; background: var(--color-bg, #fff); border-bottom: 1px solid var(--color-border, #e5e7eb); }
.snow-nav-inner { width: min(100% - 2rem, 1100px); margin: 0 auto; display: flex; flex-wrap: wrap; align-items: center; gap: .25rem 1.25rem; padding: .75rem 0; }
.snow-nav-brand { margin-right: auto; font-weight: 800; font-size: 1.1rem; color: var(--color-text, #1f2328); text-decoration: none; }
.snow-nav a.snow-nav-link { padding: .3rem .1rem; color: var(--color-muted, #57606a); text-decoration: none; font-weight: 500; border-bottom: 2px solid transparent; }
.snow-nav a.snow-nav-link:hover { color: var(--color-text, #1f2328); }
.snow-nav a.snow-nav-link[aria-current="page"] { color: var(--color-primary, #2563eb); border-bottom-color: var(--color-primary, #2563eb); }
`;

const dirOf = (path: string) => path.includes('/') ? path.slice(0, path.lastIndexOf('/') + 1) : '';
// Relative path from one file to another, so links work when the files are opened directly.
function relative(from: string, to: string) {
  const a = dirOf(from).split('/').filter(Boolean), b = to.split('/');
  let i = 0;
  while (i < a.length && i < b.length - 1 && a[i] === b[i]) i++;
  return [...Array(a.length - i).fill('..'), ...b.slice(i)].join('/');
}
const resolve = (from: string, ref: string) => {
  const out: string[] = [];
  for (const part of (ref.startsWith('/') ? ref.slice(1) : dirOf(from) + ref).split('/')) { if (part === '..') out.pop(); else if (part && part !== '.') out.push(part); }
  return out.join('/');
};
const isLocal = (ref: string) => !!ref.trim() && !/^(https?:|mailto:|tel:|data:|javascript:|#|\/\/)/i.test(ref) && !/\$\{|\{\{|<%/.test(ref);
const titleParts = (html: string) => (/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] || '').replace(/&amp;/g, '&').split(/\s[-–—|·:]\s/).map(s => s.trim()).filter(Boolean);
// A page's name in the shared header: the part of its <title> that is its own. A part every page's title has (the shop
// or app name: "Cashier - pizzahut · pizzahut") is not a page name, whichever side of the title it is on.
const label = (html: string, path: string, shared: Set<string> = new Set()) => {
  const parts = titleParts(html);
  const own = parts.filter(p => !shared.has(p.toLowerCase()));
  const short = own[0] || ''; // only the shared name: the page falls back to "Home" or its file name
  const fallback = path.replace(/\.html?$/i, '').replace(/[-_]/g, ' ');
  const text = (/^(home|index)$/i.test(short) || !short ? (/index/i.test(path) ? 'Home' : fallback) : short).replace(/\s+/g, ' ').slice(0, 24);
  return text.charAt(0).toUpperCase() + text.slice(1);
};

function navScript(items: {href: string; text: string}[], brand: string) {
  return `// Shared navigation (generated by SNOW's assembler). Every page loads this one file, so the header is identical everywhere.
(function () {
  var items = ${JSON.stringify(items)};
  var here = (location.pathname.split('/').pop() || 'index.html').toLowerCase();
  // Sign-in pages (log in, sign up, password help) link to each other; the app's pages link to the app. So a signed-in
  // visitor never sees "Log in" next to their dashboard, and a visitor who is signed out is not offered pages that need an account.
  var AUTH = /(^|[-_])(log-?in|sign-?in|sign-?up|register|forgot|reset)/;
  var isAuth = function (href) { return AUTH.test(href.toLowerCase().split('/').pop()); };
  var appItems = items.filter(function (item) { return !isAuth(item.href); });
  if (appItems.length && appItems.length < items.length) items = items.filter(function (item) { return isAuth(item.href) === isAuth(here); });
  var nav = document.createElement('header');
  nav.className = 'snow-nav';
  var inner = document.createElement('div');
  inner.className = 'snow-nav-inner';
  var brand = document.createElement('a');
  brand.className = 'snow-nav-brand';
  brand.href = items.length ? items[0].href : ${JSON.stringify(items[0]?.href || 'index.html')};
  brand.textContent = ${JSON.stringify(brand)};
  // The project's logo mark (js/snow-brand.js, from brand.json), before the name.
  var logo = window.SNOW_BRAND && window.SNOW_BRAND.logo;
  if (logo && logo.text) { var mark = document.createElement('span'); mark.className = 'snow-nav-mark'; mark.setAttribute('data-shape', logo.shape || 'circle'); mark.setAttribute('aria-hidden', 'true'); mark.textContent = logo.text; brand.insertBefore(mark, brand.firstChild); }
  inner.appendChild(brand);
  items.forEach(function (item) {
    var a = document.createElement('a');
    a.className = 'snow-nav-link';
    a.href = item.href;
    a.textContent = item.text;
    if (item.href.toLowerCase() === here) a.setAttribute('aria-current', 'page');
    inner.appendChild(a);
  });
  nav.appendChild(inner);
  document.body.insertBefore(nav, document.body.firstChild);
})();
`;
}

// Returns only the files that were added or changed, plus a plain-language note for each fix.
// `scaffold: false` skips writing starter pages for pages nobody has built yet. That is used between build blocks
// (a later agent may be about to build them); only the Manager's integration step scaffolds what is still missing.
export function assemble(files: AFile[], projectTitle: string, templates?: Map<string, Template>, opts: {scaffold?: boolean} = {}): {files: AFile[]; notes: string[]} {
  const byPath = new Map(files.map(f => [f.path, f.content]));
  const changed = new Map<string, string>();
  const notes: string[] = [];
  const put = (path: string, content: string) => { byPath.set(path, content); changed.set(path, content); };
  const pages = () => [...byPath.keys()].filter(p => /\.html?$/i.test(p));
  if (!pages().length) return {files: [], notes: []};

  if (!byPath.has(BASE_PATH)) { put(BASE_PATH, BASE_CSS); notes.push(`Added ${BASE_PATH}: typography, spacing, forms and buttons, so pages no longer fall back to the browser's plain style`); }

  // Starter pages: forms the blueprint promises that nobody built, written from the blueprint's own fields.
  const rawBlueprint = byPath.get('blueprint.json');
  const parsed = rawBlueprint ? parseBlueprint(rawBlueprint) : undefined;
  const blueprint = parsed && typeof parsed !== 'string' ? parsed : undefined;
  if (blueprint && opts.scaffold !== false) {
    const forms = formPages(blueprint, file => byPath.has(file));
    if (forms.length) {
      const home = byPath.has('dashboard.html') ? 'dashboard.html' : 'index.html';
      const listed = new Set(blueprint.pages.map(p => p.file));
      // Each starter page links to its neighbours, so a visitor can move between log in, sign up and password help.
      const links = (file: string) => (/login/i.test(file) ? [['signup.html', 'Create an account'], ['forgot-password.html', 'Forgot your password?']]
        : /signup|register/i.test(file) ? [['login.html', 'Already have an account? Log in']]
        : /forgot/i.test(file) ? [['login.html', 'Back to log in']] : []).filter(([href]) => listed.has(href)).map(([href, text]) => ({href, text}));
      for (const form of forms) put(form.file, formPage(form, /login|signup|register/i.test(form.file) ? home : '', projectTitle || 'App', links(form.file)));
      const base = byPath.get(BASE_PATH)!;
      if (!base.includes('.snow-form-page')) put(BASE_PATH, base + FORM_CSS);
      notes.push(`Wrote ${forms.length} starter ${forms.length === 1 ? 'page' : 'pages'} from the blueprint: ${forms.map(f => `${f.file} (${f.method} ${f.path})`).join(', ')}`);
    }
  }

  // Shared CSS for the design templates the blueprint names. SNOW writes it (merged, no repeated rules), so the agents
  // never spend tokens on it; it is a normal css/ file, so the loop below links it into every page.
  // With a style (blueprint.style), that style's fonts, the shared base layer and the style itself come first, so every
  // page, the shared header and the starter pages share one look even when no page names a template.
  if (blueprint && templates?.size) {
    const used = [...new Set(blueprint.pages.map(p => (p.template || '').split('#')[0]).filter(Boolean))]
      .map(name => templates.get(name)).filter((t): t is Template => !!t);
    // The project's remix number lives in blueprint.json next to the style (see lib/factory/remix.ts).
    let remix = 0; try { remix = Number(JSON.parse(rawBlueprint!).remix) || 0; } catch { /* no remix: the style as designed */ }
    const look = {...styleFor(blueprint.style, templates), remix};
    const css = templatesCss(used, look);
    if (css && byPath.get(TEMPLATES_CSS_PATH) !== css) {
      put(TEMPLATES_CSS_PATH, css);
      const parts = [look.style ? `the ${blueprint.style} style` : '', used.length ? `${used.length} design ${used.length === 1 ? 'template' : 'templates'} (${used.map(t => t.name).join(', ')})` : ''].filter(Boolean);
      notes.push(`Wrote ${TEMPLATES_CSS_PATH} from ${parts.join(' and ')}`);
    }
  }

  // The project's look (brand.json, chosen by the Builder; lib/templates/brand.ts): js/snow-brand.js for the logo mark and the
  // category icons, and on every page the look's attributes and its page layout.
  let brand: Brand | undefined;
  const rawBrand = byPath.get(BRAND_PATH);
  if (rawBrand && blueprint && templates?.size) { try { brand = cleanBrand(JSON.parse(rawBrand), {title: projectTitle, pages: blueprint.pages, templates}); } catch { /* not JSON: no brand */ } }
  if (brand) {
    const script = brandScript(brand);
    if (byPath.get(BRAND_SCRIPT) !== script) { put(BRAND_SCRIPT, script); notes.push(`Wrote ${BRAND_SCRIPT} from brand.json (logo ${brand.logo.text}, ${Object.keys(brand.categories).length} category icons)`); }
  }

  // Shared navigation, only when no page has any header or nav of its own.
  // Only scripts that some page actually loads count: an unused header.js builds no navigation for anyone.
  const loaded = new Set<string>();
  for (const p of pages()) for (const m of byPath.get(p)!.matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["']/gi)) if (isLocal(m[1])) loaded.add(resolve(p, m[1]).split(/[?#]/)[0]);
  // A site header is a <nav>, or a <header> that sits directly in <body>: a <header> inside a dialog, a receipt or a
  // dashboard panel (the POS pages have those) is not navigation.
  const siteHeader = (html: string) => /<nav[\s>]/i.test(html) || /<body[^>]*>\s*(<!--[\s\S]*?-->\s*)*<header[\s>]/i.test(html);
  const hasNav = pages().some(p => siteHeader(byPath.get(p)!)) || [...loaded].some(p => p !== NAV_PATH && /createElement\(\s*['"](nav|header)['"]|<nav[\s>]/i.test(byPath.get(p) || ''));
  const rootPages = pages().filter(p => !p.includes('/'));
  // A header file SNOW wrote itself is written again when the pages change (new pages, better labels); one an agent
  // wrote is left alone.
  const ownNav = !byPath.has(NAV_PATH) || /^\/\/ Shared navigation \(generated by SNOW's assembler\)/.test(byPath.get(NAV_PATH)!);
  if (!hasNav && rootPages.length > 1 && ownNav) {
    const skip = /(^|[-_])(detail|edit|form|new|view|create|forgot|reset)([-_.]|$)/i;
    const ordered = [...rootPages].sort((a, b) => Number(/index/i.test(b)) - Number(/index/i.test(a)) || a.localeCompare(b));
    // Title parts every page shares (the shop's name) are not page names.
    const counts = new Map<string, number>();
    for (const p of rootPages) for (const part of new Set(titleParts(byPath.get(p)!).map(s => s.toLowerCase()))) counts.set(part, (counts.get(part) || 0) + 1);
    const shared = new Set([...counts].filter(([, n]) => n === rootPages.length && rootPages.length > 1).map(([part]) => part));
    if (projectTitle) shared.add(projectTitle.toLowerCase());
    const items = ordered.filter(p => !skip.test(p)).map(p => ({href: p, text: label(byPath.get(p)!, p, shared)}));
    const script = navScript(items.length ? items : ordered.map(p => ({href: p, text: label(byPath.get(p)!, p, shared)})), projectTitle.slice(0, 40) || 'Home');
    const had = byPath.has(NAV_PATH);
    if (byPath.get(NAV_PATH) !== script) { put(NAV_PATH, script); notes.push(`${had ? 'Updated' : 'Added'} ${NAV_PATH}: one navigation header linking ${items.length} pages, loaded by every page`); }
  }

  // The design system's sheet goes last, so the chosen style wins over tokens.css and other shared sheets.
  const sharedCss = [...byPath.keys()].filter(p => /^css\/.+\.css$/i.test(p) && p !== BASE_PATH)
    .sort((a, b) => Number(a === TEMPLATES_CSS_PATH) - Number(b === TEMPLATES_CSS_PATH));
  for (const path of pages()) {
    let html = byPath.get(path)!;
    const before = html;
    const log: string[] = [];

    // Leading-slash links become relative so the files work when opened directly.
    html = html.replace(/(<(?:a|link|script|img|form)\b[^>]*?\b(?:href|src|action)\s*=\s*["'])(\/(?!\/)[^"']*)(["'])/gi, (m, pre, ref, post) => {
      if (/^(https?:|mailto:|tel:|data:|javascript:)/i.test(ref)) return m;
      // Links built in JavaScript ("/recipe.html?id=${id}") keep their dynamic tail; only the file part is fixed.
      const core = ref.split(/[?#]|\$\{|\{\{|<%/)[0];
      const target = resolve(path, core);
      if (!byPath.has(target)) return m;
      log.push('links');
      return pre + relative(path, target) + ref.slice(core.length) + post;
    });

    if (!/<meta[^>]+name=["']viewport["']/i.test(html) && /<head[^>]*>/i.test(html)) {
      const tag = '\n  <meta name="viewport" content="width=device-width, initial-scale=1">';
      html = /<meta[^>]+charset[^>]*>/i.test(html) ? html.replace(/<meta[^>]+charset[^>]*>/i, m => m + tag) : html.replace(/<head[^>]*>/i, m => m + tag);
      log.push('viewport');
    }

    // Libraries from SNOW's shelf (lib/templates/libraries.ts): a page whose code uses one (new Chart(...), Papa.parse(...)) gets
    // its pinned, integrity-checked tags in <head>; another copy of the same library (other version or CDN) is replaced.
    if (templates?.size) {
      const own = [...html.matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["']/gi)].map(m => isLocal(m[1]) ? byPath.get(resolve(path, m[1]).split(/[?#]/)[0]) || '' : '').join('\n');
      const libs = withLibraries(html, `${html}\n${own}`, templates);
      if (libs.html !== html) { html = libs.html; log.push('libraries'); }
    }

    if (brand) { const branded = applyBrand(html, brand, path, relative(path, BRAND_SCRIPT)); if (branded !== html) { html = branded; log.push('brand'); } }

    // Stylesheets: base first, then every shared one the page is missing.
    const wanted = [BASE_PATH, ...sharedCss].map(p => ({p, href: relative(path, p)}));
    const linked = (href: string) => new RegExp(`<link[^>]+href=["']${href.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["']`, 'i').test(html);
    const missing = wanted.filter(w => !linked(w.href));
    if (missing.length && /<\/head>/i.test(html)) {
      const baseMissing = missing.find(w => w.p === BASE_PATH);
      const rest = missing.filter(w => w.p !== BASE_PATH);
      const firstLink = /<link[^>]+rel=["']stylesheet["']/i.exec(html);
      if (baseMissing) html = firstLink ? html.slice(0, firstLink.index) + `<link rel="stylesheet" href="${baseMissing.href}">\n  ` + html.slice(firstLink.index) : html.replace(/<\/head>/i, `  <link rel="stylesheet" href="${baseMissing.href}">\n</head>`);
      if (rest.length) html = html.replace(/<\/head>/i, `${rest.map(w => `  <link rel="stylesheet" href="${w.href}">`).join('\n')}\n</head>`);
      log.push('styles');
    }
    // The design system's sheet stays the last stylesheet, also on pages that linked it earlier.
    if (byPath.has(TEMPLATES_CSS_PATH)) {
      const href = relative(path, TEMPLATES_CSS_PATH).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const own = new RegExp(`[ \\t]*<link[^>]+href=["']${href}["'][^>]*>[ \\t]*\\r?\\n?`, 'i').exec(html);
      const head = /<\/head>/i.exec(html);
      if (own && head && own.index < head.index && /<link[^>]+rel=["']stylesheet["']/i.test(html.slice(own.index + own[0].length, head.index))) {
        html = html.slice(0, own.index) + html.slice(own.index + own[0].length);
        html = html.replace(/<\/head>/i, `  ${own[0].trim()}\n</head>`);
        log.push('styles');
      }
    }

    // Scripts that use import/export need type="module", or the browser rejects them and nothing runs.
    html = html.replace(/<script\b([^>]*?)\bsrc=["']([^"']+)["']([^>]*)>/gi, (m, a, ref, b) => {
      if (!isLocal(ref) || /\btype\s*=/i.test(a + b)) return m;
      const code = byPath.get(resolve(path, ref).split(/[?#]/)[0]);
      if (!code || !/^\s*(import|export)\s/m.test(code)) return m;
      log.push('modules');
      return m.replace(/<script/i, '<script type="module"');
    });

    // Scripts the blueprint lists for this page but the page doesn't load.
    for (const script of blueprint?.pages.find(p => p.file === path)?.scripts || []) {
      const code = byPath.get(script);
      const loadedAlready = new RegExp(`src=["'][^"']*${script.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["']`, 'i').test(html);
      if (code === undefined || loadedAlready || !/<\/body>/i.test(html)) continue;
      const module = /^\s*(import|export)\s/m.test(code);
      html = html.replace(/<\/body>/i, `  <script ${module ? 'type="module" ' : ''}src="${relative(path, script)}"${module ? '' : ' defer'}></script>\n</body>`);
      log.push('scripts');
    }

    // The shared navigation, on root-level pages.
    if (byPath.has(NAV_PATH) && !path.includes('/') && !new RegExp(`src=["']${NAV_PATH}["']`, 'i').test(html) && /<\/body>/i.test(html)) { html = html.replace(/<\/body>/i, `  <script src="${NAV_PATH}" defer></script>\n</body>`); log.push('nav'); }

    if (html !== before) { put(path, html); notes.push(`${path}: ${[...new Set(log)].map(k => ({links: 'fixed absolute links', viewport: 'added viewport', styles: 'linked shared styles', modules: 'marked module scripts', nav: 'loads the shared navigation', scripts: 'loads the scripts the blueprint lists', libraries: 'loads its libraries from the shelf', brand: "carries the project's look"} as Record<string, string>)[k]).join(', ')}`); }
  }
  return {files: [...changed].map(([path, content]) => ({path, content})), notes};
}
