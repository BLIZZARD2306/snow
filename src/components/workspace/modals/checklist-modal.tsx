'use client';
import {useEffect, useState} from 'react';
import {ChevronDown, ClipboardList, Database, Send, X} from 'lucide-react';
import Modal from './modal';
import {CORE_ROLES, formatGroceryList, parseGroceryList, type GroceryBlock} from '@/lib/factory/grocery';

// The Curator's interview checklist (HOTL #1). Categories and items come from
// the grocery templates in the user's RAG (folders named grocery-<category>),
// so the checklist mirrors the Librarian's storage one-to-one.

type Template = {id: number; category: string; content: string};
type Category = {category: string; description: string; blocks: GroceryBlock[]};

// The checklist order is the build order: data before the screens that use it.
const BUILD_ORDER = ['data', 'auth', 'core-pages', 'landing', 'messaging', 'payments', 'admin', 'deployment'];
const rank = (c: string) => { const i = BUILD_ORDER.indexOf(c); return i < 0 ? BUILD_ORDER.length : i; };
const describe =(content: string) => content.split('\n').map(l => l.trim()).find(l => l && !l.startsWith('#') && !/^category:/i.test(l) && !l.startsWith('-') && !l.startsWith('[')) || '';
const key = (c: string, b: number, i: number) => `${c}|${b}|${i}`;

export default function ChecklistModal({connected, load, roles, onClose, onSend, openConnections}: {
  connected: boolean; load: () => Promise<Template[]>; roles: string[];
  onClose: () => void; onSend: (message: string) => void; openConnections: () => void;
}) {
  const [categories, setCategories] = useState<Category[] | null>(null);
  const [error, setError] = useState('');
  const [brief, setBrief] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!connected) return;
    load().then(templates => setCategories([...templates].sort((a, b) => rank(a.category) - rank(b.category) || a.category.localeCompare(b.category)).map(t => ({
      category: t.category, description: describe(t.content),
      blocks: parseGroceryList(t.content, [...new Set([...CORE_ROLES, ...roles])]).blocks.filter(b => b.category !== 'validation'),
    })))).catch(e => setError(e instanceof Error ? e.message : 'Could not read the checklist'));
  }, [connected, load, roles]);

  const itemsOf = (c: Category) => c.blocks.flatMap((b, bi) => b.items.map((_, ii) => key(c.category, bi, ii)));
  const state = (c: Category) => { const keys = itemsOf(c); const n = keys.filter(k => picked.has(k)).length; return n === 0 ? 'none' : n === keys.length ? 'all' : 'some'; };
  const setMany = (keys: string[], on: boolean) => setPicked(current => { const next = new Set(current); for (const k of keys) { if (on) next.add(k); else next.delete(k); } return next; });
  const toggleOpen = (c: string) => setOpen(current => { const next = new Set(current); if (next.has(c)) next.delete(c); else next.add(c); return next; });

  // The ticked items, as a grocery list in build order (categories in the order shown).
  const selection: GroceryBlock[] = (categories || []).flatMap(c => c.blocks.map((b, bi) => ({...b, items: b.items.filter((_, ii) => picked.has(key(c.category, bi, ii)))})).filter(b => b.items.length));
  const count = selection.reduce((n, b) => n + b.items.length, 0);

  function send() {
    const base = formatGroceryList(selection);
    onSend(`Plan this project: ${brief.trim() || 'use the checklist below'}\n\nUse this grocery list from my checklist as the base. Keep these items, adapt their details to this project, put them in a sensible build order, and add anything else it needs:\n\n${base}`);
  }

  return <Modal label="Plan from checklist" className="wf-modal wf-checklist-modal" onClose={onClose}>
    <div className="wf-modal-head">
      <div><small>CURATOR · CHECKLIST</small><h2>Plan from checklist</h2><p>Pick what your project needs. Categories and items come from the grocery templates in your Master Notes.</p></div>
      <button className="wf-icon" onClick={onClose} aria-label="Close"><X size={18}/></button>
    </div>

    {!connected ? <div className="wf-deliverables-empty">
      <Database size={18}/>
      <div><b>Connect your Master Notes first</b><span>The checklist lives in your local RAG. Start the connector (<code>node connector/local-rag.mjs</code>) and paste its key in Admin desk → Connections.</span></div>
      <button className="wf-primary wf-small" onClick={openConnections}>Open Connections</button>
    </div> : <form className="wf-form" onSubmit={event => { event.preventDefault(); send(); }}>
      <label>What are you building?<textarea data-autofocus rows={2} value={brief} onChange={e => setBrief(e.target.value)} placeholder="e.g. An order-ahead app for my bakery with pickup times"/></label>

      {error ? <p className="wf-warning">{error}</p> : null}
      {!categories && !error ? <p className="wf-panel-note">Reading your checklist…</p> : null}
      {categories && !categories.length ? <p className="wf-warning">No grocery templates found. Add Markdown files in the grocery format to a folder named <code>grocery-&lt;category&gt;</code> in your Master Notes.</p> : null}

      {categories?.length ? <div className="wf-checklist">{categories.map(c => {
        const s = state(c), expanded = open.has(c.category);
        return <div key={c.category} className={`wf-checklist-cat ${s !== 'none' ? 'on' : ''}`}>
          <div className="wf-checklist-head">
            <input type="checkbox" aria-label={`Include ${c.category}`} checked={s === 'all'} ref={el => { if (el) el.indeterminate = s === 'some'; }} onChange={e => setMany(itemsOf(c), e.target.checked)}/>
            <button type="button" aria-expanded={expanded} onClick={() => toggleOpen(c.category)}>
              <span><b>{c.category}</b><small>{c.description}</small></span>
              <em>{itemsOf(c).filter(k => picked.has(k)).length}/{itemsOf(c).length}</em>
              <ChevronDown size={15} className="wf-accordion-chevron"/>
            </button>
          </div>
          {expanded ? <div className="wf-checklist-body">{c.blocks.map((b, bi) => <div key={bi} className="wf-checklist-block">
            <span className="wf-mono wf-checklist-role">[{b.role}]</span>
            {b.items.map((item, ii) => <label key={ii} className="wf-check wf-checklist-item">
              <input type="checkbox" checked={picked.has(key(c.category, bi, ii))} onChange={e => setMany([key(c.category, bi, ii)], e.target.checked)}/>
              <span><b>{item.name}</b>{item.detail ? <small>{item.detail}</small> : null}</span>
            </label>)}
          </div>)}</div> : null}
        </div>;
      })}</div> : null}

      <div className="wf-role-actions">
        <span><ClipboardList size={13}/> {count} {count === 1 ? 'item' : 'items'} · QA and Cybersecurity are added automatically</span>
        <button type="button" className="wf-secondary" onClick={onClose}>Cancel</button>
        <button type="submit" className="wf-primary" disabled={!count && !brief.trim()}><Send size={14}/> Send to Curator</button>
      </div>
    </form>}
  </Modal>;
}
