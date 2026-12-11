import {env} from 'cloudflare:workers';
import {decrypt} from './vault';
import {loadServers} from '@/agents/tools/mcp';
import {vercelAccess} from './services';
import {vercelSite} from './vercel-site';

// Shipping a finished project: push all of its files to a GitHub repo, or deploy its web pages to Vercel.
// Both use the user's own tokens (GitHub from the connected GitHub service, Vercel from the Vercel card in Tools) and
// only run when the user presses the button. Every attempt is written to `deployments`, which also remembers which
// repo or Vercel project belongs to which SNOW project, so SNOW never writes into a repo or Vercel project it didn't make.

type File = {path: string; content: string};
export type ShipResult = {ok: boolean; url: string; ref: string; detail: string};

const GITHUB_API = 'https://api.github.com';
const VERCEL_API = 'https://api.vercel.com';
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
export const shipSlug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'snow-app';

async function projectFiles(owner: string, projectId: string) {
  const project = await env.DB!.prepare('SELECT id,title FROM projects WHERE id=? AND owner=?').bind(projectId, owner).first<{id: string; title: string}>();
  if (!project) throw Error('Project not found.');
  const rows = await env.DB!.prepare('SELECT path,content FROM project_files WHERE project_id=? AND owner=? ORDER BY path').bind(projectId, owner).all<File>();
  if (!rows.results.length) throw Error('This project has no files yet.');
  return {project, files: rows.results};
}

async function lastShip(owner: string, projectId: string, target: 'github' | 'vercel') {
  return await env.DB!.prepare("SELECT ref,url FROM deployments WHERE owner=? AND project_id=? AND target=? AND status='done' ORDER BY created_at DESC LIMIT 1").bind(owner, projectId, target).first<{ref: string; url: string}>();
}
// A name SNOW used for one of this user's other projects is theirs; refusing it keeps two projects from overwriting each other.
async function refOwnedElsewhere(owner: string, projectId: string, target: string, ref: string) {
  return !!await env.DB!.prepare("SELECT 1 FROM deployments WHERE owner=? AND target=? AND ref=? AND project_id<>? AND status='done' LIMIT 1").bind(owner, target, ref, projectId).first();
}

async function record(owner: string, projectId: string, target: string, result: ShipResult) {
  await env.DB!.prepare('INSERT INTO deployments(id,owner,project_id,target,ref,url,status,detail,requested_by,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)')
    .bind(crypto.randomUUID(), owner, projectId, target, result.ref, result.url, result.ok ? 'done' : 'failed', result.detail.slice(0, 2000), 'you', new Date().toISOString()).run();
}

export const isOnGithub = async (owner: string, projectId: string) => !!await lastShip(owner, projectId, 'github');

export async function shipHistory(owner: string, projectId: string) {
  const rows = await env.DB!.prepare('SELECT target,ref,url,status,detail,created_at FROM deployments WHERE owner=? AND project_id=? ORDER BY created_at DESC LIMIT 20').bind(owner, projectId).all();
  return rows.results;
}

// ---------- GitHub ----------
async function githubToken(owner: string) {
  const server = (await loadServers(owner, true)).find(s => s.name === 'github' && /githubcopilot\.com|github\.com/.test(s.url));
  if (!server?.secret_cipher) throw Error('GitHub is not connected. Add GitHub in Tools first.');
  return await decrypt(server.secret_cipher);
}

