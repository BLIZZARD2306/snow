import {splitRef, type Template} from './templates';
import {layoutOf} from './template-pages';

// brand.json: the design decisions that make one project's app its own, made by the Builder in its Design phase.
// Every decision is a choice from a fixed list (never free CSS), so SNOW can check it and draw it the same way in all
// six styles (design-system base/80-brand.css). A missing or unknown choice is filled with the option this person
// has seen least recently, so two projects in a row do not come out alike.

export const BRAND_CHOICES = {
  nav: ['top', 'side', 'bottom'],
  density: ['airy', 'cozy', 'compact'],
  cards: ['flat', 'outlined', 'raised'],
  header: ['plain', 'tinted', 'solid'],
  shape: ['circle', 'square', 'squircle', 'hexagon', 'badge', 'outline'],
} as const;
// Icons a product category can have (the same set the POS pages carry).
export const CATEGORY_ICONS = ['cup-soda', 'coffee', 'cookie', 'soup', 'croissant', 'glass-water', 'beer', 'candy', 'ice-cream-cone', 'wheat', 'cylinder', 'drumstick', 'egg', 'apple', 'carrot', 'spray-can', 'scissors', 'sparkles', 'pill', 'wrench', 'smartphone', 'pencil', 'pizza', 'utensils', 'cake-slice', 'milk', 'sandwich', 'shirt', 'package'];

export type Brand = {
  nav: string; density: string; cards: string; header: string;
  logo: {shape: string; text: string};
  layouts: Record<string, string>; // page file → layout variant of its template ("inventory.html": "cards")
  categories: Record<string, string>; // lower-case category → icon
  why?: string;
};
type PageRef = {file: string; template?: string};
export const BRAND_PATH = 'brand.json', BRAND_SCRIPT = 'js/snow-brand.js';

export const initials = (name: string) => {
  const words = name.replace(/\b(pos|point of sale|app|system|store|shop)\b/gi, ' ').split(/[^A-Za-z0-9]+/).filter(Boolean);
  return ((words.length > 1 ? words[0][0] + words[1][0] : (words[0] || 'S').slice(0, 2)) || 'S').toUpperCase();
};

// The layout variants a page's template offers ("" is the template's own layout).
export function layoutOptions(page: PageRef, templates: Map<string, Template>): string[] {
  if (!page.template) return [];
  const t = templates.get(splitRef(page.template).name);
  if (!t) return [];
  const layouts = t.variants.map(v => v.name.toLowerCase().replace(/\s+/g, '-')).filter(v => layoutOf(t, v));
  return layouts.length ? ['', ...layouts] : [];
}

// The value this person saw least recently (never, or longest ago), first in list order on a tie.
function freshest<T extends string>(options: readonly T[], recent: T[]): T {
  const age = (o: T) => { const i = recent.indexOf(o); return i < 0 ? Infinity : i; };
  return options.reduce((best, o) => age(o) > age(best) ? o : best, options[0]);
}

