import {remixCss, remixFor} from '../factory/remix';

// Design-system templates: ready-made page patterns stored in the Master Notes RAG (domain "design-system") and
// mirrored into SNOW's database. The Manager picks one per page in the blueprint, a build agent remakes just that
// page from it, SNOW writes the shared CSS itself, and a free check confirms the structure survived.
//
// A template note looks like:
//   # Design template: auth/login
//   name: auth/login          category: auth        Use when: ...        Not for: ...
//   ## Rules | ## Change these | ## HTML: centered (default) | ## Variant: split | ## CSS | ## Check
// (layout/nav describes the DOM that js/snow-nav.js builds; the agents never write it.)
//
// Styles are notes too (category "style"): style/base is the shared component layer and style/<id> (studio, soft,
// bold, night, vivid, professional) is one look: tokens, fonts (## Head) and layout touches. A project uses one style
// for every page, named in blueprint.json as "style"; page templates then carry no CSS of their own.

export type TemplateVariant = {name: string; text: string};
export type Template = {
  name: string; category: string; useWhen: string; notFor: string;
  rules: string; change: string; html: string; variants: TemplateVariant[]; css: string; check: string[]; notes: string; head: string;
  match: string; // kits only: comma-separated words in a brief that call for this kit
  server: string; // kits only: the server template SNOW copies in (for example server/pos)
  files: {path: string; content: string}[]; // server templates: the files SNOW writes into the project as they are
  // Libraries only (category "library", lib/<id>, see lib/templates/libraries.ts): the pinned package, what in a page's code shows it
  // is used, other libraries it needs, and the exact tags that load it.
  pkg: string; detect: string; needs: string[]; load: string[];
};

const NAME = /^[a-z][a-z0-9-]*\/[a-z][a-z0-9-]*$/i;
const line = (content: string, key: string) => new RegExp(`^${key}:[ \\t]*(.+)$`, 'mi').exec(content)?.[1]?.trim() || '';
const fence = (body: string, lang: string) => new RegExp('```' + lang + '[ \\t]*\\r?\\n([\\s\\S]*?)```', 'i').exec(body)?.[1]?.trim() || '';

// "## Files" of a server template: one fence per file, the path after the language (```js server/index.js).
function filesIn(body: string) {
  const out: {path: string; content: string}[] = [];
  const fence = /```[\w-]*[ \t]+([^\n`]+)\r?\n([\s\S]*?)\r?\n```/g;
  for (const m of body.matchAll(fence)) { const path = m[1].trim(); if (/^(?!.*\.\.)[\w.-]+(\/[\w.-]+)*$/.test(path)) out.push({path, content: m[2].replace(/\r\n/g, '\n') + '\n'}); }
  return out;
}

export function parseTemplate(content: string): Template | null {
  const name = line(content, 'name');
  if (!NAME.test(name)) return null;
  const t: Template = {name: name.toLowerCase(), category: line(content, 'category'), useWhen: line(content, 'Use when'), notFor: line(content, 'Not for'),
    rules: '', change: '', html: '', variants: [], css: '', check: [], notes: '', head: '', match: line(content, 'Match'), server: line(content, 'Server'), files: [],
    pkg: line(content, 'Package'), detect: line(content, 'Detect'), needs: line(content, 'Needs').split(',').map(n => n.trim().toLowerCase()).filter(Boolean), load: []};
  const sections = content.split(/^## /m).slice(1);
  for (const section of sections) {
    const newline = section.indexOf('\n');
    const title = (newline < 0 ? section : section.slice(0, newline)).trim();
    const body = (newline < 0 ? '' : section.slice(newline + 1)).trim();
    const key = title.toLowerCase();
    if (key.startsWith('rules')) t.rules = body;
    else if (key.startsWith('change these')) t.change = body;
    else if (/^html\b/.test(key)) t.html = t.html || body; // the first HTML section is the default
    else if (key.startsWith('variant')) t.variants.push({name: title.replace(/^variant:?\s*/i, '').trim(), text: body});
    else if (key === 'css') t.css = fence(body, 'css') || body;
    else if (key === 'head') t.head = body;
    else if (key === 'files') t.files = filesIn(body);
    else if (key === 'load') t.load = (fence(body, 'html') || body).split(/\r?\n/).map(l => l.trim()).filter(l => /^<(script|link)\b/i.test(l));
    else if (key === 'check') t.check = body.split(/\r?\n/).map(l => l.replace(/^\s*[-*]\s+/, '').trim().replace(/^`(.*)`$/, '$1')).filter(l => l && !/^\s*[-*]\s*$/.test(l));
    else t.notes += `## ${title}\n${body}\n\n`;
  }
  return t;
}

