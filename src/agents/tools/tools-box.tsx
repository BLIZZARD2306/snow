'use client';
import {useState, type ReactNode} from 'react';
import {KeyRound, Pencil, Play, Plus, Trash2, Webhook, X} from 'lucide-react';
import Modal from '@/components/workspace/modals/modal';
import {timeAgo} from '@/lib/helpers/model-types';

export type ToolParam = {name: string; type: 'string' | 'number' | 'boolean'; description: string; required: boolean};
export type BuiltinTool = {name: string; label: string; description: string; params: ToolParam[]};
export type CustomTool = {id: string; name: string; description: string; url: string; method: 'GET' | 'POST'; params: ToolParam[]; secret_header: string; secret_hint: string; enabled: number; created_at: string; updated_at: string | null};
export type ToolCatalog = {builtin: BuiltinTool[]; custom: CustomTool[]; mcp?: {name: string; label: string; description: string}[]};
type Role = {name: string; tools: string[]};
type Draft = {id?: string; name: string; description: string; url: string; method: 'GET' | 'POST'; params: ToolParam[]; secretHeader: string; secret: string; secretHint: string; enabled: boolean};

const EMPTY: Draft = {name: '', description: '', url: 'https://', method: 'POST', params: [{name: 'query', type: 'string', description: '', required: true}], secretHeader: '', secret: '', secretHint: '', enabled: true};

