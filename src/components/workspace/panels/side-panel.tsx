'use client';
import {useState} from 'react';
import {Activity, Bot, ExternalLink, FileCode2, Globe, Plus, X} from 'lucide-react';
import FilesPanel from './files-panel';
import type {TextFile} from '@/lib/helpers/files-in-text';

import {HEALTH, needsAttention, type Model} from '@/lib/helpers/model-types';
import {rankModels} from '@/agents/core/model-rank';
type Block = {role:string; instanceId:string};
type Project = {id:string; title:string; blocks:Block[]};
type AgentMessage = {id:string; sender:string; recipient:string; content:string; project_title:string; instance_id:string; created_at:string};
export type PanelTab = 'Files' | 'Models' | 'Activity' | 'Web';

const host = (url:string) => { try { return new URL(url).hostname.replace(/^api\./, ''); } catch { return url; } };
const time = (iso:string) => { const d = new Date(iso); return isNaN(+d) ? '' : d.toLocaleString([], {month:'short', day:'numeric', hour:'2-digit', minute:'2-digit'}); };

// Same ranking the Manager uses on the server.
const pick = (models:Model[], role:string) => rankModels(models, role)[0];

export default function SidePanel({tab, setTab, models, projects, messages, busy, onClose, onAdd, onEdit, onToggle, files, activeFile, setActiveFile, onSaveFiles}:{
  tab:PanelTab; setTab:(tab:PanelTab)=>void; models:Model[]; projects:Project[]; messages:AgentMessage[]; busy:boolean;
  files:TextFile[]; activeFile:string|null; setActiveFile:(name:string)=>void; onSaveFiles:(files:TextFile[])=>void;
  onClose:()=>void; onAdd:()=>void; onEdit:(model:Model)=>void; onToggle:(model:Model)=>void;
}) {
  const [address, setAddress] = useState('');
  const [page, setPage] = useState('');
  const enabled = models.filter(m => m.enabled);
  const disabled = models.filter(m => !m.enabled);
  const chatModel = pick(models, 'curator');
  const roles = [...new Set(projects.flatMap(p => p.blocks.map(b => b.role)))];
  const tabs = [['Files', FileCode2], ['Models', Bot], ['Activity', Activity], ['Web', Globe]] as const;

  function go(event:React.FormEvent) {
    event.preventDefault();
    const value = address.trim();
    if (!value) return;
    const url = /^https?:\/\//i.test(value) ? value : `https://${value}`;
    setAddress(url);
    setPage(url);
  }

  const card = (m:Model) => <div className={`wf-panel-model ${m.enabled ? '' : 'off'}`} key={m.id}>
    <span className="wf-agent-avatar"><Bot size={16}/></span>
    <button className="wf-panel-model-body" onClick={() => onEdit(m)} title="Edit model">
      <b>{m.specialization}{needsAttention(m) ? <span className="wf-tag" data-status={HEALTH[m.health].tone}>{HEALTH[m.health].label}</span> : null}</b><small>{m.model}</small><small>{host(m.endpoint)} · key …{m.key_hint}</small>
    </button>
    <button role="switch" aria-checked={!!m.enabled} aria-label={`${m.enabled ? 'Disable' : 'Enable'} ${m.model}`} className="wf-switch" disabled={busy} onClick={() => onToggle(m)}><span/></button>
  </div>;

  return <aside className={`wf-panel ${tab === 'Files' ? 'wf-panel-wide' : ''}`} aria-label="Side panel">
    <div className="wf-panel-head">
      <div className="wf-panel-tabs" role="tablist">{tabs.map(([label, Icon]) =>
        <button key={label} role="tab" aria-selected={tab === label} className={tab === label ? 'active' : ''} onClick={() => setTab(label)}><Icon size={14}/> {label}{label === 'Files' && files.length ? <b className="wf-count">{files.length}</b> : null}</button>)}
      </div>
      <button className="wf-icon" onClick={onClose} aria-label="Close side panel" title="Close side panel"><X size={17}/></button>
    </div>

    {tab === 'Models' ? <div className="wf-panel-body">
      <div className="wf-panel-section-head"><h3>Enabled models <b className="wf-count">{enabled.length}</b></h3><button className="wf-secondary wf-small" onClick={onAdd}><Plus size={13}/> Add</button></div>
      {enabled.length ? enabled.map(card) : <p className="wf-panel-note">No enabled models. Chat and agents can't reply until you add one.</p>}

      <h3 className="wf-panel-subhead">Who handles what</h3>
      <div className="wf-panel-routes">
        <div><span>Chat (Curator)</span><em>{chatModel ? `${chatModel.model} · ${host(chatModel.endpoint)}` : 'No model — add Curator or General'}</em></div>
        {roles.map(role => { const m = pick(models, role); return <div key={role}><span>{role}</span><em>{m ? `${m.model} · ${host(m.endpoint)}${m.specialization.toLowerCase() === 'general' && role.toLowerCase() !== 'general' ? ' (General fallback)' : ''}` : 'No model — project will hold'}</em></div>; })}
      </div>
      <p className="wf-panel-note">The Manager picks by need: working models first, then exact role over General, then context size, then speed.</p>

      {disabled.length ? <details className="wf-panel-disabled"><summary>Disabled ({disabled.length})</summary>{disabled.map(card)}</details> : null}
    </div> : null}

    {tab === 'Activity' ? <div className="wf-panel-body">
      <h3>Agent activity</h3>
      {messages.length ? <ol className="wf-panel-feed">{messages.slice(0, 40).map(m =>
        <li key={m.id}><div><b>{m.sender === 'Agent' ? m.instance_id : m.sender}</b><span>→ {m.recipient.startsWith('Agent:') ? m.recipient.split('/').pop() : m.recipient}</span><time>{time(m.created_at)}</time></div><p>{m.content}</p>{m.project_title ? <small>{m.project_title}</small> : null}</li>)}
      </ol> : <p className="wf-panel-note">No agent messages yet. Run a project or message an agent from the Admin desk.</p>}
    </div> : null}

    {tab === 'Files' ? <FilesPanel files={files} active={activeFile} setActive={setActiveFile} onSave={onSaveFiles} busy={busy}/> : null}

    {tab === 'Web' ? <div className="wf-panel-body wf-panel-web">
      <form className="wf-panel-url" onSubmit={go}>
        <input aria-label="Web address" value={address} onChange={e => setAddress(e.target.value)} placeholder="Enter a web address"/>
        <button className="wf-primary wf-small">Go</button>
        {page ? <a className="wf-icon" href={page} target="_blank" rel="noopener noreferrer" title="Open in a new tab" aria-label="Open in a new tab"><ExternalLink size={15}/></a> : null}
      </form>
      {page ? <iframe key={page} src={page} title="Web page" sandbox="allow-scripts allow-same-origin allow-forms allow-popups" referrerPolicy="no-referrer"/> :
        <p className="wf-panel-note">Look up docs or model lists without leaving SNOW. Many sites (Google, GitHub, most sign-in and API-key pages) refuse to be shown inside another app; if the page stays blank, use the open-in-new-tab button.</p>}
    </div> : null}
  </aside>;
}
