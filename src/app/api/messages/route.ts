import {env} from 'cloudflare:workers';
import {getChatGPTUser} from '@/lib/integrations/chatgpt-auth';
import {sameOrigin} from '@/agents/core/agent-auth';
import {wakeAgentForMessage} from '@/agents/core/agent-wake';

export const dynamic='force-dynamic';
const reply=(value:unknown,status=200)=>Response.json(value,{status});
type Block={instanceId:string};
type Body={sender?:string;recipient?:string;projectId?:string;instanceId?:string;content?:string};

export async function GET(){
  const user=await getChatGPTUser();
  if(!user)return reply({error:'Sign in required'},401);
  const rows=await env.DB!.prepare('SELECT m.*,p.title AS project_title FROM agent_messages m LEFT JOIN projects p ON p.id=m.project_id AND p.owner=m.owner WHERE m.owner=? ORDER BY m.created_at DESC,m.rowid DESC LIMIT 100').bind(user.userId).all();
  return reply({messages:rows.results});
}

export async function POST(req:Request){
  const user=await getChatGPTUser();
  if(!user)return reply({error:'Sign in required'},401);
  if(!sameOrigin(req))return reply({error:'Invalid origin'},403);
  let body:Body;try{body=await req.json() as Body}catch{return reply({error:'Invalid message'},400)}
  const content=String(body.content||'').trim();
  const sender=String(body.sender||'Admin');
  const recipient=String(body.recipient||'');
  const projectId=String(body.projectId||'');
  const instanceId=String(body.instanceId||'');
  if(!content||content.length>5000)return reply({error:'Message must be between 1 and 5,000 characters.'},400);
  if(!['Admin','Manager'].includes(sender)||!['Agent','Manager','Admin'].includes(recipient)||sender===recipient)return reply({error:'Invalid sender or recipient.'},400);
  if(recipient==='Agent'&&(!projectId||!instanceId))return reply({error:'Choose an assigned agent.'},400);
  if(projectId){
    const project=await env.DB!.prepare('SELECT blocks FROM projects WHERE id=? AND owner=?').bind(projectId,user.userId).first<{blocks:string}>();
    if(!project)return reply({error:'Project not found.'},404);
    let blocks:Block[];try{blocks=JSON.parse(project.blocks) as Block[]}catch{return reply({error:'Project assignments are unavailable.'},500)}
    if(recipient==='Agent'&&!blocks.some(block=>block.instanceId===instanceId))return reply({error:'Agent is outside this project.'},403);
  }
  const id=crypto.randomUUID();
  await env.DB!.prepare('INSERT INTO agent_messages(id,owner,project_id,instance_id,sender,recipient,content,created_at) VALUES(?,?,?,?,?,?,?,?)')
    .bind(id,user.userId,projectId,instanceId,sender,recipient,content,new Date().toISOString()).run();
  let wake;
  if(recipient==='Agent'){
    try{wake=await wakeAgentForMessage(user.userId,projectId,instanceId,{sender:sender as 'Admin'|'Manager',content})}
    catch(error){console.error('Agent wake failed after message delivery',error);wake={status:'failed',message:'The message was saved, but the agent could not be activated. Try again after checking its model connection.'}}
  }
  return reply({ok:true,id,wake});
}
