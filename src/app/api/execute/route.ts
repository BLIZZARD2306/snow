import {env} from 'cloudflare:workers';
import {getChatGPTUser} from '@/lib/integrations/chatgpt-auth';
import {communityContext,enterAgentCommunity,postAgentCommunity,type CommunityOutput} from '@/agents/core/agent-community';
import {wakeAgentForMessage} from '@/agents/core/agent-wake';
import {modelsFor,runAgentPatient} from '@/agents/core/agent';
import {formatIssues} from '@/lib/factory/project-check';
import {checkProjectFull,parseBlueprint} from '@/lib/factory/contract-check';
import {MAX_REVISION_ROUNDS,planRevision,revisionRounds,type PlanBlock} from '@/lib/factory/revision';
import {assemble} from '@/lib/factory/assemble';
import {loadTemplates} from '@/lib/templates/templates-db';
import {findLibrary,libraryGuide,libraryLines} from '@/lib/templates/libraries';
import {stubProblems} from '@/lib/factory/stubs';
import {MAX_CONNECT_TURNS,PHASE_LABEL,PHASE_ROLE,isBuilder,nextPhase,phaseItems,phaseOf,phaseTask,type BuilderBlock,type Phase} from '@/lib/factory/builder';
import {checkConnections} from '@/lib/integrations/connections';
import {isOnGithub,pushToGithub} from '@/lib/integrations/ship';
import {BRAND_CHOICES,BRAND_PATH,CATEGORY_ICONS,cleanBrand,layoutOptions,type Brand} from '@/lib/templates/brand';
import {attachFor,catalogLines,cleanTemplateRefs,kitFor,kitGuide,styleLines,TEMPLATES_CSS_PATH} from '@/lib/templates/templates';
import {digest} from '@/lib/factory/digest';
import {OPTIONAL_CALLS,PREBUILT_ID,autoChanges,factsFrom,fixDeadLinks,missingTemplatePages,pendingChanges,requiredUnmatched,variantNeedsAgent} from '@/lib/templates/template-pages';
import {applyEdits} from '@/lib/factory/edits';
import {MAX_LOOP_REVIEWS,errorFixBlock,hasBlockingFindings,isError,issueKey,managerReview,reflectOnDismissals,type Review} from '@/agents/core/agentic-loop';

export const dynamic='force-dynamic';

// startedAt/model/ms/fileCount/error let the UI show what each agent is doing and why it stopped.
// Templated pages per answer, and how many rounds one block may take to build them all.
const PAGES_PER_ROUND=1,MAX_PAGE_ROUNDS=8;
type Block={id:string;instanceId:string;role:string;descriptor:string;status:string;output?:string;checkpoint?:string;tokens?:number;generation?:number;startedAt?:string;model?:string;ms?:number;fileCount?:number;error?:string;items?:{name:string;detail:string}[];category?:string;verdict?:string;revisionRound?:number;loop?:{decision:string;reason:string;by:string;issues:number;changedMind?:boolean};dismissed?:string[]}&Omit<BuilderBlock,'role'|'category'|'items'>;
type Project={id:string;owner:string;title:string;brief:string;blocks:string;status:string;revision:number;grocery_list?:string};
type AgentResult=CommunityOutput&{output:string;passed?:boolean;checkpoint?:unknown;files?:unknown;edits?:unknown;needs?:unknown};
const NL=String.fromCharCode(10);
const MAX_REQUESTS=6; // requests between agents per project, so a chatty model can't grow the plan forever

const reply=(value:unknown,status=200)=>Response.json(value,{status});