async function gh(token: string, method: string, path: string, body?: unknown) {
  const response = await fetch(`${GITHUB_API}${path}`, {method, signal: AbortSignal.timeout(20000), headers: {
    Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'SNOW-app-factory',
    ...(body ? {'Content-Type': 'application/json'} : {}),
  }, body: body ? JSON.stringify(body) : undefined});
  const data = await response.json().catch(() => ({})) as any;
  // GitHub names the exact token permission a call needs, which makes a refusal easy to fix.
  return {status: response.status, ok: response.ok, data, needs: response.headers.get('x-accepted-github-permissions') || ''};
}
const ghError = (step: string, r: {status: number; data: any; needs?: string}) => {
  if (r.status === 401) return Error('GitHub rejected the token. It may have expired; replace it in Tools.');
  if (r.status === 403) return Error(`GitHub refused to ${step}: ${String(r.data?.message || '').slice(0, 200)}.${r.needs ? ` It needs the token permission ${r.needs.replace(/=/g, ': ').replace(/_/g, ' ')}.` : ' The token needs Administration, Contents and Pull requests set to Read and write.'}`);
  return Error(`GitHub could not ${step} (${r.status}): ${String(r.data?.message || '').slice(0, 200)}`);
};
// Never push secrets: real .env files stay out (examples are fine).
// A .vercelignore goes along, so when Vercel deploys straight from the repo it publishes the same web files SNOW would.
const VERCEL_IGNORE = ['# Made by SNOW: when Vercel deploys this repo, only the website goes live.', 'server/', 'server.js', 'db/', 'Dockerfile*', '**/Dockerfile*', 'docker-compose*', 'nginx.conf', '*.sh', '*.sql', '.env*', 'package.json', 'package-lock.json', '*.md', 'blueprint.json', ''].join('\n');
const githubFiles = (files: File[]) => {
  const kept = files.filter(f => !/(^|\/)\.env($|\.(?!example$)[^/]*$)/i.test(f.path));
  return kept.some(f => f.path === '.vercelignore') ? kept : [...kept, {path: '.vercelignore', content: VERCEL_IGNORE}];
};

export async function pushToGithub(owner: string, projectId: string, opts: {name?: string; private?: boolean} = {}): Promise<ShipResult> {
  const {project, files} = await projectFiles(owner, projectId);
  let result: ShipResult;
  try {
    const token = await githubToken(owner);
    const me = await gh(token, 'GET', '/user');
    if (!me.ok) throw ghError('read your account', me);
    const login = String(me.data.login);
    const previous = await lastShip(owner, projectId, 'github');
    const name = previous?.ref.split('/')[1] || shipSlug(opts.name || project.title);
    if (!/^[a-z0-9._-]{1,100}$/i.test(name)) throw Error('Repository names use letters, numbers, dots, dashes and underscores.');
    if (await refOwnedElsewhere(owner, projectId, 'github', `${login}/${name}`)) throw Error(`${login}/${name} belongs to another SNOW project. Choose a different name.`);

    let repo = await gh(token, 'GET', `/repos/${login}/${name}`);
    if (repo.ok && !previous) throw Error(`You already have a repository called ${name}. SNOW will not write into a repository it didn't create; choose another name.`);
    if (!repo.ok) {
      if (repo.status !== 404) throw ghError('check the repository', repo);
      repo = await gh(token, 'POST', '/user/repos', {name, private: opts.private !== false, auto_init: true, description: `${project.title} (made with SNOW)`.slice(0, 300)});
      if (!repo.ok) throw ghError('create the repository', repo);
    }
    const branch = String(repo.data.default_branch || 'main');

    // A brand-new repository can take a moment before its first commit is readable.
    let ref: Awaited<ReturnType<typeof gh>> | null = null;
    for (let i = 0; i < 6; i++) { ref = await gh(token, 'GET', `/repos/${login}/${name}/git/ref/heads/${branch}`); if (ref.ok) break; await wait(1000); }
    if (!ref?.ok) throw ghError('read the main branch', ref!);
    const parent = String(ref.data.object.sha);

    // The repo mirrors the project: one commit whose tree is exactly the project's files.
    const tree = await gh(token, 'POST', `/repos/${login}/${name}/git/trees`, {tree: githubFiles(files).map(f => ({path: f.path, mode: '100644', type: 'blob', content: f.content}))});
    if (!tree.ok) throw ghError('upload the files', tree);
    const repoUrl = String(repo.data.html_url || `https://github.com/${login}/${name}`);
    if (previous) {
      const head = await gh(token, 'GET', `/repos/${login}/${name}/git/commits/${parent}`);
      if (head.ok && head.data.tree?.sha === tree.data.sha) throw Error(`Nothing changed since ${branch} was last updated.`);
    }
    const commit = await gh(token, 'POST', `/repos/${login}/${name}/git/commits`, {message: previous ? `Update from SNOW: ${project.title}` : `First version from SNOW: ${project.title}`, tree: tree.data.sha, parents: [parent]});
    if (!commit.ok) throw ghError('make the commit', commit);
    if (previous) {
      // After the first push, changes never land on the main branch directly: each one gets its own branch and a pull
      // request, and the main branch (and a linked Vercel site) only moves when someone merges it on GitHub.
      const update = `snow/update-${new Date().toISOString().slice(0, 19).replace(/\D/g, '')}`;
      const made = await gh(token, 'POST', `/repos/${login}/${name}/git/refs`, {ref: `refs/heads/${update}`, sha: commit.data.sha});
      if (!made.ok) throw ghError('create the branch', made);
      const pr = await gh(token, 'POST', `/repos/${login}/${name}/pulls`, {title: `Update from SNOW: ${project.title}`.slice(0, 250), head: update, base: branch,
        body: 'Made by SNOW after a change request. Merge it to publish the change, or close it to reject it.'});
      if (!pr.ok) {
        await gh(token, 'DELETE', `/repos/${login}/${name}/git/refs/heads/${update}`); // don't leave a branch with no pull request behind
        throw ghError('open the pull request', pr);
      }
      const opened: ShipResult = {ok: true, ref: `${login}/${name}#${pr.data.number}`, url: String(pr.data.html_url), detail: `Pull request #${pr.data.number} from ${update} into ${branch}.`};
      await record(owner, projectId, 'pr', opened);
      result = {ok: true, ref: `${login}/${name}`, url: repoUrl, detail: `Opened pull request #${pr.data.number} (${update} into ${branch}). ${branch} changes only when it is merged on GitHub.`};
    } else {
      const moved = await gh(token, 'PATCH', `/repos/${login}/${name}/git/refs/heads/${branch}`, {sha: commit.data.sha});
      if (!moved.ok) throw ghError('update the branch', moved);
      result = {ok: true, ref: `${login}/${name}`, url: repoUrl, detail: `${githubFiles(files).length} files pushed to ${branch}${repo.data.private ? ' (private)' : ''}.`};
    }
  } catch (error) {
    result = {ok: false, ref: '', url: '', detail: error instanceof Error ? error.message : 'Push failed.'};
  }
  await record(owner, projectId, 'github', result);
  return result;
}

