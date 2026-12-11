import assert from 'node:assert/strict';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {spawnSync} from 'node:child_process';

const base=process.env.SNOW_TEST_URL||'http://localhost:5173';
const owner=`agent-test-${randomUUID()}`;
const projectId=randomUUID(),otherProjectId=randomUUID(),accessId=randomUUID();
const instanceId='frontdesk-test-01',token=`snow_agent_${randomBytes(32).toString('base64url')}`;
const tokenHash=createHash('sha256').update(token).digest('hex');
const now=new Date().toISOString();
const blocks=JSON.stringify([{id:randomUUID(),instanceId,role:'Frontdesk',descriptor:'Answer the front desk',status:'queued'}]);
const otherBlocks=JSON.stringify([{id:randomUUID(),instanceId:'private-test-01',role:'Private',descriptor:'Private work',status:'queued'}]);
const quote=value=>`'${String(value).replaceAll("'","''")}'`;
function sql(statement){
  const args=['--import','./scripts/sites-env.mjs','./node_modules/wrangler/bin/wrangler.js','d1','execute','DB','--local','--config','dist/server/wrangler.json','--persist-to','.wrangler/state','--command',statement];
  const result=spawnSync(process.execPath,args,{cwd:process.cwd(),encoding:'utf8'});
  if(result.status!==0)throw Error(result.stderr||result.stdout||'D1 command failed');
}
async function request(path,options={}){return fetch(`${base}${path}`,options)}

try{
  for(const [id,serialized] of [[projectId,blocks],[otherProjectId,otherBlocks]])sql(`INSERT INTO projects(id,owner,title,brief,features,blocks,status,policy,revision,created_at) VALUES(${[id,owner,id===projectId?'Assigned project':'Other project','Test brief','[]',serialized,'ready','ask',0,now].map(quote).join(',')});`);
  sql(`INSERT INTO agent_access(id,owner,project_id,instance_id,role,token_hash,created_at) VALUES(${[accessId,owner,projectId,instanceId,'Frontdesk',tokenHash,now].map(quote).join(',')});`);
  const anonymous=await request('/api/agent/workspace');assert.equal(anonymous.status,401);
  const login=await request('/api/agent/session',{method:'POST',headers:{'Content-Type':'application/json',Origin:base},body:JSON.stringify({token})});assert.equal(login.status,200);
  const cookie=login.headers.get('set-cookie')?.split(';')[0];assert.ok(cookie?.startsWith('snow_agent_token='));
  const headers={Cookie:cookie,Origin:base,'Content-Type':'application/json'};
  const scoped=await request('/api/agent/workspace',{headers});assert.equal(scoped.status,200);
  const view=await scoped.json();assert.equal(view.project.id,projectId);assert.equal(view.assignment.instanceId,instanceId);assert.equal(view.peers.length,0);assert.ok(!JSON.stringify(view).includes(otherProjectId));
  const forbidden=await request('/api/agent/workspace',{method:'POST',headers,body:JSON.stringify({action:'message',recipient:`Agent: ${otherProjectId}/private-test-01`,content:'Cross-project message'})});assert.equal(forbidden.status,403);
  const report=await request('/api/agent/workspace',{method:'POST',headers,body:JSON.stringify({action:'report',summary:'Status',category:'general',content:'All clear'})});assert.equal(report.status,200);
  const message=await request('/api/agent/workspace',{method:'POST',headers,body:JSON.stringify({action:'message',recipient:'Manager',content:'Ready for review'})});assert.equal(message.status,200);
  const after=await (await request('/api/agent/workspace',{headers})).json();assert.equal(after.reports.length,1);assert.equal(after.messages.length,1);
  sql(`UPDATE agent_access SET revoked_at=${quote(new Date().toISOString())} WHERE id=${quote(accessId)};`);
  const revoked=await request('/api/agent/workspace',{headers});assert.equal(revoked.status,401);
  console.log('Agent token scope, messaging, reporting, and revocation passed.');
}finally{
  sql(`DELETE FROM agent_messages WHERE owner=${quote(owner)};`);
  sql(`DELETE FROM reports WHERE owner=${quote(owner)};`);
  sql(`DELETE FROM agent_access WHERE owner=${quote(owner)};`);
  sql(`DELETE FROM projects WHERE owner=${quote(owner)};`);
}