// Accept only safe relative paths and sane sizes from the model.
const SAFE_PATH=/^(?!.*\.\.)[A-Za-z0-9_][A-Za-z0-9._-]*(\/[A-Za-z0-9_][A-Za-z0-9._-]*)*$/;
function cleanFiles(value:unknown){
  if(!Array.isArray(value))return [];
  const seen=new Map<string,string>();
  let total=0;
  for(const item of value.slice(0,40)){
    const path=String((item as {path?:unknown})?.path||'').trim().replace(/^\.?\//,'');
    const content=(item as {content?:unknown})?.content;
    if(!SAFE_PATH.test(path)||path.length>160||typeof content!=='string')continue;
    if(total+content.length>500000)break;
    total+=content.length;
    seen.set(path,content.slice(0,150000));
  }
  return [...seen].map(([path,content])=>({path,content}));
}

export async function POST(req:Request){
  const user=await getChatGPTUser();
  if(!user)return reply({error:'Sign in required'},401);
  const origin=req.headers.get('origin');
  if(origin&&origin!==new URL(req.url).origin)return reply({error:'Invalid origin'},403);
  const db=env.DB!;
  let project:Project|null=null;
  let active:Block|undefined;
  let blocks:Block[]=[];
  let claimed=false;
  try{
    const body=await req.json() as {id?:string;context?:string};
    project=await db.prepare('SELECT id,owner,title,brief,blocks,status,revision,grocery_list FROM projects WHERE id=? AND owner=?').bind(body.id,user.userId).first<Project>();
    if(!project||project.status!=='running')return reply({error:'Start the project first'},409);
    blocks=JSON.parse(project.blocks) as Block[];
    active=blocks.find(block=>block.status!=='complete');
    // A block left "running" (tab closed or reloaded mid-run) is reclaimed after 5 minutes instead of blocking forever.
    const abandoned=active?.status==='running'&&(!active.startedAt||Date.now()-Date.parse(active.startedAt)>5*60*1000);
    if(!active||(active.status==='running'&&!abandoned))return reply({error:'An agent is already working on this block'},409);
    const pool=await modelsFor(user.userId,active.role);
    if(!pool.length){
      active.error=`No enabled ${active.role} or General model. Add one in the Agent box, then press Start pipeline.`;
      await db.prepare('UPDATE projects SET blocks=?,status=?,revision=revision+1 WHERE id=? AND revision=?').bind(JSON.stringify(blocks),'held',project.id,project.revision).run();
      return reply({error:`Add an enabled ${active.role} or General model. The pipeline is held.`,held:true},409);
    }

    // A big fix or request block is split into smaller ones (6 items each): each is quicker, less likely to time out,
    // and fits the free models' limits.
    if(['revision','error-fix','request'].includes(active.category||'')&&(active.items?.length||0)>6){
      const all=active.items!,head=active.descriptor.split(NL+'- ')[0],original=active;
      const parts:Block[]=[];
      for(let i=0;i<all.length;i+=6){
        const items=all.slice(i,i+6),n=i/6;
        parts.push({...original,items,id:n===0?original.id:crypto.randomUUID(),instanceId:n===0?original.instanceId:original.instanceId+'-'+(n+1),status:'queued',
          descriptor:head+NL+items.map(item=>'- '+item.name+': '+item.detail).join(NL)});
      }
      const at=blocks.indexOf(original);
      blocks.splice(at,1,...parts);
      active=blocks[at];
    }
    active.status='running';
    active.startedAt=new Date().toISOString();
    delete active.error;
    const claim=await db.prepare('UPDATE projects SET blocks=?,revision=revision+1 WHERE id=? AND revision=? AND status=?')
      .bind(JSON.stringify(blocks),project.id,project.revision,'running').run();
    if(!claim.meta.changes)return reply({error:'Project changed; refresh and retry'},409);
    claimed=true;

    const {principal:agent}=await enterAgentCommunity(user.userId,project.id,active);
    const community=await communityContext(agent);
    const context=typeof body.context==='string'?body.context.slice(0,30000):'';
    // What earlier agents said is already in the files they made, so only the last few summaries go along, short.
    const prior=blocks.filter(block=>block.status==='complete').slice(-4).map(block=>({role:block.role,output:(block.output||'').slice(0,active?.category==='blueprint'?300:700)}));
    const activeInstance=active.instanceId,projectIdentity=project.id;
    const communityPeers=blocks.filter(block=>block.instanceId!==activeInstance).map(block=>({role:block.role,recipient:`Agent: ${projectIdentity}/${block.instanceId}`}));
    // Files earlier agents made, so this agent builds on them (largest budget first come, first served).
    // What the agent sees: the whole plan, an index of every file, the full contents most relevant to its
    // role (shared styles always), and the free project check, so separate agents build one connected app.
    // Before the Manager connects things, SNOW's own free assembler lays the groundwork (base styles, navigation, links).
    // Design templates SNOW has synced from the RAG (empty when none: everything then works as it did before templates).
    const templates=await loadTemplates(user.userId);
    const templateChecks=Object.fromEntries([...templates].map(([name,t])=>[name,t.check]));
    const pid=project.id;
    // The Builder works one phase per run; SNOW's role-based choices (which files, templates and kit parts) follow the phase.
    const builder=isBuilder(active)?active:undefined;
    const phase:Phase|undefined=builder?phaseOf(builder):undefined;
    const workRole=phase?PHASE_ROLE[phase]:active.role;
    if(active.role.toLowerCase()==='manager'){
      const rows=await db.prepare('SELECT path,content FROM project_files WHERE owner=? AND project_id=?').bind(user.userId,project.id).all<{path:string;content:string}>();
      const fixed=assemble(rows.results,project.title,templates);
      if(fixed.files.length){const at=new Date().toISOString();await db.batch(fixed.files.map(f=>db.prepare('INSERT INTO project_files(id,owner,project_id,path,content,instance_id,role,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(project_id,path) DO UPDATE SET content=excluded.content,updated_at=excluded.updated_at').bind(crypto.randomUUID(),user.userId,pid,f.path,f.content,'assembler','Manager',at,at)))}
    }
    // Templated pages are written by SNOW, not retyped by a model: once the blueprint names a template for a page,
    // the page is created straight from the RAG note (with the store name and address the user gave filled in).
    const snowChanges:string[]=[];
    if(active.category!=='blueprint'&&templates.size){
      const rows=await db.prepare('SELECT path,content FROM project_files WHERE owner=? AND project_id=?').bind(user.userId,project.id).all<{path:string;content:string}>();
      const raw=rows.results.find(file=>file.path==='blueprint.json')?.content;
      const bp=raw?parseBlueprint(raw):undefined;
      if(bp&&typeof bp!=='string'){
        const have=new Set(rows.results.map(file=>file.path));
        const made=missingTemplatePages(bp.pages,file=>have.has(file),templates,project.title,factsFrom(project.brief,project.title));
        // The kit's ready-made server (kit/pos → server/pos) is copied in the same way. server/seed.json stays the Backend
        // agent's to rewrite for this business; every other server file changes only through edits.
        const kitServer=kitFor(`${project.title} ${project.brief}`,templates)?.server;
        const serverFiles=kitServer?templates.get(kitServer.toLowerCase())?.files||[]:[];
        for(const f of serverFiles)if(!have.has(f.path)&&!(f.path==='README.md'&&have.has('readme.md')))made.push({file:f.path,owner:'Backend',content:f.content,template:kitServer!,seed:f.path==='server/seed.json'});
        if(made.length){
          // The assembler links the shared styles, the template CSS and the navigation into the new pages straight away,
          // so they look right in the preview before any agent touches them.
          const tidy=assemble([...rows.results,...made.map(f=>({path:f.file,content:f.content}))],project.title,templates,{scaffold:false});
          const tidied=new Map(tidy.files.map(f=>[f.path,f.content]));
          const at=new Date().toISOString();
          await db.batch([
            ...made.map(f=>db.prepare('INSERT INTO project_files(id,owner,project_id,path,content,instance_id,role,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(project_id,path) DO NOTHING').bind(crypto.randomUUID(),user.userId,pid,f.file,tidied.get(f.file)??f.content,'seed' in f&&f.seed?'snow-seed':PREBUILT_ID,f.owner,at,at)),
            ...tidy.files.filter(f=>!made.some(m=>m.file===f.path)).map(f=>db.prepare('INSERT INTO project_files(id,owner,project_id,path,content,instance_id,role,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(project_id,path) DO UPDATE SET content=excluded.content,updated_at=excluded.updated_at').bind(crypto.randomUUID(),user.userId,pid,f.path,f.content,'assembler','Manager',at,at)),
          ]);
        }
        // Changes SNOW can make from the user's answers (no Credit for a milk tea shop, which wallets) are made here, so
        // no model has to send an edit for them.
        const mine=await db.prepare('SELECT path,content FROM project_files WHERE owner=? AND project_id=? AND instance_id=?').bind(user.userId,project.id,PREBUILT_ID).all<{path:string;content:string}>();
        const paths=new Set([...have,...made.map(m=>m.file)]),home=bp.pages[0]?.file||'';
        const changes=mine.results.map(f=>{const page=bp.pages.find(p=>p.file===f.path);const r=page?.template?autoChanges(page.template.split('#')[0],f.content,project!.brief):{html:f.content,done:[]};
          // Links a template makes to pages this app does not have are repaired here too (home → the first page).
          const links=/\.html?$/i.test(f.path)?fixDeadLinks(r.html,file=>paths.has(file),home):{html:r.html,done:[]};
          return {path:f.path,html:links.html,done:[...r.done,...(links.done.length?[`fixed links: ${links.done.join(', ')}`]:[])]};}).filter(r=>r.done.length);
        if(changes.length){
          const at=new Date().toISOString();
          await db.batch(changes.map(c=>db.prepare('UPDATE project_files SET content=?,updated_at=? WHERE owner=? AND project_id=? AND path=?').bind(c.html,at,user.userId,pid,c.path)));
          snowChanges.push(...changes.map(c=>`${c.path}: ${c.done.join(', ')}`));
        }
      }
    }
    const existing=await db.prepare('SELECT path,content,role,instance_id FROM project_files WHERE owner=? AND project_id=? ORDER BY path').bind(user.userId,project.id).all<{path:string;content:string;role:string;instance_id:string}>();
    const fileIndex=existing.results.map(file=>({path:file.path,by:`${file.role} (${file.instance_id})`,size:file.content.length}));
    const relevant=(path:string)=>{
      if(/^css\/|tokens\.css$|DESIGN\.md$/i.test(path))return 0; // shared design always first
      if(['QA','Cybersecurity'].includes(workRole))return /\.(html?|m?js|css|sql)$/i.test(path)?1:2;
      if(workRole==='Backend')return /^(server|db|api)\//i.test(path)||/\.sql$/i.test(path)?1:2;
      if(['Frontend','Design'].includes(workRole))return /\.(html?|css|m?js)$/i.test(path)&&!/^(server|db)\//i.test(path)?1:2;
      return 1;
    };
    // How much text fits: the largest context window among the models that may serve this role (about 3 characters a token,
    // 80% usable, 70% of that for files after the task, blueprint and nametag).
    // Sized by the model that will answer first (the list is ranked with the roomiest model on top), so a big model gets
    // the whole project and can write large pages; a smaller fallback skips a request too big for it (runAgent).
    const lead=pool[0]?.context_limit||8000;
    const charRoom=Math.floor(Math.max(8000,lead)*3*.8*.7);
    // A big model builds several templated pages per round; a small one builds one at a time.
    const pagesPerRound=lead>=100000?4:PAGES_PER_ROUND;
    // A fix or request block only needs the files it names (plus the shared tokens and the blueprint), which keeps it small.
    const fixing=['revision','error-fix','request'].includes(active.category||'');
    const descriptor=active.descriptor;
    // The project files, cut to fit a model with this context window (the lead model first; a smaller fallback gets a
    // shorter copy instead of being skipped as too small).
    const filesFor=(limit:number)=>{
      const room=Math.floor(Math.max(8000,limit)*3*.8*.7);
      let budget=Math.max(4000,Math.min(fixing?16000:70000,room-14000));
      return [...existing.results].filter(file=>file.path!==TEMPLATES_CSS_PATH&&(!fixing||descriptor.includes(file.path)||file.path==='css/tokens.css')).sort((a,b)=>relevant(a.path)-relevant(b.path)).map(file=>{const content=file.content.slice(0,Math.max(0,Math.min(budget,limit>=100000?60000:16000)));budget-=content.length;return content?{path:file.path,content:content.length<file.content.length?`${content}\n…(truncated)`:content}:null}).filter(Boolean);
    };
    // The blueprint needs each file's structure, not its text: a digest keeps the request small enough for free models.
    const compact=active.category==='blueprint';
    const digests=compact?existing.results.map(file=>{const d=digest(file.path,file.content);return d?{path:file.path,content:d}:null}).filter(Boolean):[];
    const sentFor=(limit:number)=>compact?digests:filesFor(limit);
    const checkIssues=checkProjectFull(existing.results,templateChecks);
    // The blueprint: the written agreement every agent builds to (written by the Manager's first block).
    const blueprintRaw=existing.results.find(file=>file.path==='blueprint.json')?.content;
    const parsedBlueprint=blueprintRaw?parseBlueprint(blueprintRaw):undefined;
    const blueprint=parsedBlueprint&&typeof parsedBlueprint!=='string'?parsedBlueprint:undefined;
    // The Manager picks templates from a short catalog; a build agent gets only the templates for the pages it owns.
    const templateCatalog=active.category==='blueprint'&&templates.size?catalogLines([...templates.values()]):undefined;
    // And the whole-site looks (style/<id> notes): the Manager names one as blueprint.style.
    // Templates now carry inline icons, so their share of the request follows the model's room (a third, 16k to 40k characters).
    const templateRoom=Math.max(16000,Math.min(160000,Math.floor(charRoom/3)));
    const styleCatalog=active.category==='blueprint'&&templates.size?styleLines(templates):undefined;
    // A whole-app kit (kit/pos ...) whose Match words fit the brief: the Manager plans from it, the Backend builds to it.
    const kitNote=(active.category==='blueprint'||/backend/i.test(workRole))&&templates.size?kitFor(`${project.title} ${project.brief}`,templates):undefined;
    const kit=kitNote?kitGuide(kitNote,Math.min(9000,Math.floor(charRoom/4))):undefined;
    // The library shelf (lib/templates/libraries.ts): the Manager picks from its list; a build agent gets the usage notes of the
    // libraries the blueprint names (the Backend also gets the server package list), so it writes current, working code.
    const libraryShelf=active.category==='blueprint'&&templates.size?libraryLines(templates):undefined;
    let named:string[]=[];try{const l=JSON.parse(blueprintRaw||'{}').libraries;if(Array.isArray(l))named=l.filter((x:unknown)=>typeof x==='string');}catch{/* no blueprint yet */}
    const libraryNotes=active.category!=='blueprint'&&templates.size?[...new Set([...named.map(n=>findLibrary(n,templates)),/backend|devops/i.test(workRole)?templates.get('lib/node-packages'):undefined])].filter((t):t is NonNullable<typeof t>=>!!t).map(libraryGuide):[];
    let libRoom=Math.min(14000,Math.floor(charRoom/6));
    const libraries=libraryNotes.filter(g=>(libRoom-=g.length)>=0);
    const attached=blueprint&&templates.size&&active.category!=='blueprint'?attachFor(blueprint.pages,workRole,new Set(existing.results.map(file=>file.path)),active.descriptor,templates,templateRoom,fixing?Infinity:pagesPerRound):undefined;
    // Pages SNOW already wrote from a template: the agent gets the template's rules and "change these" list, not its HTML
    // again (the page itself is in projectFiles), and answers with edits.
    const prebuilt=existing.results.filter(file=>file.instance_id===PREBUILT_ID).map(file=>file.path);
    const attachment=attached?{...attached,attached:attached.attached.map(a=>prebuilt.includes(a.page)?{...a,html:'(SNOW already wrote this page from the template; it is in projectFiles. Change it with edits.)'}:a)}:undefined;
    // A build block whose pages SNOW wrote from templates, whose calls all match the blueprint's API and whose brief asks
    // for nothing those pages lack, needs no model at all.
    const ownPages=blueprint?blueprint.pages.filter(p=>builder?['frontend','design','builder'].includes((p.owner||'frontend').toLowerCase()):(p.owner||'').toLowerCase()===active!.role.toLowerCase()):[];
    // A conditional item ("credit.html ... only when the shop sells on credit") that the blueprint left out is not owed.
    const itemFiles=(active.items||[]).filter(item=>!(/\bonly when\b/i.test(item.detail||'')&&blueprint&&!blueprint.pages.some(p=>p.file===item.name.trim()))).map(item=>item.name.trim()).filter(name=>/^[\w./-]+\.\w+$/.test(name));
    const apiPaths=blueprint?blueprint.api.map(e=>e.path):[];
    const pageOf=(file:string)=>existing.results.find(f=>f.path===file);
    const skipReasons:string[]=[];
    const pagesSkip=!fixing&&!!blueprint&&ownPages.length>0&&['frontend','design'].includes(workRole.toLowerCase())
      &&ownPages.every(p=>{const f=pageOf(p.file);if(!f||f.instance_id!==PREBUILT_ID)return false;const off=requiredUnmatched((p.template||'').split('#')[0],f.content,apiPaths);const todo=pendingChanges((p.template||'').split('#')[0],f.content,project!.brief);if(off.length)skipReasons.push(`${p.file} calls ${off.join(', ')}`);if(todo.length)skipReasons.push(`${p.file}: ${todo.join(', ')}`);return !off.length&&!todo.length&&!variantNeedsAgent(p.template,templates);})
      &&itemFiles.every(name=>ownPages.some(p=>p.file===name));
    // The connection check (free): every page call against the routes the server code really has.
    const optionalFor=(page:string)=>OPTIONAL_CALLS[(blueprint?.pages.find(p=>p.file===page)?.template||'').split('#')[0]]||[];
    const connections=checkConnections(existing.results,{optional:optionalFor});
    // A template's optional extra call ("was this helpful?" on the help page) is not a problem to fix.
    const optionalCall=(i:{file:string;problem:string})=>optionalFor(i.file).some(c=>i.problem.includes(c));
    const ownErrors=checkIssues.filter(i=>isError(i)&&!optionalCall(i));
    // A Builder phase SNOW can finish by itself, with no model: the reason, or undefined when the model is needed.
    // A note from the person goes to every later phase, and SNOW cannot follow a note by itself, so those phases use the model.
    const notesNow=builder?.notes||[];
    let builderSkip:string|undefined;
    if(builder&&!notesNow.length&&!(builder.turn||0)){
      // Design always asks the model (its brand.json is small); it is the AI's say in how this app looks.
      if(phase==='backend'&&!phaseItems(builder,'backend').length&&!blueprint?.api.length)builderSkip='This app needs no server: the blueprint has no API.';
      else if(phase==='frontend'&&pagesSkip&&phaseItems(builder,'frontend').every(i=>!/^[\w./-]+\.\w+$/.test(i.name)||/\bonly when\b/i.test(i.detail)||ownPages.some(p=>p.file===i.name)))builderSkip=`SNOW built the pages from the design templates: ${ownPages.map(p=>`${p.file} (${p.template})`).join(', ')}, and every page call matches the blueprint.`;
      else if(phase==='connect'&&!connections.issues.length&&!ownErrors.length&&existing.results.some(f=>/^readme\.md$/i.test(f.path)))builderSkip=`Everything is connected: ${connections.calls} page ${connections.calls===1?'call reaches':'calls reach'} the ${connections.routes} server routes, and the free checks found nothing to fix.`;
    }
    // The Manager's connection check runs no model unless something is broken (see below).
    const canSkip=builder?!!builderSkip:(pagesSkip||active.category==='connections');
    const problemsNow=phase==='connect'?[...connections.issues.map(i=>`${i.file}: ${i.problem} → ${i.fix}`),...ownErrors.slice(0,15).map(i=>`${i.file}: ${i.problem} → ${i.fix}`)]:[];
    const task=builder?phaseTask(builder,phase!,problemsNow):active.descriptor;
    // The Design phase: what the Builder may choose (lib/templates/brand.ts) and the looks this person already had, newest first.
    const recentBrands:Brand[]=[];
    if(phase==='design'){
      const rows=await db.prepare("SELECT f.content FROM project_files f JOIN projects p ON p.id=f.project_id WHERE p.owner=? AND p.id<>? AND f.path=? ORDER BY f.updated_at DESC LIMIT 8").bind(user.userId,project.id,BRAND_PATH).all<{content:string}>();
      for(const row of rows.results){try{recentBrands.push(JSON.parse(row.content))}catch{/* not JSON */}}
    }
    const brandPages=blueprint?.pages||[];
    const brandChoices=phase==='design'?{...BRAND_CHOICES,logoText:'2 or 3 letters of the shop name',layouts:Object.fromEntries(brandPages.map(p=>[p.file,layoutOptions(p,templates).map(o=>o||'default')]).filter(([,o])=>(o as string[]).length)),categoryIcons:CATEGORY_ICONS}:undefined;
    const recentLooks=phase==='design'?recentBrands.slice(0,4).map(b=>({nav:b.nav,density:b.density,cards:b.cards,header:b.header,logo:b.logo?.shape,layouts:b.layouts})):undefined;
    const promptFor=(limit:number)=>JSON.stringify({task,brandChoices,recentLooks:recentLooks?.length?recentLooks:undefined,builderPhase:phase?`${PHASE_LABEL[phase]} (${['design','backend','frontend','connect'].indexOf(phase)+1} of 4)`:undefined,connectionCheck:phase==='connect'||phase==='frontend'?{calls:connections.calls,routes:connections.routes,problems:connections.issues.map(i=>`${i.file}: ${i.problem}`)}:undefined,checkpoint:active!.checkpoint||null,project:project!.brief,groceryList:project!.grocery_list||undefined,kit,prebuilt:prebuilt.length?{pages:prebuilt,how:'SNOW wrote these pages from their design templates. Do not rewrite them: return edits [{path, find, replace}] for only what this project changes (see each template change list), where find is exact text that appears once in the file. Return no edits for a page that already fits.'}:undefined,blueprint,templateCatalog,styleCatalog:styleCatalog?.length?styleCatalog:undefined,libraryShelf:libraryShelf?.length?libraryShelf:undefined,libraries:libraries.length?libraries:undefined,templates:attachment?.attached.length?attachment.attached:undefined,templatesNotSent:attachment?.omitted.length?attachment.omitted:undefined,pagesLater:attachment?.later.length?attachment.later:undefined,prior,fileIndex,projectFiles:sentFor(limit),projectCheck:checkIssues.length?formatIssues(checkIssues):'no problems found',referenceContext:context,communityMessages:community,communityPeers}).slice(0,compact?30000:Math.min(160000,Math.floor(Math.max(8000,limit)*3*.8*.7)+14000));
    const {data:result,model,tokens,toolsUsed}=canSkip
      ?{data:{output:builderSkip?`${builderSkip}${snowChanges.length?` SNOW also adjusted ${snowChanges.join('; ')}.`:''} No model was needed for this phase.`:`Built by SNOW from the design templates, no model needed: ${ownPages.map(p=>`${p.file} (${p.template})`).join(', ')}.${snowChanges.length?` SNOW also adjusted ${snowChanges.join('; ')}.`:''} Every API call on these pages matches the blueprint.`,files:[]} as AgentResult,model:{model:'SNOW templates (no model)',endpoint:'https://snow.local'} as any,tokens:0,toolsUsed:[] as any[]}
      :await runAgentPatient<AgentResult>({owner:user.userId,role:active.role,mode:'block',input:promptFor,
      // Work counts if it has a summary or real files; some models put everything in files.
      accept:data=>{
        if(phase==='design'){
          const file=cleanFiles(data.files).find(f=>f.path===BRAND_PATH);
          if(!file)return 'brand.json was not returned';
          try{JSON.parse(file.content)}catch{return 'brand.json is not valid JSON'}
          return null;
        }
        if(active!.category==='blueprint'){
          // The architect must hand over a blueprint other agents and the contract check can use.
          const file=cleanFiles(data.files).find(f=>f.path==='blueprint.json');
          const parsed=file?parseBlueprint(file.content):'blueprint.json was not returned';
          return typeof parsed==='string'?parsed:null;
        }
        // Placeholder files ("// page logic", a page with only a heading) are not work: refuse them so another try or model does it.
        const stubs=stubProblems(cleanFiles(data.files),existing.results);
        if(stubs.length)return `returned placeholder files instead of real work: ${stubs.map(s=>`${s.file} ${s.problem}`).join('; ')}`;
        return (typeof data.output==='string'&&data.output.trim())||cleanFiles(data.files).length?null:'returned no output or files';
      }}).catch(error=>{
        // No model could do the Design phase: SNOW picks a look this person has not had recently, and the build goes on.
        if(phase!=='design')throw error;
        const fresh=cleanBrand({},{title:project!.title,pages:brandPages,templates,recent:recentBrands});
        return {data:{output:`No model could choose the look (${String(error instanceof Error?error.message:error).slice(0,160)}), so SNOW picked one this person has not had recently: ${fresh.nav} navigation, ${fresh.cards} cards, ${fresh.header} header, ${fresh.density} spacing.`,files:[{path:BRAND_PATH,content:JSON.stringify(fresh,null,2)}]} as AgentResult,model:{model:'SNOW (no model)',endpoint:'https://snow.local'} as any,tokens:0,toolsUsed:[] as any[]};
      });
    if(typeof result.output!=='string'||!result.output.trim())result.output=`Created ${cleanFiles(result.files).map(file=>file.path).join(', ')}.`;
    const toolLog=toolsUsed.length?`\n\n— Tools used —\n${toolsUsed.map(t=>`${t.ok?'✓':'✗'} ${t.name} ${t.input}`).join('\n')}`:'';
    active.output=(result.output.slice(0,60000-toolLog.length))+toolLog;
    active.tokens=tokens;
    active.model=`${model.model} · ${new URL(model.endpoint).hostname.replace(/^api./,'')}`;
    active.ms=Date.now()-Date.parse(active.startedAt!);
    active.fileCount=cleanFiles(result.files).length;
    active.checkpoint=typeof result.checkpoint==='string'?result.checkpoint:(JSON.stringify(result.checkpoint||{})||'{}');
    let status='running';
    let revision:{round:number;fixers:string[]}|undefined;
    let loopFix:Block|undefined;
    const requested:Block[]=[];
    const handedOn:{from:string;to:string}[]=[];
    // The project as it will be once this block's files are saved, checked for free.
    // The styles this user's other projects used, newest first, so a new blueprint does not repeat the last look.
    const recentStyles:string[]=[];
    if(active.category==='blueprint'){
      const others=await db.prepare("SELECT f.content FROM project_files f JOIN projects p ON p.id=f.project_id WHERE p.owner=? AND p.id<>? AND f.path='blueprint.json' ORDER BY f.updated_at DESC LIMIT 8").bind(user.userId,project.id).all<{content:string}>();
      for(const row of others.results){try{const st=JSON.parse(row.content).style;if(typeof st==='string')recentStyles.push(st.toLowerCase());}catch{/* not JSON */}}
    }
    // Edits an agent sent instead of whole files are applied exactly (each find must appear once); failures are reported.
    // Pages SNOW built from a template are plug and play: an agent may only change them with edits. A whole-file rewrite
    // of such a page is refused (and reported), so the approved design can never be retyped away.
    const rewrites=cleanFiles(result.files).filter(file=>prebuilt.includes(file.path));
    if(rewrites.length)active.output=`${active.output}${NL}${NL}Not saved (SNOW-built template pages change only through edits): ${rewrites.map(file=>file.path).join(', ')}`.slice(0,60000);
    const whole=cleanFiles(result.files).filter(file=>!prebuilt.includes(file.path));
    const edited=applyEdits(result.edits,path=>whole.find(file=>file.path===path)?.content??existing.results.find(file=>file.path===path)?.content);
    if(edited.failed.length)active.output=`${active.output}${NL}${NL}Edits not applied:${NL}${edited.failed.map(f=>`- ${f}`).join(NL)}`.slice(0,60000);
    if(edited.files.length)active.fileCount=(active.fileCount||0)+edited.files.filter(file=>!whole.some(w=>w.path===file.path)).length;
    const written=[...whole.filter(file=>!edited.files.some(e=>e.path===file.path)),...edited.files].map(file=>file.path==='blueprint.json'&&templates.size?{...file,content:cleanTemplateRefs(file.content,templates,{recentStyles,brief:project!.brief,kit:kitNote})}
      // brand.json is checked here once (only listed choices, nothing repeated from this person's last project).
      :file.path===BRAND_PATH&&templates.size?{...file,content:(()=>{try{return JSON.stringify(cleanBrand(JSON.parse(file.content),{title:project!.title,pages:blueprint?.pages||[],templates,recent:recentBrands}),null,2)}catch{return file.content}})()}:file);
    const merged=new Map(existing.results.map(file=>[file.path,file]));
    for(const file of written)merged.set(file.path,{path:file.path,content:file.content,role:active.role,instance_id:activeInstance});
    // The assembler's safe, free fixes (links, shared styles, viewport, module scripts, shared nav, template CSS) run after every
    // builder block, so the Manager is not asked to review problems that code already fixes. No new pages are written here.
    const tidy=assemble([...merged.values()].map(file=>({path:file.path,content:file.content})),project.title,templates,{scaffold:false});
    // A file this block wrote stays credited to this block after the assembler's fixes (so revisions go to its author).
    const writtenPaths=new Set(written.map(file=>file.path));
    for(const file of tidy.files)merged.set(file.path,writtenPaths.has(file.path)?{path:file.path,content:file.content,role:active.role,instance_id:activeInstance}:{path:file.path,content:file.content,role:'Manager',instance_id:'assembler'});
    const afterIssues=checkProjectFull([...merged.values()],templateChecks);
    const reviewsLeft=MAX_LOOP_REVIEWS-blocks.filter(block=>block.loop).length;
    const remaining=blocks.filter(block=>block.status==='queued'&&block!==active).map(block=>block.descriptor.split('\n')[0].slice(0,160));
    const owner=user.userId;
    const loopNote=(review:Review,issues:number)=>({decision:review.decision,reason:review.reason,by:review.by==='Manager'?`Manager · ${review.model}`:'rules',issues,changedMind:review.changedMind});
    if(active.tokens>=model.context_limit*.9){active.status='queued';active.generation=(active.generation||1)+1}
    // Templated pages are built a few per round: while some of this block's pages are still waiting and this round built
    // its pages, the same block runs again (up to MAX_PAGE_ROUNDS), and the review happens after the last round.
    else if(attachment?.later.length&&attachment.attached.every(a=>merged.has(a.page))&&(active.generation||1)<MAX_PAGE_ROUNDS){active.status='queued';active.generation=(active.generation||1)+1;active.checkpoint=`Built ${attachment.attached.map(a=>a.page).join(', ')}. Next: ${attachment.later.join(', ')}.`}
    else if(builder&&phase){
      // The Builder: log this phase, then go on to the next one (or keep fixing in Connect while problems remain).
      const after=checkConnections([...merged.values()],{optional:optionalFor});
      const errorsAfter=afterIssues.filter(i=>isError(i)&&!optionalCall(i));
      const problems=[...after.issues.map(i=>`${i.file}: ${i.problem}`),...errorsAfter.map(i=>`${i.file}: ${i.problem}`)];
      builder.phases=[...(builder.phases||[]),{phase,by:active.model||'',ms:active.ms||0,tokens:active.tokens||0,summary:String(result.output||'').slice(0,600),files:written.map(f=>f.path),at:new Date().toISOString()}].slice(-30);
      if(phase==='connect'&&problems.length&&(builder.turn||0)+1<MAX_CONNECT_TURNS){
        builder.turn=(builder.turn||0)+1;active.status='queued';active.generation=(active.generation||1)+1;
        active.checkpoint=`Connect, turn ${builder.turn+1} of ${MAX_CONNECT_TURNS}: ${problems.length} ${problems.length===1?'problem':'problems'} left.`;
      }else if(phase==='connect'||!nextPhase(phase,builder.steps)){
        active.status='complete';
        if(problems.length)active.verdict=`${problems.length} left for the Manager`;
        if(blocks.every(block=>block.status==='complete'))status='complete';
      }else{
        const next=nextPhase(phase,builder.steps)!; // there is one: the branch above ends the block otherwise
        builder.phase=next;builder.turn=0;active.status='queued';active.generation=(active.generation||1)+1;
        // A checkpoint after every phase in review mode; in auto mode only when this phase broke something.
        const mine=[...errorsAfter.filter(i=>writtenPaths.has(i.file)).map(i=>`${i.file}: ${i.problem}`),...(after.issues.length>connections.issues.length&&phase!=='design'?after.issues.map(i=>`${i.file}: ${i.problem}`):[])];
        if(builder.review!==false||mine.length){
          builder.gate={phase,next,reason:builder.review!==false?`${PHASE_LABEL[phase]} is done. Look at the preview, then continue to ${PHASE_LABEL[next]} or leave a note first.`:`${PHASE_LABEL[phase]} left problems in its own files, so the run stopped here.`,problems:(mine.length?mine:problems).slice(0,12),at:new Date().toISOString()};
          status='paused';
        }
        active.checkpoint=`${PHASE_LABEL[phase]} done; next: ${PHASE_LABEL[next]}.`;
      }
    }
    else if(active.category==='connections'){
      // The Manager's connection check: free unless something is broken; then the Manager decides and the Builder fixes it.
      const after=checkConnections([...merged.values()],{optional:optionalFor});
      const broken=[...after.issues,...afterIssues.filter(i=>isError(i)&&!optionalCall(i))];
      const rounds=blocks.filter(block=>isBuilder(block)&&block.category==='error-fix').length;
      if(!broken.length){active.status='complete';active.output=`All ${after.calls} page ${after.calls===1?'call reaches':'calls reach'} the ${after.routes} server routes; the free checks found nothing to fix.`}
      else if(rounds<2){
        const review=await managerReview(owner,projectIdentity,{agentRole:'Builder',instanceId:active.instanceId,task:active.descriptor,output:`${broken.length} broken connections`,issues:broken,remaining,groceryList:project.grocery_list});
        active.loop=loopNote(review,broken.length);
        if(review.decision==='revise'){
          const items=(review.fixes.length?review.fixes:broken.slice(0,12).map(i=>({name:`${i.file}: ${i.problem}`,detail:i.fix}))).map(i=>({name:`Connect · ${i.name}`,detail:i.detail}));
          const fix:Block={id:crypto.randomUUID(),role:'Builder',category:'error-fix',status:'queued',generation:1,instanceId:`builder-fix-${rounds+1}`,phase:'connect',turn:0,review:false,items,
            descriptor:`The Manager found broken connections (${review.reason}). Fix them in the existing files.`};
          blocks.splice(blocks.indexOf(active),0,fix);loopFix=fix;
          active.status='queued';active.output=`Sent ${broken.length} broken ${broken.length===1?'connection':'connections'} back to the Builder: ${review.reason}`;
        }else{active.status='complete';active.verdict='dismissed by Manager';active.dismissed=broken.map(issueKey)}
      }else{active.status='complete';active.verdict=`${broken.length} still broken`;active.output=`Still broken after ${rounds} rounds of fixes:\n${broken.slice(0,12).map(i=>`- ${i.file}: ${i.problem}`).join('\n')}`}
      if(blocks.every(block=>block.status==='complete'))status='complete';
    }
    else if(['QA','Cybersecurity'].includes(active.role)&&result.passed!==true){
      // Agentic loop at the checkers: the Manager decides whether the findings need a revision round.
      if(revisionRounds(blocks as PlanBlock[])<MAX_REVISION_ROUNDS){
        await reflectOnDismissals(owner,projectIdentity,blocks.flatMap(block=>block.dismissed||[]),afterIssues);
        const authors=[...new Set(afterIssues.map(issue=>blocks.find(block=>block.instanceId===merged.get(issue.file)?.instance_id)?.role).filter((role):role is string=>!!role&&!['QA','Cybersecurity'].includes(role)))];
        // The checker's full findings: its summary plus any report it wrote (SECURITY_REVIEW.md, QA_REPORT.md).
        const findings=[result.output,...written.filter(file=>/\.(md|txt)$/i.test(file.path)).map(file=>file.content)].join('\n\n').slice(0,12000);
        let review:Review=reviewsLeft>0
          ? await managerReview(owner,projectIdentity,{agentRole:active.role,instanceId:active.instanceId,task:active.descriptor,output:result.output,findings,issues:afterIssues,remaining,groceryList:project.grocery_list,lessonRoles:authors.length?authors:['Frontend']})
          : {decision:'revise',reason:'Review limit reached, so the findings go back by default.',fixes:[],by:'rules'};
        if(review.decision==='dismiss'&&hasBlockingFindings(findings))
          review={...review,decision:'revise',by:'rules',reason:`${active.role} reported high-severity findings, which always go back for fixes (the Manager wanted to dismiss: ${review.reason})`.slice(0,300)};
        if(review.decision==='dismiss'){
          active.status='complete';active.verdict='dismissed by Manager';active.loop=loopNote(review,afterIssues.length);
          if(blocks.every(block=>block.status==='complete'))status='complete';
        }else{
          const index=blocks.indexOf(active);
          blocks=planRevision(blocks as PlanBlock[],index,findings,checkIssues) as Block[];
          active=blocks[index];
          active.loop=loopNote(review,afterIssues.length);
          const round=revisionRounds(blocks as PlanBlock[]);
          revision={round,fixers:blocks.filter(b=>b.category==='revision'&&b.revisionRound===round).map(b=>b.role)};
        }
      }else{active.status='failed';status='failed';active.error=`${active.role} still found problems after ${MAX_REVISION_ROUNDS} rounds of fixes. Read its output, then use "Send back for fixes" or adjust the plan.`}
    }
    else{
      active.status='complete';
      // Agentic loop after a builder: errors in this agent's own files go to the Manager.
      // The Manager's integration step owns every connection problem, so its own mistakes count too.
      const ownsAll=active.role.toLowerCase()==='manager';
      const errors=['error-fix','blueprint'].includes(active.category||'')||reviewsLeft<=0?[]:afterIssues.filter(issue=>ownsAll||(isError(issue)&&merged.get(issue.file)?.instance_id===activeInstance));
      if(errors.length){
        const review=await managerReview(owner,projectIdentity,{agentRole:active.role,instanceId:active.instanceId,task:active.descriptor,output:result.output,issues:errors,remaining,groceryList:project.grocery_list});
        active.loop=loopNote(review,errors.length);
        if(review.decision==='revise'){
          const fix=errorFixBlock(active as PlanBlock,review,errors) as Block;
          blocks.splice(blocks.indexOf(active)+1,0,fix);
          loopFix=fix;
        }else active.dismissed=errors.map(issueKey);
      }
      // Requests between agents: "I need X from Backend" becomes work for that role, appended to its next
      // block if it has one still to run, otherwise a small block of its own right after this one.
      const needs=Array.isArray(result.needs)?result.needs.slice(0,3):[];
      for(const need of needs as {from?:unknown;what?:unknown}[]){
        const what=String(need?.what||'').trim().slice(0,300),wanted=String(need?.from||'').trim().toLowerCase();
        const target=blocks.find(block=>block.role.toLowerCase()===wanted&&!['QA','Cybersecurity'].includes(block.role));
        if(!what||!target||target.role.toLowerCase()===active.role.toLowerCase()||blocks.filter(block=>block.category==='request').length+requested.length>=MAX_REQUESTS)continue;
        const item={name:'request from '+active.role,detail:what};
        const here=blocks.indexOf(active);
        const later=blocks.find(block=>blocks.indexOf(block)>here&&block.status==='queued'&&block.role===target.role&&block.category!=='request');
        if(later){later.items=[...(later.items||[]),item];later.descriptor+=NL+'- '+item.name+': '+item.detail}
        else{
          const slug=target.role.toLowerCase().replace(/[^a-z0-9]+/g,'-');
          const request:Block={id:crypto.randomUUID(),instanceId:slug+'-req-'+(blocks.filter(block=>block.category==='request').length+requested.length+1),role:target.role,category:'request',status:'queued',generation:1,items:[item],
            descriptor:target.role+' work (request). '+active.role+' needs this from you; do it in the existing files and return the updated files with the same paths:'+NL+'- '+item.name+': '+item.detail} as Block;
          blocks.splice(blocks.indexOf(active)+1+requested.length,0,request);
          requested.push(request);
        }
        handedOn.push({from:active.role,to:target.role});
      }
      if(blocks.every(block=>block.status==='complete'))status='complete';
    }
    const saved=await db.prepare('UPDATE projects SET blocks=?,status=?,revision=revision+1 WHERE id=? AND revision=? AND status=?')
      .bind(JSON.stringify(blocks),status,project.id,project.revision+1,'running').run();
    if(!saved.meta.changes)throw Error('Project was changed during execution. The result was not applied.');
    claimed=false;
    // Keep the queryable grocery rows in step with the block.
    if(active.status==='complete'||active.status==='failed')await db.prepare('UPDATE grocery_items SET status=? WHERE owner=? AND block_id=?').bind(active.status==='complete'?(active.verdict==='changes requested'?'changes requested':'done'):'failed',user.userId,active.id).run();
    // New fix-up blocks get their own queryable grocery rows.
    if(revision||loopFix||requested.length){
      const now=new Date().toISOString();
      const fixers=revision&&!loopFix?blocks.filter(b=>b.category==='revision'&&b.revisionRound===revision!.round):[...(loopFix?[loopFix]:[]),...requested];
      const start=Number((await db.prepare('SELECT COALESCE(MAX(position),0)+1 AS n FROM grocery_items WHERE project_id=?').bind(projectIdentity).first<{n:number}>())?.n||0);
      let pos=start;
      await db.batch(fixers.flatMap(b=>(b.items||[]).map(item=>db.prepare('INSERT INTO grocery_items(id,owner,project_id,block_id,instance_id,position,role,category,item,detail,status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
        .bind(crypto.randomUUID(),user.userId,projectIdentity,b.id,b.instanceId,pos++,b.role,b.category||'revision',item.name.slice(0,120),item.detail.slice(0,600),'queued',now))));
    }
    if(tidy.files.some(file=>!writtenPaths.has(file.path))){
      const at=new Date().toISOString();
      // Files this block wrote are saved below with the assembler's fixes applied; saving them here too would let the raw
      // agent version overwrite those fixes.
      await db.batch(tidy.files.filter(file=>!writtenPaths.has(file.path)).map(file=>db.prepare('INSERT INTO project_files(id,owner,project_id,path,content,instance_id,role,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(project_id,path) DO UPDATE SET content=excluded.content,instance_id=excluded.instance_id,role=excluded.role,updated_at=excluded.updated_at')
        .bind(crypto.randomUUID(),user.userId,projectIdentity,file.path,file.content,prebuilt.includes(file.path)?PREBUILT_ID:'assembler','Manager',at,at)));
    }
    const tidied=new Map(tidy.files.map(file=>[file.path,file.content]));
    const files=written.map(file=>({...file,content:tidied.get(file.path)??file.content}));
    if(files.length){
      const now=new Date().toISOString();
      await db.batch(files.map(file=>db.prepare('INSERT INTO project_files(id,owner,project_id,path,content,instance_id,role,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(project_id,path) DO UPDATE SET content=excluded.content,instance_id=excluded.instance_id,role=excluded.role,updated_at=excluded.updated_at')
        // An edited template page stays a template page (so later agents also change it only through edits).
        .bind(crypto.randomUUID(),user.userId,projectIdentity,file.path,file.content,prebuilt.includes(file.path)?PREBUILT_ID:activeInstance,active!.role,now,now)));
    }
    // Once the user has pushed the project to GitHub themselves, every finished change goes up on its own branch with a
    // pull request, without another click. The main branch still only moves when someone merges it on GitHub.
    let pullRequest:string|undefined;
    if(status==='complete'&&await isOnGithub(user.userId,projectIdentity))pullRequest=(await pushToGithub(user.userId,projectIdentity)).detail;
    let communityWarning:string|undefined;
    try{
      const message=typeof result.message?.content==='string'&&result.message.content.trim()
        ? result.message
        : {recipient:'Manager',content:`${active.role} · ${active.instanceId}: ${active.status}. ${(active.checkpoint||"").slice(0,500)}`};
      await postAgentCommunity(agent,{message,report:result.report},blocks);
      const peer=blocks.find(block=>block.instanceId!==active?.instanceId&&message.recipient===`Agent: ${projectIdentity}/${block.instanceId}`);
      if(peer){
        const wake=await wakeAgentForMessage(user.userId,projectIdentity,peer.instanceId,{sender:'Agent',sourceInstanceId:active.instanceId,content:String(message.content).slice(0,5000)});
        if(wake.status!=='replied')communityWarning=wake.message||`${peer.role} received the message but could not reply yet.`;
      }
    }catch(error){
      console.error('Agent community post failed',error);
      communityWarning='The work was saved, but its community update could not be posted. Retry from Messages or Reports.';
    }
    return reply({ok:true,status,communityWarning,pullRequest,role:active.role,phase:builder?{done:phase,next:builder.phase,gate:builder.gate,skipped:!!builderSkip}:undefined,blockStatus:active.status,verdict:active.verdict,revision,loop:active.loop,requests:handedOn,files:files.map(file=>file.path)});
  }catch(error){
    if(claimed&&project&&active){
      active.status='queued';
      active.error=(error instanceof Error?error.message:'Execution failed').slice(0,600); // shown on the block so the hold is explained
      await db.prepare('UPDATE projects SET blocks=?,status=?,revision=revision+1 WHERE id=? AND revision=? AND status=?')
        .bind(JSON.stringify(blocks),'held',project.id,project.revision+1,'running').run();
    }
    return reply({error:error instanceof Error?error.message:'Execution failed',held:claimed},502);
  }
}
