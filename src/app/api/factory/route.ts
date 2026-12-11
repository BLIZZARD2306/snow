import {env} from 'cloudflare:workers';
import {getChatGPTUser} from '@/lib/integrations/chatgpt-auth';
import {FEATURES,plan} from '@/lib/factory/factory';
import {accessStatements} from '@/agents/core/agent-community';
import {checkProjectFull} from '@/lib/factory/contract-check';
import {planRevision} from '@/lib/factory/revision';
import {assemble} from '@/lib/factory/assemble';
import {loadTemplates} from '@/lib/templates/templates-db';
import {MANAGER_BLUEPRINT_ITEMS} from '@/lib/factory/grocery';
export const dynamic='force-dynamic';
const json=(v:unknown,status=200)=>Response.json(v,{status});
// A block left "running" for more than 5 minutes (tab closed, page reloaded or server restarted mid-run) has nothing
// working on it; put it back in the queue so the next run redoes it. Same 5 minutes as api/execute's reclaim.
const STALE_MS=5*60*1000;
function releaseStale(blocks:any[]){let n=0;for(const x of blocks)if(x.status==='running'&&(!x.startedAt||Date.now()-Date.parse(x.startedAt)>STALE_MS)){x.status='queued';delete x.startedAt;x.error='Interrupted mid-run; redone on the next start.';n++;}return n;}
// One line in the project's Activity log for each command that changed it. Claim and checkpoint are left out (they
// happen many times per block); finishing or failing a block is the pipeline's own step, everything else is the user's.
const EVENT_TEXT:Record<string,string>={start:'Started the pipeline',pause:'Paused the pipeline',escalate:'Held the pipeline for a decision',rerun:'Reset the project to run again',revise:'Sent the project back for fixes',policy:'Changed the model policy',assemble:'Connected and tidied the files'};
async function logEvent(db:D1Database,owner:string,projectId:string,action:string,blocks:any[],b:any){
 let kind=action,actor='you',summary=EVENT_TEXT[action];
 if(action==='complete'||action==='fail'){const block=blocks.find((x:any)=>x.id===b.blockId);actor=block?.role||'Agent';summary=`${action==='complete'?'Finished':'Failed'} ${block?.title||block?.role||'a block'}`;}
 if(action==='policy'&&b.choice)summary+=` (${String(b.choice).replace('-',' ')})`;
 if(action==='assemble')summary+=` (${b.changed||0} files changed)`;
 if(!summary)return;
 try{await db.prepare('INSERT INTO project_events(id,owner,project_id,kind,actor,summary,created_at) VALUES(?,?,?,?,?,?,?)').bind(crypto.randomUUID(),owner,projectId,kind,actor,summary.slice(0,300),new Date().toISOString()).run();}catch{/* not migrated yet: the log is optional */}
}
export async function GET(){try{const user=await getChatGPTUser();if(!user)return json({error:'Sign in to open your workspace.'},401);const db=env.DB;if(!db)return json({error:'Workspace database is unavailable.'},503);const [p,r]=await Promise.all([db.prepare('SELECT * FROM projects WHERE owner = ? ORDER BY created_at DESC').bind(user.userId).all(),db.prepare('SELECT * FROM reports WHERE owner = ? ORDER BY created_at DESC').bind(user.userId).all()]);return json({projects:p.results.map((x:any)=>({...x,blocks:JSON.parse(x.blocks),features:JSON.parse(x.features)})),reports:r.results,user:user.displayName});}catch(e){console.error(e);return json({error:'Cannot load the workspace. Please retry after the database is available.'},503)}}
export async function POST(req:Request){try{const user=await getChatGPTUser();if(!user)return json({error:'Sign in to continue.'},401);if(req.headers.get('origin') && req.headers.get('origin')!==new URL(req.url).origin)return json({error:'Invalid origin'},403);const db=env.DB;if(!db)return json({error:'Database unavailable'},503);if(Number(req.headers.get('content-length')||0)>200000)return json({error:'Request too large'},413);const b:any=await req.json();
 if(b.action==='create'){const title=String(b.title||'').trim().slice(0,120),brief=String(b.brief||'').trim().slice(0,12000);const features=Array.isArray(b.features)?b.features.filter((x:string)=>FEATURES.some(f=>f.id===x)):[];if(!title||!brief||!features.length||b.interviewComplete!==true)return json({error:'Complete the interview, select features, and confirm your requirements.'},400);const id=crypto.randomUUID();const blocks=plan(features,brief);await db.batch([db.prepare('INSERT INTO projects(id,owner,title,brief,features,blocks,status,policy,revision,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)').bind(id,user.userId,title,brief,JSON.stringify(features),JSON.stringify(blocks),'ready','ask',0,new Date().toISOString()),...blocks.map(block=>db.prepare('INSERT INTO nametags(id,owner,project_id,instance_id,role,category) VALUES(?,?,?,?,?,?)').bind(block.id,user.userId,id,block.instanceId,block.role,block.category)),...await accessStatements(user.userId,id,blocks)]);return json({id},201);}
 if(b.action==='report'){if(!b.projectId||!b.content)return json({error:'Project and report content required'},400);const p=await db.prepare('SELECT id FROM projects WHERE id=? AND owner=?').bind(b.projectId,user.userId).first();if(!p)return json({error:'Project not found'},404);const category=String(b.category||'general');await db.prepare('INSERT INTO reports(id,owner,project_id,category,tier,summary,content,status,created_at) VALUES(?,?,?,?,?,?,?,?,?)').bind(crypto.randomUUID(),user.userId,b.projectId,category,['auth','payments'].includes(category)?'Urgent':'Review',String(b.summary||'Candidate template').slice(0,200),String(b.content).slice(0,30000),'pending',new Date().toISOString()).run();return json({ok:true});}
 if(b.action==='review'){if(!['approved','rejected'].includes(b.decision))return json({error:'Invalid review decision'},400);await db.prepare('UPDATE reports SET status=? WHERE id=? AND owner=? AND status=?').bind(b.decision,b.id,user.userId,'pending').run();return json({ok:true});}
 // Save files made in a chat as a finished project, so they show up in Projects with Deliverables.
 if(b.action==='import'){
  const title=String(b.title||'').trim().slice(0,120),brief=String(b.brief||'Files saved from a chat.').trim().slice(0,12000);
  const SAFE=/^(?!.*\.\.)[A-Za-z0-9_][A-Za-z0-9._-]*(\/[A-Za-z0-9_][A-Za-z0-9._-]*)*$/;
  const files=(Array.isArray(b.files)?b.files:[]).slice(0,40).filter((f:any)=>SAFE.test(String(f?.path||''))&&typeof f?.content==='string').map((f:any)=>({path:String(f.path),content:String(f.content).slice(0,150000)}));
  if(!title||!files.length)return json({error:'A title and at least one file are needed.'},400);
  const id=crypto.randomUUID(),now=new Date().toISOString();
  await db.batch([db.prepare('INSERT INTO projects(id,owner,title,brief,features,blocks,status,policy,revision,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)').bind(id,user.userId,title,brief,'[]','[]','complete','ask',0,now),
   ...files.map((f:any)=>db.prepare('INSERT INTO project_files(id,owner,project_id,path,content,instance_id,role,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(project_id,path) DO UPDATE SET content=excluded.content,updated_at=excluded.updated_at').bind(crypto.randomUUID(),user.userId,id,f.path,f.content,'chat','Curator',now,now))]);
  return json({id},201);
 }
 const p:any=await db.prepare('SELECT * FROM projects WHERE id=? AND owner=?').bind(b.id,user.userId).first();if(!p)return json({error:'Project not found'},404);let blocks=JSON.parse(p.blocks);let status=p.status,policy=p.policy;const current=blocks.find((x:any)=>x.status!=='complete');
 // Delete a project and everything that belongs to it (asked for explicitly in the UI, with a confirmation).
 if(b.action==='delete'){
  if(status==='running')return json({error:'Pause the project before deleting it.'},409);
  await db.batch(['project_files','grocery_items','nametags','agent_access','agent_messages','reports'].map(t=>db.prepare(`DELETE FROM ${t} WHERE owner=? AND project_id=?`).bind(user.userId,p.id)).concat(db.prepare('DELETE FROM projects WHERE id=? AND owner=?').bind(p.id,user.userId)));
  return json({ok:true});
 }
 // Librarian: the note filed into Master Memory (the RAG DB) when a project is sent to the user.
 // Written in grocery format so it chunks and searches like the checklist templates.
 if(b.action==='librarian-note'){
  const [files,learned]=await Promise.all([
   db.prepare('SELECT path,role FROM project_files WHERE owner=? AND project_id=? ORDER BY path').bind(user.userId,p.id).all<{path:string;role:string}>(),
   db.prepare('SELECT role,lesson FROM lessons WHERE owner=? AND project_id=? ORDER BY created_at').bind(user.userId,p.id).all<{role:string;lesson:string}>().catch(()=>({results:[] as {role:string;lesson:string}[]}))]);
  const grocery=p.grocery_list||blocks.map((x:any)=>`[${x.role}]${x.category&&x.category!=='general'?` ${x.category}`:''}\n${(x.items||[]).map((i:any)=>`- ${i.name}${i.detail?`: ${i.detail}`:''}`).join('\n')}`).join('\n');
  const steps=blocks.map((x:any)=>`- ${x.role} · ${x.instanceId}: ${x.status}${x.verdict?` (${x.verdict})`:''}${x.model?` · ${x.model}`:''}${x.fileCount?` · ${x.fileCount} files`:''}${x.loop?` · Manager ${x.loop.decision === 'revise' ? 'sent it back' : 'continued'}: ${x.loop.reason}`:''}`);
  const content=[`# SNOW project: ${p.title}`,`Status: ${status} · filed ${new Date().toISOString().slice(0,10)}`,'','## Brief',p.brief,'','## Grocery list',grocery,'','## How it was built',...steps,'','## Files',...files.results.map(f=>`- ${f.path} — ${f.role}`),...(learned.results.length?['','## Lessons learned',...learned.results.map(l=>`- ${l.role}: ${l.lesson}`)]:[])].join('\n');
  return json({title:p.title,domain:'snow-projects',slug:`${String(p.title).toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,60)||'project'}-${String(p.id).slice(0,8)}`,content:content.slice(0,38000)});
 }
 // Free, no-AI pass that connects the files and adds a quality floor (see lib/factory/assemble.ts).
 if(b.action==='assemble'){
  if(status==='running')return json({error:'Pause the project before tidying its files.'},409);
  const rows=await db.prepare('SELECT path,content FROM project_files WHERE owner=? AND project_id=?').bind(user.userId,p.id).all<{path:string;content:string}>();
  const result=assemble(rows.results,p.title,await loadTemplates(user.userId));
  const now=new Date().toISOString();
  if(result.files.length)await db.batch(result.files.map(f=>db.prepare('INSERT INTO project_files(id,owner,project_id,path,content,instance_id,role,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(project_id,path) DO UPDATE SET content=excluded.content,updated_at=excluded.updated_at').bind(crypto.randomUUID(),user.userId,p.id,f.path,f.content,'assembler','Manager',now,now)));
  await logEvent(db,user.userId,p.id,'assemble',[],{changed:result.files.length});
  return json({ok:true,changed:result.files.length,notes:result.notes});
 }
 if(b.action==='start'){
  // A project left "running" with nothing actually working (tab closed, server restarted) can simply be started again.
  // A block still "running" after 5 minutes was cut off the same way; it goes back in the queue and is redone.
  releaseStale(blocks);
  const stale=status==='running'&&!blocks.some((x:any)=>x.status==='running');
  if(!['ready','paused','failed','held'].includes(status)&&!stale)return json({error:'Project cannot start from this state'},409);
  // Projects planned before blueprints existed get one first, derived from the files they already have.
  const first=blocks.findIndex((x:any)=>x.status!=='complete');
  const building=blocks.some((x:any)=>x.status!=='complete'&&['frontend','backend','design','integration'].includes(String(x.role).toLowerCase()));
  if(first>=0&&building&&!blocks.some((x:any)=>x.category==='blueprint')){
    const has=await db.prepare("SELECT path FROM project_files WHERE owner=? AND project_id=? AND path IN ('blueprint.json')").bind(user.userId,p.id).first();
    const count=await db.prepare('SELECT COUNT(*) n FROM project_files WHERE owner=? AND project_id=?').bind(user.userId,p.id).first<{n:number}>();
    if(!has&&(count?.n||0)>0)blocks.splice(first,0,{id:crypto.randomUUID(),role:'Manager',category:'blueprint',status:'queued',generation:1,instanceId:'manager-bp',items:MANAGER_BLUEPRINT_ITEMS.map(i=>({...i})),
      descriptor:'Manager work (blueprint). This project was planned before blueprints existed and already has files. Read every existing file and the grocery list, then write blueprint.json and BLUEPRINT.md describing the app as it should be: every page, every API endpoint with request and response fields, the data tables, which scripts each page loads and which API calls it makes. Where the existing files disagree, decide which version is right (prefer what the Backend actually implemented) and write that down; the next agents will be told to follow it.'});
  }
  // Starting again moves past the Builder's checkpoint.
  for(const x of blocks)delete x.gate;
  status='running';
 }
 // "Send back for fixes": turn a failed QA/Cybersecurity verdict into fix-up blocks, the Manager's integration pass and a re-check.
 else if(b.action==='revise'){const failedIndex=blocks.findIndex((x:any)=>x.status==='failed'&&['QA','Cybersecurity'].includes(x.role));if(failedIndex<0)return json({error:'There is no failed QA or Cybersecurity check to send back.'},409);const rows=await db.prepare('SELECT path,content,instance_id FROM project_files WHERE owner=? AND project_id=?').bind(user.userId,p.id).all<{path:string;content:string;instance_id:string}>();blocks=planRevision(blocks,failedIndex,String(blocks[failedIndex].output||''),checkProjectFull(rows.results,Object.fromEntries([...await loadTemplates(user.userId)].map(([name,t])=>[name,t.check]))));status='ready';}
 else if(b.action==='rerun'){if(status==='running')return json({error:'Pause the project before re-running it'},409);for(const x of blocks){x.status='queued';delete x.output;delete x.checkpoint;delete x.tokens;x.generation=(x.generation||1)+1}status='ready';}
 else if(b.action==='pause'){if(status!=='running')return json({error:'Only running projects can pause'},409);releaseStale(blocks);status='paused';}
 else if(b.action==='escalate'){if(status!=='running')return json({error:'Project is not running'},409);status='held';}
 else if(b.action==='policy'){if(!['lower-once','lower-always','local-once','local-always'].includes(b.choice))return json({error:'Invalid policy'},400);if(status!=='held')return json({error:'Project is not awaiting escalation'},409);policy=b.choice.endsWith('always')?b.choice:policy;status='running';}
 else if(b.action==='claim'){if(status!=='running'||!current||current.status==='running')return json({error:'No block available'},409);current.status='running';}
 else if(b.action==='checkpoint'){if(status!=='running'||current?.status!=='running'||current.id!==b.blockId)return json({error:'Block is not active'},409);if(!b.summary)return json({error:'Checkpoint summary required'},400);current.checkpoint=String(b.summary).slice(0,15000);current.generation=(current.generation||1)+1;current.status='queued';}
 else if(b.action==='complete'){if(status!=='running'||!current||current.id!==b.blockId||current.status!=='running')return json({error:'Only the active sequential block can complete'},409);if(!b.output)return json({error:'Output evidence is required'},400);current.output=String(b.output).slice(0,60000);current.tokens=Number(b.tokens)||0;if(['QA','Cybersecurity'].includes(current.role)&&b.passed!==true){current.status='failed';status='failed';}else{current.status='complete';if(blocks.every((x:any)=>x.status==='complete'))status='complete';}}
 else if(b.action==='fail'){if(status!=='running'||current?.id!==b.blockId)return json({error:'Block is not active'},409);current.status='failed';current.output=String(b.error||'Execution failed').slice(0,5000);status='failed';}
 // The Builder's checkpoints (lib/factory/builder.ts): a note for its next phase, review-every-phase or auto, and a security
 // review added on request (for example before shipping an app to the internet).
 else if(b.action==='note'){const x=blocks.find((y:any)=>String(y.role).toLowerCase()==='builder'&&y.status!=='complete');const text=String(b.text||'').trim().slice(0,1500);if(!x)return json({error:'There is no Builder phase left to take a note.'},409);if(!text)return json({error:'Write the note first.'},400);x.notes=[...(x.notes||[]),{text,at:new Date().toISOString(),phase:x.phase||'design'}].slice(-20);}
 else if(b.action==='builder-mode'){for(const x of blocks)if(String(x.role).toLowerCase()==='builder')x.review=b.review!==false;}
 else if(b.action==='add-review'){if(status==='running')return json({error:'Pause the project first.'},409);if(!blocks.some((x:any)=>x.role==='Cybersecurity'&&x.status!=='complete')){blocks.push({id:crypto.randomUUID(),role:'Cybersecurity',category:'security',status:'queued',generation:1,instanceId:`cybersecurity-${blocks.filter((x:any)=>x.role==='Cybersecurity').length+1}`,items:[{name:'security review',detail:'Check sign-in, data handling, secrets, inputs and what the server exposes before this app goes on the internet.'}],descriptor:'Cybersecurity work (security). Deliver every item below, in order:\n- security review: Check sign-in, data handling, secrets, inputs and what the server exposes before this app goes on the internet.'});}status='ready';}
 else return json({error:'Unknown action'},400);
 const result=await db.prepare('UPDATE projects SET blocks=?,status=?,policy=?,revision=revision+1 WHERE id=? AND owner=? AND revision=?').bind(JSON.stringify(blocks),status,policy,p.id,user.userId,b.revision).run();if(!result.meta.changes)return json({error:'This project changed in another session. Reload and retry.'},409);
 await logEvent(db,user.userId,p.id,b.action,blocks,b);return json({ok:true});
 }catch(e){console.error(e);return json({error:'The operation could not be saved. Your input has been preserved.'},500)}}

