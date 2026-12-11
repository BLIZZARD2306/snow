// Turn a set of web files into one self-contained page for a sandboxed preview:
// linked stylesheets and scripts that exist in the set are inlined.
// Used by project Deliverables and the chat Files panel.

import {PREVIEW_NAV_SCRIPT} from './preview-nav';
import {previewDbScript, seedDb, type PreviewDb} from './preview-db';

export type PreviewFile = {path: string; content: string};

// `db` is the preview's demo database (lib/preview/preview-db.ts), kept by the caller so it carries over from page to page.
export function buildPreview(files: PreviewFile[], entryPath?: string, db?: PreviewDb | null): string | null {
  const byPath = new Map(files.map(f => [f.path, f.content]));
  const entry = (entryPath && files.find(f => f.path === entryPath && f.path.endsWith('.html')))
    || files.find(f => f.path === 'index.html') || files.find(f => /(^|\/)index\.html$/.test(f.path)) || files.find(f => f.path.endsWith('.html'));
  if (!entry) return null;
  const dir = entry.path.includes('/') ? entry.path.slice(0, entry.path.lastIndexOf('/') + 1) : '';
  const resolve = (ref: string) => {
    const out: string[] = [];
    for (const part of (dir + ref.replace(/^\.\//, '')).split('/')) { if (part === '..') out.pop(); else if (part && part !== '.') out.push(part); }
    return out.join('/');
  };
  const safe = (s: string) => s.replace(/<\/(script|style)/gi, '<\\/$1');
  const html = entry.content
    .replace(/<link\b[^>]*href=["']([^"']+\.css)["'][^>]*>/gi, (tag, href: string) => byPath.has(resolve(href)) ? `<style>/* ${href} */\n${safe(byPath.get(resolve(href))!)}</style>` : tag)
    .replace(/<script\b([^>]*)src=["']([^"']+\.m?js)["']([^>]*)><\/script>/gi, (tag, before: string, src: string, after: string) => byPath.has(resolve(src)) ? `<script${before}${after}>/* ${src} */\n${safe(byPath.get(resolve(src))!)}</script>` : tag);
  const withNav = /<\/body>/i.test(html) ? html.replace(/<\/body>/i, () => PREVIEW_NAV_SCRIPT + '</body>') : html + PREVIEW_NAV_SCRIPT;
  // The preview has no server. When the project carries its data (server/seed.json), a demo server in the browser
  // answers the pages' API calls (lib/preview/preview-db.ts), with one state for every page of the preview.
  const seed = byPath.get('server/seed.json');
  const state = db ?? (seed ? seedDb(seed) : null);
  const shim = state ? previewDbScript(state) : '';
  return shim ? withNav.replace(/<head[^>]*>/i, m => m + shim) : withNav;
}
