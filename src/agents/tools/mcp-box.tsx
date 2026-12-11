'use client';
import {useCallback, useEffect, useState} from 'react';
import {Check, Pencil, Plug, RefreshCw, ShieldCheck, Trash2, X} from 'lucide-react';
import Modal from '@/components/workspace/modals/modal';
import {timeAgo} from '@/lib/helpers/model-types';

// Connected services (MCP servers): GitHub, Supabase, or any server with an https address and a token. SNOW's picked
// tools for GitHub and Supabase are always on; other servers' tools start switched off. Anything that can change something waits here for the user's approval before it runs.

type Tool = {name: string; description: string; readOnly: boolean | null; enabled: boolean; approval: 'ask' | 'auto'};
type Server = {id: string; name: string; label: string; url: string; hasToken: boolean; tokenHint: string; header: string; prefix: string; extraHeaders: string[]; enabled: boolean; picked?: boolean; lastError: string; syncedAt: string | null; tools: Tool[]};
type Action = {id: string; server_id: string; tool: string; args: string; summary: string; requested_by: string; status: string; result: string; created_at: string; decided_at: string | null};
type Draft = {id?: string; name: string; label: string; url: string; token: string; hasToken: boolean; header: string; prefix: string; extra: string; preset: Preset};
type Preset = 'github' | 'supabase' | 'other';

const PRESETS: Record<Preset, {name: string; label: string; url: string; title: string; help: string}> = {
  github: {name: 'github', label: 'GitHub', url: 'https://api.githubcopilot.com/mcp/', title: 'GitHub',
    help: 'Make a personal access token at github.com/settings/tokens. To let agents create repositories and push files it needs the repo permission. Use the narrowest token you can; you can revoke it at any time.'},
  supabase: {name: 'supabase', label: 'Supabase', url: 'https://mcp.supabase.com/mcp?read_only=true&project_ref=YOUR_PROJECT_REF', title: 'Supabase',
    help: 'Make a personal access token at supabase.com/dashboard/account/tokens. Replace YOUR_PROJECT_REF with one project’s id, so agents can only touch that project. Keep read_only=true until you trust the setup; removing it lets agents change the database (each change still waits for your approval).'},
  other: {name: '', label: '', url: 'https://', title: 'Another service', help: 'Any MCP server that has an https address and accepts a token in a header.'},
};
const emptyDraft = (preset: Preset): Draft => ({name: PRESETS[preset].name, label: PRESETS[preset].label, url: PRESETS[preset].url, token: '', hasToken: false, header: 'Authorization', prefix: 'Bearer ', extra: '', preset});

