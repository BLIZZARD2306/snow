'use client';
import {Fragment, useState} from 'react';
import {ArrowDown, ArrowUp, ArrowUpDown, ChevronDown, Copy, Pencil, Plus, Save, Search, Tag, Trash2, Wrench, X} from 'lucide-react';
import Modal from '@/components/workspace/modals/modal';
import {Markdown} from '@/components/workspace/chat/message-body';
import {timeAgo} from '@/lib/helpers/model-types';

export type Role = {id: string; name: string; description: string; tools: string[]; created_at?: string};
export type ToolOption = {name: string; label: string; description: string; custom: boolean};
type Draft = {id: string; name: string; instructions: string; abilities: string[]};
type SortKey = 'name' | 'added';

const EMPTY: Draft = {id: '', name: '', instructions: '', abilities: []};
const fromRole = (role: Role): Draft => ({id: role.id, name: role.name, instructions: role.description, abilities: [...role.tools]});
const same = (a: Draft, b: Draft) => a.name === b.name && a.instructions === b.instructions && [...a.abilities].sort().join() === [...b.abilities].sort().join();
// First paragraph of the instructions (wrapped lines joined), for the table's summary column.
const summary = (text: string) => {
  const lines = text.split('\n').map(l => l.trim());
  const start = lines.findIndex(l => l && !l.startsWith('#'));
  if (start < 0) return '';
  const end = lines.findIndex((l, i) => i > start && (!l || l.startsWith('#')));
  return lines.slice(start, end < 0 ? undefined : end).join(' ').replace(/\*\*|`/g, '').replace(/^[-*•]\s+|^\d+[.)]\s+/, '').slice(0, 160);
};

async function post(body: unknown) {
  const response = await fetch('/api/roles', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
  const data = await response.json() as {error?: string; id?: string};
  if (!response.ok) throw Error(data.error || 'Request failed');
  return data;
}

export default function RoleCatalog({roles, toolOptions, busy, act, openTools}: {
  roles: Role[]; toolOptions: ToolOption[]; busy: boolean; act: (work: () => Promise<string | void>) => Promise<void>; openTools: () => void;
}) {
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [sort, setSort] = useState<{key: SortKey; asc: boolean}>({key: 'name', asc: true});
  const [filter, setFilter] = useState('');
  const [editor, setEditor] = useState<{draft: Draft; loaded: Draft} | null>(null); // open only when creating or editing
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<Role | null>(null);
  const [notice, setNotice] = useState('');
  const [dragging, setDragging] = useState(false);

  const labelOf = (name: string) => toolOptions.find(t => t.name === name)?.label || name;
  const dirty = !!editor && !same(editor.draft, editor.loaded);
  const setDraft = (draft: Draft) => setEditor(current => current && {...current, draft});
  const openEditor = (draft: Draft) => { setEditor({draft, loaded: draft}); setNotice(''); };
  const closeEditor = () => { if (dirty) setConfirmDiscard(true); else setEditor(null); };
  const toggle = (id: string) => setExpanded(current => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });

  const q = filter.trim().toLowerCase();
  const rows = roles
    .filter(role => !q || `${role.name} ${role.description} ${role.tools.join(' ')}`.toLowerCase().includes(q))
    .sort((a, b) => {
      const order = sort.key === 'name' ? a.name.localeCompare(b.name) : (a.created_at || '').localeCompare(b.created_at || '');
      return sort.asc ? order : -order;
    });
  const header = (key: SortKey, label: string) => <button className="wf-sort" onClick={() => setSort({key, asc: sort.key === key ? !sort.asc : key === 'name'})} aria-label={`Sort by ${label}`}>
    {label} {sort.key === key ? (sort.asc ? <ArrowUp size={12}/> : <ArrowDown size={12}/>) : <ArrowUpDown size={12}/>}
  </button>;

  async function importFile(file?: File) {
    if (!file || !editor) return;
    if (!/\.(md|markdown|txt)$/i.test(file.name)) { setNotice('Drop a Markdown or plain-text file.'); return; }
    if (file.size > 100000) { setNotice('The file must be under 100 KB.'); return; }
    const text = await file.text();
    setDraft({...editor.draft, instructions: text, name: editor.draft.name.trim() ? editor.draft.name : file.name.replace(/\.(md|markdown|txt)$/i, '').replace(/[-_]+/g, ' ')});
    setNotice(`${file.name} loaded. Review the instructions, then save the role.`);
  }

  const save = () => editor && act(async () => {
    const {draft} = editor;
    const data = await post({action: 'save', id: draft.id || undefined, name: draft.name, description: draft.instructions, tools: draft.abilities});
    setEditor(null);
    if (data.id) setExpanded(current => new Set(current).add(data.id!));
    return `Saved nametag “${draft.name.trim()}”`;
  });

  const draft = editor?.draft;

  return <div className="wf-content wf-user-pages">
    <div className="wf-heading">
      <div><small>YOUR WORKSPACE</small><h1>Nametags</h1><p>Each role’s identity and operating instructions. Click a role to read it; edit or create one from here.</p></div>
      <button className="wf-primary" onClick={() => openEditor(EMPTY)}><Plus size={15}/> New role</button>
    </div>

    <section className="wf-card">
      <div className="wf-card-heading">
        <h2>{roles.length} {roles.length === 1 ? 'role' : 'roles'}</h2>
        {roles.length > 3 ? <label className="wf-settings-search wf-role-filter"><Search size={14}/><input value={filter} onChange={e => setFilter(e.target.value)} placeholder="Filter roles" aria-label="Filter roles"/></label> : null}
      </div>

      {roles.length ? <table className="wf-model-table wf-role-table">
        <thead><tr><th className="wf-col-toggle"><span className="wf-sr">Expand</span></th><th>{header('name', 'Role')}</th><th>Abilities</th><th>Instructions</th><th>{header('added', 'Added')}</th></tr></thead>
        <tbody>{rows.map(role => {
          const open = expanded.has(role.id);
          return <Fragment key={role.id}>
            <tr className={`wf-role-row ${open ? 'open' : ''}`} tabIndex={0} aria-expanded={open} aria-controls={`role-${role.id}`} onClick={() => toggle(role.id)}
              onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); toggle(role.id); } }}>
              <td className="wf-col-toggle"><ChevronDown size={16} className="wf-accordion-chevron"/></td>
              <td data-label="Role"><b>{role.name}</b></td>
              <td data-label="Abilities">{role.tools.length ? <div className="wf-cell-tags">{role.tools.map(t => <span key={t} className="wf-tag" data-status="queued">{labelOf(t)}</span>)}</div> : <small>None</small>}</td>
              <td data-label="Instructions"><span className="wf-role-summary">{summary(role.description) || '—'}</span><small>{role.description.length.toLocaleString()} characters</small></td>
              <td data-label="Added">{role.created_at ? <><time dateTime={role.created_at} title={new Date(role.created_at).toLocaleString()}>{timeAgo(role.created_at)}</time></> : '—'}</td>
            </tr>
            {open ? <tr className="wf-role-detail" id={`role-${role.id}`}><td colSpan={5}>
              <div className="wf-role-preview wf-message-text"><Markdown text={role.description} soft/></div>
              <div className="wf-tool-actions">
                <button className="wf-secondary wf-small" onClick={() => openEditor(fromRole(role))}><Pencil size={13}/> Edit</button>
                <button className="wf-secondary wf-small" onClick={() => openEditor({...fromRole(role), id: '', name: `${role.name} copy`})}><Copy size={13}/> Use as template</button>
                <button className="wf-icon wf-delete" aria-label={`Delete ${role.name}`} title="Delete" onClick={() => setConfirmDelete(role)}><Trash2 size={15}/></button>
              </div>
            </td></tr> : null}
          </Fragment>;
        })}</tbody>
      </table> : <div className="wf-empty">
        <Tag size={30}/><h3>No roles yet</h3>
        <p>A nametag gives an agent its identity: purpose, responsibilities, boundaries and abilities.</p>
        <button className="wf-primary" onClick={() => openEditor(EMPTY)}><Plus size={15}/> New role</button>
      </div>}
      {roles.length && !rows.length ? <p className="wf-panel-note">No roles match “{filter}”.</p> : null}
    </section>

    {editor && draft ? <Modal label={draft.id ? `Edit ${editor.loaded.name}` : 'New role'} className="wf-modal wf-role-modal" onClose={closeEditor}>
      <div className="wf-modal-head">
        <div><h2>{draft.id ? `Edit “${editor.loaded.name}”` : 'New role'}</h2><p>Write the agent’s identity in Markdown and choose what it’s allowed to use.</p></div>
        <button className="wf-icon" onClick={closeEditor} aria-label="Close"><X size={18}/></button>
      </div>
      <form className="wf-form" onSubmit={event => { event.preventDefault(); void save(); }}>
        <label>Role name<input data-autofocus required maxLength={80} value={draft.name} onChange={e => setDraft({...draft, name: e.target.value})} placeholder="e.g. Frontdesk"/></label>
        <label>Agent instructions (Markdown)<span className="wf-help">Purpose, responsibilities, boundaries, workflow, handoffs and output format. You can also drop a Markdown or text file here.</span>
          <textarea className={dragging ? 'wf-drop-active' : ''} required rows={16} maxLength={100000} value={draft.instructions} onChange={e => setDraft({...draft, instructions: e.target.value})}
            onDragOver={e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; setDragging(true); } }}
            onDragLeave={() => setDragging(false)}
            onDrop={e => { if (e.dataTransfer.files.length) { e.preventDefault(); setDragging(false); void importFile(e.dataTransfer.files[0]); } }}
            placeholder={'# Frontdesk\n\n## Purpose\n...\n\n## Responsibilities\n...\n\n## Boundaries and handoffs\n...'}/></label>
        <fieldset className="wf-abilities">
          <legend>Abilities <span className="wf-help">Tools this role may use. Leave all unticked for a writing-only agent.</span></legend>
          <div className="wf-ability-list">{toolOptions.map(tool => <label key={tool.name} className={`wf-ability ${draft.abilities.includes(tool.name) ? 'on' : ''}`} title={tool.description}>
            <input type="checkbox" checked={draft.abilities.includes(tool.name)} onChange={e => setDraft({...draft, abilities: e.target.checked ? [...draft.abilities, tool.name] : draft.abilities.filter(t => t !== tool.name)})}/>
            <span>{tool.label}</span>{tool.custom ? <small>yours</small> : null}
          </label>)}
          <button type="button" className="wf-secondary wf-small" onClick={openTools}><Wrench size={13}/> Manage tools</button></div>
        </fieldset>
        {notice ? <p className="wf-role-notice" role="status">{notice}</p> : null}
        <div className="wf-role-actions">
          <span>{draft.instructions.length.toLocaleString()} / 100,000 characters{dirty ? ' · unsaved changes' : ''}</span>
          <button type="button" className="wf-secondary" onClick={closeEditor}>Cancel</button>
          <button type="submit" className="wf-primary" disabled={busy || !draft.name.trim() || !draft.instructions.trim() || (!!draft.id && !dirty)}><Save size={15}/> {draft.id ? 'Save changes' : 'Add role'}</button>
        </div>
      </form>
    </Modal> : null}

    {confirmDiscard ? <Modal label="Discard unsaved changes?" className="wf-modal wf-confirm" role="alertdialog" onClose={() => setConfirmDiscard(false)}>
      <div className="wf-modal-head"><span className="wf-confirm-icon"><Pencil size={18}/></span><button className="wf-icon" onClick={() => setConfirmDiscard(false)} aria-label="Close"><X size={18}/></button></div>
      <h2>Discard unsaved changes?</h2>
      <p>Your edits to <b>{draft?.name || 'this new role'}</b> haven’t been saved and will be lost.</p>
      <div className="wf-actions wf-confirm-actions">
        <button className="wf-secondary" data-autofocus onClick={() => setConfirmDiscard(false)}>Keep editing</button>
        <button className="wf-danger" onClick={() => { setConfirmDiscard(false); setEditor(null); }}>Discard changes</button>
      </div>
    </Modal> : null}

    {confirmDelete ? <Modal label="Delete this role?" className="wf-modal wf-confirm" role="alertdialog" onClose={() => setConfirmDelete(null)}>
      <div className="wf-modal-head"><span className="wf-confirm-icon"><Trash2 size={18}/></span><button className="wf-icon" onClick={() => setConfirmDelete(null)} aria-label="Close"><X size={18}/></button></div>
      <h2>Delete this role?</h2>
      <p><b>{confirmDelete.name}</b> will be removed from your catalog. Existing project history remains, but new work for this role will run without its instructions. This can’t be undone.</p>
      <div className="wf-actions wf-confirm-actions">
        <button className="wf-secondary" data-autofocus onClick={() => setConfirmDelete(null)}>Cancel</button>
        <button className="wf-danger" disabled={busy} onClick={() => { const target = confirmDelete; setConfirmDelete(null); void act(async () => {
          await post({action: 'delete', id: target.id});
          return `Deleted nametag “${target.name}”`;
        }); }}><Trash2 size={14}/> Delete role</button>
      </div>
    </Modal> : null}
  </div>;
}