// The user's first Push does the whole setup in one go: the repo, the live site and the link between them, so later
// merges on GitHub update the site without another click. Vercel and the link are skipped, and the result says why,
// when they can't run yet; the GitHub push still counts.
export async function shipFirst(owner: string, projectId: string, opts: {name?: string; private?: boolean} = {}): Promise<ShipResult> {
  const pushed = await pushToGithub(owner, projectId, opts);
  if (!pushed.ok) return pushed;
  const done = (more: string) => ({...pushed, detail: `${pushed.detail} ${more}`});
  try { await vercelAccess(owner); } catch { return done('Vercel is not connected, so the site was not put live. Add your Vercel token in Tools, then press Deploy.'); }
  const site = await deployToVercel(owner, projectId, {name: shipSlug(pushed.ref.split('/')[1])});
  if (!site.ok) return done(`Vercel: ${site.detail}`);
  try { await linkVercelToGithub(owner, projectId); }
  catch (error) { return done(`Live at ${site.url}. ${error instanceof Error ? error.message : 'Linking GitHub and Vercel failed.'}`); }
  return done(`Live at ${site.url}, and linked: merging a pull request on GitHub updates the site.`);
}

// ---------- Vercel ----------
// What goes live, and in what shape, follows Vercel's rules: see lib/integrations/vercel-site.ts.

