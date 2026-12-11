// One-click setup for SNOW projects: saves a project's files into a folder on this computer, installs everything it
// needs (Node packages, Python and its packages), then starts it so the user can open the app.
// SNOW (the web page) only sends files and a project name. The commands are fixed here, every package is checked to be a
// plain registry package before anything is installed, and files are written only inside the projects folder.
import {spawn} from 'node:child_process';
import {randomBytes, randomUUID} from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

export const projectsDir = path.resolve(process.env.SNOW_PROJECTS_DIR || path.join(os.homedir(), 'SNOW Projects'));
const WIN = process.platform === 'win32';
const MAX_FILES = 500, MAX_BYTES = 5 * 1024 * 1024;
const SLUG = /^[a-z0-9][a-z0-9-]{0,59}$/;
// One folder or file name: dotfiles such as .env.example are fine, "." and ".." are not.
const SEGMENT = /^(?!\.\.?$)[A-Za-z0-9_.][A-Za-z0-9._ -]{0,99}$/;
// The same rules as src/lib/integrations/setup.ts: registry packages only, never git, URLs or local paths.
const NPM_NAME = /^(@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/;
const NPM_RANGE = /^(latest|next|\*|x|[\^~<>=]*\s*v?\d[\w.+-]*(\s*(\|\||-|[<>=]+)?\s*v?\d[\w.+-]*)*)$/i;
const PIP_LINE = /^([A-Za-z0-9][A-Za-z0-9._-]*)(\[[A-Za-z0-9,._-]+\])?\s*((?:[<>=!~]=?|===)\s*[\w.*+-]+(\s*,\s*(?:[<>=!~]=?|===)\s*[\w.*+-]+)*)?\s*(;.*)?$/;

const jobs = new Map();      // job id -> {status, steps, log, slug}
const running = new Map();   // slug -> {child, port, url}

const folderOf = (slug) => { if (!SLUG.test(String(slug || ''))) throw Error('Invalid project name'); return path.join(projectsDir, slug); };
function safePath(root, rel) {
  const parts = String(rel || '').split('/');
  if (!parts.length || parts.some(p => !SEGMENT.test(p) || p === '..' || p === '.')) throw Error(`Refused file path: ${rel}`);
  if (/^(node_modules|\.venv|\.git)$/i.test(parts[0]) || parts.includes('node_modules')) throw Error(`Refused file path: ${rel}`);
  const full = path.resolve(root, ...parts);
  if (!full.startsWith(root + path.sep)) throw Error(`Refused file path: ${rel}`);
  return full;
}

// npm is run as "node npm-cli.js" (the copy that ships with this Node), so no shell is ever involved. Only if that file
// is missing does it fall back to the npm command (a shell on Windows, with constant arguments).
const NPM_CLI = [path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js'),
  path.join(path.dirname(process.execPath), '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js')].find(f => fs.existsSync(f));
const npmCmd = (args) => NPM_CLI ? [process.execPath, [NPM_CLI, ...args], false] : ['npm', args, WIN];

// Runs one fixed command (no shell) and appends its output to the job log. Commands and arguments are built only from
// constants and checked paths, never from text SNOW sent.
function exec(job, label, [cmd, args, shell], cwd, timeoutMs = 10 * 60 * 1000) {
  const step = {label, status: 'running'};
  job.steps.push(step);
  job.log += `\n> ${label}\n`;
  return new Promise((resolve) => {
    const child = spawn(cmd, args, {cwd, shell, windowsHide: true, env: {...process.env, npm_config_update_notifier: 'false'}});
    const add = (chunk) => { job.log = (job.log + chunk).slice(-20000); };
    child.stdout.on('data', add); child.stderr.on('data', add);
    const timer = setTimeout(() => { add('\nTimed out.\n'); kill(child); }, timeoutMs);
    child.on('error', (e) => { clearTimeout(timer); add(`\n${e.message}\n`); step.status = 'failed'; resolve(false); });
    child.on('close', (code) => { clearTimeout(timer); step.status = code === 0 ? 'done' : 'failed'; resolve(code === 0); });
  });
}
function kill(child) {
  if (!child || child.exitCode !== null) return;
  if (WIN) spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {windowsHide: true}); else child.kill('SIGTERM');
}
const quietly = (cmd, args) => new Promise((resolve) => {
  const child = spawn(cmd, args, {shell: false, windowsHide: true});
  child.on('error', () => resolve(false)); child.on('close', (code) => resolve(code === 0));
});