// "auth/login" or "auth/login#split" → the template name and the variant asked for.
export function splitRef(ref: string) { const [name, variant] = ref.trim().split('#'); return {name: (name || '').toLowerCase(), variant: (variant || '').trim().toLowerCase()}; }

// ---------- CSS: one shared file, no repeated rules ----------
// Templates repeat shared component CSS (tabs, toast, modal…) in every note that uses it, so the pieces are
// merged by rule and each distinct rule appears once, in the order first seen.
export function topLevelRules(css: string): string[] {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const rules: string[] = [];
  let depth = 0, start = 0;
  for (let i = 0; i < clean.length; i++) {
    const c = clean[i];
    if (c === '{') depth++;
    else if (c === '}') { depth = Math.max(0, depth - 1); if (depth === 0) { rules.push(clean.slice(start, i + 1).trim()); start = i + 1; } }
    else if (c === ';' && depth === 0) { rules.push(clean.slice(start, i + 1).trim()); start = i + 1; }
  }
  return rules.filter(Boolean);
}
export function mergeCss(blocks: string[]): string {
  const seen = new Set<string>(), out: string[] = [];
  for (const block of blocks) for (const rule of topLevelRules(block)) {
    const key = rule.replace(/\s+/g, ' ');
    if (!seen.has(key)) { seen.add(key); out.push(rule); }
  }
  return out.join('\n');
}
export const TEMPLATES_CSS_PATH = 'css/templates.css';

// ---------- styles
export const isStyle = (t: Template) => t.category === 'style' || t.name.startsWith('style/');
// The looks a project can pick (every style note except the shared base layer), by id.
export const styleIds = (templates: Map<string, Template>) =>
  [...templates.values()].filter(t => isStyle(t) && t.name !== 'style/base').map(t => t.name.slice('style/'.length)).sort();
// ---------- kits
// A kit (category "kit", name kit/<id>, e.g. kit/pos) is a whole-app plan, not a page: which pages and templates, which
// style for which business, the data, the API and the rules. It never appears in the page catalog; when a project's
// brief matches its Match words, the Manager gets it for the blueprint and the Backend gets it for the server.
export const isKit = (t: Template) => t.category === 'kit' || t.name.startsWith('kit/');
export const isServerTemplate = (t: Template) => t.category === 'server' || t.name.startsWith('server/');
export const isLibrary = (t: Template) => t.category === 'library' || t.name.startsWith('lib/');
export function kitFor(text: string, templates: Map<string, Template>): Template | undefined {
  const hay = ` ${text.toLowerCase().replace(/[^a-z0-9%-]+/g, ' ')} `;
  let best: Template | undefined, score = 0;
  for (const t of templates.values()) {
    if (!isKit(t)) continue;
    const words = t.match.split(',').map(w => w.trim().toLowerCase().replace(/[^a-z0-9%-]+/g, ' ')).filter(Boolean);
    const hits = words.filter(w => hay.includes(` ${w} `)).length;
    if (hits > score) { best = t; score = hits; }
  }
  return best;
}
// One "## Title" section of a kit's plan (for example its Blocks), or undefined.
export function kitSection(kit: Template, title: string): string | undefined {
  const at = kit.notes.indexOf(`## ${title}\n`);
  if (at < 0) return undefined;
  const body = kit.notes.slice(at + title.length + 4);
  const end = body.indexOf('\n## ');
  return (end < 0 ? body : body.slice(0, end)).trim() || undefined;
}
// What an agent reads from a kit: when to use it, its rules and the plan sections, kept within a budget.
export const kitGuide = (kit: Template, budget = 9000) =>
  `${kit.name} — ${kit.useWhen}\n\n## Rules\n${kit.rules}\n\n${kit.notes}`.slice(0, budget);

