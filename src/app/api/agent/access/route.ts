import {env} from 'cloudflare:workers';
import {getChatGPTUser} from '@/lib/integrations/chatgpt-auth';
import {AGENT_COOKIE,newAgentToken,sameOrigin,tokenHash} from '@/agents/core/agent-auth';
import {enterAgentCommunity} from '@/agents/core/agent-community';
import {encrypt} from '@/lib/integrations/vault';

export const dynamic='force-dynamic';
const reply=(data:unknown,status=200)=>Response.json(data,{status});
type Body={action?:'restore'|'revoke'|'open';projectId?:string;instanceId?:string;id?:string};

export async function GET(){
  const user=await getChatGPTUser();if(!user)return reply({error:'Admin sign-in required'},401);
  const rows=await env.DB!.prepare('SELECT id,project_id,instance_id,role,created_at,revoked_at FROM agent_access WHERE owner=? ORDER BY created_at DESC, rowid DESC').bind(user.userId).all();
  return reply({access:rows.results});
}

export async function POST(req:Request){
  const user=await getChatGPTUser();if(!user)return reply({error:'Admin sign-in required'},401);
  if(!sameOrigin(req))return reply({error:'Invalid origin'},403);
  let body:Body;try{body=await req.json() as Body}catch{return reply({error:'Invalid request'},400)}
  const db=env.DB!;
  if(body.action==='revoke'){
    if(!body.id)return reply({error:'Select an agent instance'},400);
    const target=await db.prepare('SELECT project_id,instance_id FROM agent_access WHERE id=? AND owner=?').bind(body.id,user.userId).first<{project_id:string;instance_id:string}>();
    if(!target)return reply({error:'Agent access not found'},404);
    const result=await db.prepare('UPDATE agent_access SET revoked_at=? WHERE owner=? AND project_id=? AND instance_id=? AND revoked_at IS NULL').bind(new Date().toISOString(),user.userId,target.project_id,target.instance_id).run();
    return result.meta.changes?reply({ok:true}):reply({error:'Active token not found'},404);
  }
  if(!['restore','open'].includes(body.action||'')||!body.projectId||!body.instanceId)return reply({error:'Choose an assigned agent instance'},400);
  const project=await db.prepare('SELECT blocks FROM projects WHERE id=? AND owner=?').bind(body.projectId,user.userId).first<{blocks:string}>();
  if(!project)return reply({error:'Project not found'},404);
  let blocks:Array<{instanceId:string;role:string}>;try{blocks=JSON.parse(project.blocks)}catch{return reply({error:'Project assignments are unavailable'},500)}
  const block=blocks.find(item=>item.instanceId===body.instanceId);
  if(!block)return reply({error:'Agent instance not found in this project'},404);
  if(body.action==='open'){
    try{
      const {token}=await enterAgentCommunity(user.userId,body.projectId,block);
      const response=reply({ok:true});
      response.headers.set('Set-Cookie',`${AGENT_COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=604800${new URL(req.url).protocol==='https:'?'; Secure':''}`);
      return response;
    }catch(error){return reply({error:error instanceof Error?error.message:'Could not open agent desk'},403)}
  }
  const token=newAgentToken(),now=new Date().toISOString();
  await db.batch([
    db.prepare('UPDATE agent_access SET revoked_at=? WHERE owner=? AND project_id=? AND instance_id=? AND revoked_at IS NULL').bind(now,user.userId,body.projectId,body.instanceId),
    db.prepare('INSERT INTO agent_access(id,owner,project_id,instance_id,role,token_hash,token_cipher,created_at) VALUES(?,?,?,?,?,?,?,?)').bind(crypto.randomUUID(),user.userId,body.projectId,body.instanceId,block.role,await tokenHash(token),await encrypt(token),now)
  ]);
  return reply({ok:true});
}
