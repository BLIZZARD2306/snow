// Placeholder work: a script that is only a comment ("// inventory page logic") or a page with nothing on it but a
// heading and a comment ("<!-- Product list, add/edit product, etc. -->"). A small model under pressure returns these
// and calls the job done, so SNOW refuses them as an answer and the free project check reports any that slip through.

type F = {path: string; content: string};

const SERVER = /^(server|api|backend|db)\//i;
// Code left after comments and whitespace are removed.
const codeOf = (js: string) => js.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1').replace(/\s+/g, '');

export function isStubScript(file: F) {
  if (!/\.m?js$/i.test(file.path) || SERVER.test(file.path)) return false;
  const code = codeOf(file.content);
  // A tiny real file (const API = '/api';) is fine; a comment with next to no code under it is a placeholder.
  return !code || (code.length < 40 && /\/\/|\/\*/.test(file.content));
}

// A page is empty when its body shows almost no text, has no form, table or list of its own, and none of its
// scripts (inline or local files) holds real code to fill it.
export function isStubPage(file: F, lookup: (path: string) => string | undefined) {
  if (!/\.html?$/i.test(file.path)) return false;
  // A page that only sends the visitor on (index.html → cashier.html) is small on purpose.
  if (/<meta[^>]+http-equiv=["']?refresh/i.test(file.content) || /location\.(replace|assign)\(|location\.href\s*=/.test(file.content)) return false;
  const body = /<body[^>]*>([\s\S]*)<\/body>/i.exec(file.content)?.[1] ?? file.content;
  const markup = body.replace(/<!--[\s\S]*?-->/g, '').replace(/<script\b[\s\S]*?<\/script>/gi, '');
  const text = markup.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  if (text.length >= 80 || /<(form|table|ul|ol|button|input|select|canvas|svg|img|section)\b/i.test(markup)) return false;
  const inline = [...body.matchAll(/<script\b(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)].map(m => codeOf(m[1]).length);
  const local = [...body.matchAll(/<script\b[^>]*\bsrc=["']([^"':]+)["']/gi)].filter(m => !/snow-nav\.js$/i.test(m[1])).map(m => codeOf(lookup(m[1].replace(/^\.\//, '')) || '').length);
  return ![...inline, ...local].some(n => n >= 200);
}

// Plain-language problems for the files in `files` (other project files only help resolve the scripts a page loads).
export function stubProblems(files: F[], others: F[] = []): {file: string; problem: string}[] {
  const all = new Map([...others, ...files].map(f => [f.path, f.content]));
  const out: {file: string; problem: string}[] = [];
  for (const f of files) {
    if (isStubScript(f)) out.push({file: f.path, problem: 'is a placeholder with no code (only a comment)'});
    else if (isStubPage(f, p => all.get(p))) out.push({file: f.path, problem: 'is an empty page: a heading and a placeholder, nothing a user can see or use'});
  }
  return out;
}
