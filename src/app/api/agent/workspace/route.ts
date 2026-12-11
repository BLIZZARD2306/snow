import {env} from 'cloudflare:workers';
import {getAgentPrincipal,sameOrigin} from '@/agents/core/agent-auth';
import {wakeAgentForMessage} from '@/agents/core/agent-wake';

export const dynamic='force-dynamic';
const reply=(data:unknown,status=200)=>Response.json(data,{status});
type Block={id:string;instanceId:string;role:string;descriptor:string;status:string;output?:string};
type Body={action?:'message'|'report';recipient?:string;content?:string;summary?:string;category?:string};

export async function GET(){
  const agent=await getAgentPrincipal();if(!agent)return reply({error:'Agent token required'},401);
  const db=env.DB!;
  const project=await db.prepare('SELECT id,title,brief,status,blocks FROM projects WHERE id=? AND owner=?').bind(agent.project_id,agent.owner).first<{id:string;title:string;brief:string;status:string;blocks:string}>();
  if(!project)return reply({error:'Project no longer exists'},404);
  let blocks:Block[];try{blocks=JSON.parse(project.blocks)}catch{return reply({error:'Project assignments are unavailable'},500)}
  const assignment=blocks.find(block=>block.instanceId===agent.instance_id);
  if(!assignment)return reply({error:'Assignment no longer exists'},403);
  const [messages,reports]=await Promise.all([
    db.prepare('SELECT id,sender,recipient,content,instance_id,created_at FROM agent_messages WHERE owner=? AND project_id=? AND (instance_id=? OR recipient=?) ORDER BY created_at DESC,rowid DESC LIMIT 100').bind(agent.owner,agent.project_id,agent.instance_id,`Agent: ${agent.project_id}/${agent.instance_id}`).all(),
    db.prepare('SELECT id,summary,content,category,tier,status,created_at FROM reports WHERE owner=? AND project_id=? AND instance_id=? ORDER BY created_at DESC LIMIT 100').bind(agent.owner,agent.project_id,agent.instance_id).all()
  ]);
  return reply({agent:{role:agent.role,instanceId:agent.instance_id,projectTitle:project.title},assignment,project:{id:project.id,title:project.title,brief:project.brief,status:project.status},peers:blocks.filter(block=>block.instanceId!==agent.instance_id).map(block=>({instanceId:block.instanceId,role:block.role})),messages:messages.results,reports:reports.results});
}

export async function POST(req:Request){
  const agent=await getAgentPrincipal();if(!agent)return reply({error:'Agent token required'},401);
  if(!sameOrigin(req))return reply({error:'Invalid origin'},403);
  let body:Body;try{body=await req.json() as Body}catch{return reply({error:'Invalid request'},400)}
  const db=env.DB!;
  if(body.action==='message'){
    const content=String(body.content||'').trim();
    if(!content||content.length>5000)return reply({error:'Message must be between 1 and 5,000 characters'},400);
    const recipient=String(body.recipient||'');
    let targetInstanceId='';
    if(!['Manager','Admin'].includes(recipient)){
      const project=await db.prepare('SELECT blocks FROM projects WHERE id=? AND owner=?').bind(agent.project_id,agent.owner).first<{blocks:string}>();
      let blocks:Block[];try{blocks=JSON.parse(project?.blocks||'[]')}catch{return reply({error:'Project assignments are unavailable'},500)}
      const target=blocks.find(block=>block.instanceId!==agent.instance_id&&recipient===`Agent: ${agent.project_id}/${block.instanceId}`);
      if(!target)return reply({error:'Recipient is outside this project'},403);
      targetInstanceId=target.instanceId;
    }
    await db.prepare('INSERT INTO agent_messages(id,owner,project_id,instance_id,sender,recipient,content,created_at) VALUES(?,?,?,?,?,?,?,?)').bind(crypto.randomUUID(),agent.owner,agent.project_id,agent.instance_id,'Agent',recipient,content,new Date().toISOString()).run();
    let wake;
    if(targetInstanceId){
      try{wake=await wakeAgentForMessage(agent.owner,agent.project_id,targetInstanceId,{sender:'Agent',sourceInstanceId:agent.instance_id,content})}
      catch(error){console.error('Peer wake failed after message delivery',error);wake={status:'failed',message:'The message was saved, but the agent could not be activated.'}}
    }
    return reply({ok:true,wake});
  }
  if(body.action==='report'){
    const summary=String(body.summary||'').trim(),content=String(body.content||'').trim(),category=String(body.category||'general').trim();
    if(!summary||summary.length>200||!content||content.length>30000||!category||category.length>80)return reply({error:'Report summary, category, or content is invalid'},400);
    await db.prepare('INSERT INTO reports(id,owner,project_id,instance_id,category,tier,summary,content,status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)').bind(crypto.randomUUID(),agent.owner,agent.project_id,agent.instance_id,category,['auth','payments'].includes(category)?'Urgent':'Review',summary,content,'pending',new Date().toISOString()).run();
    return reply({ok:true});
  }
  return reply({error:'Unknown action'},400);
}
