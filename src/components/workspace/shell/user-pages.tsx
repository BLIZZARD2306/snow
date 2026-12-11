'use client';
import {useEffect, useState} from 'react';
import {AlertTriangle, Boxes, Check, Cpu, Eye, FolderOpen, Inbox, Loader2, MessageSquarePlus, Pause, Play, Plus, RefreshCw, RotateCcw, Trash2, X} from 'lucide-react';
import Modal from '../modals/modal';
import type {Model} from '@/lib/helpers/model-types';
import Deliverables from '../panels/deliverables';
import type {Connector} from '../panels/setup-panel';

type Block = {id:string; role:string; category:string; descriptor:string; instanceId:string; status:string; output?:string; items?:{name:string; detail:string}[];
  startedAt?:string; model?:string; ms?:number; fileCount?:number; error?:string; verdict?:string; loop?: {decision: string; reason: string; by: string; issues: number; changedMind?: boolean};
  // The Builder (lib/factory/builder.ts): its phase, what each phase did, its checkpoint and the person's notes.
  phase?:string; turn?:number; review?:boolean; phases?:{phase:string; by:string; ms:number; summary:string; files:string[]; at:string}[];
  gate?:{phase:string; next?:string; reason:string; problems:string[]; at:string}; notes?:{text:string; at:string; phase:string}[]};
type Project = {id:string; title:string; brief:string; status:string; revision:number; blocks:Block[]; grocery_list?:string};
type Report = {status:string};

const dot = (status:string, index:number) => status === 'complete' ? <Check size={16}/> : status === 'failed' ? <X size={16}/> : String(index + 1).padStart(2, '0');
const clock = (ms:number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s >= 86400) return `${Math.floor(s / 86400)}d ${Math.floor(s % 86400 / 3600)}h`;
  if (s >= 3600) return `${Math.floor(s / 3600)}h ${Math.floor(s % 3600 / 60)}m`;
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

// A ticking "0:42" since a block started.
function Elapsed({since}:{since?:string}) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(id); }, []);
  return <>{since ? clock(now - Date.parse(since)) : '…'}</>;
}

// A block still marked "running" after 5 minutes with no run in this tab was cut off (tab closed, page reloaded, server
// restarted): nothing is working on it. The server reclaims such a block after the same 5 minutes (api/execute), and
// Start or Pause put it back in the queue (api/factory).
const STALE_MS = 5 * 60 * 1000;
const PHASE_ORDER = ['design', 'backend', 'frontend', 'connect'];
const PHASE_NAME: Record<string, string> = {design: 'Design', backend: 'Backend', frontend: 'Frontend', connect: 'Connect'};
const interrupted = (block: Block | undefined, runningHere: boolean) =>
  !!block && block.status === 'running' && !runningHere && (!block.startedAt || Date.now() - Date.parse(block.startedAt) > STALE_MS);

