'use client';
import {useState} from 'react';
import {ClipboardList} from 'lucide-react';

type Block={id:string; role:string; descriptor:string; instanceId:string; status:string; output?:string};
type Project={id:string; title:string; status:string; blocks:Block[]};
type Report={id:string; project_id:string; summary:string; content:string; category:string; tier:string; status:string};

export default function DeskReports({mode,projects,project,setProjectId,reports,busy,submit,command,openReport}:{
  mode:'Admin'|'Agent'; projects:Project[]; project?:Project; setProjectId:(id:string)=>void; reports:Report[];
  busy:boolean; submit:(values:{projectId:string;summary:string;category:string;content:string})=>Promise<boolean>;
  command:(action:string,extra?:object)=>Promise<void>; openReport:(report:Report)=>void;
}) {
  const [summary,setSummary]=useState('');
  const [category,setCategory]=useState('general');
  const [content,setContent]=useState('');
  const [checkpoint,setCheckpoint]=useState('');
  const [output,setOutput]=useState('');
  const [passed,setPassed]=useState(false);
  const active=project?.status==='running'?project.blocks.find(block=>block.status!=='complete'):undefined;
  const visibleReports=mode==='Admin'?reports:reports.filter(report=>report.project_id===project?.id);
  return <div className="wf-content wf-agent-content">
    <div className="wf-heading"><div><small>SNOW / {mode==='Admin'?'CONTROL ROOM':'AGENT DESK'}</small><h1>Reports</h1><p>{mode==='Admin'?'Read all agent reports and their review status.':'See your project context, submit findings, and track your reports.'}</p></div></div>
    {mode==='Agent'?<>
      <section className="wf-card"><h2>Project context</h2>{projects.length?<label>Project<select value={project?.id||''} onChange={event=>setProjectId(event.target.value)}>{projects.map(item=><option key={item.id} value={item.id}>{item.title}</option>)}</select></label>:<p>No project assignments yet. A plan created in User chat will appear here.</p>}{project?<div className="wf-report-tasks">{project.blocks.map(block=><div key={block.id}><b>{block.role}</b><span>{block.status}</span><small>{block.instanceId} · {block.descriptor}</small></div>)}</div>:null}</section>
      {active?<section className="wf-card"><h2>Current assignment</h2><p>{active.role} · {active.instanceId}</p><p>{active.descriptor}</p>{active.status==='queued'?<button className="wf-secondary" disabled={busy} onClick={()=>void command('claim')}>Claim task</button>:null}{active.status==='running'?<div className="wf-form wf-task-form"><label>Progress checkpoint<textarea rows={3} value={checkpoint} onChange={event=>setCheckpoint(event.target.value)} placeholder="What was done, what remains, and any blockers"/></label><button className="wf-secondary" disabled={busy||!checkpoint.trim()} onClick={()=>void command('checkpoint',{blockId:active.id,summary:checkpoint})}>Save checkpoint</button><label>Output and evidence<textarea rows={6} value={output} onChange={event=>setOutput(event.target.value)} placeholder="Deliverable, findings, or evidence"/></label>{['QA','Cybersecurity'].includes(active.role)?<label className="wf-check"><input type="checkbox" checked={passed} onChange={event=>setPassed(event.target.checked)}/> Validation passed with evidence</label>:null}<button className="wf-primary" disabled={busy||!output.trim()} onClick={()=>void command('complete',{blockId:active.id,output,passed})}>Submit completed task</button></div>:null}</section>:null}
      {project?<section className="wf-card"><h2>Submit a report</h2><p>Reports stay tied to this project until the admin reviews them.</p><form className="wf-form" onSubmit={event=>{event.preventDefault();void submit({projectId:project.id,summary,category,content}).then(saved=>{if(saved){setSummary('');setContent('')}})}}><label>Summary<input value={summary} onChange={event=>setSummary(event.target.value)} required maxLength={200} placeholder="What should the reviewer know?"/></label><label>Category<input value={category} onChange={event=>setCategory(event.target.value)} required placeholder="e.g. validation, research, authentication"/></label><label>Full report<textarea value={content} onChange={event=>setContent(event.target.value)} required rows={7} placeholder="Findings, evidence, recommendations…"/></label><button className="wf-primary" disabled={busy||!summary.trim()||!content.trim()}>Submit for review</button></form></section>:null}
    </>:null}
    <section className="wf-card"><h2>{mode==='Admin'?'All reports':'Project reports'}</h2>{visibleReports.length?visibleReports.map(report=><div className="wf-report-row" key={report.id}><div><span className="wf-tag">{report.tier}</span><h3>{report.summary}</h3><p>{projects.find(item=>item.id===report.project_id)?.title||'Project'} · {report.category} · {report.status}</p></div><button className="wf-secondary" onClick={()=>openReport(report)}>Open report</button></div>):<div className="wf-empty"><ClipboardList size={25}/><h3>No reports yet</h3><p>Submitted agent findings will appear here.</p></div>}</section>
  </div>;
}
