// Small, exact edits an agent sends instead of retyping a whole file:
//   edits: [{path: "cashier.html", find: "<b>Credit</b>", replace: ""}]
// Each find must appear exactly once in the file as it stands (after earlier edits in the same answer), so an edit can
// never land in the wrong place. Edits that do not apply are reported back instead of guessed.

export type Edit = {path: string; find: string; replace: string};
const SAFE_PATH = /^(?!.*\.\.)[A-Za-z0-9_][A-Za-z0-9._-]*(\/[A-Za-z0-9_][A-Za-z0-9._-]*)*$/;

export function cleanEdits(value: unknown): Edit[] {
  if (!Array.isArray(value)) return [];
  const out: Edit[] = [];
  for (const item of value.slice(0, 80)) {
    const e = item as Partial<Edit>;
    const path = String(e?.path || '').trim().replace(/^\.?\//, '');
    if (!SAFE_PATH.test(path) || typeof e.find !== 'string' || typeof e.replace !== 'string') continue;
    if (!e.find || e.find.length > 20000 || e.replace.length > 60000) continue;
    out.push({path, find: e.find, replace: e.replace});
  }
  return out;
}

export function applyEdits(value: unknown, read: (path: string) => string | undefined): {files: {path: string; content: string}[]; failed: string[]} {
  const current = new Map<string, string>();
  const failed: string[] = [];
  for (const edit of cleanEdits(value)) {
    const text = current.get(edit.path) ?? read(edit.path);
    if (text === undefined) { failed.push(`${edit.path}: the file does not exist`); continue; }
    const first = text.indexOf(edit.find);
    if (first < 0) { failed.push(`${edit.path}: could not find "${edit.find.slice(0, 60)}"`); continue; }
    if (text.indexOf(edit.find, first + 1) >= 0) { failed.push(`${edit.path}: "${edit.find.slice(0, 60)}" appears more than once; include more surrounding text`); continue; }
    current.set(edit.path, text.slice(0, first) + edit.replace + text.slice(first + edit.find.length));
  }
  return {files: [...current].map(([path, content]) => ({path, content})), failed};
}
