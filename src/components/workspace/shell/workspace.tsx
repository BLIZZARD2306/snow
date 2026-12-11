'use client';
import {useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {ArrowUp,Bot,Check,CircleHelp,ClipboardList,FileCode2,FileText,FolderOpen,Lightbulb,Menu,MessageSquare,PanelRight,Paperclip,Plus,Settings,Settings2,ShieldCheck,Sparkles,Tag,UserRound,Users,Wrench,X} from 'lucide-react';
import RoleCatalog, {type Role, type ToolOption} from '@/agents/nametags/role-catalog';
import SidePanel, {type PanelTab} from '../panels/side-panel';
import AgentBox from '@/agents/box/agent-box';
import {HEALTH, needsAttention, type Model} from '@/lib/helpers/model-types';
import {Toasts, useToasts} from './toasts';
import {usePreferences} from '@/lib/helpers/preferences';
import Snowfall from './snowfall';
import SettingsModal from '../modals/settings-modal';
import Modal from '../modals/modal';
import ChecklistModal from '../modals/checklist-modal';
import MessageBody from '../chat/message-body';
import {fenceFile,filesIn,type TextFile} from '@/lib/helpers/files-in-text';
import {imageToken,readAttachment,type Attachment} from '@/lib/helpers/attachments';
import ToolsBox, {type ToolCatalog} from '@/agents/tools/tools-box';
import McpBox from '@/agents/tools/mcp-box';
import TeamBox from '@/agents/box/team-box';
import UserPages from './user-pages';
import AgentMessenger from '@/agents/box/agent-messenger';
import DeskReports from '../panels/desk-reports';
import AgentAccess from '@/agents/box/agent-access';
import '@/app/workspace.css';

type Chat={id:string;title:string};
type Msg={id:string;speaker:string;content:string};
type Block={id:string;role:string;category:string;descriptor:string;instanceId:string;status:string;output?:string};
type Project={id:string;title:string;brief:string;status:string;revision:number;blocks:Block[]};
type Report={id:string;summary:string;content:string;tier:string;category:string;status:string;project_id:string};
type AgentMessage={id:string;sender:string;recipient:string;content:string;project_id:string;project_title:string;instance_id:string;created_at:string};
async function api(path:string,body?:unknown):Promise<any>{const response=await fetch(path,{method:body?'POST':'GET',headers:body?{'Content-Type':'application/json'}:undefined,body:body?JSON.stringify(body):undefined});const raw=await response.text();let data:any;try{data=JSON.parse(raw)}catch{data={error:response.status===401?'Your session expired. Reload and sign in again.':`Server response was not available for ${path}.`}}if(!response.ok)throw Error(data.error||'Request failed');return data;}
const SUGGESTIONS=[
 ['Plan an app','Turn a rough idea into agent blocks','Help me plan an app for ',Sparkles],
 ['Write a report','Research and summarise a topic','Create a report about ',FileText],
 ['Explore an idea','Think it through together','I have a vague idea. Help me figure it out.',Lightbulb],
 ['Test an agent','Spin up a one-block project','Create a project with exactly one block: role "Frontdesk", category "test", descriptor "Write a short welcome note for SNOW users."',Bot],
] as const;
// Model servers on this computer (Ollama, LM Studio).
const isLocalUrl=(url?:string)=>/^https?:\/\/(localhost|127\.0\.0\.1)[:/]/i.test(url||'');
const defaultRoles=['General','Curator','Frontend','Backend','Design','Integration','QA','Cybersecurity','DevOps','Maintenance'];

export default function Workspace(){
 const [area,setArea]=useState<'User'|'Admin'>('User');
 const [section,setSection]=useState('Chat');
 const [sidebar,setSidebar]=useState(true);
 const [error,setError]=useState('');
 const [busy,setBusy]=useState(false);
 const [chats,setChats]=useState<Chat[]>([]);
 const [chatId,setChatId]=useState('');
 const [messages,setMessages]=useState<Msg[]>([]);
 const [draft,setDraft]=useState('');
 const [projects,setProjects]=useState<Project[]>([]);
 const [reports,setReports]=useState<Report[]>([]);
 const [models,setModels]=useState<Model[]>([]);
 const [roles,setRoles]=useState<Role[]>([]);
 const [toolCatalog,setToolCatalog]=useState<ToolCatalog>({builtin:[],custom:[]});
 const [agentMessages,setAgentMessages]=useState<AgentMessage[]>([]);
 const [userName,setUserName]=useState('SNOW user');
 const [profileOpen,setProfileOpen]=useState(false);
 const [modelForm,setModelForm]=useState<any>(null);
 const [report,setReport]=useState<Report|null>(null);
 const [exampleReport,setExampleReport]=useState(false);
 const [projectId,setProjectId]=useState('');
 const [recipient,setRecipient]=useState('Manager');
 const [outgoing,setOutgoing]=useState('');
 const [ragToken,setRagToken]=useState('');
 const [ragConnected,setRagConnected]=useState(false);
 const [useNotes,setUseNotes]=useState(false);
 const [ragDomain,setRagDomain]=useState('app-dev');
 const [panel,setPanel]=useState(false);
 const [panelTab,setPanelTab]=useState<PanelTab>('Models');
 // Files made in the current chat (latest version of each name), shown in the panel's Files tab.
 const chatFiles=useMemo(()=>{const byName=new Map<string,TextFile>();for(const m of messages)if(m.speaker==='assistant')for(const f of filesIn(m.content))byName.set(f.name,f);return [...byName.values()]},[messages]);
 const [activeFile,setActiveFile]=useState<string|null>(null);
 function openFile(file:TextFile){setActiveFile(file.name);setPanelTab('Files');togglePanel(true)}
 const saveFilesAsProject=(files:TextFile[])=>act(async()=>{const title=(chats.find(c=>c.id===chatId)?.title||files[0]?.name||'Chat files').slice(0,80);const r=await api('/api/factory',{action:'import',title,files:files.map(f=>({path:f.name,content:f.content}))});notify(`Saved ${files.length} ${files.length===1?'file':'files'} to Projects`,'ok',{label:'View project',run:()=>showProject(r.id,true)})});
 const {prefs,update:updatePref,dark}=usePreferences();
 const [settingsOpen,setSettingsOpen]=useState(false);
 // Curator checklist (HOTL #1): grocery templates read from the local RAG through the connector.
 const [checklistOpen,setChecklistOpen]=useState(false);
 const loadChecklist=useCallback(async()=>((await local('checklist',{})).templates||[]),[ragToken]);
 // Scheduler: the once-a-day email check while SNOW is open. No screen; tasks and email are handled in chat.
 useEffect(()=>{let told=false;async function tick(){try{const r=await api('/api/tasks',{action:'tick'});if(r.sent)notify(`Scheduler emailed your daily report to ${r.sentTo} (${r.report.counts.overdue+r.report.counts.today} due)`)}catch(e){if(!told){told=true;notify(`Scheduler could not send today's email: ${(e as Error).message.slice(0,140)}`,'warn')}}}void tick();const timer=setInterval(()=>void tick(),10*60*1000);return()=>clearInterval(timer)},[]);
 const roleNames=useMemo(()=>roles.map(r=>r.name),[roles]);
 // Agent box and Nametags open over the current page instead of replacing it.
 type PageModal='Team'|'Agent box'|'Nametags'|'Tools';
 const [pageModal,setPageModal]=useState<PageModal|null>(null);
 // Actions agents asked for that wait for the user's approval (Tools → Connected services): badge on the Tools button, and a toast when a new one arrives.
 const [pendingApprovals,setPendingApprovals]=useState(0);
 const lastPending=useRef(0);
 async function refreshPending(){try{const m=await api('/api/mcp');const n=Number(m.pending||0);setPendingApprovals(n);if(n>lastPending.current)notify(`${n===1?'An agent is':`${n} actions are`} waiting for your approval in Tools`,'warn',{label:'Open Tools',run:()=>setPageModal('Tools')});lastPending.current=n}catch{}}
 useEffect(()=>{const timer=setInterval(()=>void refreshPending(),30000);return()=>clearInterval(timer)},[]);
 const toolOptions:ToolOption[]=[...toolCatalog.builtin.map(t=>({name:t.name,label:t.label,description:t.description,custom:false})),...toolCatalog.custom.filter(t=>t.enabled).map(t=>({name:t.name,label:t.name,description:t.description,custom:true})),...(toolCatalog.mcp||[]).map(t=>({name:t.name,label:t.label,description:t.description,custom:true}))];
 const openPageModal=(which:PageModal)=>{setPageModal(which);setProfileOpen(false);if(window.innerWidth<760)setSidebar(false)};
 useEffect(()=>{try{if(localStorage.getItem('snow-panel')==='open'&&window.innerWidth>=1100)setPanel(true)}catch{}},[]);
 useEffect(()=>{if(prefs.panelOnStart&&window.innerWidth>=1100)setPanel(true)},[prefs.panelOnStart]);
 function togglePanel(open=!panel){setPanel(open);try{localStorage.setItem('snow-panel',open?'open':'closed')}catch{}}
 const {toasts,notify,dismiss}=useToasts();
 const modelName=(m:{specialization:string;model:string})=>`${m.specialization} · ${m.model}`;
 // Toast after a model save; warn instead when the Manager's automatic check failed.
 function savedModel(label:string,health?:{health:keyof typeof HEALTH}){if(health&&health.health!=='healthy'){notify(`Saved ${label}, but its check failed: ${HEALTH[health.health].label}`,'warn');return}return `Saved ${label}`}
 const toggleModel=(m:Model)=>act(async()=>{await api('/api/models',{id:m.id,model:m.model,endpoint:m.endpoint,specialization:m.specialization,contextLimit:m.context_limit,enabled:!m.enabled});return `Saved ${modelName(m)}: turned ${m.enabled?'off':'on'}`});
 const duplicateModel=(m:Model)=>act(async()=>{const r=await api('/api/models',{action:'duplicate',id:m.id});return savedModel(`copy of ${modelName(m)} (edit it to change its role)`,r.health)});
 const deleteModel=(m:Model)=>act(async()=>{await api('/api/models',{action:'delete',id:m.id});return `Deleted ${modelName(m)}`});
 const newModel=()=>setModelForm({model:'',endpoint:'https://api.openai.com/v1',apiKey:'',specialization:'General',contextLimit:32000,enabled:true});
 const [checking,setChecking]=useState<string|null>(null);
 // Default is the free scan (no tokens); deep sends a tiny real request.
 async function checkModels(id?:string,deep=false,quiet=false){setChecking(id||'all');if(!quiet)setError('');try{await api('/api/models',{action:'check',id,deep});await load()}catch(e){if(!quiet)setError((e as Error).message)}finally{setChecking(null)}}
 // Automatic free scan when any enabled model's status is missing or older than 30 minutes.
 const lastAutoScan=useRef(0);
 useEffect(()=>{const stale=models.some(m=>m.enabled&&(!m.checked_at||Date.now()-Date.parse(m.checked_at)>30*60*1000));if(prefs.autoScan&&stale&&!checking&&Date.now()-lastAutoScan.current>30*60*1000){lastAutoScan.current=Date.now();void checkModels(undefined,false,true)}},[models]);
 const flaggedModels=models.filter(needsAttention).length;
 const editModel=(m:Model)=>setModelForm({...m,apiKey:'',contextLimit:m.context_limit,enabled:!!m.enabled});
 const project=projects.find(p=>p.id===projectId)||projects[0];
 async function load(){try{const [f,m,r,c,a,t]=await Promise.all([api('/api/factory'),api('/api/models'),api('/api/roles'),api('/api/chat'),api('/api/messages'),api('/api/tools')]);setToolCatalog({builtin:t.builtin||[],custom:t.custom||[],mcp:t.mcp||[]});void refreshPending();setProjects(f.projects||[]);setReports(f.reports||[]);setModels(m.models||[]);setRoles(r.roles||[]);setChats(c.conversations||[]);setAgentMessages(a.messages||[]);setUserName(f.user||'SNOW user')}catch(e){setError((e as Error).message)}}
 useEffect(()=>{void load();if(window.innerWidth<760)setSidebar(false)},[]);
 // Run a change; if it returns a message, confirm it with a toast once saved.
 // Always reload afterwards, so a failure never leaves stale status (e.g. "Running" for a held project).
 async function act(work:()=>Promise<string|void>){setBusy(true);setError('');try{const saved=await work();await load();if(saved)notify(saved)}catch(e){setError((e as Error).message);await load()}finally{setBusy(false)}}
 async function openChat(id:string){setChatId(id);setMessages([]);if(id){try{const c=await api(`/api/chat?id=${encodeURIComponent(id)}`);setMessages(c.messages||[])}catch(e){setError((e as Error).message)}}}
 // Attached files and images travel inside the message (files as named fences, images as data: tokens).
 const [attachments,setAttachments]=useState<Attachment[]>([]);
 const [dropping,setDropping]=useState(false);
 const fileInput=useRef<HTMLInputElement>(null);
 async function addFiles(list:FileList|File[]|null){
  for(const file of Array.from(list||[]).slice(0,8)){
   try{const a=await readAttachment(file);setAttachments(cur=>[...cur.filter(x=>x.name!==a.name),a].slice(0,8))}
   catch(e){notify((e as Error).message,'warn')}
  }
 }
 const dropHandlers={
  onDragOver:(e:React.DragEvent)=>{if(e.dataTransfer.types.includes('Files')){e.preventDefault();e.dataTransfer.dropEffect='copy';setDropping(true)}},
  onDragLeave:(e:React.DragEvent)=>{if(!e.currentTarget.contains(e.relatedTarget as Node))setDropping(false)},
  onDrop:(e:React.DragEvent)=>{if(e.dataTransfer.files.length){e.preventDefault();setDropping(false);void addFiles(e.dataTransfer.files)}},
 };
 async function sendChat(value=draft){const attached=attachments.map(a=>a.kind==='text'?fenceFile({path:a.name,content:a.content}):imageToken(a));const content=[value.trim(),...attached].filter(Boolean).join('\n\n');if(!content||busy)return;setDraft('');setAttachments([]);setBusy(true);setError('');setMessages(old=>[...old,{id:crypto.randomUUID(),speaker:'user',content}]);try{let referenceContext='';if(ragConnected&&(useNotes||/\b(my notes|master notes|my rag|knowledge base)\b/i.test(content))){const found=await local('search',{query:content,domain:ragDomain});referenceContext=String(found.text||'').slice(0,30000)}const response=await api('/api/chat',{conversationId:chatId,content,referenceContext,timezone:Intl.DateTimeFormat().resolvedOptions().timeZone});const id=response.conversationId;setChatId(id);if(response.reply){setMessages(old=>[...old,{id:crypto.randomUUID(),speaker:'assistant',content:response.reply}]);const made=filesIn(response.reply);if(made.length){openFile(made[made.length-1]);notify(`Made ${made.map(f=>f.name).join(', ')} — open in the panel`)}}if(response.error)setError(response.error);await load();if(response.changedProject)notify(`Change added to “${response.changedProject.title}” — press Start pipeline there to build it`,'ok',{label:'View project',run:()=>showProject(response.changedProject.id)})}catch(e){setError((e as Error).message)}finally{setBusy(false)}}
 function navigate(next:'User'|'Admin'){setArea(next);setSection(next==='User'?'Chat':'Review inbox');if(next==='Admin')setRecipient(projects.flatMap(p=>p.blocks.map(b=>`Agent: ${p.id}/${b.instanceId}`))[0]||'Manager');setSidebar(window.innerWidth>=760);setProfileOpen(false);setError('')}
 const selectSection=(s:string)=>{setSection(s);setProfileOpen(false);if(window.innerWidth<760)setSidebar(false)};
 const logo=<div className="wf-brand"><span className="wf-snow-mark wf-brand-mark" aria-hidden="true"/><strong>SNOW</strong></div>;
 const adminNav=[['Review inbox',ShieldCheck],['Connections',Settings2],['Messages',MessageSquare],['Reports',FileText]] as const;
 const heading=(eyebrow:string,title:string,description:string,action?:React.ReactNode)=><div className="wf-heading"><div><small>{eyebrow}</small><h1>{title}</h1><p>{description}</p></div>{action}</div>;
 async function local(action:string,body:unknown):Promise<any>{if(!ragToken)throw Error('Enter the local connector session key first.');const response=await fetch(`http://127.0.0.1:43821/${action}`,{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${ragToken}`},body:JSON.stringify(body),signal:AbortSignal.timeout(60000)});const data:any=await response.json();if(!response.ok)throw Error(data.error||'Local connector failed');return data;}
 // Design templates: copy them from the Master Notes RAG (through the connector) into SNOW's own database, so agents can
 // fetch them server-side later. Runs by itself when the connector connects; the RAG stays the source of truth.
 useEffect(()=>{if(!ragConnected)return;let live=true;(async()=>{try{const found=await local('templates',{});if(!live)return;const r=await api('/api/templates',{action:'sync',templates:found.templates||[]});if(live)notify(`Design templates synced from your RAG: ${r.total}${r.skipped?` (${r.skipped} skipped: not in template format)`:''}`)}catch(e){if(live)notify(`Could not sync design templates: ${(e as Error).message.slice(0,120)}`,'warn')}})();return()=>{live=false}},[ragConnected]);
 const COMMAND_SAVED:Record<string,string>={start:'pipeline started',pause:'pipeline paused',escalate:'pipeline held',policy:'model policy',rerun:'reset to re-run — press Start pipeline',revise:'sent back for fixes — press Start pipeline',assemble:'files connected and tidied'};
 async function command(action:string,extra:object={}){if(!project)return;await act(async()=>{await api('/api/factory',{action,id:project.id,revision:project.revision,...extra});if(action==='delete'){setProjectId('');return `Deleted “${project.title}”`}return `Saved “${project.title}”: ${COMMAND_SAVED[action]||action}`})}
 // Runs blocks one at a time, telling the user after each block and when the project is done.
 function showProject(id:string,results=false){setArea('User');setSection('Projects');setProjectId(id);setPageModal(null);if(results)setTimeout(()=>document.getElementById('wf-deliverables')?.scrollIntoView({behavior:'smooth',block:'start'}),150)}
 // Which project is being run in this tab, and whether a pause was asked for (it applies after the current block).
 const [runningId,setRunningId]=useState<string|null>(null);
 const [pausing,setPausing]=useState(false);
 const pauseRequested=useRef(false);
 async function runPipeline(start?:Project){
  const first=start||project;
  if(!first)return;
  const projectId=first.id,title=first.title;
  pauseRequested.current=false;setRunningId(projectId);
  await act(async()=>{try{
   let current:Project|undefined=first;
   for(let i=0;i<100&&current?.status==='running';i++){
    const block:Block|undefined=current.blocks.find(b=>b.status!=='complete');
    if(!block)break;
    if(pauseRequested.current){await api('/api/factory',{action:'pause',id:projectId,revision:current.revision});notify(`Paused “${title}” before block ${current.blocks.indexOf(block)+1}. Press Start pipeline to continue.`);break}
    // Mark start time locally so the timer runs immediately.
    const startedAt=new Date().toISOString();
    const step=current.blocks.indexOf(block)+1,total=current.blocks.length;
    let context='';
    if(ragConnected){const found=await local('search',{query:block.descriptor,domain:ragDomain});context=found.text||''}
    // Show this block as working right away (the server marks it running too).
    setProjects(list=>list.map(p=>p.id===projectId?{...p,blocks:p.blocks.map(b=>b.id===block.id?{...b,status:'running',startedAt,error:undefined}:b)}:p));
    let execution:any;
    try{execution=await api('/api/execute',{id:current.id,context})}
    catch(e){notify(`${block.role} (${step}/${total}) stopped: ${(e as Error).message.slice(0,160)}`,'warn',{label:'View project',run:()=>showProject(projectId)});throw e}
    if(execution.communityWarning)setError(execution.communityWarning);
    const made=execution.files?.length?` · ${execution.files.length} ${execution.files.length===1?'file':'files'}`:'';
    if(execution.loop&&!execution.revision)notify(execution.loop.decision==='revise'?`Manager sent ${block.role}'s work back: ${execution.loop.reason}`:`Manager reviewed ${block.role}: ${execution.loop.reason}`,'warn',{label:'View project',run:()=>showProject(projectId)});
    if(execution.requests?.length)notify(`${[...new Set(execution.requests.map((x:any)=>x.from))].join(', ')} asked ${[...new Set(execution.requests.map((x:any)=>x.to))].join(', ')} for something — added to the plan`,'warn',{label:'View project',run:()=>showProject(projectId)});
    if(execution.revision)notify(`${block.role} asked for changes — sent back to ${[...new Set(execution.revision.fixers)].join(', ')}${execution.revision.fixers.length?' and the Manager':''} (round ${execution.revision.round})`,'warn',{label:'View project',run:()=>showProject(projectId)});
    else if(execution.blockStatus==='complete')notify(`✓ ${block.role} finished (${step}/${total})${made}`);
    else if(execution.blockStatus==='failed')notify(`${block.role} (${step}/${total}) did not pass validation`,'warn',{label:'View project',run:()=>showProject(projectId)});
    else if(execution.phase?.gate)notify(`Builder: ${execution.phase.gate.reason}`,execution.phase.gate.problems?.length?'warn':'ok',{label:'View project',run:()=>showProject(projectId)});
    else if(execution.phase)notify(`Builder finished ${execution.phase.done}${execution.phase.skipped?' (SNOW did it, no model)':''}${execution.phase.next&&execution.phase.next!==execution.phase.done?` · next: ${execution.phase.next}`:''}${made}`);
    else if(execution.blockStatus==='queued')notify(`${block.role} continues in another round (${execution.files?.length||0} files so far this round)`);
    const updated=await api('/api/factory');
    setProjects(updated.projects||[]);
    current=(updated.projects||[]).find((p:Project)=>p.id===projectId);
   }
   if(current?.status==='complete'){
    const listed=await api(`/api/files?project=${encodeURIComponent(projectId)}`);
    const count=(listed.files||[]).length;
    notify(count?`“${title}” is complete — ${count} ${count===1?'file':'files'} ready`:`“${title}” finished, but no files were made`,count?'ok':'warn',{label:'View results',run:()=>showProject(projectId,true)});
    void fileWithLibrarian(projectId,title);
    if(document.hidden){const old=document.title;document.title='✓ Done · SNOW';window.addEventListener('focus',()=>{document.title=old},{once:true})}
   }
  }finally{setRunningId(null);setPausing(false);pauseRequested.current=false}
  });
 }
 // The Builder's checkpoint: optionally leave a note for its next phase, then start again and run on from there.
 async function continueRun(note?:string){
  if(!project)return;
  const id=project.id;
  const fresh=async()=>{const list:Project[]=(await api('/api/factory')).projects||[];setProjects(list);return list.find(p=>p.id===id)};
  try{
   let p:Project|undefined=project;
   if(note?.trim()){await api('/api/factory',{action:'note',id,revision:p.revision,text:note.trim()});p=await fresh();}
   if(!p)return;
   await api('/api/factory',{action:'start',id,revision:p.revision});
   await runPipeline(await fresh());
  }catch(e){notify((e as Error).message.slice(0,200),'warn')}
 }
 // Librarian: file the finished project into Master Memory (the RAG DB) through the local connector.
 async function fileWithLibrarian(projectId:string,title:string){if(!ragConnected)return;try{const note=await api('/api/factory',{action:'librarian-note',id:projectId});await local('file',{slug:note.slug,domain:note.domain,content:note.content});notify(`Librarian filed “${title}” into Master Memory`)}catch(e){notify(`Librarian could not file “${title}”: ${(e as Error).message.slice(0,120)}`,'warn')}}
 async function submitReport(values:{projectId:string;summary:string;category:string;content:string}){setBusy(true);setError('');try{await api('/api/factory',{action:'report',...values});await load();notify(`Saved report “${values.summary||'Candidate template'}”`);return true}catch(e){setError((e as Error).message);return false}finally{setBusy(false)}}
 return <div className={`wf-shell ${sidebar?'':'wf-sidebar-hidden'}`}>
  <aside className="wf-sidebar"><div className="wf-side-top">{logo}<button className="wf-icon wf-side-toggle" title="Close sidebar" aria-label="Close sidebar" onClick={()=>setSidebar(false)}><Menu size={18}/></button></div>
   {area==='User'?<><div className="wf-nav-label">WORKSPACE</div><nav className="wf-nav"><button className="wf-new" onClick={()=>{void openChat('');setSection('Chat');if(window.innerWidth<760)setSidebar(false)}}><Plus size={17}/> New chat</button><button className={section==='Projects'?'active':''} onClick={()=>selectSection('Projects')}><FolderOpen size={17}/> Projects <b className="wf-count">{projects.length}</b></button><button className={pageModal==='Team'?'active':''} aria-haspopup="dialog" onClick={()=>openPageModal('Team')}><Users size={17}/> Team</button><button className={pageModal==='Agent box'?'active':''} aria-haspopup="dialog" onClick={()=>openPageModal('Agent box')}><Bot size={17}/> Agent box {flaggedModels?<b className="wf-count wf-count-flag" title={`${flaggedModels} ${flaggedModels===1?'model needs':'models need'} attention`}>{flaggedModels}</b>:null}</button><button className={pageModal==='Nametags'?'active':''} aria-haspopup="dialog" onClick={()=>openPageModal('Nametags')}><Tag size={17}/> Nametags</button><button className={pageModal==='Tools'?'active':''} aria-haspopup="dialog" onClick={()=>openPageModal('Tools')}><Wrench size={17}/> Tools {pendingApprovals?<b className="wf-count wf-count-flag" title={`${pendingApprovals} waiting for your approval`}>{pendingApprovals}</b>:null}{toolCatalog.custom.length?<b className="wf-count">{toolCatalog.builtin.length+toolCatalog.custom.length}</b>:null}</button></nav><div className="wf-nav-label wf-chat-label">YOUR CHATS</div><nav className="wf-chat-list">{chats.map(c=><button key={c.id} className={section==='Chat'&&chatId===c.id?'active':''} onClick={()=>{void openChat(c.id);setSection('Chat');if(window.innerWidth<760)setSidebar(false)}}><MessageSquare size={15}/><span>{c.title}</span></button>)}</nav></>:<><div className="wf-nav-label">DESK</div><nav className="wf-nav">{adminNav.map(([label,Icon])=><button key={label} className={section===label?'active':''} onClick={()=>selectSection(label)}><Icon size={17}/>{label}{label==='Review inbox'&&reports.some(r=>r.status==='pending')?<b className="wf-count">{reports.filter(r=>r.status==='pending').length}</b>:null}</button>)}</nav></>}
   <div className="wf-side-bottom"><button className="wf-profile-trigger" onClick={()=>setProfileOpen(x=>!x)} aria-expanded={profileOpen}><span className="wf-avatar"><UserRound size={17}/></span><span className="wf-profile-name">{userName}<small>{area==='User'?'User workspace':'Admin desk'}</small></span><span className="wf-profile-dots">•••</span></button>{profileOpen?<div className="wf-profile-menu"><button onClick={()=>navigate('User')}><MessageSquare size={15}/> User chat</button><button onClick={()=>navigate('Admin')}><Settings2 size={15}/> Admin desk</button><button onClick={()=>{setProfileOpen(false);setSettingsOpen(true)}}><Settings size={15}/> Settings</button><a href="/signout-with-chatgpt?return_to=/">Sign out</a></div>:null}</div>
  </aside>
  <main className="wf-main">{prefs.snow?<Snowfall amount={prefs.snowAmount} color={dark?'#ffffff':'#52aafb'}/>:null}<header className="wf-topbar"><div className="wf-location">{!sidebar?<button className="wf-icon" title="Open sidebar" aria-label="Open sidebar" onClick={()=>setSidebar(true)}><Menu size={18}/></button>:null}<span>{area==='User'?'User':'Desk'}</span>{section==='Chat'?chatId?<><span>/</span><strong>Conversation</strong></>:null:<><span>/</span><strong>{section}</strong></>}</div><div className="wf-topbar-end"><span className="wf-topbar-mark">SNOW</span><button className={`wf-icon ${panel?'active':''}`} title={panel?'Close side panel':'Open side panel'} aria-label={panel?'Close side panel':'Open side panel'} aria-expanded={panel} onClick={()=>togglePanel()}><PanelRight size={18}/></button></div></header>
   {error?<div className="wf-alert" role="alert">{error}<button onClick={()=>setError('')} aria-label="Dismiss error"><X size={15}/></button></div>:null}
   {area==='User'&&section==='Chat'?<div className={`wf-chat ${dropping?'dropping':''}`} {...dropHandlers}>{dropping?<div className="wf-drop-overlay" aria-hidden="true"><Paperclip size={22}/> Drop files or images to attach</div>:null}<div className="wf-chat-scroll">{messages.length===0?<div className="wf-chat-empty"><img src="/logo-transparent.png" alt=""/><h1>What can I help you with?</h1><p>Ask for a report, explore an idea, or describe what you want to build. Start anywhere.</p><div className="wf-suggestions">{SUGGESTIONS.map(([title,detail,prompt,Icon])=><button key={title} onClick={()=>title==='Plan an app'?setChecklistOpen(true):setDraft(prompt)}><span className="wf-suggestion-icon"><Icon size={16}/></span><b>{title}</b><small>{detail}</small></button>)}</div><div className="wf-status-strip"><span><i className={models.some(m=>m.enabled)?'on':'warn'}/>{models.filter(m=>m.enabled).length} {models.filter(m=>m.enabled).length===1?'model':'models'} ready</span><span><i className={roles.length?'on':''}/>{roles.length} {roles.length===1?'nametag':'nametags'}</span><span><i className={projects.length?'on':''}/>{projects.length} {projects.length===1?'project':'projects'}</span><span><i className={ragConnected?'on':''}/>{ragConnected?'Notes connected':'Notes offline'}</span></div></div>:<div className="wf-thread">{messages.map(m=><div key={m.id} className={`wf-bubble ${m.speaker==='user'?'user':'assistant'}`}><div className="wf-speaker">{m.speaker==='user'?'You':'SNOW'}</div><MessageBody text={m.content} onOpenFile={openFile} onAnswer={text=>void sendChat(text)} answered={busy||m.id!==messages[messages.length-1]?.id}/></div>)}{busy?<div className="wf-thinking">SNOW is thinking…</div>:null}</div>}</div><form className="wf-composer" onSubmit={e=>{e.preventDefault();void sendChat()}}>{attachments.length?<div className="wf-attachments">{attachments.map(a=><span key={a.name} className="wf-attachment">{a.kind==='image'?<img src={a.dataUrl} alt=""/>:<FileCode2 size={14}/>}<span className="wf-mono">{a.name}</span><button type="button" className="wf-icon" aria-label={`Remove ${a.name}`} onClick={()=>setAttachments(cur=>cur.filter(x=>x.name!==a.name))}><X size={12}/></button></span>)}</div>:null}<textarea onPaste={e=>{if(e.clipboardData.files.length){e.preventDefault();void addFiles(e.clipboardData.files)}}} aria-label="Message SNOW" rows={2} value={draft} onChange={e=>setDraft(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();void sendChat()}}} placeholder="Message SNOW…"/><div className="wf-composer-foot"><button type="button" className="wf-icon wf-attach" title="Attach files or images" aria-label="Attach files or images" onClick={()=>fileInput.current?.click()}><Paperclip size={16}/></button><input ref={fileInput} type="file" multiple hidden onChange={e=>{void addFiles(e.target.files);e.target.value=''}}/><span>Ask anything · drop or paste files · Shift + Enter for a new line</span><button type="button" className="wf-notes-toggle" onClick={()=>setChecklistOpen(true)} title="Plan from your RAG checklist"><ClipboardList size={12}/> Checklist</button><button type="button" className={`wf-notes-toggle ${useNotes?'active':''}`} onClick={()=>setUseNotes(value=>!value)} title="Use local Master Notes in this chat" aria-pressed={useNotes} disabled={!ragConnected}>{ragConnected?(useNotes?'Using Master Notes':'Use Master Notes'):'Notes disconnected'}</button><button type="submit" aria-label="Send message" disabled={busy||(!draft.trim()&&!attachments.length)}><ArrowUp size={19}/></button></div></form></div>:null}
         {area==='User'&&section==='Projects'?<UserPages connector={{connected:ragConnected,call:local,openConnections:()=>{navigate('Admin');setSection('Connections')}}} section={section} projects={projects} models={models} reports={reports} project={project} setProjectId={setProjectId} busy={busy} running={!!project&&runningId===project.id} pausing={pausing} pauseRun={()=>{pauseRequested.current=true;setPausing(true)}} startChat={()=>{void openChat('');setSection('Chat')}} command={(action,extra)=>command(action,extra)} runPipeline={()=>runPipeline()} continueRun={continueRun} refresh={load}/>:null}
   {area!=='User'&&section==='Review inbox'&&area==='Admin'?<div className="wf-content">{heading('SNOW / LIBRARIAN','Review inbox','Decide which pending agent reports are ready for shared knowledge.',<button className="wf-secondary" onClick={()=>setExampleReport(true)}><CircleHelp size={15}/> Preview an example</button>)}<section className="wf-card">{reports.some(r=>r.status==='pending')?reports.filter(r=>r.status==='pending').map(r=><div className="wf-report-row" key={r.id}><div><span className="wf-tag" data-status={r.tier}>{r.tier}</span><h3>{r.summary}</h3><p>{r.category} · {r.status}</p></div><button className="wf-secondary" onClick={()=>setReport(r)}>Open report</button></div>):<div className="wf-empty"><ShieldCheck size={26}/><h3>No pending reviews</h3><p>Reports that need your decision will appear here.</p></div>}</section></div>:null}
   {area==='Admin'&&section==='Connections'?<div className="wf-content">{heading('SNOW / CONNECTIONS','Knowledge connection','Connect the hosted interface securely to your local Master Notes RAG.')}<section className="wf-card"><h2>DB 1 · Master Notes RAG</h2><p>The connector listens only on this computer at 127.0.0.1. Start it with <code>node connector/local-rag.mjs</code> and enter the session key it prints. The key stays in this tab.</p><form className="wf-form" onSubmit={e=>{e.preventDefault();void act(async()=>{await local('status',{});setRagConnected(true);return 'Saved connection: Master Notes connected'})}}><label>Connector session key<input type="password" autoComplete="off" value={ragToken} onChange={e=>{setRagToken(e.target.value);setRagConnected(false)}}/></label><button className="wf-primary" disabled={busy}>{ragConnected?'Reconnect':'Pair connector'}</button></form>{ragConnected?<p className="wf-success">Local RAG connected</p>:null}</section><section className="wf-card"><h2>DB 2 · Manager registry</h2><p>Projects, exact nametags, model entries, messages and review records are stored in the hosted workspace database.</p></section><AgentAccess projects={projects}/></div>:null}
   {area!=='User'&&section==='Messages'?<div className="wf-content wf-agent-content"><AgentMessenger projects={projects} messages={agentMessages} identity={area} recipient={recipient} setRecipient={setRecipient} outgoing={outgoing} setOutgoing={setOutgoing} busy={busy} onSend={contact=>void act(async()=>{const result=await api('/api/messages',{sender:area,recipient:contact.instanceId?'Agent':contact.id,projectId:contact.projectId||project?.id||'',instanceId:contact.instanceId||project?.blocks.find(b=>b.status==='running')?.instanceId||'',content:outgoing});setOutgoing('');if(result.wake&&result.wake.status!=='replied')setError(result.wake.message||'The agent received your message but could not reply yet.')})}/></div>:null}
   {area!=='User'&&section==='Reports'?<DeskReports mode={area} projects={projects} project={project} setProjectId={setProjectId} reports={reports} busy={busy} submit={submitReport} command={command} openReport={setReport}/>:null}
  </main>
  {panel?<SidePanel tab={panelTab} setTab={setPanelTab} models={models} projects={projects} messages={agentMessages} busy={busy} onClose={()=>togglePanel(false)} onAdd={newModel} onEdit={editModel} onToggle={m=>void toggleModel(m)} files={chatFiles} activeFile={activeFile} setActiveFile={setActiveFile} onSaveFiles={saveFilesAsProject}/>:null}
  {pageModal==='Team'?<Modal label="Team" className="wf-page-modal" closeButton onClose={()=>setPageModal(null)}><TeamBox models={models} roles={roles} busy={busy} onAssign={(m,role)=>void act(async()=>{const r=await api('/api/models',{action:'duplicate',id:m.id,specialization:role});return savedModel(`${m.model} as ${role}`,r.health)})} openAgentBox={()=>setPageModal('Agent box')} openNametags={()=>setPageModal('Nametags')}/></Modal>:null}
  {pageModal==='Agent box'?<Modal label="Agent box" className="wf-page-modal" closeButton onClose={()=>setPageModal(null)}><AgentBox models={models} busy={busy} checking={checking} onAdd={newModel} onEdit={editModel} onToggle={m=>void toggleModel(m)} onCheck={(id,deep)=>void checkModels(id,deep)} onDuplicate={m=>void duplicateModel(m)} onDelete={deleteModel}/></Modal>:null}
  {pageModal==='Tools'?<Modal label="Tools" className="wf-page-modal" closeButton onClose={()=>setPageModal(null)}><ToolsBox catalog={toolCatalog} roles={roles} busy={busy} act={act}><McpBox busy={busy} act={act} openNametags={()=>setPageModal('Nametags')}/></ToolsBox></Modal>:null}
  {pageModal==='Nametags'?<Modal label="Nametags" className="wf-page-modal wf-nametags-modal" closeButton onClose={()=>setPageModal(null)}><RoleCatalog roles={roles} toolOptions={toolOptions} busy={busy} act={act} openTools={()=>setPageModal('Tools')}/></Modal>:null}
  {modelForm?<Modal label={modelForm.id?'Edit model':'Add model'} onClose={()=>setModelForm(null)}><div className="wf-modal-head"><div><h2>{modelForm.id?'Edit model':'Add model'}</h2><p>One model, one API key, one exact specialization.</p></div><button className="wf-icon" onClick={()=>setModelForm(null)} aria-label="Close"><X size={18}/></button></div><form className="wf-form" onSubmit={e=>{e.preventDefault();void act(async()=>{const r=await api('/api/models',modelForm);setModelForm(null);return savedModel(modelName(modelForm),r.health)})}}><div className="wf-provider-presets" role="group" aria-label="Where the model runs">{([['Cloud API','https://api.openai.com/v1'],['Ollama · this PC','http://localhost:11434/v1'],['LM Studio · this PC','http://localhost:1234/v1']] as const).map(([label,url])=><button type="button" key={label} className={modelForm.endpoint===url?'active':''} onClick={()=>setModelForm({...modelForm,endpoint:url})}>{label}</button>)}</div>{isLocalUrl(modelForm.endpoint)?<p className="wf-help wf-local-note">Runs on your own computer: no API key or quota, but slower. Start the app first and download the model in it. The Manager uses local models after cloud ones, as the fallback.</p>:null}<label>Model<input required value={modelForm.model} onChange={e=>setModelForm({...modelForm,model:e.target.value})} placeholder="Provider model ID"/></label><label>API base URL <span className="wf-help">Only change this for a different OpenAI-compatible provider.</span><input required type="text" inputMode="url" value={modelForm.endpoint} onChange={e=>setModelForm({...modelForm,endpoint:e.target.value})}/></label><label>API key <span className="wf-help">{isLocalUrl(modelForm.endpoint)?'Not needed for local models.':modelForm.id?'Leave blank to keep the saved key.':'Encrypted after saving.'}</span><input type="password" required={!modelForm.id&&!isLocalUrl(modelForm.endpoint)} autoComplete="off" value={modelForm.apiKey} onChange={e=>setModelForm({...modelForm,apiKey:e.target.value})}/></label><label>Specialization <span className="wf-help">Type any role. Exact matches receive assignments; General is the fallback.</span><input list="wf-roles" required value={modelForm.specialization} onChange={e=>setModelForm({...modelForm,specialization:e.target.value})} placeholder="e.g. Frontdesk"/><datalist id="wf-roles">{[...new Set([...defaultRoles,...roles.map(r=>r.name),...projects.flatMap(p=>p.blocks.map(b=>b.role))])].map(r=><option key={r} value={r}/>)}</datalist></label><details className="wf-advanced"><summary>Advanced · context window (optional)</summary><p>This is how much text the model can handle, not how the API bills you. Per-request APIs still have a context window. Leave the default if unsure.</p><label>Context window in tokens<input type="number" min={2048} max={2000000} value={modelForm.contextLimit ?? 32000} onChange={e=>setModelForm({...modelForm,contextLimit:e.target.value?Number(e.target.value):undefined})}/></label></details><label className="wf-check"><input type="checkbox" checked={modelForm.enabled} onChange={e=>setModelForm({...modelForm,enabled:e.target.checked})}/> Enabled for assignment</label><button className="wf-primary" disabled={busy}>{busy?'Saving and checking…':'Save model'}</button></form></Modal>:null}
  {report||exampleReport?<div className="wf-modal-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget){setReport(null);setExampleReport(false)}}}><div className="wf-modal wf-report-modal" role="dialog" aria-modal="true" aria-label="Report details"><div className="wf-modal-head"><div><small>{exampleReport?'EXAMPLE REPORT':`${report?.tier} · ${report?.status}`}</small><h2>{exampleReport?'Authentication review: session handling':report?.summary}</h2></div><button className="wf-icon" onClick={()=>{setReport(null);setExampleReport(false)}} aria-label="Close"><X size={18}/></button></div><pre className="wf-result">{exampleReport?'Summary: Session expiration needs a clear user path.\n\nEvidence: The agent found that expired sessions show a generic error.\n\nRecommendation: Redirect to sign-in, preserve the intended destination, and add a test for the expired-session path.\n\nStatus: Example only — no project data changed.':report?.content}</pre>{area==='Admin'&&report?.status==='pending'?<div className="wf-actions"><button className="wf-primary" disabled={busy} onClick={()=>void act(async()=>{await api('/api/factory',{action:'review',id:report.id,decision:'approved'});setReport(null);return `Saved review: “${report.summary}” approved`})}><Check size={15}/> Approve</button><button className="wf-secondary" disabled={busy} onClick={()=>void act(async()=>{await api('/api/factory',{action:'review',id:report.id,decision:'rejected'});setReport(null);return `Saved review: “${report.summary}” kept project-scoped`})}>Keep project-scoped</button></div>:null}</div></div>:null}
  {checklistOpen?<ChecklistModal connected={ragConnected} load={loadChecklist} roles={roleNames} onClose={()=>setChecklistOpen(false)} onSend={message=>{setChecklistOpen(false);setSection('Chat');void sendChat(message)}} openConnections={()=>{setChecklistOpen(false);navigate('Admin');setSection('Connections')}}/>:null}
  {settingsOpen?<SettingsModal prefs={prefs} update={updatePref} dark={dark} userName={userName} notify={message=>notify(message)} onClose={()=>setSettingsOpen(false)}/>:null}
  <Toasts toasts={toasts} dismiss={dismiss}/>
 </div>;
}
