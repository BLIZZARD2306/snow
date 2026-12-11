'use client';
import {useState} from 'react';
import {Bot, ExternalLink, FileCode2, History, MessageSquare, Rocket, User, X} from 'lucide-react';
import Modal from '../modals/modal';
import {timeAgo} from '@/lib/helpers/model-types';

// The project's Activity log: one button in the Deliverables actions that opens everything that happened to the
// project, newest first: your commands, the agents' reports and results, files written, messages between agents,
// and pushes and deploys. Filters narrow it to one kind.

type Entry = {at: string; kind: 'you' | 'agent' | 'file' | 'message' | 'ship'; actor: string; text: string; detail?: string; status?: string; url?: string};
type Filter = 'all' | Entry['kind'];
const FILTERS: {id: Filter; label: string}[] = [{id: 'all', label: 'All'}, {id: 'you', label: 'You'}, {id: 'agent', label: 'Agents'}, {id: 'file', label: 'Files'}, {id: 'message', label: 'Messages'}, {id: 'ship', label: 'Ship'}];
const ICON = {you: User, agent: Bot, file: FileCode2, message: MessageSquare, ship: Rocket};
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, {weekday: 'short', month: 'short', day: 'numeric', year: 'numeric'});
const time = (iso: string) => new Date(iso).toLocaleTimeString(undefined, {hour: 'numeric', minute: '2-digit'});

export default function ActivityLog({project}: {project: {id: string; title: string}}) {
  const [open, setOpen] = useState(false);
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [error, setError] = useState('');

  async function show() {
    setOpen(true); setEntries(null); setError('');
    try {
      const response = await fetch(`/api/activity?project=${encodeURIComponent(project.id)}`);
      const data = await response.json() as {entries?: Entry[]; error?: string};
      if (!response.ok) throw Error(data.error || 'Could not load the activity');
      setEntries(data.entries || []);
    } catch (e) { setError((e as Error).message); }
  }

  const shown = (entries || []).filter(e => filter === 'all' || e.kind === filter);
  const count = (kind: Filter) => kind === 'all' ? entries?.length || 0 : (entries || []).filter(e => e.kind === kind).length;

  return <>
    <button className="wf-secondary" onClick={() => void show()}><History size={14}/> Activity</button>
    {open ? <Modal label={`Activity of ${project.title}`} className="wf-modal wf-activity-modal" onClose={() => setOpen(false)}>
      <div className="wf-modal-head"><div><small>ACTIVITY</small><h2>{project.title}</h2><p>Everything that happened in this project, newest first.</p></div>
        <button className="wf-icon" onClick={() => setOpen(false)} aria-label="Close"><X size={18}/></button></div>
      <div className="wf-segmented wf-activity-filters" role="radiogroup" aria-label="Show">
        {FILTERS.map(f => <button key={f.id} role="radio" aria-checked={filter === f.id} className={filter === f.id ? 'active' : ''} onClick={() => setFilter(f.id)}>{f.label}{entries ? <span>{count(f.id)}</span> : null}</button>)}
      </div>
      {error ? <p className="wf-flag-banner" role="alert">{error}</p> : null}
      {entries === null && !error ? <p className="wf-muted">Loading…</p> : null}
      {entries && !shown.length ? <p className="wf-muted">Nothing here yet.</p> : null}
      <ol className="wf-activity">
        {shown.map((e, i) => {
          const Icon = ICON[e.kind];
          const newDay = i === 0 || day(shown[i - 1].at) !== day(e.at);
          return <li key={i} className={newDay ? 'first' : ''}>
            {newDay ? <h3>{day(e.at)}</h3> : null}
            <div className={`wf-activity-row ${e.kind}`}>
              <span className="wf-activity-icon"><Icon size={14}/></span>
              <div><p><b>{e.actor === 'you' ? 'You' : e.actor}</b> {e.text}
                {e.status === 'failed' ? <span className="wf-tag" data-status="failed">failed</span> : null}
                {e.url ? <a href={e.url} target="_blank" rel="noreferrer"> open <ExternalLink size={11}/></a> : null}</p>
                {e.detail ? <small>{e.detail}</small> : null}</div>
              <time dateTime={e.at} title={timeAgo(e.at)}>{time(e.at)}</time>
            </div>
          </li>;
        })}
      </ol>
    </Modal> : null}
  </>;
}
