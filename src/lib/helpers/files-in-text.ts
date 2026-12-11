// Files that travel inside chat messages as fenced code blocks.
//   ```html index.html
//   <!DOCTYPE html>…
//   ```
// The server writes files this way; the chat renders each block as a file
// card instead of a wall of code (older messages work the same way).

export type TextFile = {name: string; lang: string; content: string};
export type Segment = {type: 'text'; text: string} | {type: 'file'; file: TextFile};

const EXT: Record<string, string> = {html: 'html', css: 'css', js: 'js', javascript: 'js', ts: 'ts', typescript: 'ts', tsx: 'tsx', jsx: 'jsx', json: 'json', py: 'py', python: 'py', md: 'md', markdown: 'md', sql: 'sql', sh: 'sh', bash: 'sh', yaml: 'yml', yml: 'yml', xml: 'xml', svg: 'svg', txt: 'txt'};
const DEFAULT_NAME: Record<string, string> = {html: 'index.html', css: 'styles.css', js: 'app.js', md: 'README.md', json: 'data.json', py: 'main.py', sql: 'schema.sql'};
// 3+ backticks, optional language and file name, closed by the same number of backticks.
const FENCE = /(`{3,})([\w+-]*)[ \t]*([^\n`]*)\n([\s\S]*?)\1/;
const SAFE_NAME =/^(?!.*\.\.)[A-Za-z0-9_][A-Za-z0-9._-]*(\/[A-Za-z0-9_][A-Za-z0-9._-]*)*$/;

export const langOf = (name: string) => { const ext = name.split('.').pop()?.toLowerCase() || ''; return Object.entries(EXT).find(([, e]) => e === ext)?.[0] || ext || 'txt'; };

function nameFor(lang: string, used: Set<string>, given?: string) {
  if (given && SAFE_NAME.test(given)) return given;
  const ext = EXT[lang.toLowerCase()] || 'txt';
  let name = DEFAULT_NAME[ext] || `file.${ext}`;
  for (let n = 2; used.has(name); n++) name = name.replace(/(\.[^.]+)?$/, `-${n}$1`);
  return name;
}

export function splitFiles(text: string): Segment[] {
  const segments: Segment[] = [];
  const used = new Set<string>();
  const fence = new RegExp(FENCE.source, 'g');
  let last = 0;
  for (let match = fence.exec(text); match; match = fence.exec(text)) {
    if (match.index > last) segments.push({type: 'text', text: text.slice(last, match.index)});
    const lang = match[2] || 'txt';
    const name = nameFor(lang, used, match[3].trim() || undefined);
    used.add(name);
    segments.push({type: 'file', file: {name, lang, content: match[4].replace(/\n$/, '')}});
    last = match.index + match[0].length;
  }
  if (last < text.length) segments.push({type: 'text', text: text.slice(last)});
  return segments;
}

// A question card (```snow-questions) is part of the chat, not a file the user made.
export const filesIn = (text: string) => splitFiles(text).flatMap(s => s.type === 'file' && s.file.lang !== 'snow-questions' ? [s.file] : []);

// Fence a file so it survives storage and history; picks a fence the content can't close.
export function fenceFile(file: {path: string; content: string}) {
  const ticks = file.content.includes('```') ? '````' : '```';
  return `${ticks}${langOf(file.path)} ${file.path}\n${file.content.replace(/\n?$/, '\n')}${ticks}`;
}

// Shrink file bodies when sending chat history back to a model, to save tokens.
export function compactFiles(text: string, keep = 4000) {
  return text.replace(new RegExp(FENCE.source, 'g'), (whole, ticks: string, lang: string, name: string, body: string) =>
    body.length <= keep ? whole : `${ticks}${lang} ${name}\n${body.slice(0, keep)}\n…(${body.length - keep} more characters, shown to the user as a file)\n${ticks}`);
}
