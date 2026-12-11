import {splitRef, type Template} from './templates';

// Pages SNOW writes itself from the design templates, so no model has to retype them.
// Once the blueprint names a template for a page, SNOW writes that page straight from the RAG note: the template's
// HTML in a plain document shell (the assembler then links the shared styles and the navigation, as for any page),
// with the facts the user gave (store name, address) filled into the placeholders. A build agent then only sends
// small edits for what the project changes (see lib/factory/edits.ts), or nothing at all when the page already fits.

export const PREBUILT_ID = 'snow-template'; // instance_id of files SNOW wrote from a template
type PageRef = {file: string; title?: string; owner?: string; template?: string};
export type Facts = {store?: string; address?: string};

const esc = (s: string) => s.replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]!));

// "Store name: Maria's Bakery" style lines in the brief (the planner writes the user's answers there).
export function factsFrom(brief: string, title: string): Facts {
  const pick = (re: RegExp) => { const v = re.exec(brief)?.[1]?.trim().replace(/[.;]+$/, '').slice(0, 80); return v && !/^(left empty|you decide|none|n\/a|-)$/i.test(v) ? v : undefined; };
  return {
    store: pick(/(?:store|shop|business|brand|restaurant|cafe|café)\s*name\s*[:=-]\s*([^\n]+)/i) || title.replace(/\s+(POS|point of sale|app|system)$/i, '').trim() || undefined,
    address: pick(/(?:store\s*)?address\s*[:=-]\s*([^\n]+)/i),
  };
}

export function fillPlaceholders(html: string, facts: Facts) {
  let out = html;
  if (facts.store) out = out.replace(/\[STORE NAME\]/g, esc(facts.store));
  if (facts.address) out = out.replace(/\[STORE ADDRESS\]/g, esc(facts.address));
  return out;
}

// A layout variant ("## Variant: ledger" whose text starts "layout: ledger") is pure CSS: SNOW sets data-layout on the
// page's <main>, so the page stays plug and play. Other variants are instructions an agent applies with edits.
export function layoutOf(t: Template, variant: string): string | undefined {
  const v = t.variants.find(x => x.name.toLowerCase().replace(/\s+/g, '-') === variant || x.name.toLowerCase() === variant);
  return v ? /^\s*layout:\s*([\w-]+)/i.exec(v.text)?.[1]?.toLowerCase() : undefined;
}
export function variantNeedsAgent(ref: string | undefined, templates: Map<string, Template>) {
  if (!ref || !ref.includes('#')) return false;
  const {name, variant} = splitRef(ref), t = templates.get(name);
  return !t || !layoutOf(t, variant);
}

