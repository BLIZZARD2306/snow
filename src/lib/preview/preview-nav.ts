// Pages in a sandboxed preview can't navigate (the frame has no origin). This small script, added to every
// previewed page, turns a click on a link to another local page into a message, and the parent shows that page.
export const PREVIEW_NAV_SCRIPT = `<script>document.addEventListener('click',function(e){var a=e.target&&e.target.closest?e.target.closest('a[href]'):null;if(!a)return;var h=a.getAttribute('href')||'';if(!h||/^(https?:|mailto:|tel:|#|javascript:)/i.test(h))return;e.preventDefault();parent.postMessage({snowPreviewGo:h},'*')});</script>`;

// Resolve a link found in the page at `from` to a file path in the project (ignoring ?query and #hash).
export function resolveLink(from: string, href: string): string {
  const clean = href.split(/[?#]/)[0];
  const base = from.includes('/') ? from.slice(0, from.lastIndexOf('/') + 1) : '';
  const out: string[] = [];
  for (const part of (clean.startsWith('/') ? clean.slice(1) : base + clean).split('/')) { if (part === '..') out.pop(); else if (part && part !== '.') out.push(part); }
  return out.join('/');
}