async function vc(token: string, method: string, path: string, teamId?: string, body?: unknown) {
  const url = new URL(`${VERCEL_API}${path}`);
  if (teamId) url.searchParams.set('teamId', teamId);
  const response = await fetch(url, {method, signal: AbortSignal.timeout(30000), headers: {Authorization: `Bearer ${token}`, Accept: 'application/json', ...(body ? {'Content-Type': 'application/json'} : {})}, body: body ? JSON.stringify(body) : undefined});
  const data = await response.json().catch(() => ({})) as any;
  return {status: response.status, ok: response.ok, data};
}
const vcError = (step: string, r: {status: number; data: any}) => {
  if (r.status === 401 || r.status === 403) return Error(`Vercel refused to ${step}. The token may have expired or not reach this team; replace it in Tools.`);
  return Error(`Vercel could not ${step} (${r.status}): ${String(r.data?.error?.message || '').slice(0, 200)}`);
};

export async function deployToVercel(owner: string, projectId: string, opts: {name?: string} = {}): Promise<ShipResult> {
  const {project, files} = await projectFiles(owner, projectId);
  let result: ShipResult;
  try {
    const {site, notes, functions} = vercelSite(files);
    const {token, meta} = await vercelAccess(owner);
    const previous = await lastShip(owner, projectId, 'vercel');
    const name = previous?.ref || shipSlug(opts.name || project.title);
    if (!/^[a-z0-9]([a-z0-9._-]{0,98}[a-z0-9])?$/.test(name) || name.includes('---')) throw Error('Vercel project names use lowercase letters, numbers, dots and dashes.');
    if (await refOwnedElsewhere(owner, projectId, 'vercel', name)) throw Error(`The Vercel project ${name} belongs to another SNOW project. Choose a different name.`);
    if (!previous) {
      const existing = await vc(token, 'GET', `/v9/projects/${encodeURIComponent(name)}`, meta.teamId);
      if (existing.ok) throw Error(`Your Vercel team already has a project called ${name}. SNOW will not deploy over a project it didn't create; choose another name.`);
    }
    const created = await vc(token, 'POST', '/v13/deployments?skipAutoDetectionConfirmation=1', meta.teamId, {
      name, target: 'production', files: site.map(f => ({file: f.path, data: f.content})),
      projectSettings: {framework: null, buildCommand: null, installCommand: null, outputDirectory: null},
    });
    if (!created.ok) throw vcError('start the deployment', created);
    // Team projects start behind Vercel's login. The user confirmed a public site, so a new project is opened up once.
    let note = '';
    if (!previous) { const opened = await vc(token, 'PATCH', `/v9/projects/${encodeURIComponent(name)}`, meta.teamId, {ssoProtection: null}); if (!opened.ok) note = ' Vercel kept its login screen on; use Make it public.'; }
    const id = String(created.data.id);
    let state = String(created.data.readyState || ''), last = created.data;
    for (let i = 0; i < 20 && !['READY', 'ERROR', 'CANCELED'].includes(state); i++) {
      await wait(3000);
      const check = await vc(token, 'GET', `/v13/deployments/${id}`, meta.teamId);
      if (check.ok) { last = check.data; state = String(check.data.readyState || ''); }
    }
    if (state === 'ERROR' || state === 'CANCELED') throw Error(`Vercel could not build the site (${state.toLowerCase()}). Open the deployment on vercel.com for the log.`);
    const alias: string[] = Array.isArray(last.alias) ? last.alias : [];
    // Keep the address the user chose (Change address) when it is among the aliases; otherwise Vercel's own.
    const chosen = previous?.url ? host(previous.url) : '';
    const live = alias.find(a => a === chosen) || alias.find(a => a === `${name}.vercel.app`) || alias[0] || last.url || created.data.url;
    // An app with Vercel Functions keeps its data in a database the user connects once in Vercel (Storage → Neon), which
    // sets DATABASE_URL. Until then its pages say "no database yet", so the result says what to do.
    let database = '';
    if (functions) {
      const envs = await vc(token, 'GET', `/v10/projects/${encodeURIComponent(name)}/env`, meta.teamId);
      const keys: string[] = envs.ok && Array.isArray(envs.data?.envs) ? envs.data.envs.map((e: any) => String(e.key)) : [];
      database = keys.some(k => k === 'DATABASE_URL' || k === 'POSTGRES_URL') ? ' Its data is in the connected database.'
        : ` Next: on vercel.com open the project ${name} → Storage → connect a Neon database (free), then press Deploy again. Until then the app opens but says it has no database yet.`;
    }
    const left = files.length - site.filter(f => files.some(g => g.path === f.path)).length;
    result = {ok: true, ref: name, url: `https://${live}`, detail: `${site.length} files deployed${functions ? ', with its server as Vercel Functions' : ''}${state === 'READY' ? '' : ' (still finishing; the link works in a minute)'}. ${notes.join(' ')}${notes.length ? ' ' : ''}Left out: ${left} server, setup and note files.${database}${note}`};
  } catch (error) {
    result = {ok: false, ref: '', url: '', detail: error instanceof Error ? error.message : 'Deploy failed.'};
  }
  await record(owner, projectId, 'vercel', result);
  return result;
}