// Turn whatever the Builder returned into a valid brand. `recent` is this person's earlier brands, newest first.
export function cleanBrand(raw: unknown, ctx: {title: string; pages: PageRef[]; templates: Map<string, Template>; recent?: Brand[]}): Brand {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>;
  const recent = ctx.recent || [];
  const pick = <K extends 'nav' | 'density' | 'cards' | 'header'>(key: K) => {
    const options = BRAND_CHOICES[key] as readonly string[];
    const asked = String(r[key] || '').toLowerCase();
    return options.includes(asked) ? asked : freshest(options, recent.map(b => b[key]));
  };
  const brand: Brand = {
    nav: pick('nav'), density: pick('density'), cards: pick('cards'), header: pick('header'),
    logo: {
      shape: (BRAND_CHOICES.shape as readonly string[]).includes(String(r.logo?.shape || '').toLowerCase()) ? String(r.logo.shape).toLowerCase() : freshest(BRAND_CHOICES.shape, recent.map(b => b.logo?.shape)),
      text: (String(r.logo?.text || '').replace(/[^\p{L}\p{N}&]/gu, '').slice(0, 3) || initials(ctx.title)).toUpperCase(),
    },
    layouts: {}, categories: {}, why: typeof r.why === 'string' ? r.why.slice(0, 300) : undefined,
  };
  for (const page of ctx.pages) {
    const options = layoutOptions(page, ctx.templates);
    if (!options.length) continue;
    // The Builder's choice; else a layout the blueprint already names (the kit's advice, e.g. ledger for a sari-sari
    // store); else the one this person has seen least recently.
    const asked = String(r.layouts?.[page.file] ?? '').toLowerCase().replace(/^default$/, '');
    const planned = page.template ? splitRef(page.template).variant : '';
    brand.layouts[page.file] = options.includes(asked) && (asked || r.layouts?.[page.file] !== undefined) ? asked
      : planned && options.includes(planned) ? planned : freshest(options, recent.map(b => b.layouts?.[page.file] ?? ''));
  }
  for (const [cat, icon] of Object.entries((r.categories && typeof r.categories === 'object' ? r.categories : {}) as Record<string, unknown>).slice(0, 40))
    if (CATEGORY_ICONS.includes(String(icon))) brand.categories[cat.trim().toLowerCase().slice(0, 60)] = String(icon);
  // The same look as last time is no fresh design: when every choice repeats the newest project, two of them change.
  const last = recent[0];
  if (last && (['nav', 'density', 'cards', 'header'] as const).every(k => brand[k] === last[k])) {
    brand.cards = freshest(BRAND_CHOICES.cards.filter(c => c !== last.cards), recent.map(b => b.cards));
    brand.nav = freshest(BRAND_CHOICES.nav.filter(c => c !== last.nav), recent.map(b => b.nav));
  }
  return brand;
}

export const brandScript = (brand: Brand) =>
  `// The project's look (generated by SNOW from brand.json): the header's logo mark and an icon per product category.\nwindow.SNOW_BRAND = ${JSON.stringify({logo: brand.logo, categories: brand.categories})};\n`;

// Puts the brand on one page: the choices as attributes on <html>, the brand script before the page's own scripts,
// and the page's layout on <main>. Running it again gives the same page.
export function applyBrand(html: string, brand: Brand, file: string, scriptHref: string): string {
  let out = html;
  const attrs = {'data-nav': brand.nav, 'data-density': brand.density, 'data-cards': brand.cards, 'data-header': brand.header};
  out = out.replace(/<html\b([^>]*)>/i, (_m, rest: string) => {
    let a = rest.replace(/\s+data-(nav|density|cards|header)="[^"]*"/gi, '');
    for (const [k, v] of Object.entries(attrs)) a += ` ${k}="${v}"`;
    return `<html${a}>`;
  });
  if (!new RegExp(`<script[^>]+src=["']${scriptHref.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["']`, 'i').test(out)) {
    const headEnd = /<\/head>/i.exec(out);
    if (headEnd) {
      const first = /<script\b/i.exec(out.slice(0, headEnd.index));
      const tag = `<script src="${scriptHref}"></script>`;
      out = first ? out.slice(0, first.index) + tag + '\n  ' + out.slice(first.index) : out.slice(0, headEnd.index) + `  ${tag}\n` + out.slice(headEnd.index);
    }
  }
  if (file in brand.layouts) {
    // The page's own <main>, inside <body> (a script in <head> may mention "<main" in a string).
    const layout = brand.layouts[file], body = /<body\b[^>]*>/i.exec(out), at = body ? body.index + body[0].length : 0;
    out = out.slice(0, at) + out.slice(at).replace(/<main\b([^>]*)>/i, (_m, rest: string) => {
      const a = rest.replace(/\s+data-layout="[^"]*"/i, '');
      return layout ? `<main${a} data-layout="${layout}">` : `<main${a}>`;
    });
  }
  return out;
}