export default function UserPages({section,projects,models,reports,project,setProjectId,busy,running,pausing,startChat,command,runPipeline,continueRun,pauseRun,refresh,connector}:{
  section:string; projects:Project[]; models:Model[]; reports:Report[]; project?:Project;
  setProjectId:(id:string)=>void; busy:boolean; running:boolean; pausing:boolean;
  startChat:()=>void; command:(action:string, extra?:object)=>Promise<void>; runPipeline:()=>Promise<void>; continueRun:(note?:string)=>Promise<void>; pauseRun:()=>void; refresh:()=>Promise<void>; connector?:Connector;
}) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [openBlock, setOpenBlock] = useState<string | null>(null);
  const [note, setNote] = useState('');
  // Re-draw every 30 seconds so a block that passes the 5-minute mark while you watch turns to "Interrupted".
  const [, setTick] = useState(0);
  useEffect(() => { const id = setInterval(() => setTick(n => n + 1), 30000); return () => clearInterval(id); }, []);
  const done = project ? project.blocks.filter(block => block.status === 'complete').length : 0;
  const current = project?.blocks.find(block => block.status === 'running');
  const next = project?.blocks.find(block => block.status !== 'complete');
  const step = (b?:Block) => b && project ? project.blocks.indexOf(b) + 1 : 0;
  const builder = project?.blocks.find(b => b.role === 'Builder' && b.category === 'app');
  const gate = project?.blocks.find(b => b.gate)?.gate;

  if (section === 'Projects') return <div className="wf-content wf-user-pages">
    <div className="wf-heading">
      <div><small>YOUR WORKSPACE</small><h1>Projects</h1><p>Plans from your chats, run one agent block at a time.</p></div>
      <button className="wf-primary" onClick={startChat}><Plus size={15}/> New project</button>
    </div>
    <div className="wf-stats">
      <div><small><FolderOpen size={15}/> Projects</small><strong>{projects.length}</strong></div>
      <div><small><Boxes size={15}/> Agent instances</small><strong>{projects.reduce((count, item) => count + item.blocks.length, 0)}</strong></div>
      <div><small><Cpu size={15}/> Enabled models</small><strong>{models.filter(item => item.enabled).length}</strong></div>
      <div><small><Inbox size={15}/> Pending reviews</small><strong>{reports.filter(item => item.status === 'pending').length}</strong></div>
    </div>
    {projects.length ? <div className="wf-project-layout">
      <section className="wf-card">
        <h2>All projects</h2>
        {projects.map(item => <button className={`wf-row-button ${project?.id === item.id ? 'active' : ''}`} key={item.id} onClick={() => setProjectId(item.id)}>
          <span><b>{item.title}</b><small>{item.blocks.filter(block => block.status === 'complete').length} of {item.blocks.length} blocks done</small></span>
          <em className="wf-tag" data-status={item.status}>{item.status}</em>
        </button>)}
      </section>
      {project ? <div>
        <section className="wf-card">
          <div className="wf-card-heading"><h2>{project.title}</h2><span className="wf-project-head-end"><span className="wf-tag" data-status={project.status}>{project.status}</span>{project.status !== 'running' ? <button className="wf-icon wf-delete" title="Delete project" aria-label={`Delete ${project.title}`} onClick={() => setConfirmDelete(true)}><Trash2 size={15}/></button> : null}</span></div>
          <p>{project.brief}</p>
          {project.grocery_list ? <details className="wf-grocery-raw"><summary>Grocery list</summary><pre className="wf-result">{project.grocery_list}</pre></details> : null}
          <div className="wf-actions">
            {/* A failed QA/Cybersecurity check can be sent back to the builders and the Manager instead of starting over. */}
            {project.status === 'failed' && project.blocks.some(b => b.status === 'failed' && ['QA', 'Cybersecurity'].includes(b.role)) ? <button className="wf-primary" disabled={busy} onClick={() => void command('revise')}><RotateCcw size={14}/> Send back for fixes</button> : null}
            {['ready', 'paused', 'failed', 'held'].includes(project.status) ? <button className={project.status === 'failed' ? 'wf-secondary' : 'wf-primary'} disabled={busy} onClick={() => void command('start')}><Play size={14}/> {project.status === 'failed' ? 'Retry check' : 'Start pipeline'}</button> : null}
            {project.status === 'running' ? <>
              {running
                ? <button className="wf-primary" disabled><Loader2 size={14} className="wf-spin"/> Running block {step(current || next)} of {project.blocks.length}…</button>
                : <button className="wf-primary" disabled={busy} onClick={() => void runPipeline()}><Play size={14}/> Run next blocks</button>}
              {/* During a run, pause takes effect after the current block so its work isn't lost. */}
              <button className="wf-secondary" disabled={running ? pausing : busy} onClick={() => running ? pauseRun() : void command('pause')}><Pause size={14}/> {pausing ? 'Pausing after this step…' : running ? 'Pause after this step' : 'Pause'}</button>
            </> : null}
            <button className="wf-secondary" onClick={() => void refresh()}><RefreshCw size={14}/> Refresh</button>
            <span className="wf-help wf-progress">{done} / {project.blocks.length} complete</span>
          </div>
          {interrupted(current, running) ? <div className="wf-now wf-now-stopped" role="status">
            <AlertTriangle size={16}/>
            <div><b>Interrupted: {current!.role}{current!.category && current!.category !== 'general' ? ` · ${current!.category}` : ''} did not finish</b>
              <span>Block {step(current)} of {project.blocks.length} stopped mid-run{current!.startedAt ? ` ${clock(Date.now() - Date.parse(current!.startedAt))} ago` : ''}, when the tab closed or the server restarted. Nothing is running now. Press {project.status === 'running' ? 'Run next blocks' : 'Start pipeline'} to redo this block; finished blocks and files are kept.</span></div>
          </div> : current ? <div className="wf-now" role="status" aria-live="polite">
            <Loader2 size={16} className="wf-spin"/>
            <div><b>Now working: {current.role}{current.category && current.category !== 'general' ? ` · ${current.category}` : ''}</b>
              <span>{current.instanceId} · block {step(current)} of {project.blocks.length}{current.items?.length ? ` · ${current.items.length} items` : ''} · <Elapsed since={current.startedAt}/></span></div>
          </div> : null}
          {/* The Builder's checkpoint: the phase is saved and checked; look at the preview, leave a note, then continue. */}
          {gate && project.status === 'paused' ? <div className="wf-checkpoint" role="status">
            <div className="wf-checkpoint-head"><Eye size={16}/><div><b>Checkpoint: {PHASE_NAME[gate.phase] || gate.phase} done</b><span>{gate.reason}</span></div></div>
            {gate.problems.length ? <ul className="wf-checkpoint-problems">{gate.problems.map((p, i) => <li key={i}><AlertTriangle size={12}/> {p}</li>)}</ul> : <p className="wf-help">The free checks found no problems in this phase.</p>}
            <label className="wf-checkpoint-note"><span><MessageSquarePlus size={13}/> Note for the Builder's next phase (optional)</span>
              <textarea rows={2} aria-label="Note for the Builder's next phase" value={note} maxLength={1500} placeholder={`For example: use Maya too, bigger buttons on the cashier…`} onChange={e => setNote(e.target.value)}/></label>
            <div className="wf-actions">
              <button className="wf-primary" disabled={busy} onClick={() => { const text = note; setNote(''); void continueRun(text); }}><Play size={14}/> {note.trim() ? 'Send note and continue' : `Continue to ${PHASE_NAME[gate.next || ''] || 'the next phase'}`}</button>
              <button className="wf-secondary" onClick={() => document.getElementById('wf-deliverables')?.scrollIntoView({behavior: 'smooth', block: 'start'})}><Eye size={14}/> See the work so far</button>
            </div>
          </div> : null}
          {builder ? <div className="wf-builder-phases" aria-label="Builder phases">
            {PHASE_ORDER.map(ph => { const st = builder.status === 'complete' || PHASE_ORDER.indexOf(ph) < PHASE_ORDER.indexOf(builder.phase || 'design') ? 'complete' : ph === (builder.phase || 'design') && builder.status === 'running' ? 'running' : ph === (builder.phase || 'design') ? 'next' : 'queued';
              const log = (builder.phases || []).filter(l => l.phase === ph).pop();
              return <span key={ph} className="wf-builder-phase" data-status={st} title={log ? `${log.by || 'SNOW'} · ${log.summary}` : ''}>{st === 'complete' ? <Check size={12}/> : st === 'running' ? <Loader2 size={12} className="wf-spin"/> : null}{PHASE_NAME[ph]}</span>; })}
            <label className="wf-builder-mode"><input type="checkbox" checked={builder.review !== false} disabled={busy || running} onChange={e => void command('builder-mode', {review: e.target.checked})}/> Stop at every checkpoint</label>
          </div> : null}
          {project.status === 'held' ? <div className="wf-warning wf-held">
            <AlertTriangle size={16}/>
            <div><b>Held at block {step(next)}: {next?.role}{next?.category && next.category !== 'general' ? ` · ${next.category}` : ''}</b>
              <span>{next?.error || 'No model for this role could answer.'}</span>
              <span>Fix the model in the Agent box (or wait if a free provider is busy), then press Start pipeline to continue from here — finished blocks are kept.</span></div>
          </div> : null}
        </section>
        <Deliverables project={project} busy={busy} onRerun={() => void command('rerun')} onAssemble={() => void command('assemble')} onAddReview={() => void command('add-review')} connector={connector}/>
        {confirmDelete ? <Modal label="Delete this project?" className="wf-modal wf-confirm" role="alertdialog" onClose={() => setConfirmDelete(false)}>
          <div className="wf-modal-head"><span className="wf-confirm-icon"><Trash2 size={18}/></span><button className="wf-icon" onClick={() => setConfirmDelete(false)} aria-label="Close"><X size={18}/></button></div>
          <h2>Delete this project?</h2>
          <p><b>{project.title}</b> and everything in it — {project.blocks.length} agent blocks, its files, grocery items, messages and reports — will be removed. This can’t be undone. Download the files first if you want to keep them.</p>
          <div className="wf-actions wf-confirm-actions">
            <button className="wf-secondary" data-autofocus onClick={() => setConfirmDelete(false)}>Cancel</button>
            <button className="wf-danger" disabled={busy} onClick={() => { setConfirmDelete(false); void command('delete'); }}><Trash2 size={14}/> Delete project</button>
          </div>
        </Modal> : null}
        {/* Whole process at a glance: one segment per block. */}
        <div className="wf-strip" role="img" aria-label={`${done} of ${project.blocks.length} blocks done`}>
          {project.blocks.map((block, index) => <button key={block.id} className="wf-strip-seg" data-status={block.status} title={`${index + 1}. ${block.role} · ${block.verdict || block.status}`} onClick={() => setOpenBlock(block.id)} aria-label={`${block.role}, ${block.verdict || block.status}`}/>)}
        </div>
        <ol className="wf-compact">
          {project.blocks.map((block, index) => { const stopped = interrupted(block, running); const working = block.status === 'running' && !stopped;
            return <li key={block.id} data-status={stopped ? 'interrupted' : block.status}>
            <button className="wf-compact-row" onClick={() => setOpenBlock(block.id)} aria-haspopup="dialog">
              <span className="wf-compact-dot">{working ? <Loader2 size={14} className="wf-spin"/> : stopped ? <AlertTriangle size={14}/> : dot(block.status, index)}</span>
              <span className="wf-compact-main">
                <b>{block.role}</b>
                <small>{block.category}{block.items?.length ? ` · ${block.items.length} ${block.items.length === 1 ? 'item' : 'items'}` : ''}{block.loop ? ` · Manager ${block.loop.decision === 'revise' ? 'sent back' : 'reviewed'}` : ''}</small>
                {working ? <span className="wf-skeleton" aria-hidden="true"><i/><i/></span> : null}
              </span>
              <span className="wf-compact-end">
                {working ? <span className="wf-block-meta running"><Elapsed since={block.startedAt}/></span> : block.status === 'complete' && block.ms ? <span className="wf-compact-time">{clock(block.ms)}</span> : null}
                <span className="wf-tag" data-status={stopped ? 'held' : block.verdict ? 'held' : block.status}>{stopped ? 'interrupted' : block.verdict || block.status}</span>
              </span>
            </button>
          </li>; })}
        </ol>
        {openBlock ? (() => {
          const index = project.blocks.findIndex(b => b.id === openBlock), block = project.blocks[index];
          if (!block) return null;
          return <Modal label={`${block.role} details`} className="wf-modal wf-block-modal" closeButton onClose={() => setOpenBlock(null)}>
            <div className="wf-card-heading"><h2>{String(index + 1).padStart(2, '0')} · {block.role}</h2><span className="wf-tag" data-status={block.verdict ? 'held' : block.status}>{block.verdict || block.status}</span></div>
            {block.status === 'running' && !interrupted(block, running) ? <div className="wf-skeleton wf-skeleton-lg" aria-hidden="true"><i/><i/><i/></div> : null}
            {/* Grocery items are this agent's checklist; ticked when the block is done. */}
            {block.items?.length ? <ul className="wf-grocery-items">{block.items.map((item, i) => <li key={i} className={block.status === 'complete' ? 'done' : ''}>
              <span aria-hidden="true">{block.status === 'complete' ? <Check size={13}/> : null}</span><div><b>{item.name}</b>{item.detail ? <small>{item.detail}</small> : null}</div>
            </li>)}</ul> : <p>{block.descriptor}</p>}
            {block.phases?.length ? <ol className="wf-builder-log">{block.phases.map((l, i) => <li key={i}><b>{PHASE_NAME[l.phase] || l.phase}</b> · {l.by || 'SNOW'}{l.ms ? ` · ${clock(l.ms)}` : ''}{l.files.length ? ` · ${l.files.length} ${l.files.length === 1 ? 'file' : 'files'}` : ''}<small>{l.summary}</small></li>)}</ol> : null}
            {block.notes?.length ? <p className="wf-help">Your notes: {block.notes.map(n => `“${n.text}” (${PHASE_NAME[n.phase] || n.phase})`).join(' · ')}</p> : null}
            <small>{block.instanceId} · {block.category}</small>
            {block.loop ? <p className={`wf-block-meta ${block.loop.decision === 'revise' ? 'bad' : ''}`}>Manager {block.loop.decision === 'revise' ? 'sent it back' : 'let it continue'}: {block.loop.reason}{block.loop.changedMind ? ' (changed its mind after reflecting)' : ''}</p> : null}
            {interrupted(block, running) ? <p className="wf-block-meta bad"><AlertTriangle size={12}/> Interrupted: this block stopped mid-run and nothing is working on it. Start the pipeline again to redo it.</p>
              : block.status === 'running' ? <p className="wf-block-meta running"><Loader2 size={12} className="wf-spin"/> Working · <Elapsed since={block.startedAt}/></p>
              : block.status === 'complete' && block.model ? <p className="wf-block-meta">Done in {clock(block.ms || 0)} by {block.model}{block.fileCount ? ` · ${block.fileCount} ${block.fileCount === 1 ? 'file' : 'files'}` : ''}</p>
              : block.error ? <p className="wf-block-meta bad"><AlertTriangle size={12}/> Stopped: {block.error}</p> : null}
            {block.output ? <details open={block.status !== 'complete'}><summary>Output and evidence</summary><pre>{block.output}</pre></details> : null}
          </Modal>;
        })() : null}
      </div> : null}
    </div> : <section className="wf-card wf-empty">
      <FolderOpen size={30}/><h3>No projects yet</h3>
      <p>Start a chat with any idea. SNOW shapes it into a plan and assigns an agent to each block.</p>
      <button className="wf-primary" onClick={startChat}>Start a chat</button>
    </section>}
  </div>;

  return null;
}