export const styleLines = (templates: Map<string, Template>) =>
  styleIds(templates).map(id => `${id} — ${(templates.get(`style/${id}`)?.useWhen || '').replace(/\s+/g, ' ').slice(0, 150)}`);
// The style a blueprint names, with the base layer it builds on (both undefined when the project has no style).
export function styleFor(style: string | undefined, templates: Map<string, Template>) {
  const look = style ? templates.get(`style/${style}`) : undefined;
  return look ? {style: look, base: templates.get('style/base')} : {style: undefined, base: undefined};
}

// css/templates.css: the chosen style's fonts, the base layer, the style, then any CSS older page templates still carry.
export function templatesCss(templates: Template[], look?: {style?: Template; base?: Template; remix?: number}): string {
  // The project's remix (lib/factory/remix.ts) goes right after the style: its own accent, fonts and corners, contrast-checked.
  const id = look?.style ? look.style.name.slice('style/'.length) : '';
  const mix = look?.style && look.remix ? remixCss(remixFor(look.remix, id, look.style.css), look.style.css) : {css: '', fontHref: '', note: ''};
  const blocks = [look?.style && look.base ? look.base.css : '', look?.style?.css || '', mix.css, ...templates.map(t => t.css)].filter(Boolean);
  if (!blocks.length) return '';
  const font = look?.style?.head ? /href=["']([^"']+)["']/.exec(look.style.head)?.[1] : '';
  const which = look?.style ? ` Style: ${id}${mix.note ? ` (remix ${look.remix}: ${mix.note})` : ''}.` : '';
  const imports = [font, mix.fontHref].filter(Boolean).map(href => `@import url("${href}");\n`).join('');
  return `${imports}/* Generated by SNOW from the design system.${which} Do not edit by hand: it is rewritten when the files are connected. */\n${mergeCss(blocks)}\n`;
}

// A project whose style matches the one this user saw last gets the fitting alternative they have seen least recently,
// so the same person does not keep getting the same look. (A style the brief names itself is never swapped.)
const STYLE_ALTERNATIVES: Record<string, string[]> = {
  bold: ['vivid', 'studio'], soft: ['studio', 'vivid'], night: ['professional', 'studio'],
  professional: ['studio', 'night'], studio: ['professional', 'soft'], vivid: ['bold', 'soft'],
};
export function freshStyle(chosen: string, recent: string[], brief = ''): string {
  if (!recent.length || recent[0] !== chosen || new RegExp(`\\b${chosen}\\b`, 'i').test(brief)) return chosen;
  const options = [chosen, ...(STYLE_ALTERNATIVES[chosen] || [])];
  const age = (s: string) => { const i = recent.indexOf(s); return i < 0 ? Infinity : i; };
  return options.reduce((best, s) => age(s) > age(best) ? s : best, chosen);
}

// ---------- what the Manager and the build agents see ----------
// One line per template for the Manager's blueprint prompt (names, when to use, variants), kept short on purpose.
export function catalogLines(templates: Template[]): string[] {
  return templates.filter(t => !isStyle(t) && !isKit(t) && !isServerTemplate(t) && !isLibrary(t)).sort((a, b) => a.name.localeCompare(b.name)).map(t => {
    const variants = t.variants.map(v => v.name.toLowerCase().replace(/\s+/g, '-')).slice(0, 4);
    return `${t.name} — ${t.useWhen.replace(/\s+/g, ' ').slice(0, 130)}${variants.length ? ` [variants: ${variants.join(', ')}]` : ''}`;
  });
}