async function call(body: unknown) {
  const response = await fetch('/api/mcp', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
  const data = await response.json() as any;
  if (!response.ok) throw Error(data.error || 'Request failed');
  return data;
}
const host = (url: string) => { try { return new URL(url).host; } catch { return url; } };
const pretty = (args: string) => { try { return JSON.stringify(JSON.parse(args), null, 2); } catch { return args; } };
const kind = (t: Tool) => t.readOnly === true ? 'reads only' : t.readOnly === false ? 'can change things' : 'may change things';

export default function McpBox({busy, act, openNametags}: {busy: boolean; act: (work: () => Promise<string | void>) => Promise<void>; openNametags: () => void}) {
  const [servers, setServers] = useState<Server[]>([]);
  const [actions, setActions] = useState<Action[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<Server | null>(null);
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    try { const d = await (await fetch('/api/mcp')).json() as {servers?: Server[]; actions?: Action[]; error?: string}; setServers(d.servers || []); setActions(d.actions || []); setError(d.error || ''); }
    catch (e) { setError((e as Error).message); }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);
  const run = (work: () => Promise<string | void>) => act(async () => { try { return await work(); } finally { await refresh(); } });

  const pending = actions.filter(a => a.status === 'pending');
  const history = actions.filter(a => a.status !== 'pending').slice(0, 8);
  const serverOf = (id: string) => servers.find(s => s.id === id);

  const save = () => draft && run(async () => {
    const extraHeaders = Object.fromEntries(draft.extra.split('\n').map(l => l.trim()).filter(Boolean).map(l => { const i = l.indexOf(':'); return i > 0 ? [l.slice(0, i).trim(), l.slice(i + 1).trim()] : [l, '']; }));
    const saved = await call({action: 'save', id: draft.id, name: draft.name, label: draft.label, url: draft.url, token: draft.token, secretHeader: draft.header, secretPrefix: draft.prefix, extraHeaders});
    setDraft(null);
    try { const r = await call({action: 'connect', id: saved.id}); return `Connected ${draft.label || draft.name}: ${r.tools} tools found. Switch on the ones you want below.`; }
    catch (e) { return `Saved ${draft.label || draft.name}, but it could not connect: ${(e as Error).message}`; }
  });

  return <div className="wf-mcp">
    <div className="wf-heading">
      <div><small>CONNECTED SERVICES</small><h2 className="wf-mcp-title">Services your agents can use (MCP)</h2>
        <p>Connect GitHub, Supabase or any MCP server with your own token. GitHub and Supabase come with the tools SNOW's agents can use already on; another server's tools start <b>off</b>. Tools that only read can run on their own; anything that can change something waits here for <b>your approval</b>, because text an agent reads can try to trick it. Give a service to a role under <button className="wf-link" onClick={openNametags}>Abilities in Nametags</button>.</p></div>
      <div className="wf-actions">
        <button className="wf-primary wf-small" onClick={() => setDraft(emptyDraft('github'))}><Plug size={14}/> GitHub</button>
        <button className="wf-primary wf-small" onClick={() => setDraft(emptyDraft('supabase'))}><Plug size={14}/> Supabase</button>
        <button className="wf-secondary wf-small" onClick={() => setDraft(emptyDraft('other'))}>Other…</button>
      </div>
    </div>
    {error ? <p className="wf-flag-banner" role="alert">{error}</p> : null}

    {pending.length ? <section className="wf-card wf-mcp-pending">
      <div className="wf-card-heading"><h2><ShieldCheck size={16}/> Waiting for your approval</h2><span>{pending.length}</span></div>
      <p className="wf-help">An agent asked for these. Nothing has happened yet. Read each one before approving: approving runs it now, with your token.</p>
      {pending.map(a => <div className="wf-mcp-action" key={a.id}>
        <div><b>{serverOf(a.server_id)?.label || serverOf(a.server_id)?.name || 'Service'} · <span className="wf-mono">{a.tool}</span></b><small>{timeAgo(a.created_at)}</small>
          <pre className="wf-result">{pretty(a.args)}</pre></div>
        <div className="wf-actions">
          <button className="wf-primary wf-small" disabled={busy} onClick={() => void run(async () => { const r = await call({action: 'approve', id: a.id}); return r.ran ? `Ran ${a.tool}: ${String(r.output).slice(0, 120)}` : `${a.tool} did not run: ${String(r.output).slice(0, 160)}`; })}><Check size={14}/> Approve and run</button>
          <button className="wf-secondary wf-small" disabled={busy} onClick={() => void run(async () => { await call({action: 'reject', id: a.id}); return `Rejected ${a.tool}`; })}><X size={14}/> Reject</button>
        </div>
      </div>)}
    </section> : null}

    <section className="wf-card">
      <div className="wf-card-heading"><h2>{servers.length} connected {servers.length === 1 ? 'service' : 'services'}</h2></div>
      {servers.length ? servers.map(server => <article className={`wf-mcp-server ${server.enabled ? '' : 'off'}`} key={server.id}>
        <div className="wf-mcp-head">
          <div><b>{server.label || server.name}</b> <small className="wf-mono">{server.name}__*</small><small className="wf-mono">{host(server.url)}</small>
            <small>{server.hasToken ? `Token saved (ends in ${server.tokenHint})` : 'No token'} · {server.tools.length} tools{server.syncedAt ? ` · checked ${timeAgo(server.syncedAt)}` : ''}</small>
            {server.lastError ? <small className="wf-mcp-error">{server.lastError}</small> : null}</div>
          <div className="wf-mcp-head-actions">
            <button role="switch" aria-checked={server.enabled} aria-label={`${server.enabled ? 'Turn off' : 'Turn on'} ${server.label || server.name}`} className="wf-switch" disabled={busy} onClick={() => void run(async () => { await call({action: 'toggle', id: server.id, enabled: !server.enabled}); return `${server.label || server.name} ${server.enabled ? 'turned off' : 'turned on'}`; })}><span/></button>
            <button className="wf-secondary wf-small" disabled={busy} onClick={() => void run(async () => { const r = await call({action: 'connect', id: server.id}); return `Checked ${server.label || server.name}: ${r.tools} tools`; })}><RefreshCw size={13}/> Check tools</button>
            <button className="wf-icon" aria-label={`Edit ${server.name}`} onClick={() => setDraft({id: server.id, name: server.name, label: server.label, url: server.url, token: '', hasToken: server.hasToken, header: server.header, prefix: server.prefix, extra: '', preset: 'other'})}><Pencil size={15}/></button>
            <button className="wf-icon" aria-label={`Remove ${server.name}`} onClick={() => setConfirmDelete(server)}><Trash2 size={15}/></button>
          </div>
        </div>
        {server.tools.length ? <details className="wf-mcp-tools" open={server.tools.some(t => t.enabled) ? undefined : true}>
          <summary>{server.picked ? `${server.tools.length} tools your agents can use` : `${server.tools.filter(t => t.enabled).length} of ${server.tools.length} tools switched on`}</summary>
          {server.tools.map(t => <div className={`wf-mcp-tool ${t.enabled ? '' : 'off'} ${server.picked ? 'picked' : ''}`} key={t.name}>
            {/* SNOW's picks for GitHub and Supabase are always on, so only other servers get a switch per tool. */}
            {server.picked ? null : <button role="switch" aria-checked={t.enabled} aria-label={`${t.enabled ? 'Switch off' : 'Switch on'} ${t.name}`} className="wf-switch" disabled={busy} onClick={() => void run(async () => { await call({action: 'tool', id: server.id, tool: t.name, enabled: !t.enabled}); return `${t.name} ${t.enabled ? 'switched off' : 'switched on'}`; })}><span/></button>}
            <div><span className="wf-mono">{t.name}</span> <span className="wf-tag" data-status={t.readOnly === true ? 'complete' : 'held'}>{kind(t)}</span><small>{t.description.slice(0, 140)}</small></div>
            <div className="wf-segmented wf-mcp-approval" role="radiogroup" aria-label={`When ${t.name} is used`}>
              <button role="radio" aria-checked={t.approval === 'ask'} className={t.approval === 'ask' ? 'active' : ''} disabled={busy || !t.enabled} onClick={() => void run(async () => { await call({action: 'tool', id: server.id, tool: t.name, approval: 'ask'}); return `${t.name}: ask me first`; })}>Ask me first</button>
              <button role="radio" aria-checked={t.approval === 'auto'} className={t.approval === 'auto' ? 'active' : ''} disabled={busy || !t.enabled} onClick={() => void run(async () => { await call({action: 'tool', id: server.id, tool: t.name, approval: 'auto'}); return `${t.name}: runs on its own`; })}>Run on its own</button>
            </div>
            {t.enabled && t.approval === 'auto' && t.readOnly !== true ? <p className="wf-mcp-warn">This one can change things and will run without asking you.</p> : null}
          </div>)}
        </details> : <p className="wf-help">No tools yet. Press <b>Check tools</b> once the token is right.</p>}
      </article>) : <p className="wf-muted">Nothing connected yet. Add GitHub or Supabase above, or another MCP server.</p>}
    </section>

    <VercelCard busy={busy} act={act}/>

    {history.length ? <details className="wf-card wf-mcp-history"><summary>Recent actions ({history.length})</summary>
      {history.map(a => <div key={a.id} className="wf-mcp-hist"><span className="wf-tag" data-status={a.status === 'done' ? 'complete' : a.status === 'rejected' ? 'queued' : 'failed'}>{a.status}</span><span className="wf-mono">{a.tool}</span><small>{timeAgo(a.decided_at || a.created_at)} · {a.result.slice(0, 120)}</small></div>)}
    </details> : null}

    {draft ? <Modal label={draft.id ? 'Edit service' : `Add ${PRESETS[draft.preset].title}`} onClose={() => setDraft(null)}>
      <div className="wf-modal-head"><div><h2>{draft.id ? 'Edit service' : `Add ${PRESETS[draft.preset].title}`}</h2><p>{PRESETS[draft.preset].help}</p></div><button className="wf-icon" onClick={() => setDraft(null)} aria-label="Close"><X size={18}/></button></div>
      <form className="wf-form" onSubmit={e => { e.preventDefault(); void save(); }}>
        <label>Short name <span className="wf-help">2–20 lowercase letters or numbers. Tools become <span className="wf-mono">{draft.name || 'name'}__tool</span>.</span><input required value={draft.name} onChange={e => setDraft({...draft, name: e.target.value.toLowerCase()})} placeholder="github"/></label>
        <label>Label <input value={draft.label} onChange={e => setDraft({...draft, label: e.target.value})} placeholder="GitHub"/></label>
        <label>Server address <input required type="text" inputMode="url" value={draft.url} onChange={e => setDraft({...draft, url: e.target.value})}/></label>
        <label>Token <span className="wf-help">{draft.hasToken ? 'Saved. Leave blank to keep it.' : 'Encrypted after saving, never shown again. Keep it out of chat.'}</span><input type="password" autoComplete="off" value={draft.token} onChange={e => setDraft({...draft, token: e.target.value})}/></label>
        <details className="wf-advanced"><summary>Advanced · header and extra headers</summary>
          <label>Header name<input value={draft.header} onChange={e => setDraft({...draft, header: e.target.value})}/></label>
          <label>Before the token <span className="wf-help">Usually “Bearer ” (with the space).</span><input value={draft.prefix} onChange={e => setDraft({...draft, prefix: e.target.value})}/></label>
          <label>Extra headers, one per line <span className="wf-help">Not secret. For example limiting which tool groups a server offers. Name: value</span><textarea rows={3} value={draft.extra} onChange={e => setDraft({...draft, extra: e.target.value})}/></label>
        </details>
        <button className="wf-primary" disabled={busy}>{busy ? 'Saving…' : draft.id ? 'Save' : 'Save and connect'}</button>
      </form>
    </Modal> : null}

    {confirmDelete ? <Modal label="Remove service" role="alertdialog" onClose={() => setConfirmDelete(null)}>
      <div className="wf-modal-head"><div><h2>Remove {confirmDelete.label || confirmDelete.name}?</h2><p>Its token is deleted from SNOW, its tools are taken off every nametag, and anything waiting for approval is dropped. This doesn’t revoke the token on the service itself; do that there too.</p></div></div>
      <div className="wf-actions"><button className="wf-secondary" data-autofocus onClick={() => setConfirmDelete(null)}>Cancel</button>
        <button className="wf-danger" disabled={busy} onClick={() => { const s = confirmDelete; setConfirmDelete(null); void run(async () => { await call({action: 'delete', id: s.id}); return `Removed ${s.label || s.name}`; }); }}>Remove</button></div>
    </Modal> : null}
  </div>;
}

// Vercel is not an MCP service for SNOW (its MCP server only accepts apps Vercel has reviewed), so SNOW keeps the token
// itself for its built-in deploy tool. The token is checked against Vercel before it is saved.
type VercelState = {connected: boolean; hint: string; meta: {username?: string; teamSlug?: string; teamName?: string}; checkedAt: string | null; lastError: string};

async function callServices(body: unknown) {
  const response = await fetch('/api/services', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
  const data = await response.json() as any;
  if (!response.ok) throw Error(data.error || 'Request failed');
  return data;
}

function VercelCard({busy, act}: {busy: boolean; act: (work: () => Promise<string | void>) => Promise<void>}) {
  const [state, setState] = useState<VercelState | null>(null);
  const [editing, setEditing] = useState(false);
  const [token, setToken] = useState('');
  const [confirmRemove, setConfirmRemove] = useState(false);
  const refresh = useCallback(async () => {
    try { const d = await (await fetch('/api/services')).json() as {services?: (VercelState & {service: string})[]}; setState(d.services?.find(s => s.service === 'vercel') || null); }
    catch { setState(null); }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);
  const run = (work: () => Promise<string | void>) => act(async () => { try { return await work(); } finally { await refresh(); } });
  const where = state?.meta.teamName || state?.meta.teamSlug ? `team ${state.meta.teamName || state.meta.teamSlug}` : state?.meta.username ? `account ${state.meta.username}` : '';

  return <section className="wf-card wf-mcp-vercel">
    <div className="wf-card-heading"><h2>Vercel</h2>{state?.connected ? <span className="wf-tag" data-status={state.lastError ? 'failed' : 'complete'}>{state.lastError ? 'check failed' : 'connected'}</span> : null}</div>
    <p className="wf-help">For deploying finished apps. Vercel’s own MCP server only accepts apps Vercel has reviewed, so SNOW keeps your Vercel token itself and uses it in its built-in deploy tool, which waits for your approval like the others. Make the token at vercel.com/account/settings/tokens, limited to your team, with an expiry.</p>
    {state?.connected && !editing ? <div className="wf-mcp-server-row">
      <div><b>Token saved</b> <span className="wf-muted">(ends in {state.hint})</span>
        <small>{where ? `Reaches ${where}` : 'Checked with Vercel'}{state.checkedAt ? ` · checked ${timeAgo(state.checkedAt)}` : ''}</small>
        {state.lastError ? <p className="wf-flag-banner" role="alert">{state.lastError}</p> : null}</div>
      <div className="wf-actions">
        <button className="wf-secondary wf-small" disabled={busy} onClick={() => void run(async () => { await callServices({action: 'check', service: 'vercel'}); return 'Vercel token still works'; })}><RefreshCw size={14}/> Check</button>
        <button className="wf-icon" aria-label="Replace Vercel token" disabled={busy} onClick={() => { setToken(''); setEditing(true); }}><Pencil size={15}/></button>
        <button className="wf-icon" aria-label="Remove Vercel token" disabled={busy} onClick={() => setConfirmRemove(true)}><Trash2 size={15}/></button>
      </div>
    </div> : <form className="wf-form wf-mcp-vercel-form" onSubmit={e => { e.preventDefault(); void run(async () => { const r = await callServices({action: 'save', service: 'vercel', token}); setToken(''); setEditing(false); return `Vercel connected${r.meta?.teamName ? ` (team ${r.meta.teamName})` : ''}`; }); }}>
      <label>Vercel token <span className="wf-help">Encrypted after saving, never shown again. Keep it out of chat.</span>
        <input type="password" autoComplete="off" required value={token} onChange={e => setToken(e.target.value)} placeholder="Paste your Vercel token"/></label>
      <div className="wf-actions">
        {editing ? <button type="button" className="wf-secondary wf-small" onClick={() => { setEditing(false); setToken(''); }}>Cancel</button> : null}
        <button type="submit" className="wf-primary wf-small" disabled={busy || !token.trim()}><Check size={14}/> Save and check</button>
      </div>
    </form>}
    {confirmRemove ? <Modal label="Remove Vercel" onClose={() => setConfirmRemove(false)}>
      <div className="wf-modal-head"><div><h2>Remove the Vercel token?</h2><p>SNOW forgets the token and can no longer deploy. Nothing changes on Vercel; to cancel the token itself, delete it in Vercel’s token settings.</p></div><button className="wf-icon" onClick={() => setConfirmRemove(false)} aria-label="Close"><X size={18}/></button></div>
      <div className="wf-actions"><button className="wf-secondary" onClick={() => setConfirmRemove(false)}>Keep it</button>
        <button className="wf-danger" disabled={busy} onClick={() => { setConfirmRemove(false); void run(async () => { await callServices({action: 'remove', service: 'vercel'}); return 'Vercel token removed from SNOW'; }); }}>Remove</button></div>
    </Modal> : null}
  </section>;
}
