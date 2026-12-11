// What a project needs before it can run on the user's computer: the libraries its package.json and requirements.txt
// list, the programs that install them (Node.js, Python), and how to start it. Free and deterministic (no model), so the
// "Install everything & run" button always shows exactly what the local connector will install.

export type SetupFile = {path: string; content: string};
export type Library = {name: string; version: string; manager: 'npm' | 'pip'; dir: string};
export type SetupPlan = {
  runtimes: ('node' | 'python')[];
  installs: {manager: 'npm' | 'pip'; dir: string}[];
  libraries: Library[];
  // Libraries that are not plain registry packages (git, URLs, local paths). They are never installed.
  refused: {name: string; spec: string; dir: string}[];
  run?: {manager: 'npm' | 'pip'; dir: string; entry: string};
};

const dirOf = (path: string) => path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
// npm names: optional @scope/, lowercase letters, digits, - . _ ~
const NPM_NAME = /^(@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/;
// A registry version range ("^4.18.2", "~1.0", "latest", "*", ">=2 <3"), not "git+...", "http...", "file:..", "user/repo".
const NPM_RANGE = /^(latest|next|\*|x|[\^~<>=]*\s*v?\d[\w.+-]*(\s*(\|\||-|[<>=]+)?\s*v?\d[\w.+-]*)*)$/i;
const PIP_LINE = /^([A-Za-z0-9][A-Za-z0-9._-]*)(\[[A-Za-z0-9,._-]+\])?\s*((?:[<>=!~]=?|===)\s*[\w.*+-]+(\s*,\s*(?:[<>=!~]=?|===)\s*[\w.*+-]+)*)?\s*(;.*)?$/;

export function setupPlan(files: SetupFile[]): SetupPlan {
  const plan: SetupPlan = {runtimes: [], installs: [], libraries: [], refused: []};
  const has = (path: string) => files.some(f => f.path === path);
  for (const file of files) {
    if (/(^|\/)node_modules\//.test(file.path)) continue;
    if (/(^|\/)package\.json$/.test(file.path)) {
      let pkg: any;
      try { pkg = JSON.parse(file.content); } catch { continue; }
      const dir = dirOf(file.path);
      const deps = {...(pkg?.dependencies || {}), ...(pkg?.devDependencies || {})} as Record<string, unknown>;
      for (const [name, raw] of Object.entries(deps)) {
        const spec = String(raw ?? '').trim();
        if (NPM_NAME.test(name) && NPM_RANGE.test(spec)) plan.libraries.push({name, version: spec, manager: 'npm', dir});
        else plan.refused.push({name, spec, dir});
      }
      plan.installs.push({manager: 'npm', dir});
      const entry = typeof pkg?.scripts?.start === 'string' ? 'npm start' : typeof pkg?.main === 'string' && has((dir ? dir + '/' : '') + pkg.main) ? pkg.main : '';
      if (entry && !plan.run) plan.run = {manager: 'npm', dir, entry};
    }
    if (/(^|\/)requirements\.txt$/.test(file.path)) {
      const dir = dirOf(file.path);
      for (const line of file.content.split(/\r?\n/).map(l => l.replace(/\s+#.*$/, '').trim()).filter(l => l && !l.startsWith('#'))) {
        const m = PIP_LINE.exec(line);
        if (m) plan.libraries.push({name: m[1], version: (m[3] || '').replace(/\s+/g, ''), manager: 'pip', dir});
        else plan.refused.push({name: line.split(/[\s=<>@]/)[0] || line, spec: line, dir});
      }
      plan.installs.push({manager: 'pip', dir});
      const entry = ['app.py', 'main.py', 'server.py', 'manage.py'].map(n => (dir ? dir + '/' : '') + n).find(has);
      if (entry && !plan.run) plan.run = {manager: 'pip', dir, entry: entry.slice(dir ? dir.length + 1 : 0)};
    }
  }
  if (plan.installs.some(i => i.manager === 'npm')) plan.runtimes.push('node');
  if (plan.installs.some(i => i.manager === 'pip') || files.some(f => /\.py$/.test(f.path))) plan.runtimes.push('python');
  return plan;
}

// Folder name for the project on the user's computer.
export const setupSlug = (title: string) => title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'project';
