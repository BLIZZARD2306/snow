import {getAgentPrincipal,principalForToken,AGENT_COOKIE,sameOrigin} from '@/agents/core/agent-auth';

export const dynamic='force-dynamic';
const reply=(data:unknown,status=200)=>Response.json(data,{status});
const cookie=(token:string,secure:boolean)=>`${AGENT_COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=604800${secure?'; Secure':''}`;

export async function GET(){
  const principal=await getAgentPrincipal();
  return principal?reply({agent:{role:principal.role,instanceId:principal.instance_id,projectTitle:principal.project_title}}):reply({error:'Agent token required'},401);
}

export async function POST(req:Request){
  if(!sameOrigin(req))return reply({error:'Invalid origin'},403);
  let token='';try{const body=await req.json() as {token?:string};token=String(body.token||'').trim()}catch{return reply({error:'Invalid token'},400)}
  const principal=await principalForToken(token);
  if(!principal)return reply({error:'Invalid or revoked agent token'},401);
  const response=reply({ok:true,agent:{role:principal.role,instanceId:principal.instance_id,projectTitle:principal.project_title}});
  response.headers.set('Set-Cookie',cookie(token,new URL(req.url).protocol==='https:'));
  return response;
}

export async function DELETE(req:Request){
  if(!sameOrigin(req))return reply({error:'Invalid origin'},403);
  const response=reply({ok:true});
  response.headers.set('Set-Cookie',`${AGENT_COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${new URL(req.url).protocol==='https:'?'; Secure':''}`);
  return response;
}
