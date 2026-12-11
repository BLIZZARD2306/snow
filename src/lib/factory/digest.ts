// A compact digest of a file, for jobs that need a file's structure and not its full text (the blueprint).
// Keeps the lines that say what a file does at the seams: titles, scripts, links, forms, API calls and routes.
// This keeps the request small enough for the free models, which time out or refuse big inputs.

const lines = (content: string, test: RegExp, max: number) => {
  const out: string[] = [];
  let size = 0;
  for (const raw of content.split(/\r?\n/)) {
    const line = raw.trim().slice(0, 200);
    if (!line || !test.test(line)) continue;
    if (size + line.length > max) break;
    out.push(line); size += line.length + 1;
  }
  return out.join('\n');
};

export function digest(path: string, content: string): string | null {
  if (/\.html?$/i.test(path)) return lines(content, /<title|<script|<form|<a\s|<link|<nav|<header|id=["'][\w-]+["']|fetch\(|action=/i, 1600);
  if (/\.sql$/i.test(path)) return content.slice(0, 900);
  if (/\.m?js$/i.test(path)) {
    const server = /^(server|api|backend|routes)\//i.test(path) || /\b(express|require\(['"]http['"])/.test(content);
    return lines(content, server ? /\b(app|router|server)\.(get|post|put|patch|delete|use|listen)\(|CREATE TABLE|req\.(body|params|query)/i : /fetch\(|method\s*:|addEventListener|getElementById|localStorage|location\./i, 1600);
  }
  if (/\.json$/i.test(path) && path !== 'blueprint.json') return content.slice(0, 500);
  return null; // styles, docs and config add nothing to a blueprint
}