// A Python that really runs (the Windows Store "python" stub only opens the Store), installed with winget if missing.
async function findPython(job) {
  const candidates = WIN
    ? [process.env.SNOW_PYTHON, 'py', 'python', ...['Python313', 'Python312', 'Python311'].map(v => path.join(os.homedir(), 'AppData', 'Local', 'Programs', 'Python', v, 'python.exe'))]
    : ['python3', 'python'];
  for (const c of candidates.filter(Boolean)) if (await quietly(c, ['-c', 'import venv, sys; sys.exit(0)'])) return c;
  if (!WIN) return null;
  await exec(job, 'Install Python (winget)', ['winget', ['install', '-e', '--id', 'Python.Python.3.12', '--silent', '--accept-package-agreements', '--accept-source-agreements'], false], projectsDir);
  for (const c of [path.join(os.homedir(), 'AppData', 'Local', 'Programs', 'Python', 'Python312', 'python.exe'), 'py']) if (await quietly(c, ['-c', 'import venv'])) return c;
  return null;
}

function checkPackageJson(file) {
  const pkg = JSON.parse(fs.readFileSync(file, 'utf8'));
  const deps = {...(pkg.dependencies || {}), ...(pkg.devDependencies || {})};
  const bad = Object.entries(deps).filter(([n, v]) => !NPM_NAME.test(n) || !NPM_RANGE.test(String(v).trim())).map(([n, v]) => `${n}@${v}`);
  if (bad.length) throw Error(`Not installed: ${bad.join(', ')} (only registry packages are installed automatically)`);
  return pkg;
}
function checkRequirements(file) {
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/).map(l => l.replace(/\s+#.*$/, '').trim()).filter(l => l && !l.startsWith('#'));
  const bad = lines.filter(l => !PIP_LINE.test(l));
  if (bad.length) throw Error(`Not installed: ${bad.join(', ')} (only registry packages are installed automatically)`);
}
// package.json / requirements.txt folders inside the project, skipping installed packages.
function manifests(root) {
  const found = [];
  const walk = (dir, depth) => {
    for (const e of fs.readdirSync(dir, {withFileTypes: true})) {
      if (e.isDirectory()) { if (depth < 3 && !/^(node_modules|\.venv|\.git|data)$/i.test(e.name)) walk(path.join(dir, e.name), depth + 1); }
      else if (e.name === 'package.json' || e.name === 'requirements.txt') found.push({kind: e.name === 'package.json' ? 'npm' : 'pip', dir, file: path.join(dir, e.name)});
    }
  };
  walk(root, 0);
  return found;
}

// Saves the files and starts installing. Returns a job id to poll with jobStatus().
export function startInstall(args) {
  const slug = String(args.slug || '');
  const root = folderOf(slug);
  const files = Array.isArray(args.files) ? args.files : [];
  if (!files.length || files.length > MAX_FILES) throw Error('No files, or too many files');
  const bytes = files.reduce((n, f) => n + String(f?.content ?? '').length, 0);
  if (bytes > MAX_BYTES) throw Error('Project is too large to install automatically');
  const targets = files.map(f => ({full: safePath(root, f.path), path: f.path, content: String(f.content ?? '')}));
  if ([...jobs.values()].some(j => j.slug === slug && j.status === 'running')) throw Error('This project is already installing');
  stop({slug});
  fs.mkdirSync(root, {recursive: true});
  for (const t of targets) {
    // The app's saved data (data/ folders) belongs to the user: an existing file there is never overwritten.
    if (/(^|\/)data\//.test(t.path) && fs.existsSync(t.full)) continue;
    fs.mkdirSync(path.dirname(t.full), {recursive: true});
    fs.writeFileSync(t.full, t.content, 'utf8');
  }
  const job = {id: randomUUID(), slug, status: 'running', steps: [{label: `Saved ${targets.length} files to ${root}`, status: 'done'}], log: '', folder: root};
  jobs.set(job.id, job);
  (async () => {
    try {
      const list = manifests(root);
      if (!list.length) job.log += '\nNothing to install: this project has no package.json or requirements.txt.\n';
      for (const m of list.filter(m => m.kind === 'npm')) {
        checkPackageJson(m.file);
        const where = path.relative(root, m.dir) || 'project root';
        if (!await exec(job, `Install Node packages (${where})`, npmCmd(['install', '--no-audit', '--no-fund', '--loglevel=error']), m.dir)) throw Error(`npm install failed in ${where}`);
      }
      const pip = list.filter(m => m.kind === 'pip');
      if (pip.length) {
        const python = await findPython(job);
        if (!python) throw Error('Python could not be installed. Install it from python.org, then press Install again.');
        for (const m of pip) {
          checkRequirements(m.file);
          const where = path.relative(root, m.dir) || 'project root';
          const venvPython = path.join(m.dir, '.venv', WIN ? 'Scripts' : 'bin', WIN ? 'python.exe' : 'python');
          if (!fs.existsSync(venvPython) && !await exec(job, `Create Python environment (${where})`, [python, ['-m', 'venv', '.venv'], false], m.dir)) throw Error('Could not create the Python environment');
          if (!await exec(job, `Install Python packages (${where})`, [venvPython, ['-m', 'pip', 'install', '--disable-pip-version-check', '-r', 'requirements.txt'], false], m.dir)) throw Error(`pip install failed in ${where}`);
        }
      }
      job.status = 'done';
    } catch (e) {
      job.status = 'failed'; job.error = e.message; job.log += `\n${e.message}\n`;
    }
  })();
  return {job: job.id, folder: root};
}

export function jobStatus(args) {
  const job = jobs.get(String(args.job || ''));
  if (!job) throw Error('Unknown install job');
  return {status: job.status, steps: job.steps, log: job.log.slice(-6000), error: job.error, folder: job.folder};
}

const freePort = (start) => new Promise((resolve, reject) => {
  const tryPort = (p) => {
    if (p > start + 200) return reject(Error('No free port found'));
    const s = net.createServer();
    s.once('error', () => tryPort(p + 1));
    s.once('listening', () => s.close(() => resolve(p)));
    s.listen(p, '127.0.0.1');
  };
  tryPort(start);
});
const answers = (port) => new Promise((resolve) => {
  const sock = net.connect(port, '127.0.0.1');
  sock.once('connect', () => { sock.destroy(); resolve(true); });
  sock.once('error', () => resolve(false));
});
// Settings for the app: values from .env.example, with empty secrets filled with random ones. They are kept in
// .env.snow so the same secret is used next time (sign-ins survive a restart).
function appEnv(root, port) {
  const saved = path.join(root, '.env.snow');
  const env = {};
  for (const file of [path.join(root, '.env.example'), path.join(root, 'server', '.env.example'), saved]) {
    if (!fs.existsSync(file)) continue;
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      const m = /^\s*([A-Z][A-Z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
      if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  }
  for (const k of Object.keys(env)) if (!env[k] && /SECRET|KEY|TOKEN|SALT/.test(k)) env[k] = randomBytes(48).toString('hex');
  fs.writeFileSync(saved, Object.entries(env).filter(([k]) => k !== 'PORT').map(([k, v]) => `${k}=${v}`).join('\n') + '\n', 'utf8');
  return {...env, PORT: String(port)};
}

// Starts the installed project (npm start, or the Python entry file) on a free port and waits until it answers.
export async function startApp(args) {
  const slug = String(args.slug || '');
  const root = folderOf(slug);
  if (!fs.existsSync(root)) throw Error('Install the project first');
  stop({slug});
  const list = manifests(root);
  const npm = list.find(m => m.kind === 'npm' && (() => { const p = JSON.parse(fs.readFileSync(m.file, 'utf8')); return p.scripts?.start || p.main; })());
  const py = list.find(m => m.kind === 'pip' && ['app.py', 'main.py', 'server.py'].some(f => fs.existsSync(path.join(m.dir, f))));
  if (!npm && !py) throw Error('This project has no server to start: open its pages with Preview instead');
  const port = await freePort(3000);
  const env = {...process.env, ...appEnv(root, port)};
  const log = {text: ''};
  let child;
  if (npm) {
    const pkg = JSON.parse(fs.readFileSync(npm.file, 'utf8'));
    child = pkg.scripts?.start
      ? (([cmd, a, shell]) => spawn(cmd, a, {cwd: npm.dir, env, shell, windowsHide: true}))(npmCmd(['start']))
      : spawn(process.execPath, [pkg.main], {cwd: npm.dir, env, windowsHide: true});
  } else {
    const entry = ['app.py', 'main.py', 'server.py'].find(f => fs.existsSync(path.join(py.dir, f)));
    child = spawn(path.join(py.dir, '.venv', WIN ? 'Scripts' : 'bin', WIN ? 'python.exe' : 'python'), [entry], {cwd: py.dir, env, windowsHide: true});
  }
  child.stdout.on('data', c => { log.text = (log.text + c).slice(-6000); });
  child.stderr.on('data', c => { log.text = (log.text + c).slice(-6000); });
  const url = `http://localhost:${port}/`;
  running.set(slug, {child, port, url, log});
  for (let i = 0; i < 60; i++) {
    if (child.exitCode !== null) throw Error(`The app stopped while starting:\n${log.text.slice(-1500)}`);
    if (await answers(port)) return {url, port, folder: root};
    await new Promise(r => setTimeout(r, 500));
  }
  return {url, port, folder: root, slow: true, log: log.text.slice(-1500)};
}

export function stop(args) {
  const slug = String(args.slug || '');
  const app = running.get(slug);
  if (app) { kill(app.child); running.delete(slug); }
  return {stopped: !!app};
}
export function appStatus(args) {
  const app = running.get(String(args.slug || ''));
  return app && app.child.exitCode === null ? {running: true, url: app.url, log: app.log.text.slice(-1500)} : {running: false};
}
export function stopAll() { for (const slug of [...running.keys()]) stop({slug}); }
