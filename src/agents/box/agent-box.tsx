'use client';
import {useEffect, useRef, useState} from 'react';
import {Activity, AlertTriangle, ArrowDown, ArrowUp, ArrowUpDown, Bot, Copy, Pencil, Plus, Power, Trash2, X, Zap} from 'lucide-react';
import {HEALTH, needsAttention, providerHost, timeAgo, type Model} from '@/lib/helpers/model-types';
import {rankModels, whyChosen} from '@/agents/core/model-rank';
import Modal from '@/components/workspace/modals/modal';

type SortKey = 'role' | 'added';
type Menu = {model: Model; x: number; y: number};
const role = (m: Model) => m.specialization.toLowerCase();
const shortDate = (iso: string) => new Date(iso).toLocaleDateString([], {month: 'short', day: 'numeric', year: 'numeric'});
const name = (m: Model) => `${m.specialization} · ${m.model}`;

export default function AgentBox({models, busy, checking, onAdd, onEdit, onToggle, onCheck, onDuplicate, onDelete}: {
  models: Model[]; busy: boolean; checking: string | null;
  onAdd: () => void; onEdit: (model: Model) => void; onToggle: (model: Model) => void; onCheck: (id?: string, deep?: boolean) => void;
  onDuplicate: (model: Model) => void; onDelete: (model: Model) => Promise<void>;
}) {
  const [sort, setSort] = useState<{key: SortKey; asc: boolean}>({key: 'added', asc: false});
  const [menu, setMenu] = useState<Menu | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<Model | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  // Close the context menu on outside click, Escape, scroll or resize.
  useEffect(() => {
    if (!menu) return;
    const close = (event: Event) => { if (!(event instanceof MouseEvent) || !menuRef.current?.contains(event.target as Node)) setMenu(null); };
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') setMenu(null); };
    menuRef.current?.querySelector('button')?.focus();
    window.addEventListener('mousedown', close); window.addEventListener('resize', close); window.addEventListener('keydown', key);
    document.addEventListener('scroll', close, true);
    return () => { window.removeEventListener('mousedown', close); window.removeEventListener('resize', close); window.removeEventListener('keydown', key); document.removeEventListener('scroll', close, true); };
  }, [menu]);

  function openMenu(model: Model, x: number, y: number) {
    const width = 260, height = 280;
    setMenu({model, x: Math.min(x, window.innerWidth - width - 8), y: Math.min(y, window.innerHeight - height - 8)});
  }
  const choose = (action: () => void) => () => { setMenu(null); action(); };

  // "In use" is the Manager's current pick for each role, ranked by need (agents/core/model-rank.ts).
  const primary = new Map<string, string>();
  for (const r of new Set(models.filter(m => m.enabled).map(role))) {
    const ranked = rankModels(models, r, {exactOnly: true});
    if (ranked[0]) primary.set(ranked[0].id, whyChosen(ranked));
  }
  const signature = (m: Model) => `${role(m)}|${m.model.toLowerCase()}|${providerHost(m.endpoint)}`;
  const duplicates = new Set(models.filter(m => models.some(o => o.id !== m.id && signature(o) === signature(m))).map(m => m.id));
  const flagged = models.filter(needsAttention);
  const sorted = [...models].sort((a, b) => {
    const order = sort.key === 'added' ? a.created_at.localeCompare(b.created_at) : role(a).localeCompare(role(b)) || a.created_at.localeCompare(b.created_at);
    return sort.asc ? order : -order;
  });

  const header = (key: SortKey, label: string) => <button className="wf-sort" onClick={() => setSort({key, asc: sort.key === key ? !sort.asc : key === 'role'})} aria-label={`Sort by ${label}`}>
    {label} {sort.key === key ? (sort.asc ? <ArrowUp size={12}/> : <ArrowDown size={12}/>) : <ArrowUpDown size={12}/>}
  </button>;

  return <div className="wf-content wf-user-pages">
    <div className="wf-heading">
      <div><small>YOUR WORKSPACE</small><h1>Agent box</h1><p>Connect models to the roles your agents need. The Manager picks by need: working models first, then exact role over General, then a big-enough context window, then speed. Click a model for options.</p></div>
      <button className="wf-primary" onClick={onAdd}><Plus size={15}/> Add model</button>
    </div>

    {flagged.length ? <div className="wf-flag-banner" role="status">
      <AlertTriangle size={17}/>
      <div><b>{flagged.length} {flagged.length === 1 ? 'model needs' : 'models need'} attention</b><span>{flagged.map(m => `${name(m)}: ${HEALTH[m.health].label}`).join(' · ')}</span></div>
    </div> : null}

    <section className="wf-card">
      <div className="wf-card-heading">
        <h2>{models.length} {models.length === 1 ? 'model' : 'models'}</h2>
        <span>{models.filter(m => m.enabled).length} enabled{duplicates.size ? ` · ${duplicates.size} duplicates` : ''}
          <button className="wf-secondary wf-small" disabled={busy || !!checking} onClick={() => onCheck()}><Activity size={13}/> {checking === 'all' ? 'Scanning…' : 'Scan all'}</button>
        </span>
      </div>

      {models.length ? <table className="wf-model-table">
        <thead><tr>
          <th className="wf-col-on">On</th><th>{header('role', 'Role')}</th><th>Model</th><th>Health</th><th>{header('added', 'Added')}</th>
        </tr></thead>
        <tbody>{sorted.map(model => {
          const health = HEALTH[model.health] || HEALTH.unchecked;
          const isChecking = checking === model.id || (checking === 'all' && !!model.enabled);
          return <tr key={model.id} className={`wf-model-row ${model.enabled ? '' : 'off'} ${menu?.model.id === model.id ? 'selected' : ''}`}
            tabIndex={0} aria-haspopup="menu" aria-label={`${name(model)}, options`}
            onClick={event => openMenu(model, event.clientX, event.clientY)}
            onContextMenu={event => { event.preventDefault(); openMenu(model, event.clientX, event.clientY); }}
            onKeyDown={event => { if (['Enter', ' ', 'ContextMenu'].includes(event.key)) { event.preventDefault(); const r = event.currentTarget.getBoundingClientRect(); openMenu(model, r.left + 60, r.bottom - 8); } }}>
            <td className="wf-col-on" data-label="On" onClick={event => event.stopPropagation()}>
              <button role="switch" aria-checked={!!model.enabled} aria-label={`${model.enabled ? 'Disable' : 'Enable'} ${model.model}`} className="wf-switch" disabled={busy} onClick={() => onToggle(model)} onKeyDown={event => event.stopPropagation()}><span/></button>
            </td>
            <td data-label="Role"><b>{model.specialization}</b><div className="wf-cell-tags">
              <span className="wf-tag" data-status={!model.enabled ? 'paused' : primary.has(model.id) ? 'complete' : 'queued'} title={primary.get(model.id) ? `Chosen: ${primary.get(model.id)}` : undefined}>{!model.enabled ? 'Off' : primary.has(model.id) ? 'In use' : 'Backup'}</span>
              {duplicates.has(model.id) ? <span className="wf-tag" data-status="held">Duplicate</span> : null}
            </div></td>
            <td data-label="Model"><span className="wf-mono wf-model-id">{model.model}</span><small>{providerHost(model.endpoint)} · key …{model.key_hint} · {Math.round(model.context_limit / 1000)}K</small></td>
            <td data-label="Health">
              {isChecking ? <span className="wf-tag" data-status="running">Checking</span>
                : <span className="wf-tag" data-status={model.enabled ? health.tone : 'paused'} title={model.health_detail || undefined}>{health.label}{model.health === 'healthy' && model.health_latency ? ` · ${(model.health_latency / 1000).toFixed(1)}s` : ''}</span>}
              {model.checked_at ? <small>checked {timeAgo(model.checked_at)}</small> : null}
            </td>
            <td data-label="Added"><time dateTime={model.created_at} title={new Date(model.created_at).toLocaleString()}>{timeAgo(model.created_at)}</time>
              <small>{model.updated_at ? <>edited {timeAgo(model.updated_at)}</> : shortDate(model.created_at)}</small></td>
          </tr>;
        })}</tbody>
      </table> : <div className="wf-empty">
        <Bot size={30}/><h3>No models connected</h3>
        <p>Add a General or Curator model for chat, then specialist models for assigned roles.</p>
      </div>}
    </section>

    {menu ? <div ref={menuRef} className="wf-menu" role="menu" aria-label={`Options for ${name(menu.model)}`} style={{left: menu.x, top: menu.y}}
      onKeyDown={event => {
        const items = [...(menuRef.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') || [])];
        const index = items.indexOf(document.activeElement as HTMLButtonElement);
        if (event.key === 'ArrowDown') { event.preventDefault(); items[(index + 1) % items.length]?.focus(); }
        if (event.key === 'ArrowUp') { event.preventDefault(); items[(index - 1 + items.length) % items.length]?.focus(); }
      }}>
      <div className="wf-menu-title">{menu.model.specialization}<small>{menu.model.model}</small></div>
      <button role="menuitem" onClick={choose(() => onEdit(menu.model))}><Pencil size={14}/> Edit</button>
      <button role="menuitem" onClick={choose(() => onDuplicate(menu.model))} disabled={busy}><Copy size={14}/> Duplicate with same key</button>
      <button role="menuitem" onClick={choose(() => onCheck(menu.model.id))} disabled={busy || !!checking}><Activity size={14}/> Scan now <small>free</small></button>
      <button role="menuitem" onClick={choose(() => onCheck(menu.model.id, true))} disabled={busy || !!checking}><Zap size={14}/> Test with a real reply <small>uses tokens</small></button>
      <button role="menuitem" onClick={choose(() => onToggle(menu.model))} disabled={busy}><Power size={14}/> {menu.model.enabled ? 'Turn off' : 'Turn on'}</button>
      <hr/>
      <button role="menuitem" className="danger" onClick={choose(() => setConfirmDelete(menu.model))} disabled={busy}><Trash2 size={14}/> Delete…</button>
    </div> : null}

    {confirmDelete ? <Modal label="Delete this model?" className="wf-modal wf-confirm" role="alertdialog" onClose={() => setConfirmDelete(null)}>
        <div className="wf-modal-head">
          <span className="wf-confirm-icon"><Trash2 size={18}/></span>
          <button className="wf-icon" onClick={() => setConfirmDelete(null)} aria-label="Close"><X size={18}/></button>
        </div>
        <h2 id="wf-delete-title">Delete this model?</h2>
        <p id="wf-delete-body"><b>{name(confirmDelete)}</b> ({providerHost(confirmDelete.endpoint)}, key …{confirmDelete.key_hint}) and its saved API key will be removed. This can't be undone.{primary.has(confirmDelete.id) ? ' It is currently in use; the Manager will fall back to the next model for this role.' : ''}</p>
        <div className="wf-actions wf-confirm-actions">
          <button className="wf-secondary" data-autofocus onClick={() => setConfirmDelete(null)}>Cancel</button>
          <button className="wf-danger" disabled={busy} onClick={() => { const target = confirmDelete; setConfirmDelete(null); void onDelete(target); }}><Trash2 size={14}/> Delete model</button>
        </div>
    </Modal> : null}
  </div>;
}