// A model may name a template that does not exist (or a variant it does not have). Before blueprint.json is saved,
// unknown names are dropped and unknown variants fall back to the default, so every later step can trust the file.
// The pages a kit's Plan names ("`cashier.html` → `pos/cashier` ... only when the shop sells on credit"), for this brief.
// A page whose line says "only when" is kept only when the brief asks for it (credit: utang or credit, and not "no credit").
export function kitPages(kit: Template, brief: string): {file: string; template: string}[] {
  const plan = kitSection(kit, 'Plan') || '';
  const out: {file: string; template: string}[] = [];
  for (const line of plan.split('\n')) {
    const m = /`([\w-]+\.html)`\s*→\s*`([a-z][\w-]*\/[\w-]+)`/.exec(line);
    if (!m) continue;
    if (/only when/i.test(line)) {
      const word = /credit|utang/i.test(line) ? 'credit|utang' : '';
      if (!word || !new RegExp(`\\b(${word})\\b`, 'i').test(brief) || new RegExp(`\\bno (${word})\\b|\\bwithout (${word})\\b`, 'i').test(brief)) continue;
    }
    out.push({file: m[1], template: m[2]});
  }
  return out;
}
// The endpoints in a kit's API section ("`POST /api/sales` takes ..."), without query strings.
export function kitApi(kit: Template): {method: string; path: string}[] {
  const seen = new Set<string>(), out: {method: string; path: string}[] = [];
  for (const m of (kitSection(kit, 'API') || '').matchAll(/`(GET|POST|PUT|PATCH|DELETE)\s+(\/api\/[^`\s?]+)/g)) {
    const key = `${m[1]} ${m[2]}`;
    if (!seen.has(key)) { seen.add(key); out.push({method: m[1], path: m[2]}); }
  }
  return out;
}
function changeForKit(data: any, kit: Template, brief: string, known: Map<string, Template>): boolean {
  let changed = false;
  const pages = kitPages(kit, brief).filter(p => known.has(p.template));
  for (const want of pages) {
    const page = data.pages.find((p: any) => p?.file === want.file);
    if (!page) { data.pages.push({file: want.file, title: want.file.replace(/\.html$/, '').replace(/^\w/, c => c.toUpperCase()), owner: 'Frontend', scripts: [], calls: [], template: want.template}); changed = true; continue; }
    if (typeof page.template !== 'string' || splitRef(page.template).name !== want.template) {
      // The template carries its own script, so scripts the model planned for an empty page are dropped with it.
      page.template = want.template; page.scripts = []; changed = true;
    }
  }
  // Every endpoint of the kit's server goes in, credit ones too: the server always has them and the cashier always asks
  // for the customer list (it only shows the Credit option when the shop sells on credit).
  if (kit.server) {
    if (!Array.isArray(data.api)) data.api = [];
    for (const e of kitApi(kit)) {
      if (!data.api.some((a: any) => a?.method === e.method && a?.path === e.path)) { data.api.push({method: e.method, path: e.path, owner: 'Backend'}); changed = true; }
    }
  }
  return changed;
}

