'use client';
import {useCallback, useEffect, useRef, useState} from 'react';
import {AlertTriangle, ExternalLink, GitBranch, Link2, MoreHorizontal, Pencil, Rocket, X} from 'lucide-react';
import Modal from '../modals/modal';

// "Ship it", kept behind one small ⋯ button at the end of the Deliverables actions (shipping is the last step).
// Push to GitHub, put the web pages live on Vercel, rename the repo or change the site's address, all with the user's
// own tokens. Each action opens a short confirmation that says exactly what will happen; pressing it there is the
// approval. The button shows a green light while the Vercel site answers.

type Ship = {target: string; ref: string; url: string; status: string; detail: string; created_at: string};
type Mode = 'github' | 'vercel' | 'rename-github' | 'vercel-address' | 'vercel-public' | 'link' | 'unlink';
type Live = 'live' | 'protected' | 'down' | null;
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'snow-app';
const host = (url: string) => url.replace(/^https?:\/\//, '').replace(/\/$/, '');
const SKIP_FOR_WEB = [/^server\//i, /^db\//i, /^server\.js$/i, /(^|\/)dockerfile/i, /(^|\/)docker-compose/i, /(^|\/)nginx\.conf$/i, /\.sh$/i, /\.sql$/i, /(^|\/)\.env/i, /^package(-lock)?\.json$/i, /\.md$/i, /^blueprint\.json$/i];
const TITLES: Record<Mode, string> = {github: 'Push to GitHub', vercel: 'Deploy to Vercel', 'rename-github': 'Rename the repository', 'vercel-address': 'Change the site address', 'vercel-public': 'Make the site public', link: 'Link GitHub and Vercel', unlink: 'Unlink GitHub and Vercel'};

// `reviewed`: a security review has run. A local app does not need one; going on the internet is when it starts to matter.
export default function ShipPanel({project, files, reviewed = true, onAddReview}: {project: {id: string; title: string; status: string}; files: {path: string}[]; reviewed?: boolean; onAddReview?: () => void}) {
  const [history, setHistory] = useState<Ship[]>([]);
  const [live, setLive] = useState<Live>(null);
  const [linked, setLinked] = useState<{github: boolean; vercel: boolean; team: string}>({github: false, vercel: false, team: ''});
  const [menu, setMenu] = useState(false);
  const [mode, setMode] = useState<Mode | null>(null);
  const [name, setName] = useState('');
  const [isPrivate, setIsPrivate] = useState(true);
  const [working, setWorking] = useState<Mode | null>(null);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const box = useRef<HTMLDivElement>(null);

  const refresh = useCallback(async () => {
    const [ships, mcp, services] = await Promise.all([
      fetch(`/api/ship?project=${encodeURIComponent(project.id)}&live=1`).then(r => r.json()).catch(() => ({})),
      fetch('/api/mcp').then(r => r.json()).catch(() => ({})),
      fetch('/api/services').then(r => r.json()).catch(() => ({})),
    ]) as any[];
    setHistory(ships.history || []); setLive(ships.live ?? null);
    const vercel = (services.services || []).find((s: any) => s.service === 'vercel');
    setLinked({github: !!(mcp.servers || []).find((s: any) => s.name === 'github' && s.hasToken), vercel: !!vercel?.connected, team: vercel?.meta?.teamName || ''});
  }, [project.id]);
  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent | KeyboardEvent) => { if (e instanceof KeyboardEvent ? e.key === 'Escape' : !box.current?.contains(e.target as Node)) setMenu(false); };
    document.addEventListener('mousedown', close); document.addEventListener('keydown', close);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', close); };
  }, [menu]);

  const latest = (target: string) => history.find(h => h.target === target && h.status === 'done');
  const gh = latest('github'), vc = latest('vercel'), pr = latest('pr');
  const paired = !!latest('link')?.ref; // an unlink is recorded with an empty ref
  const site = files.filter(f => !SKIP_FOR_WEB.some(r => r.test(f.path)));
  const blocked = project.status === 'running';
  const start = (next: Mode) => {
    setMenu(false); setError(''); setNote('');
    setName(next === 'rename-github' ? gh?.ref.split('/')[1] || '' : next === 'vercel-address' ? host(vc?.url || '').replace(/\.vercel\.app$/, '') : slug(project.title));
    setMode(next);
  };

  async function go(current: Mode) {
    setMode(null); setWorking(current); setError(''); setNote('');
    // The first Push also puts the site live and links it (action 'ship'); later pushes open a pull request.
    const action = current === 'github' && !gh ? 'ship' : current;
    try {
      const response = await fetch('/api/ship', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({action, project: project.id, name, private: isPrivate})});
      const data = await response.json() as {ok?: boolean; detail?: string; error?: string};
      if (!response.ok || !data.ok) { setError(data.error || data.detail || 'It did not work.'); setMenu(true); }
      else if (current === 'github' && data.detail) { setNote(data.detail); setMenu(true); }
    } catch (e) { setError((e as Error).message); setMenu(true); }
    finally { setWorking(null); await refresh(); }
  }

  const status = working ? `${TITLES[working]}…` : live === 'live' ? 'Live' : live === 'protected' ? 'Live, but behind Vercel login' : vc ? 'Not answering right now' : 'Ship it';
  return <div className="wf-ship-anchor" ref={box}>
    <button className={`wf-ship-trigger ${live || ''} ${working ? 'busy' : ''}`} aria-haspopup="menu" aria-expanded={menu} aria-label={`Ship it: ${status}`} title={status} onClick={() => setMenu(!menu)}>
      <MoreHorizontal size={18}/>{vc ? <span className="wf-ship-dot" aria-hidden/> : null}
    </button>

    {menu ? <div className="wf-ship-menu" role="menu">
      <div className="wf-ship-head"><b><Rocket size={14}/> Ship it</b>{vc ? <span className={`wf-ship-state ${live || ''}`}>{live === 'live' ? 'Live' : live === 'protected' ? 'Only your team can see it' : live === 'down' ? 'Not answering' : 'Checking…'}</span> : null}</div>
      <p className="wf-help">Your own accounts, your click. Nothing is sent until you confirm.</p>

      <div className="wf-ship-row">
        <div><b>GitHub</b>{gh ? <a href={gh.url} target="_blank" rel="noreferrer">{gh.ref} <ExternalLink size={12}/></a> : <small>{linked.github ? 'Not pushed yet' : 'Connect GitHub in Tools first'}</small>}
          {pr ? <a href={pr.url} target="_blank" rel="noreferrer">Latest pull request #{pr.ref.split('#')[1]} <ExternalLink size={12}/></a> : null}</div>
        <div className="wf-ship-buttons">
          {gh ? <button className="wf-icon" role="menuitem" aria-label="Rename the repository" title="Rename" disabled={!!working} onClick={() => start('rename-github')}><Pencil size={14}/></button> : null}
          <button className="wf-secondary wf-small" role="menuitem" disabled={!linked.github || !!working || blocked} onClick={() => gh ? void go('github') : start('github')}><GitBranch size={14}/> {working === 'github' ? 'Opening…' : gh ? 'Open pull request' : 'Push'}</button>
        </div>
      </div>
      <div className="wf-ship-row">
        <div><b>Vercel</b>{vc ? <a href={vc.url} target="_blank" rel="noreferrer">{host(vc.url)} <ExternalLink size={12}/></a> : <small>{linked.vercel ? 'Not live yet' : 'Add your Vercel token in Tools first'}</small>}</div>
        <div className="wf-ship-buttons">
          {vc ? <button className="wf-icon" role="menuitem" aria-label="Change the site address" title="Change address" disabled={!!working} onClick={() => start('vercel-address')}><Pencil size={14}/></button> : null}
          {/* Once linked, the site follows merged pull requests, so there is no direct deploy that would skip the review. */}
          {paired ? <small>Updates when a pull request is merged</small>
            : <button className="wf-primary wf-small" role="menuitem" disabled={!linked.vercel || !!working || blocked} onClick={() => start('vercel')}><Rocket size={14}/> {working === 'vercel' ? 'Deploying…' : vc ? 'Deploy update' : 'Deploy'}</button>}
        </div>
      </div>
      {gh && vc ? <div className="wf-ship-row">
        <div><b className="wf-ship-pair">GitHub <Link2 size={12}/> Vercel</b><small>{paired ? 'Linked: every push to GitHub updates the site, from SNOW, github.com or your computer.' : 'Not linked: pushes to GitHub don’t update the site.'}</small></div>
        <div className="wf-ship-buttons"><button className={paired ? 'wf-secondary wf-small' : 'wf-primary wf-small'} role="menuitem" disabled={!!working || blocked} onClick={() => start(paired ? 'unlink' : 'link')}><Link2 size={14}/> {paired ? 'Unlink' : 'Link'}</button></div>
      </div> : null}
      {live === 'protected' ? <div className="wf-ship-protected"><span>Vercel puts a login screen in front of team sites, so visitors are asked to sign in to Vercel.</span><button className="wf-secondary wf-small" role="menuitem" disabled={!!working} onClick={() => start('vercel-public')}>Make it public</button></div> : null}
      {blocked ? <p className="wf-help">Available when the pipeline is not running.</p> : null}
      {error ? <p className="wf-flag-banner" role="alert">{error}</p> : null}
      {note ? <p className="wf-help" role="status">{note}</p> : null}
    </div> : null}

    {mode ? <Modal label={TITLES[mode]} onClose={() => setMode(null)}>
      <div className="wf-modal-head"><div><h2>{TITLES[mode]}</h2>
        <p>{mode === 'github' ? (gh ? `Puts this project's ${files.length} files on a new branch of ${gh.ref} and opens a pull request. The main branch only changes when someone merges it on GitHub${paired ? ', and then the site updates too' : ''}.`
            : `Creates a new repository in your GitHub account and pushes all ${files.length} files.${linked.vercel ? ` Then puts the site live on Vercel${linked.team ? ` in ${linked.team}` : ''} and links the two, so merging a pull request on GitHub updates the site.` : ' Add your Vercel token in Tools to also put the site live in the same step.'} Real .env files are never pushed.`)
          : mode === 'vercel' ? (vc ? `Puts the latest version live at ${host(vc.url)}.` : `Creates a new Vercel project${linked.team ? ` in ${linked.team}` : ''} and puts the site live on a public link.`)
          : mode === 'rename-github' ? `Renames ${gh?.ref}. GitHub sends visitors of the old address to the new one.`
          : mode === 'link' ? `Vercel will update ${host(vc?.url || '')} every time ${gh?.ref} changes, so you can work on the project from GitHub, Vercel or SNOW. Vercel’s GitHub app has to be installed on your GitHub account with access to this repository; if it isn’t, SNOW tells you how.`
          : mode === 'unlink' ? `Pushes to ${gh?.ref} will no longer update the site. Both stay as they are, and you can link them again later.`
          : mode === 'vercel-public' ? `Turns off Vercel's login screen for ${host(vc?.url || '')}, so anyone with the link can open the site. You can turn it back on in the project's Deployment Protection settings on Vercel.`
          : `Gives the site a new .vercel.app address. The current one, ${host(vc?.url || '')}, keeps working too.`}</p></div>
        <button className="wf-icon" onClick={() => setMode(null)} aria-label="Close"><X size={18}/></button></div>
      <form className="wf-form" onSubmit={e => { e.preventDefault(); void go(mode); }}>
        {mode === 'vercel-address' ? <label>New address <span className="wf-ship-address"><input required autoFocus value={name} onChange={e => setName(e.target.value.toLowerCase())}/><span>.vercel.app</span></span>
          <span className="wf-help">Lowercase letters, numbers and dashes. It has to be free on all of Vercel.</span></label>
        : mode === 'rename-github' || (mode === 'github' && !gh) ? <label>Repository name <input required autoFocus value={name} onChange={e => setName(e.target.value)}/>
          <span className="wf-help">Must not be one of your existing repositories.</span></label>
        : mode === 'vercel' && !vc ? <label>Vercel project name <input required autoFocus value={name} onChange={e => setName(e.target.value.toLowerCase())}/>
          <span className="wf-help">Vercel uses it for the address, adding your team’s name if the short one is taken. You can change the address afterwards.</span></label> : null}
        {!reviewed && onAddReview && (mode === 'vercel' || (mode === 'github' && !gh && (!isPrivate || linked.vercel))) ? <div className="wf-warning" role="note"><AlertTriangle size={16}/><div><b>No security review yet</b>
          <span>This app was built to run on your own computer, so it skipped the security review. On the internet anyone can reach it; a review checks sign-in, data and inputs first.</span>
          <button type="button" className="wf-secondary wf-small" onClick={() => { setMode(null); onAddReview(); }}>Add a security review first</button></div></div> : null}
        {mode === 'github' && !gh ? <label className="wf-check-row"><input type="checkbox" checked={isPrivate} onChange={e => setIsPrivate(e.target.checked)}/> Private repository (only you can see it)</label> : null}
        {mode === 'vercel' ? <p className="wf-help">Goes live: {site.length} web files. Stays behind: {files.length - site.length} server, setup and note files{files.some(f => /^server\/|^server\.js$/i.test(f.path)) ? '. This project has a server part, which Vercel does not run here; pages that need it will not work until it is hosted' : ''}. Anyone with the link can open the site.</p> : null}
        <div className="wf-actions"><button type="button" className="wf-secondary" onClick={() => setMode(null)}>Cancel</button>
          <button type="submit" className="wf-primary">{mode === 'github' ? <><GitBranch size={14}/> {gh ? 'Open pull request' : 'Push now'}</> : mode === 'vercel' ? <><Rocket size={14}/> Deploy now</> : mode === 'link' ? <><Link2 size={14}/> Link</> : mode === 'unlink' ? <>Unlink</> : mode === 'vercel-public' ? <>Make public</> : <><Pencil size={14}/> Save</>}</button></div>
      </form>
    </Modal> : null}
  </div>;
}