const host = (url: string) => { try { return new URL(url).host; } catch { return ''; } };
async function recordDone(owner: string, projectId: string, target: 'github' | 'vercel' | 'link', ref: string, url: string, detail: string) {
  await record(owner, projectId, target, {ok: true, ref, url, detail});
}

// ---------- Renaming ----------
// Renames the GitHub repository SNOW made for this project. GitHub redirects the old address to the new one.
export async function renameGithub(owner: string, projectId: string, newName: string) {
  const previous = await lastShip(owner, projectId, 'github');
  if (!previous) throw Error('This project has not been pushed to GitHub yet.');
  const name = newName.trim();
  if (!/^[a-z0-9._-]{1,100}$/i.test(name)) throw Error('Repository names use letters, numbers, dots, dashes and underscores.');
  const [login, old] = previous.ref.split('/');
  if (name === old) return {ref: previous.ref, url: previous.url};
  if (await refOwnedElsewhere(owner, projectId, 'github', `${login}/${name}`)) throw Error(`${login}/${name} belongs to another SNOW project.`);
  const token = await githubToken(owner);
  const taken = await gh(token, 'GET', `/repos/${login}/${name}`);
  if (taken.ok) throw Error(`You already have a repository called ${name}.`);
  const moved = await gh(token, 'PATCH', `/repos/${login}/${old}`, {name});
  if (!moved.ok) throw ghError('rename the repository', moved);
  const ref = `${login}/${name}`, url = String(moved.data.html_url || `https://github.com/${ref}`);
  await recordDone(owner, projectId, 'github', ref, url, `Renamed from ${old}.`);
  return {ref, url};
}

// Gives the Vercel site a new address, name.vercel.app. It is added to the Vercel project (so later deploys keep it)
// and pointed at the current live version straight away. The old address keeps working.
export async function setVercelAddress(owner: string, projectId: string, wanted: string) {
  const previous = await lastShip(owner, projectId, 'vercel');
  if (!previous) throw Error('This project is not on Vercel yet.');
  const label = wanted.trim().toLowerCase().replace(/\.vercel\.app$/, '');
  if (!/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) throw Error('Use lowercase letters, numbers and dashes (not at the start or end), up to 63 characters.');
  const address = `${label}.vercel.app`;
  if (address === host(previous.url)) return {ref: previous.ref, url: previous.url};
  const {token, meta} = await vercelAccess(owner);
  const project = await vc(token, 'GET', `/v9/projects/${encodeURIComponent(previous.ref)}`, meta.teamId);
  if (!project.ok) throw vcError('find the Vercel project', project);
  const added = await vc(token, 'POST', `/v10/projects/${encodeURIComponent(previous.ref)}/domains`, meta.teamId, {name: address});
  if (!added.ok) {
    // Fine if this project already has it (a repeat press); otherwise the address belongs to someone else.
    const mine = await vc(token, 'GET', `/v9/projects/${encodeURIComponent(previous.ref)}/domains/${address}`, meta.teamId);
    if (!mine.ok) {
      if (added.status === 401) throw vcError('add the address', added);
      throw Error(`${address} is not available${added.data?.error?.message ? ` (${String(added.data.error.message).slice(0, 120)})` : ''}. Try another name.`);
    }
  }
  const current = project.data?.targets?.production?.id;
  if (current) {
    const aliased = await vc(token, 'POST', `/v2/deployments/${current}/aliases`, meta.teamId, {alias: address});
    if (!aliased.ok && aliased.status !== 409) throw vcError('point the address at the live site', aliased);
  }
  const url = `https://${address}`;
  await recordDone(owner, projectId, 'vercel', previous.ref, url, `Address changed from ${host(previous.url)}.`);
  return {ref: previous.ref, url};
}