export function templatePage(page: PageRef, t: Template, appName: string, facts: Facts) {
  const layout = page.template ? layoutOf(t, splitRef(page.template).variant) : undefined;
  const body = fillPlaceholders(t.html.replace(/^```html\s*\n?|```\s*$/g, '').trim(), facts);
  const title = page.title || page.file.replace(/\.html?$/i, '').replace(/[-_]+/g, ' ').replace(/^\w/, c => c.toUpperCase());
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${esc(title)} · ${esc(facts.store || appName)}</title>
</head>
<body>
${layout ? body.replace(/<main\b/, `<main data-layout="${layout}"`) : body}
</body>
</html>
`;
}

// The templated pages the blueprint promises that do not exist yet.
export function missingTemplatePages(pages: PageRef[], exists: (file: string) => boolean, templates: Map<string, Template>, appName: string, facts: Facts) {
  const out: {file: string; owner: string; content: string; template: string; seed?: boolean}[] = [];
  for (const page of pages) {
    if (!page.template || exists(page.file)) continue;
    const t = templates.get(splitRef(page.template).name);
    if (!t?.html) continue;
    out.push({file: page.file, owner: page.owner || 'Frontend', content: templatePage(page, t, appName, facts), template: t.name});
  }
  return out;
}

// The API paths a page calls with a literal string ("/api/sales", or "/api/customers/" before an id).
export function pageCalls(html: string): string[] {
  const calls = new Set<string>();
  for (const m of html.matchAll(/fetch\(\s*['"`](\/api\/[^'"`?$]*)/g)) calls.add(m[1]);
  return [...calls];
}

// Calls that no blueprint endpoint covers. A call ending in "/" is a prefix (an id follows).
export function unmatchedCalls(html: string, apiPaths: string[]): string[] {
  const shapes = apiPaths.map(p => p.split('?')[0].replace(/:[A-Za-z_]+/g, '*'));
  const fits = (call: string) => shapes.some(s => call.endsWith('/')
    ? s.startsWith(call) || s.replace(/\*.*/, '') === call
    : s === call || new RegExp(`^${s.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]+')}$`).test(call));
  return pageCalls(html).filter(c => !fits(c));
}

// Calls a template makes that the page survives without (fire-and-forget extras such as "was this helpful?").
// A missing endpoint for one of these is no reason to call a model.
// (The cashier's customer list feeds only the Credit option and falls back to an empty list without it.)
export const OPTIONAL_CALLS: Record<string, string[]> = {'content/help-center': ['/api/help/feedback'], 'pos/cashier': ['/api/customers']};
export const requiredUnmatched = (template: string, html: string, apiPaths: string[]) =>
  unmatchedCalls(html, apiPaths).filter(call => !(OPTIONAL_CALLS[template] || []).includes(call));

// Changes SNOW makes itself on a page it wrote, from the user's answers in the brief, so no model is needed for them:
// a payment option the shop does not take is removed, and the e-wallet button names the wallets the shop accepts.
const WALLETS = ['GCash', 'Maya', 'PayMaya', 'GrabPay', 'ShopeePay', 'Coins.ph'];
export function autoChanges(template: string, html: string, brief: string): {html: string; done: string[]} {
  let out = html;
  const done: string[] = [];
  // The store's facts: filled in when the brief gives them; an address the user left empty is taken off the page
  // rather than printed as "[STORE ADDRESS]" on every receipt.
  const facts = factsFrom(brief, '');
  const filled = fillPlaceholders(out, facts);
  if (filled !== out) { out = filled; done.push('filled in the store details'); }
  if (!facts.address && out.includes('[STORE ADDRESS]')) {
    out = out.replace(/<(\w+)\b[^>]*>\s*\[STORE ADDRESS\]\s*<\/\1>/g, '').replace(/\[STORE ADDRESS\]/g, '');
    done.push('left the address off (none given)');
  }
  if (template === 'pos/cashier') {
    const drop = (method: string, why: string) => {
      const re = new RegExp(`[ \\t]*<button\\b[^>]*data-method="${method}"[^>]*>[\\s\\S]*?<\\/button>[ \\t]*\\r?\\n?`);
      if (re.test(out)) { out = out.replace(re, ''); done.push(why); }
    };
    if (/\b(no credit|without credit|no utang|cash only)\b/i.test(brief)) drop('credit', 'removed the Credit payment option');
    if (/\b(cash only|no e-?wallet|no gcash)\b/i.test(brief)) drop('wallet', 'removed the E-wallet payment option');
    const payments = /^payments?\s*:\s*(.+)$/im.exec(brief)?.[1] || '';
    const wallets = WALLETS.filter(w => new RegExp(`\\b${w.replace('.', '\\.')}\\b`, 'i').test(payments));
    if (wallets.length) {
      const re = /(<button\b[^>]*data-method="wallet"[^>]*>[\s\S]*?<small>)([^<]*)(<\/small>)/;
      const m = re.exec(out);
      if (m && m[2] !== wallets.join(' · ')) { out = out.replace(re, `$1${wallets.join(' · ')}$3`); done.push(`the e-wallet button lists ${wallets.join(' and ')}`); }
    }
  }
  return {html: out, done};
}

// A template page can link to pages this app does not have (the help page's "Contact us", a "Home" link). SNOW points
// home links at the app's first page and turns other dead links into plain text, so no model is needed for them.
export function fixDeadLinks(html: string, exists: (file: string) => boolean, home: string): {html: string; done: string[]} {
  const done: string[] = [];
  const out = html.replace(/<a\b([^>]*?)\bhref=["']([\w./-]+\.html?)(#[^"']*)?["']([^>]*)>([\s\S]*?)<\/a>/gi, (tag, before: string, file: string, hash: string | undefined, after: string, text: string) => {
    const target = file.replace(/^\.\//, '');
    if (exists(target)) return tag;
    if (/^(index|home)\.html?$/i.test(target) && home && exists(home)) { done.push(`${target} → ${home}`); return `<a${before}href="${home}"${after}>${text}</a>`; }
    done.push(`${target} (no such page)`);
    return `<span${before.replace(/\s*class=/, ' class=')}${after}>${text}</span>`;
  });
  return {html: out, done};
}

// Choices in the brief that a SNOW-built page does not reflect yet, so an agent must still adjust it.
export function pendingChanges(template: string, html: string, brief: string): string[] {
  const out: string[] = [];
  if (template === 'pos/cashier') {
    if (/data-method="credit"/.test(html) && /\b(no credit|without credit|no utang|cash only)\b/i.test(brief)) out.push('remove the Credit payment option');
    if (/data-method="wallet"/.test(html) && /\b(cash only|no e-?wallet|no gcash)\b/i.test(brief)) out.push('remove the E-wallet payment option');
  }
  if (/\[STORE (NAME|ADDRESS)\]/.test(html) && /\b(store|shop)\s*(name|address)\s*[:=-]/i.test(brief)) out.push('fill the store name and address placeholders');
  return out;
}
