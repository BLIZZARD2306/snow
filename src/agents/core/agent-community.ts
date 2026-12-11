import {env} from 'cloudflare:workers';
import {newAgentToken,principalForToken,tokenHash,type AgentPrincipal} from './agent-auth';
import {decrypt,encrypt} from '@/lib/integrations/vault';

type AgentBlock={instanceId:string;role:string};
type AccessRow={id:string;token_cipher:string|null;revoked_at:string|null};
type CommunityMessage={sender:string;recipient:string;instance_id:string;content:string;created_at:string};
export type CommunityOutput={
  message?:{recipient?:string;content?:string};
  report?:{summary?:string;category?:string;content?:string};
};

async function newAccess(owner:string,projectId:string,block:AgentBlock){
  const token=newAgentToken();
  return {
    token,
    statement:env.DB!.prepare('INSERT INTO agent_access(id,owner,project_id,instance_id,role,token_hash,token_cipher,created_at) VALUES(?,?,?,?,?,?,?,?)')
      .bind(crypto.randomUUID(),owner,projectId,block.instanceId,block.role,await tokenHash(token),await encrypt(token),new Date().toISOString())
  };
}

export async function accessStatements(owner:string,projectId:string,blocks:AgentBlock[]){
  return Promise.all(blocks.map(async block=>(await newAccess(owner,projectId,block)).statement));
}

// The model never receives its bearer secret. The trusted executor redeems it
// before accessing the instance's project-scoped community records.
export async function enterAgentCommunity(owner:string,projectId:string,block:AgentBlock):Promise<{principal:AgentPrincipal;token:string}>{
  const db=env.DB!;
  const rows=await db.prepare('SELECT id,token_cipher,revoked_at FROM agent_access WHERE owner=? AND project_id=? AND instance_id=? ORDER BY created_at DESC, rowid DESC').bind(owner,projectId,block.instanceId).all<AccessRow>();
  let token:string;
  const latest=rows.results[0];
  if(latest?.revoked_at)throw Error(`Community access for ${block.instanceId} is paused. Restore it in Connections.`);
  const active=latest;
  if(active?.token_cipher){
    token=await decrypt(active.token_cipher);
  }else if(active){
    // Older manually issued credentials were hash-only. Rotate once so the
    // executor can authenticate without anyone copying a token.
    const next=await newAccess(owner,projectId,block);
    await db.batch([
      db.prepare('UPDATE agent_access SET revoked_at=? WHERE owner=? AND project_id=? AND instance_id=? AND revoked_at IS NULL').bind(new Date().toISOString(),owner,projectId,block.instanceId),
      next.statement
    ]);
    token=next.token;
  }else{
    const next=await newAccess(owner,projectId,block);
    await next.statement.run();
    token=next.token;
  }
  const principal=await principalForToken(token);
  if(!principal||principal.owner!==owner||principal.project_id!==projectId||principal.instance_id!==block.instanceId)throw Error('Agent community sign-in failed.');
  return {principal,token};
}

export async function communityContext(agent:AgentPrincipal){
  const rows=await env.DB!.prepare('SELECT sender,recipient,instance_id,content,created_at FROM agent_messages WHERE owner=? AND project_id=? AND (instance_id=? OR recipient=?) ORDER BY created_at DESC,rowid DESC LIMIT 24')
    .bind(agent.owner,agent.project_id,agent.instance_id,`Agent: ${agent.project_id}/${agent.instance_id}`).all<CommunityMessage>();
  return rows.results.reverse().map(row=>({from:row.sender,agentInstance:row.instance_id,to:row.recipient,text:row.content.slice(0,3000),at:row.created_at}));
}

export async function postAgentCommunity(agent:AgentPrincipal,output:CommunityOutput,blocks:AgentBlock[]){
  const db=env.DB!;
  const statements=[];
  const content=String(output.message?.content||'').trim().slice(0,5000);
  if(content){
    const requested=String(output.message?.recipient||'Manager');
    const peers=blocks.filter(block=>block.instanceId!==agent.instance_id).map(block=>`Agent: ${agent.project_id}/${block.instanceId}`);
    const recipient=['Manager','Admin',...peers].includes(requested)?requested:'Manager';
    statements.push(db.prepare('INSERT INTO agent_messages(id,owner,project_id,instance_id,sender,recipient,content,created_at) VALUES(?,?,?,?,?,?,?,?)')
      .bind(crypto.randomUUID(),agent.owner,agent.project_id,agent.instance_id,'Agent',recipient,content,new Date().toISOString()));
  }
  const reportContent=String(output.report?.content||'').trim().slice(0,30000);
  if(reportContent){
    const summary=String(output.report?.summary||`${agent.role} report`).trim().slice(0,200);
    const category=String(output.report?.category||'general').trim().slice(0,80);
    statements.push(db.prepare('INSERT INTO reports(id,owner,project_id,instance_id,category,tier,summary,content,status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)')
      .bind(crypto.randomUUID(),agent.owner,agent.project_id,agent.instance_id,category,['auth','payments'].includes(category)?'Urgent':'Review',summary,reportContent,'pending',new Date().toISOString()));
  }
  if(statements.length)await db.batch(statements);
}
