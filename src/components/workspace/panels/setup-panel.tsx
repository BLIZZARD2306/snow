'use client';
import {useEffect, useMemo, useRef, useState} from 'react';
import {AlertTriangle, Check, ExternalLink, Loader2, Package, Play, Plug, Square} from 'lucide-react';
import {setupPlan, setupSlug, type SetupFile} from '@/lib/integrations/setup';

export type Connector = {connected: boolean; call: (action: string, body: unknown) => Promise<any>; openConnections: () => void};
type Step = {label: string; status: string};
type State =
  | {phase: 'idle'}
  | {phase: 'installing' | 'starting'; steps: Step[]; log: string}
  | {phase: 'running'; url: string; folder?: string; slow?: boolean}
  | {phase: 'failed'; error: string; log: string; steps: Step[]};

const RUNTIME = {node: 'Node.js', python: 'Python'} as const;

// "Install everything & run": the local connector saves the project on this computer, installs every library it needs
// (and Python when a project uses it), then starts it. Installers skip what is already there, so nothing is checked first.
export default function SetupPanel({project, files, connector}: {project: {id: string; title: string}; files: SetupFile[]; connector?: Connector}) {
  const plan = useMemo(() => setupPlan(files), [files]);
  const slug = `${setupSlug(project.title)}-${project.id.slice(0, 6)}`;
  const [state, setState] = useState<State>({phase: 'idle'});
  const live = useRef(true);
  useEffect(() => () => { live.current = false; }, []);

  // Already running from an earlier click (the connector keeps it going): show its link.
  useEffect(() => {
    if (!connector?.connected) return;
    connector.call('app', {slug}).then(r => { if (live.current && r.running) setState({phase: 'running', url: r.url}); }).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connector?.connected, slug]);

  if (!plan.installs.length) return null;
  const npm = plan.libraries.filter(l => l.manager === 'npm'), pip = plan.libraries.filter(l => l.manager === 'pip');
  const busy = state.phase === 'installing' || state.phase === 'starting';

  async function installAndRun() {
    if (!connector) return;
    setState({phase: 'installing', steps: [], log: ''});
    try {
      const {job} = await connector.call('install', {slug, files: files.map(f => ({path: f.path, content: f.content}))});
      let status: any;
      for (;;) {
        await new Promise(r => setTimeout(r, 1500));
        if (!live.current) return;
        status = await connector.call('job', {job});
        if (status.status !== 'running') break;
        setState({phase: 'installing', steps: status.steps, log: status.log});
      }
      if (status.status !== 'done') return setState({phase: 'failed', error: status.error || 'Install failed', log: status.log, steps: status.steps});
      if (!plan.run) return setState({phase: 'failed', error: `Everything is installed in ${status.folder}, but this project has no start command (package.json "start" or app.py).`, log: '', steps: status.steps});
      setState({phase: 'starting', steps: [...status.steps, {label: 'Start the app', status: 'running'}], log: ''});
      const run = await connector.call('run', {slug});
      if (live.current) setState({phase: 'running', url: run.url, folder: run.folder, slow: run.slow});
    } catch (e) {
      if (live.current) setState(s => ({phase: 'failed', error: e instanceof Error ? e.message : 'Install failed', log: '', steps: 'steps' in s ? s.steps : []}));
    }
  }
  async function stopApp() {
    try { await connector?.call('stop', {slug}); } catch {}
    setState({phase: 'idle'});
  }

  return <div className="wf-setup">
    <div className="wf-setup-head">
      <Package size={16}/>
      <div>
        <b>Run it on your computer</b>
        <span>
          {[...plan.runtimes.map(r => RUNTIME[r]), npm.length ? `${npm.length} Node ${npm.length === 1 ? 'package' : 'packages'}` : '', pip.length ? `${pip.length} Python ${pip.length === 1 ? 'package' : 'packages'}` : ''].filter(Boolean).join(' · ')}
          {' '}— one click installs everything (anything already installed is skipped) and starts the app.
        </span>
      </div>
    </div>
    {plan.libraries.length ? <p className="wf-setup-libs">{plan.libraries.map(l => <code key={`${l.manager}:${l.dir}:${l.name}`} title={`${l.manager} · ${l.dir || 'project root'}`}>{l.name}{l.version ? ` ${l.version}` : ''}</code>)}</p> : null}
    {plan.refused.length ? <p className="wf-warning"><AlertTriangle size={13}/> Not installed automatically (not a registry package): {plan.refused.map(r => `${r.name} ${r.spec}`).join(', ')}. The install stops until it is removed or replaced.</p> : null}

    {!connector?.connected ? <div className="wf-setup-actions">
      <button className="wf-primary" onClick={connector?.openConnections}><Plug size={14}/> Pair the connector to install</button>
      <span className="wf-help">Start it once with <code>node connector/local-rag.mjs</code>, then pair it in Admin desk → Connections.</span>
    </div> : state.phase === 'running' ? <div className="wf-setup-actions">
      <a className="wf-primary" href={state.url} target="_blank" rel="noreferrer"><ExternalLink size={14}/> Open app</a>
      <button className="wf-secondary" onClick={() => void stopApp()}><Square size={13}/> Stop</button>
      <button className="wf-secondary" onClick={() => void installAndRun()}><Play size={13}/> Reinstall &amp; restart</button>
      <span className="wf-help">Running at {state.url}{state.folder ? ` · files in ${state.folder}` : ''}{state.slow ? ' · still starting, give it a moment' : ''}</span>
    </div> : <div className="wf-setup-actions">
      <button className="wf-primary" disabled={busy} onClick={() => void installAndRun()}>{busy ? <Loader2 size={14} className="wf-spin"/> : <Play size={14}/>} {state.phase === 'installing' ? 'Installing…' : state.phase === 'starting' ? 'Starting…' : state.phase === 'failed' ? 'Try again' : 'Install everything & run'}</button>
    </div>}

    {'steps' in state && state.steps.length ? <ol className="wf-setup-steps">{state.steps.map((s, i) => <li key={i} className={s.status}>{s.status === 'done' ? <Check size={13}/> : s.status === 'failed' ? <AlertTriangle size={13}/> : <Loader2 size={13} className="wf-spin"/>} {s.label}</li>)}</ol> : null}
    {state.phase === 'failed' ? <p className="wf-warning">{state.error}</p> : null}
    {'log' in state && state.log ? <details className="wf-setup-log" open={state.phase === 'failed'}><summary>Install log</summary><pre>{state.log}</pre></details> : null}
  </div>;
}