export function cleanTemplateRefs(content: string, known: Map<string, Template>, opts: {recentStyles?: string[]; brief?: string; kit?: Template} = {}): string {
  try {
    const data = JSON.parse(content);
    if (!Array.isArray(data?.pages)) return content;
    let changed = false;
    // One style for the whole project. A missing or unknown style gets a random one, so projects keep looking different.
    const ids = styleIds(known);
    if (ids.length) {
      const asked = typeof data.style === 'string' ? data.style.trim().toLowerCase().replace(/^style\//, '') : '';
      const picked = ids.includes(asked) ? asked : ids[Math.floor(Math.random() * ids.length)];
      const style = freshStyle(picked, (opts.recentStyles || []).filter(s => ids.includes(s)), opts.brief || '');
      if (data.style !== style) { data.style = style; changed = true; }
      // And its own remix of that style (1 to 44; kept once set, so a project never changes look between builds).
      if (!Number.isInteger(data.remix) || data.remix < 0) { data.remix = 1 + Math.floor(Math.random() * 44); changed = true; }
    }
    // A kit's plan is not optional: a small model may drop its templates or its API (for example by deciding the app keeps
    // its data in the browser), which leaves SNOW nothing to build from. So the kit's pages, their templates and the API
    // of its ready-made server are put back here, whatever the model wrote.
    if (opts.kit && changeForKit(data, opts.kit, opts.brief || '', known)) changed = true;
    // Libraries: only shelf entries, by their exact name ("chart.js" or "chartjs" becomes "lib/chartjs"); others are dropped.
    if (Array.isArray(data.libraries)) {
      const flat = (s: string) => s.toLowerCase().replace(/^lib\//, '').replace(/@[^@/]*$/, '').replace(/[^a-z0-9]/g, '');
      const shelf = [...known.values()].filter(isLibrary);
      const libs = [...new Set(data.libraries.filter((x: unknown): x is string => typeof x === 'string')
        .map((x: string) => shelf.find(t => flat(t.name) === flat(x) || (t.pkg && flat(t.pkg) === flat(x)))?.name).filter(Boolean))];
      if (JSON.stringify(libs) !== JSON.stringify(data.libraries)) { data.libraries = libs; changed = true; }
    }
    for (const page of data.pages) {
      if (typeof page?.template !== 'string' || !page.template) continue;
      const {name, variant} = splitRef(page.template), t = known.get(name);
      if (!t || isStyle(t) || isKit(t) || isServerTemplate(t) || isLibrary(t)) { delete page.template; changed = true; }
      else if (variant && !t.variants.some(v => v.name.toLowerCase().replace(/\s+/g, '-') === variant || v.name.toLowerCase() === variant)) { page.template = name; changed = true; }
      else if (page.template !== (variant ? `${name}#${variant}` : name)) { page.template = variant ? `${name}#${variant}` : name; changed = true; }
    }
    return changed ? JSON.stringify(data, null, 2) : content;
  } catch { return content; }
}

export type Attached = {page: string; template: string; variant?: string; rules: string; change: string; html: string; variantText?: string; otherVariants: string[]; notes?: string};
type PageRef = {file: string; owner?: string; template?: string};

// The templates one build block should get: the pages it owns that name a template, not yet built first.
// Only rules, "change these" and the HTML go along; the CSS is written by SNOW and the Check list is used by code.
// maxPages caps how many templated pages one answer builds: a free model's answer cannot hold many full pages, so the
// rest are listed in `later` and the block runs again for them.
export function attachFor(pages: PageRef[], role: string, existing: Set<string>, descriptor: string, templates: Map<string, Template>, budget = 16000, maxPages = Infinity): {attached: Attached[]; omitted: string[]; later: string[]} {
  const fixing = /\b(Revision round|sent your work back|needs this from you)\b/i.test(descriptor);
  const mine = pages.filter(p => p.template && (fixing ? descriptor.includes(p.file) : (p.owner || 'Frontend').toLowerCase() === role.toLowerCase()))
    .sort((a, b) => Number(existing.has(a.file)) - Number(existing.has(b.file)));
  const attached: Attached[] = [], omitted: string[] = [], later: string[] = [];
  let used = 0;
  for (const page of mine) {
    const ref = splitRef(page.template!), t = templates.get(ref.name);
    if (!t) continue;
    const variant = ref.variant ? t.variants.find(v => v.name.toLowerCase().replace(/\s+/g, '-') === ref.variant || v.name.toLowerCase() === ref.variant) : undefined;
    const size = t.rules.length + t.change.length + t.html.length + (variant?.text.length || 0) + t.notes.length;
    if (attached.length >= maxPages) { if (!existing.has(page.file)) later.push(page.file); continue; }
    if (attached.length && used + size > budget) { omitted.push(`${page.file} (${t.name})`); continue; }
    used += size;
    attached.push({page: page.file, template: t.name, variant: variant?.name, rules: t.rules, change: t.change, html: t.html, variantText: variant?.text,
      otherVariants: t.variants.filter(v => v !== variant).map(v => v.name), notes: t.notes.trim() || undefined});
  }
  return {attached, omitted, later};
}
