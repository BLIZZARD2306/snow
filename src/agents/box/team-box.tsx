'use client';
import {useEffect, useState} from 'react';
import {Trash2, UserPlus} from 'lucide-react';
import {HEALTH, type Model} from '@/lib/helpers/model-types';
import {rankModels, whyChosen} from '@/agents/core/model-rank';
import type {Role} from '../nametags/role-catalog';

// Everyone who works in the factory, what they do, and which model the Manager
// would hand their next job to right now (same ranking the server uses).
type Employee = {role: string; job: string; runs: 'ai' | 'built-in' | 'both'};
const LEADS: Employee[] = [
  {role: 'Curator', job: 'Talks with you and turns a request into a grocery list.', runs: 'ai'},
  {role: 'Librarian', job: 'Formats and checks the grocery list, fixes role names, and adds the Manager, QA and security steps. Free: no model calls.', runs: 'built-in'},
  {role: 'Scheduler', job: 'Handles reminders in chat: saves what you owe, lists it, and emails you a daily report of what is due.', runs: 'ai'},
  {role: 'Manager', job: 'Writes the plan (blueprint), runs the steps in order, and checks that every page call reaches the server; broken connections go back to the Builder (AI only when something is broken).', runs: 'both'},
];
const WORKERS: Employee[] = [
  {role: 'Builder', job: 'Builds the whole app after the Manager’s plan, phase by phase: design, backend, frontend, then connects it. Uses the model with the most room (Gemini); every other model is its fallback.', runs: 'ai'},
  {role: 'Design', job: 'Design tokens and the shared stylesheet every page uses.', runs: 'ai'},
  {role: 'Frontend', job: 'Pages and the scripts they load.', runs: 'ai'},
  {role: 'Backend', job: 'Data, storage and API endpoints.', runs: 'ai'},
  {role: 'Integration', job: 'Payments, email and other outside services.', runs: 'ai'},
  {role: 'QA', job: 'Checks every grocery item was delivered and the files connect.', runs: 'ai'},
  {role: 'Cybersecurity', job: 'Reviews auth, data handling, secrets and inputs.', runs: 'ai'},
  {role: 'DevOps', job: 'Hosting, deployment and run scripts.', runs: 'ai'},
  {role: 'Maintenance', job: 'Fixes and upkeep after launch.', runs: 'ai'},
];
const RUNS = {'ai': 'AI model', 'built-in': 'Built-in · free', 'both': 'Built-in + AI'};
const label = (m: Model) => `${m.model}${m.specialization.toLowerCase() === 'general' ? ' (General)' : ''}`;

export default function TeamBox({models, roles, busy, onAssign, openAgentBox, openNametags}: {
  models: Model[]; roles: Role[]; busy: boolean;
  onAssign: (model: Model, role: string) => void; openAgentBox: () => void; openNametags: () => void;
}) {
  const [lessons, setLessons] = useState<{id: string; role: string; lesson: string; source: string}[]>([]);
  useEffect(() => { void fetch('/api/lessons').then(r => r.json() as Promise<{lessons?: typeof lessons}>).then(d => setLessons(d.lessons || [])).catch(() => undefined); }, []);
  const forget = async (id: string) => { setLessons(list => list.filter(l => l.id !== id)); await fetch('/api/lessons', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({action: 'delete', id})}).catch(() => undefined); };
  const [picking, setPicking] = useState<Record<string, string>>({});
  // Distinct models (one per model + endpoint) the user can copy onto a role.
  const choices = models.filter(m => m.enabled).filter((m, i, all) => all.findIndex(o => o.model === m.model && o.endpoint === m.endpoint) === i);

  const row = (e: Employee) => {
    const ranked = e.runs === 'built-in' ? [] : rankModels(models, e.role);
    const top = ranked[0];
    const dedicated = top && top.specialization.toLowerCase() === e.role.toLowerCase();
    const nametag = roles.some(r => r.name.toLowerCase() === e.role.toLowerCase());
    const choice = picking[e.role] ?? '';
    return <tr key={e.role}>
      <td data-label="Employee"><b>{e.role}</b><small className="wf-team-runs" data-runs={e.runs}>{RUNS[e.runs]}</small></td>
      <td data-label="Job">{e.job}</td>
      <td data-label="Model now">{e.runs === 'built-in' ? <span className="wf-muted">No model needed</span>
        : top ? <><b>{label(top)}</b><small>{dedicated ? 'dedicated' : 'shared General'} · {HEALTH[top.health]?.label || 'Not checked'}{ranked.length > 1 ? ` · ${whyChosen(ranked)}` : ''}{ranked.length > 1 ? ` · ${ranked.length - 1} backup${ranked.length > 2 ? 's' : ''}` : ''}</small></>
        : <span className="wf-team-missing">No model — add one with this role or General</span>}</td>
      <td data-label="Nametag">{nametag ? <span className="wf-tag" data-status="complete">Yes</span> : <button className="wf-link" onClick={openNametags}>Add</button>}</td>
      <td data-label="Give own model">{e.runs === 'built-in' ? null : choices.length ? <div className="wf-team-assign">
        <select aria-label={`Model for ${e.role}`} value={choice} onChange={ev => setPicking({...picking, [e.role]: ev.target.value})}>
          <option value="">Choose…</option>
          {choices.map(m => <option key={m.id} value={m.id}>{m.model}</option>)}
        </select>
        <button className="wf-secondary wf-small" disabled={busy || !choice} onClick={() => { const m = models.find(x => x.id === choice); if (m) { onAssign(m, e.role); setPicking({...picking, [e.role]: ''}); } }}><UserPlus size={13}/> Assign</button>
      </div> : <button className="wf-link" onClick={openAgentBox}>Add a model</button>}</td>
    </tr>;
  };

  const table = (title: string, list: Employee[]) => <section className="wf-card">
    <div className="wf-card-heading"><h2>{title}</h2></div>
    <div className="wf-table-wrap"><table className="wf-model-table wf-team-table">
      <thead><tr><th>Employee</th><th>Job</th><th>Model now</th><th>Nametag</th><th>Give own model</th></tr></thead>
      <tbody>{list.map(row)}</tbody>
    </table></div>
  </section>;

  return <div className="wf-content wf-user-pages">
    <div className="wf-heading">
      <div><small>YOUR WORKSPACE</small><h1>Team</h1><p>Your factory's employees. Each one uses its own model when you assign one, otherwise a shared General model. "Assign" copies a model you already added (with its key) onto that role, so the next job goes to it.</p></div>
    </div>
    {table('Leads', LEADS)}
    {table('Builders and checkers', WORKERS)}
    <section className="wf-card">
      <div className="wf-card-heading"><h2>Lessons learned</h2><span>{lessons.length}</span></div>
      <p className="wf-help">When the Manager sends work back, the employee keeps a one-line lesson and sees it on its next job. The Manager keeps lessons too, from changing its mind while reflecting and from problems it let through that QA caught later. Delete any that are wrong.</p>
      {lessons.length ? <ul className="wf-lessons">{lessons.map(l => <li key={l.id}><b>{l.role}</b><span>{l.lesson}<small>{l.source}</small></span><button className="wf-icon" onClick={() => void forget(l.id)} aria-label="Delete lesson"><Trash2 size={14}/></button></li>)}</ul> : <p className="wf-muted">Nothing yet. Lessons appear after the first revision.</p>}
    </section>
  </div>;
}