// Is the site answering right now? 'protected' means Vercel's login screen is in front of it (only the team can see it).
export type SiteState = 'live' | 'protected' | 'down';
export async function siteLive(owner: string, projectId: string): Promise<SiteState | null> {
  const previous = await lastShip(owner, projectId, 'vercel');
  if (!previous?.url) return null;
  try {
    const response = await fetch(previous.url, {method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(6000)});
    if (response.ok) return 'live';
    const to = response.headers.get('location') || '';
    if (response.status === 401 || /vercel\.com\/(sso-api|login)/.test(to)) return 'protected';
    return response.status >= 300 && response.status < 400 ? 'live' : 'down';
  } catch { return 'down'; }
}

// Turns off Vercel's login screen for this project's site, so anyone with the link can open it.
export async function makeVercelPublic(owner: string, projectId: string) {
  const previous = await lastShip(owner, projectId, 'vercel');
  if (!previous) throw Error('This project is not on Vercel yet.');
  const {token, meta} = await vercelAccess(owner);
  const opened = await vc(token, 'PATCH', `/v9/projects/${encodeURIComponent(previous.ref)}`, meta.teamId, {ssoProtection: null});
  if (!opened.ok) throw vcError('turn off the login screen', opened);
  return {ref: previous.ref, url: previous.url};
}

// ---------- GitHub ↔ Vercel ----------
// Connects the Vercel project to the project's GitHub repo, so every push (from SNOW, github.com or your own computer)
// deploys the site, and both dashboards show the same project. Needs Vercel's GitHub app on the GitHub account.
const VERCEL_GITHUB_APP = 'https://github.com/apps/vercel/installations/new';
export async function linkVercelToGithub(owner: string, projectId: string) {
  const [repo, site] = [await lastShip(owner, projectId, 'github'), await lastShip(owner, projectId, 'vercel')];
  if (!repo) throw Error('Push the project to GitHub first.');
  if (!site) throw Error('Deploy the project to Vercel first.');
  const {token, meta} = await vercelAccess(owner);
  const linked = await vc(token, 'POST', `/v9/projects/${encodeURIComponent(site.ref)}/link`, meta.teamId, {type: 'github', repo: repo.ref});
  if (!linked.ok) {
    const message = String(linked.data?.error?.message || '');
    if (/install|integration|access|not found|permission/i.test(message) || linked.status === 404 || linked.status === 400)
      throw Error(`Vercel can't see ${repo.ref} yet. Install Vercel's GitHub app on your GitHub account and give it this repository (${VERCEL_GITHUB_APP}), then press Link again.${message ? ` Vercel said: ${message.slice(0, 160)}` : ''}`);
    throw vcError('link the repository', linked);
  }
  await recordDone(owner, projectId, 'link', repo.ref, site.url, `Vercel project ${site.ref} now deploys every push to ${repo.ref}.`);
  return {ref: repo.ref, url: site.url};
}

export async function unlinkVercelFromGithub(owner: string, projectId: string) {
  const site = await lastShip(owner, projectId, 'vercel');
  if (!site) throw Error('This project is not on Vercel yet.');
  const {token, meta} = await vercelAccess(owner);
  const unlinked = await vc(token, 'DELETE', `/v9/projects/${encodeURIComponent(site.ref)}/link`, meta.teamId);
  if (!unlinked.ok && unlinked.status !== 404) throw vcError('unlink the repository', unlinked);
  await record(owner, projectId, 'link', {ok: true, ref: '', url: site.url, detail: 'Unlinked: pushes to GitHub no longer deploy the site.'});
  return {ref: '', url: site.url};
}