async function post(body: unknown) {
  const response = await fetch('/api/tools', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
  const data = await response.json() as {error?: string; result?: {ok: boolean; output: string}; ms?: number};
  if (!response.ok) throw Error(data.error || 'Request failed');
  return data;
}

export default function ToolsBox({catalog, roles, busy, act, children}: {
  catalog: ToolCatalog; roles: Role[]; busy: boolean; act: (work: () => Promise<string | void>) => Promise<void>; children?: ReactNode;
}) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [trying, setTrying] = useState<(BuiltinTool | CustomTool) | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<CustomTool | null>(null);
  const usedBy = (name: string) => roles.filter(r => r.tools.includes(name)).map(r => r.name);

  const usage = (name: string) => { const list = usedBy(name); return <small className="wf-tool-usage">{list.length ? <>Used by {list.join(', ')}</> : 'Not on any nametag yet — tick it under Abilities in Nametags'}</small>; };
  const inputs = (params: ToolParam[]) => params.length ? <div className="wf-tool-inputs">{params.map(p => <span key={p.name} className="wf-mono" title={p.description}>{p.name}{p.required ? '' : '?'}: {p.type}</span>)}</div> : null;

  const save = () => draft && act(async () => {
    await post({...draft, action: 'save'});
    setDraft(null);
    return `Saved tool “${draft.name}”`;
  });

  return <div className="wf-content wf-user-pages">
    <div className="wf-heading">
      <div><small>YOUR WORKSPACE</small><h1>Tools</h1><p>Abilities your agents can use. Give a role tools under <b>Abilities</b> in Nametags; the Manager runs each call on the server and lists it under the block’s output.</p></div>
      <button className="wf-primary" onClick={() => setDraft({...EMPTY, params: EMPTY.params.map(p => ({...p}))})}><Plus size={15}/> New tool</button>
    </div>

    <section className="wf-card">
      <div className="wf-card-heading"><h2>Your tools</h2><span>{catalog.custom.length} connected</span></div>
      {catalog.custom.length ? <div className="wf-tool-grid">{catalog.custom.map(tool => <article className={`wf-tool ${tool.enabled ? '' : 'off'}`} key={tool.id}>
        <div className="wf-tool-head"><span className="wf-suggestion-icon"><Webhook size={16}/></span><div><b>{tool.name}</b><small className="wf-mono">{tool.method} {tool.url.replace(/^https:\/\//, '')}</small></div>
          <button role="switch" aria-checked={!!tool.enabled} aria-label={`${tool.enabled ? 'Disable' : 'Enable'} ${tool.name}`} className="wf-switch" disabled={busy}
            onClick={() => void act(async () => { await post({...tool, action: 'save', secretHeader: tool.secret_header, enabled: !tool.enabled}); return `Saved tool “${tool.name}”: turned ${tool.enabled ? 'off' : 'on'}`; })}><span/></button></div>
        <p>{tool.description}</p>{inputs(tool.params)}
        {tool.secret_header ? <small className="wf-tool-usage"><KeyRound size={11}/> {tool.secret_header}: …{tool.secret_hint}</small> : null}
        {usage(tool.name)}
        <small className="wf-tool-usage">Added {timeAgo(tool.created_at)}{tool.updated_at ? ` · edited ${timeAgo(tool.updated_at)}` : ''}</small>
        <div className="wf-tool-actions">
          <button className="wf-secondary wf-small" onClick={() => setTrying(tool)} disabled={!tool.enabled}><Play size={13}/> Try it</button>
          <button className="wf-secondary wf-small" onClick={() => setDraft({id: tool.id, name: tool.name, description: tool.description, url: tool.url, method: tool.method, params: tool.params.map(p => ({...p})), secretHeader: tool.secret_header, secret: '', secretHint: tool.secret_hint, enabled: !!tool.enabled})}><Pencil size={13}/> Edit</button>
          <button className="wf-icon wf-delete" aria-label={`Delete ${tool.name}`} title="Delete" onClick={() => setConfirmDelete(tool)}><Trash2 size={15}/></button>
        </div>
      </article>)}</div> : <div className="wf-empty">
        <Webhook size={30}/><h3>No custom tools yet</h3>
        <p>Connect any HTTPS endpoint — a webhook, your own API, an automation (Zapier, Make, n8n). Describe its inputs and agents can call it.</p>
        <button className="wf-primary" onClick={() => setDraft({...EMPTY, params: EMPTY.params.map(p => ({...p}))})}><Plus size={15}/> New tool</button>
      </div>}
    </section>

    {draft ? <Modal label={draft.id ? 'Edit tool' : 'New tool'} className="wf-modal wf-tool-modal" onClose={() => setDraft(null)}>
      <div className="wf-modal-head"><div><h2>{draft.id ? 'Edit tool' : 'New tool'}</h2><p>An HTTPS endpoint your agents can call with the inputs you describe.</p></div><button className="wf-icon" onClick={() => setDraft(null)} aria-label="Close"><X size={18}/></button></div>
      <form className="wf-form" onSubmit={event => { event.preventDefault(); void save(); }}>
        <label>Name <span className="wf-help">What agents call it: lowercase, numbers and underscores.</span><input data-autofocus required value={draft.name} onChange={e => setDraft({...draft, name: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '_')})} placeholder="lookup_order" className="wf-mono"/></label>
        <label>What it does <span className="wf-help">Agents decide when to use it from this, so be specific.</span><textarea required rows={3} value={draft.description} onChange={e => setDraft({...draft, description: e.target.value})} placeholder="Look up a bakery order by its order number and return status, items and pickup time."/></label>
        <div className="wf-tool-url">
          <label>Method<div className="wf-segmented" role="radiogroup" aria-label="Method">{(['GET', 'POST'] as const).map(m => <button type="button" key={m} role="radio" aria-checked={draft.method === m} className={draft.method === m ? 'active' : ''} onClick={() => setDraft({...draft, method: m})}>{m}</button>)}</div></label>
          <label>URL <span className="wf-help">{draft.method === 'GET' ? 'Inputs are added as ?query parameters.' : 'Inputs are sent as a JSON body.'}</span><input required type="url" value={draft.url} onChange={e => setDraft({...draft, url: e.target.value})} className="wf-mono"/></label>
        </div>
        <fieldset className="wf-tool-params">
          <legend>Inputs</legend>
          {draft.params.map((p, i) => <div className="wf-tool-param" key={i}>
            <input aria-label="Input name" value={p.name} onChange={e => { const params = [...draft.params]; params[i] = {...p, name: e.target.value.replace(/[^a-zA-Z0-9_]/g, '_')}; setDraft({...draft, params}); }} placeholder="name" className="wf-mono"/>
            <select aria-label="Input type" value={p.type} onChange={e => { const params = [...draft.params]; params[i] = {...p, type: e.target.value as ToolParam['type']}; setDraft({...draft, params}); }}><option value="string">text</option><option value="number">number</option><option value="boolean">yes/no</option></select>
            <input aria-label="Input description" value={p.description} onChange={e => { const params = [...draft.params]; params[i] = {...p, description: e.target.value}; setDraft({...draft, params}); }} placeholder="What to put here"/>
            <label className="wf-check"><input type="checkbox" checked={p.required} onChange={e => { const params = [...draft.params]; params[i] = {...p, required: e.target.checked}; setDraft({...draft, params}); }}/> required</label>
            <button type="button" className="wf-icon" aria-label={`Remove input ${p.name}`} onClick={() => setDraft({...draft, params: draft.params.filter((_, j) => j !== i)})}><X size={15}/></button>
          </div>)}
          {draft.params.length < 12 ? <button type="button" className="wf-secondary wf-small" onClick={() => setDraft({...draft, params: [...draft.params, {name: '', type: 'string', description: '', required: false}]})}><Plus size={13}/> Add input</button> : null}
        </fieldset>
        <details className="wf-advanced" open={!!draft.secretHeader}>
          <summary>Authentication (optional)</summary>
          <p>Sent as a header on every call. Encrypted like your API keys and never shown again.</p>
          <div className="wf-tool-url">
            <label>Header<input value={draft.secretHeader} onChange={e => setDraft({...draft, secretHeader: e.target.value})} placeholder="Authorization" className="wf-mono"/></label>
            <label>Value <span className="wf-help">{draft.secretHint ? `Saved: …${draft.secretHint}. Leave blank to keep it.` : 'For example: Bearer abc123'}</span><input type="password" autoComplete="off" value={draft.secret} onChange={e => setDraft({...draft, secret: e.target.value})}/></label>
          </div>
        </details>
        <button className="wf-primary" disabled={busy}>Save tool</button>
      </form>
    </Modal> : null}

    {trying ? <TryTool tool={trying} onClose={() => setTrying(null)}/> : null}

    {confirmDelete ? <Modal label="Delete this tool?" className="wf-modal wf-confirm" role="alertdialog" onClose={() => setConfirmDelete(null)}>
      <div className="wf-modal-head"><span className="wf-confirm-icon"><Trash2 size={18}/></span><button className="wf-icon" onClick={() => setConfirmDelete(null)} aria-label="Close"><X size={18}/></button></div>
      <h2>Delete this tool?</h2>
      <p><b>{confirmDelete.name}</b> and its saved secret will be removed. {usedBy(confirmDelete.name).length ? `${usedBy(confirmDelete.name).join(', ')} will lose this ability.` : ''} This can’t be undone.</p>
      <div className="wf-actions wf-confirm-actions">
        <button className="wf-secondary" data-autofocus onClick={() => setConfirmDelete(null)}>Cancel</button>
        <button className="wf-danger" disabled={busy} onClick={() => { const target = confirmDelete; setConfirmDelete(null); void act(async () => { await post({action: 'delete', id: target.id}); return `Deleted tool “${target.name}”`; }); }}><Trash2 size={14}/> Delete tool</button>
      </div>
    </Modal> : null}
    {children}
  </div>;
}

// Run a tool with sample inputs, straight from the browser — no model, no tokens.
function TryTool({tool, onClose}: {tool: BuiltinTool | CustomTool; onClose: () => void}) {
  const [args, setArgs] = useState<Record<string, string | boolean>>(() => Object.fromEntries(tool.params.map(p => [p.name, p.type === 'boolean' ? false : tool.name === 'web_fetch' ? 'https://example.com' : ''])));
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<{ok: boolean; output: string; ms: number} | null>(null);
  const run = async () => {
    setRunning(true); setResult(null);
    try { const data = await post({action: 'test', name: tool.name, id: 'id' in tool ? tool.id : undefined, args}); setResult({ok: !!data.result?.ok, output: data.result?.output ?? '', ms: data.ms ?? 0}); }
    catch (error) { setResult({ok: false, output: error instanceof Error ? error.message : 'Failed', ms: 0}); }
    finally { setRunning(false); }
  };
  return <Modal label={`Try ${tool.name}`} className="wf-modal wf-tool-modal" onClose={onClose}>
    <div className="wf-modal-head"><div><small>TRY IT · FREE</small><h2 className="wf-mono">{tool.name}</h2><p>Runs the tool directly with these inputs. No model is involved.</p></div><button className="wf-icon" onClick={onClose} aria-label="Close"><X size={18}/></button></div>
    <form className="wf-form" onSubmit={event => { event.preventDefault(); void run(); }}>
      {tool.params.map((p, i) => p.type === 'boolean'
        ? <label key={p.name} className="wf-check"><input type="checkbox" checked={!!args[p.name]} onChange={e => setArgs({...args, [p.name]: e.target.checked})}/> {p.name}</label>
        : <label key={p.name}>{p.name}{p.required ? '' : ' (optional)'} <span className="wf-help">{p.description}</span>
            <input data-autofocus={i === 0 ? true : undefined} type={p.type === 'number' ? 'number' : 'text'} value={String(args[p.name] ?? '')} onChange={e => setArgs({...args, [p.name]: e.target.value})} className="wf-mono"/></label>)}
      <button className="wf-primary" disabled={running}><Play size={14}/> {running ? 'Running…' : 'Run'}</button>
    </form>
    {result ? <div className={`wf-tool-result ${result.ok ? 'ok' : 'bad'}`}>
      <span className="wf-tag" data-status={result.ok ? 'complete' : 'failed'}>{result.ok ? 'Worked' : 'Failed'}{result.ms ? ` · ${(result.ms / 1000).toFixed(1)}s` : ''}</span>
      <pre className="wf-result">{result.output}</pre>
    </div> : null}
  </Modal>;
}
